// Local start running Companion and the editor together. Both listeners share
// this process, so Ctrl+C stops only the services started by this command.
import {once} from 'node:events'
import {companionServer} from '../companion/main.mjs'
import {startEditor} from './start-editor.mjs'

process.env.HUMANOIT_EDITOR_ORIGIN=''
const companion=companionServer()
try{
  companion.listen(5868,'127.0.0.1')
  await once(companion,'listening')
  console.log('Companion started on 127.0.0.1:5868, building editor…')
  await startEditor(process.argv.slice(2))
  console.log('Open the URL above in Chrome or Edge. Press Ctrl+C to stop.')
}catch(error){
  companion.close()
  if(error.code==='EADDRINUSE'){
    console.error('Companion port 5868 is already in use. Run `npm run dev` to start only the editor.')
  }else console.error(error.message)
  process.exitCode=1
}
