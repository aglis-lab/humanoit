import assert from 'node:assert/strict'
import test from 'node:test'
import {commands,comparison} from '../../src/automation/views-protocol.js'
import {commands as all,permission} from '../../src/automation/protocol.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import {hairScore} from '../../src/hair-studio/views/metrics.js'
import {splitSheet,withMargins} from '../../src/hair-studio/views/sheet.js'
import {raster} from '../../src/hair-studio/views/raster.js'

const id='6f0c3f0e-8f5d-4a55-9d0c-0e6f3a3f5b11'
test('view tools take separate images or one ordered sheet',()=>{
  const load=commands.humanoit_load_views.inputSchema,file={file:'front.png'}
  for(const args of [
    {front:file},{front:file,left:{file:'left.png'},back:{board:'Back'},threeQuarter:{file:'q.webp',flip:true}},
    {front:file,faceFront:{file:'bare.png'},faceLeft:{file:'bare-left.png'}},
    {sheet:{image:{file:'sheet.png'},order:['front','left','back']}}
  ])assert.deepEqual(load.parse(args),args)
  for(const args of [
    {},{left:file},{front:{file:'../front.png'}},{front:{file:'https://example.org/a.png'}},
    {front:file,sheet:{image:file,order:['front','back']}},{sheet:{image:file,order:['left','back']}},
    {sheet:{image:file,order:['front','front']}},{front:file,top:file},
    {front:file,faceLeft:file},{front:file,faceFront:file,faceLeft:file,faceRight:file}
  ])assert.equal(load.safeParse(args).success,false,JSON.stringify(args))
  const match=commands.humanoit_match_views.inputSchema
  assert.equal(match.safeParse({set:id,stages:['face','precision','hair','color'],hair:{part:-12,clump:.4,renderMode:'hybrid'}}).success,true)
  assert.equal(match.safeParse({set:id,hair:{clump:3}}).success,false)
  assert.equal(match.safeParse({set:id,hair:{renderMode:'cards'}}).success,false)
  assert.equal(match.safeParse({set:'latest'}).success,false)
})
test('each view tool is registered and asks for the access it uses',()=>{
  for(const name of Object.keys(commands))assert.ok(all[name],name)
  assert.equal(permission('humanoit_load_views',{front:{board:'Front'}}),'control')
  assert.equal(permission('humanoit_load_views',{front:{file:'a.png'}}),'files')
  assert.equal(permission('humanoit_grow_hair',{set:id}),'files')
  assert.equal(permission('humanoit_compare_views',{set:id}),'capture')
  assert.equal(permission('humanoit_match_views',{set:id}),'capture')
})
test('view tools refuse without their grants or a MetaHuman character',async t=>{
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const ctx={s:{engine:'epic',look:{},attachments:{}},body:{head:{}},tab:'Body'},call=(name,args,options)=>runEditorCommand(ctx,'control',name,args,options??{})
  assert.throws(()=>call('humanoit_compare_views',{set:id}),/viewport captures/)
  assert.throws(()=>call('humanoit_load_views',{front:{file:'a.png'}}),/project files/)
  await assert.rejects(call('humanoit_match_views',{set:id},{capture:true}),/project files/)
  await assert.rejects(call('humanoit_compare_views',{set:id},{capture:true}),/Load the reference views again/)
  ctx.body={}
  await assert.rejects(call('humanoit_compare_views',{set:id},{capture:true}),/MetaHuman/)
})
test('the hair score ranks outline, flow, color and texture errors',()=>{
  const perfect={overlap:1,outlineMm:0,flowDegrees:0,texture:1,tones:{shadow:0,body:0,light:0}}
  assert.equal(hairScore(perfect),100)
  assert.equal(hairScore(null),null)
  for(const change of [{overlap:.7},{outlineMm:10},{flowDegrees:40},{texture:.3},{texture:3},{tones:{shadow:0,body:30,light:0}}])
    assert.ok(hairScore({...perfect,...change})<97,JSON.stringify(change))
  // Tight coils have no coherent strand angle, so flowDegrees is ignored for them.
  assert.equal(hairScore({...perfect,flowDegrees:45},true),100)
  assert.ok(hairScore({...perfect,outlineMm:10},true)<97)
})
test('a turnaround sheet divides between its figures',()=>{
  const solid=raster(300,100)
  for(const x0 of [20,120,220])for(let y=20;y<90;y++)for(let x=x0;x<x0+50;x++)solid.data[y*300+x]=1
  const boxes=splitSheet(solid)
  assert.deepEqual(boxes.map(b=>b.left),[20,120,220])
  const [a,b,c]=withMargins(boxes,300,100)
  assert.ok(a.right<b.left&&b.right<c.left&&a.left===0&&c.right===299)
})
test('comparison reports accept a character without hair',()=>{
  comparison.parse({overall:80,hair:null,face:80,next:[],views:[{angle:'front',hairScore:null,hair:null,faceScore:80,skinDeltaE:null}]})
})

test('a match runs each stage once',()=>{
  const {inputSchema}=commands.humanoit_match_views,set=crypto.randomUUID()
  assert.equal(inputSchema.safeParse({set,stages:['hair','color']}).success,true)
  assert.equal(inputSchema.safeParse({set,stages:['portrait','portrait','portrait']}).success,false)
})

test('reference prompts repeat the haircut in hair views and never in tied-back views',async()=>{
  const {editPrompt,frontPrompt,views}=await import('../../scripts/reference-prompts.mjs')
  assert.deepEqual([...views].sort(),['back','faceFront','faceLeft','faceRight','left','right','threeQuarter'])
  for(const name of views){
    const text=editPrompt(name,'short tight coils.')
    assert.equal(text.includes('short tight coils, seen from this angle.'),!name.startsWith('face'),name)
    assert.equal(editPrompt(name).includes('undefined'),false)
    // The clothes and hair length belong to the front view.
    assert.doesNotMatch(text,/charcoal|over the back of the shoulders/)
  }
  assert.match(frontPrompt('a 30 year old man.'),/fictional adult, a 30 year old man\. /)
})
