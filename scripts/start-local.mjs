// One command for local use: start Companion unless one is already
// running, build and serve the editor, then open it in the browser. Both
// listeners share this process, so Ctrl+C stops only what it started.
// Pairing is unchanged: the editor still asks you to approve the connection.
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {startEditor} from './start-editor.mjs'

export const companionPort=5868

// Launcher flags are removed before the editor reads its --port option.
export function launchOptions(args,env=process.env,tty=!!process.stdout.isTTY){
  const rest=[]
  let open=tty&&!env.CI&&env.HUMANOIT_NO_OPEN!=='1',companion=true
  for(const arg of args){
    if(arg==='--no-open')open=false
    else if(arg==='--open')open=true
    else if(arg==='--editor-only')companion=false
    else rest.push(arg)
  }
  return {open,companion,args:rest}
}

// Fixed programs with the URL as a single argument. No shell parses it.
export function browserCommand(url,platform=process.platform){
  if(platform==='darwin')return ['open',[url]]
  if(platform==='win32')return ['explorer.exe',[url]]
  return ['xdg-open',[url]]
}

function openBrowser(url){
  const [command,args]=browserCommand(url)
  try{
    const child=spawn(command,args,{stdio:'ignore',detached:true})
    child.on('error',()=>console.log('Open '+url+' in Chrome or Edge.'))
    child.unref()
  }catch{console.log('Open '+url+' in Chrome or Edge.')}
}

// Returns the server it started, or null when the port already has one.
export async function startCompanion(create){
  const server=create()
  try{
    server.listen(companionPort,'127.0.0.1')
    await once(server,'listening')
    console.log('Companion started on 127.0.0.1:'+companionPort+'.')
    return server
  }catch(error){
    server.close?.()
    if(error.code!=='EADDRINUSE')throw error
    console.log('Port '+companionPort+' is in use. Using the Companion that is already running.')
    return null
  }
}

export async function startLocal(argv,{create,editor=startEditor,open=openBrowser}={}){
  const options=launchOptions(argv)
  // A local build must not inherit a deployment-specific remote editor grant.
  process.env.HUMANOIT_EDITOR_ORIGIN=''
  let companion=null
  if(options.companion){
    create??=(await import('../companion/main.mjs')).companionServer
    companion=await startCompanion(create)
  }
  try{
    console.log('Building the editor…')
    const url=await editor(options.args)
    if(options.open)open(url)
    console.log(options.open?'Opened '+url+'. Use Chrome or Edge. Press Ctrl+C to stop.':
      'Open '+url+' in Chrome or Edge. Press Ctrl+C to stop.')
    return {url,companion}
  }catch(error){
    companion?.close()
    throw error
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  startLocal(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
}
