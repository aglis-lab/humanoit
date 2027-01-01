import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {browserCommand,launchOptions,startCompanion,startLocal} from '../../scripts/start-local.mjs'

test('launcher flags are removed before the editor reads its port',()=>{
  assert.deepEqual(launchOptions(['--port','5850'],{},true),{open:true,companion:true,args:['--port','5850']})
  assert.deepEqual(launchOptions(['--no-open','--editor-only','--port=5872'],{},true),{open:false,companion:false,args:['--port=5872']})
  assert.equal(launchOptions([],{},false).open,false,'no browser without a terminal')
  assert.equal(launchOptions([],{CI:'1'},true).open,false)
  assert.equal(launchOptions([],{HUMANOIT_NO_OPEN:'1'},true).open,false)
  assert.equal(launchOptions(['--open'],{CI:'1'},false).open,true)
})

test('the browser opens through a fixed program with the URL as one argument',()=>{
  const url='http://localhost:5848/editor'
  assert.deepEqual(browserCommand(url,'darwin'),['open',[url]])
  assert.deepEqual(browserCommand(url,'win32'),['explorer.exe',[url]])
  assert.deepEqual(browserCommand(url,'linux'),['xdg-open',[url]])
})

function companion(code){
  const server=new EventEmitter()
  server.closed=false
  server.close=()=>{server.closed=true}
  server.listen=(port,host)=>{
    assert.equal(port,5868)
    assert.equal(host,'127.0.0.1')
    queueMicrotask(()=>code?server.emit('error',Object.assign(Error(code),{code})):server.emit('listening'))
  }
  return server
}

test('a running Companion is reused and other listen errors stop the launch',async t=>{
  t.mock.method(console,'log',()=>{})
  const free=companion()
  assert.equal(await startCompanion(()=>free),free)
  assert.equal(await startCompanion(()=>companion('EADDRINUSE')),null)
  await assert.rejects(startCompanion(()=>companion('EACCES')),/EACCES/)
})

test('one launch starts Companion, serves the editor and opens it',async t=>{
  t.mock.method(console,'log',()=>{})
  const server=companion(),opened=[]
  const result=await startLocal(['--open','--port','5850'],{create:()=>server,
    editor:async args=>{assert.deepEqual(args,['--port','5850']);return 'http://localhost:5850/editor'},open:url=>opened.push(url)})
  assert.equal(result.companion,server)
  assert.deepEqual(opened,['http://localhost:5850/editor'])
  assert.equal(process.env.HUMANOIT_EDITOR_ORIGIN,'')
  const failed=companion()
  await assert.rejects(startLocal(['--no-open'],{create:()=>failed,editor:async()=>{throw Error('build failed')},open:assert.fail}),/build failed/)
  assert.equal(failed.closed,true,'Companion stops when the editor cannot start')
  await startLocal(['--editor-only','--no-open'],{create:assert.fail,editor:async()=>'http://localhost:5848/editor',open:assert.fail})
})
