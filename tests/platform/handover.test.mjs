import test from 'node:test'
import assert from 'node:assert/strict'
import {claimWorkspace,handoverChannel,offerHandover,setBusyCheck,standby} from '../../src/platform/web/handover.js'

const channel=name=>new BroadcastChannel(name)

test('a tab without unsaved work hands the workspace to a new tab',async()=>{
  const name=handoverChannel+'.clean'
  let left=0
  setBusyCheck(()=>false)
  const stop=offerHandover({channel:channel(name),leave:()=>left++})
  assert.equal(await claimWorkspace({channel:channel(name)}),'yield')
  assert.equal(left,1)
  stop()
})

test('unsaved work or a failing check keeps the workspace in the current tab',async()=>{
  const name=handoverChannel+'.busy'
  let left=0
  for(const check of [()=>true,()=>{throw Error('state unavailable')}]){
    setBusyCheck(check)
    const stop=offerHandover({channel:channel(name),leave:()=>left++})
    assert.equal(await claimWorkspace({channel:channel(name)}),'busy')
    stop()
  }
  assert.equal(left,0)
  setBusyCheck(()=>false)
})

test('an older tab that never answers is reported after the timeout',async()=>{
  const silent=channel(handoverChannel+'.silent')
  silent.onmessage=()=>{}
  const started=Date.now()
  assert.equal(await claimWorkspace({channel:channel(handoverChannel+'.silent'),timeout:60}),'none')
  assert.ok(Date.now()-started>=50)
  silent.close()
})

test('unrelated messages and other claims are ignored',async()=>{
  const name=handoverChannel+'.noise'
  let left=0
  setBusyCheck(()=>false)
  const holder=offerHandover({channel:channel(name),leave:()=>left++})
  const noise=channel(name)
  noise.postMessage({type:'claim'})
  noise.postMessage('claim')
  noise.postMessage({type:'yield',id:'someone-else'})
  await new Promise(resolve=>setTimeout(resolve,30))
  assert.equal(left,0)
  assert.equal(await claimWorkspace({channel:channel(name),id:'mine'}),'yield')
  noise.close();holder()
})

test('standby keeps the editor address and query',()=>{
  const location={href:'http://localhost:5848/editor?preset=asian#body',replace(url){this.next=url}}
  standby(location)
  assert.equal(location.next,'http://localhost:5848/editor?preset=asian&standby=1#body')
})
