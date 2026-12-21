// One tab per browser profile holds the character workspace. A newly opened
// tab asks the current holder to hand it over. The holder agrees only when
// it has nothing to lose, then reloads into a standby page with Use here.
export const handoverChannel='humanoit.workspace-handover'
export const standbyParam='standby'

let busy=()=>false
// The editor reports unsaved work, open drafts and previews here.
export function setBusyCheck(check){busy=check}

export function offerHandover({channel=new BroadcastChannel(handoverChannel),leave=standby}={}){
  channel.onmessage=({data})=>{
    if(data?.type!=='claim'||typeof data.id!=='string')return
    let keep=false
    try{keep=!!busy()}catch{keep=true}
    channel.postMessage({type:keep?'busy':'yield',id:data.id})
    if(!keep){
      channel.close()
      leave()
    }
  }
  return ()=>channel.close()
}

// Reload this tab into standby. Navigation releases the workspace lock.
export function standby(location=globalThis.location){
  const url=new URL(location.href)
  url.searchParams.set(standbyParam,'1')
  location.replace(url.href)
}

// Resolves 'yield', 'busy' or 'none' when no tab answers in time, as with
// an older build that predates the handover.
export function claimWorkspace({channel=new BroadcastChannel(handoverChannel),timeout=1500,id=crypto.randomUUID()}={}){
  return new Promise(resolve=>{
    const done=answer=>{clearTimeout(timer);channel.close();resolve(answer)}
    const timer=setTimeout(()=>done('none'),timeout)
    channel.onmessage=({data})=>{
      if(data?.id===id&&(data.type==='yield'||data.type==='busy'))done(data.type)
    }
    channel.postMessage({type:'claim',id})
  })
}

export const handoverMessages={
  busy:'Humanoit is open in another tab with unsaved work or a running task. Finish or save there, then try again.',
  none:'Humanoit is open in another tab. Switch to it, or close it and try again.',
  slow:'The other Humanoit tab did not close in time. Close it and try again.',
  standby:'Humanoit is open in another tab.'
}
