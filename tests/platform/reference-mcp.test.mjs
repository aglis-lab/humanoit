import assert from 'node:assert/strict'
import test from 'node:test'
import {build} from 'esbuild'
import {commands,usesFiles} from '../../src/automation/reference-protocol.js'
import {permission} from '../../src/automation/protocol.js'
import {runEditorCommand} from '../../src/automation/editor.js'
import {faceLikeness,bodyLikeness,similarity,transform,maskFrame,silhouetteIoU,likenessScore,faceRegions} from '../../src/automation/likeness-metrics.js'
import {imageType,validImage} from '../../src/platform/project-file.js'

test('reference tools accept only Projects images or board slots with matching views and scopes',()=>{
  const fit=commands.humanoit_fit_references.inputSchema
  for(const args of [
    {target:'body',front:{file:'me front.jpg'},side:{file:'me-side.png'},back:{board:'Back',flip:true}},
    {target:'body',scope:'pose',front:{board:'Front'}},
    {target:'face',front:{file:'portrait.webp'},left:{file:'left.jpeg'}},
    {target:'face',scope:'eyes',front:{board:'Face front'}}
  ])assert.deepEqual(fit.parse(args),args)
  for(const args of [
    {target:'body'},{target:'body',side:{file:'side.jpg'}},
    {target:'body',front:{file:'../me.jpg'}},{target:'body',front:{file:'/Users/me/me.jpg'}},
    {target:'body',front:{file:'https://example.org/me.jpg'}},{target:'body',front:{file:'me.gif'}},
    {target:'body',front:{file:'me.jpg',data:'AAAA'}},{target:'body',front:{board:'Elsewhere'}},
    {target:'body',scope:'eyes',front:{file:'me.jpg'}},{target:'face',scope:'both',front:{file:'me.jpg'}},
    {target:'face',front:{file:'me.jpg'},side:{file:'side.jpg'}},
    {target:'face',front:{file:'me.jpg'},left:{file:'l.jpg'},right:{file:'r.jpg'}}
  ])assert.equal(fit.safeParse(args).success,false,JSON.stringify(args))
  const portrait=commands.humanoit_fit_portrait.inputSchema
  assert.equal(portrait.safeParse({stage:'brows',image:{file:'me.jpg'}}).success,true)
  assert.equal(portrait.safeParse({stage:'shape',image:{file:'me.jpg'}}).success,false)
  const likeness=commands.humanoit_likeness.inputSchema
  assert.equal(likeness.safeParse({target:'body',angle:'back',image:{board:'Back'}}).success,true)
  assert.equal(likeness.safeParse({target:'face',angle:'back',image:{file:'me.jpg'}}).success,false)
  const match=commands.humanoit_match_photo.inputSchema
  assert.equal(match.safeParse({face:{file:'me.jpg'},body:{front:{file:'full.jpg'}},steps:['body','face','lips']}).success,true)
  for(const args of [{},{profile:{side:'left',image:{file:'l.jpg'}}},{body:{side:{file:'s.jpg'}}},
    {face:{file:'me.jpg'},steps:['eyes','eyes']},{face:{file:'me.jpg'},steps:['hair']}])
    assert.equal(match.safeParse(args).success,false,JSON.stringify(args))
})

test('image files are recognized by name and signature only',()=>{
  for(const name of ['a.png','b.JPG','c.jpeg','d.webp'])assert.equal(validImage(name),true)
  for(const name of ['a.gif','.hidden.png','dir/a.png','a.png ','con.png'])assert.equal(validImage(name),false)
  assert.equal(imageType(new Uint8Array([137,80,78,71,13,10])),'image/png')
  assert.equal(imageType(new Uint8Array([255,216,255,224,0])),'image/jpeg')
  assert.equal(imageType(new Uint8Array([82,73,70,70,0,0,0,0,87,69,66,80,0])),'image/webp')
  assert.equal(imageType(new Uint8Array([60,115,118,103,62])),null)
})

test('likeness needs viewport capture and file images need project files',async t=>{
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  assert.equal(usesFiles({front:{board:'Front'},side:{file:'x.jpg'}}),true)
  assert.equal(usesFiles({front:{board:'Front'}}),false)
  assert.equal(permission('humanoit_likeness',{image:{board:'Front'}}),'capture')
  assert.equal(permission('humanoit_match_photo',{face:{file:'me.jpg'}}),'files')
  assert.equal(permission('humanoit_fit_portrait',{stage:'eyes',image:{board:'Face front'}}),'control')
  const ctx={s:{engine:'epic',look:{},attachments:{}},tab:'Body'}
  const call=(name,args,options={},access='control')=>runEditorCommand(ctx,access,name,args,options)
  const image={file:'me.jpg'}
  assert.throws(()=>call('humanoit_fit_references',{target:'face',front:image},{files:true},'inspect'),/Inspect only/)
  assert.throws(()=>call('humanoit_fit_references',{target:'face',front:image}),/allow project files/)
  assert.throws(()=>call('humanoit_match_photo',{face:image},{capture:true}),/allow project files/)
  assert.throws(()=>call('humanoit_likeness',{target:'face',image},{files:true}),/allow viewport captures/)
  await assert.rejects(call('humanoit_likeness',{target:'face',image},{capture:true}),/allow project files/)
  await assert.rejects(call('humanoit_fit_portrait',{stage:'eyes',image:{board:'Face front'}}),/Add a face front reference/)
  ctx.s.engine='momentum'
  await assert.rejects(call('humanoit_fit_portrait',{stage:'eyes',image:{board:'Face front'}}),/MetaHuman/)
})

function face(seed=1){
  let state=seed
  const random=()=>(state=(state*16807)%2147483647)/2147483647
  const points=Array.from({length:478},()=>({x:(random()-.5)*.3,y:(random()-.5)*.4,confidence:1}))
  // Give the ratio anchors plausible positions.
  Object.assign(points,{33:{x:-.08,y:.05,confidence:1},263:{x:.08,y:.05,confidence:1},133:{x:-.03,y:.05,confidence:1},
    362:{x:.03,y:.05,confidence:1},234:{x:-.14,y:.02,confidence:1},454:{x:.14,y:.02,confidence:1},
    10:{x:0,y:.2,confidence:1},152:{x:0,y:-.2,confidence:1}})
  return points
}
const moved=(points,t)=>points.map(p=>({...transform(t,p),confidence:p.confidence}))

test('similarity alignment recovers scale, rotation and translation',()=>{
  const src=face(),angle=.3,scale=2.5
  const t={c:scale*Math.cos(angle),s:scale*Math.sin(angle),tx:.4,ty:-.2}
  const fit=similarity(src,moved(src,t))
  for(const key of ['c','s','tx','ty'])assert.ok(Math.abs(fit[key]-t[key])<1e-9,key)
  assert.ok(Math.abs(fit.scale-scale)<1e-9)
  assert.throws(()=>similarity([{x:0,y:0}],[{x:1,y:1}]),/matching/)
})

test('face likeness ignores framing and points at the region that differs',()=>{
  const reference=face(),model=moved(reference,{c:1.8*Math.cos(-.2),s:1.8*Math.sin(-.2),tx:.1,ty:.05})
  const same=faceLikeness(reference,model)
  assert.equal(same.score,100)
  assert.ok(same.meanErrorPercent<1e-6)
  assert.deepEqual(same.next,[])
  for(const r of same.ratios)assert.ok(Math.abs(r.differencePercent)<1e-6,r.id)
  const wide=model.map(p=>({...p}))
  for(const i of faceRegions.mouth.ids)wide[i]={...wide[i],x:wide[i].x*1.6}
  const changed=faceLikeness(reference,wide)
  assert.equal(changed.worst,'mouth')
  assert.ok(changed.score<same.score)
  assert.equal(changed.next[0].region,'mouth')
  assert.match(changed.next[0].tool,/scope mouth/)
  assert.ok(changed.ratios.find(r=>r.id==='mouthWidth').differencePercent>20)
  assert.throws(()=>faceLikeness(reference.slice(0,10),model),/detected face/)
})

function pose(widen=1){
  const points=Array.from({length:33},()=>({x:0,y:0,confidence:1}))
  const set=(i,x,y)=>{points[i]={x,y,confidence:1}}
  set(0,0,.4);set(11,-.1*widen,.3);set(12,.1*widen,.3);set(13,-.14,.12);set(14,.14,.12);set(15,-.15,-.03);set(16,.15,-.03)
  set(23,-.06,0);set(24,.06,0);set(25,-.06,-.22);set(26,.06,-.22);set(27,-.06,-.43);set(28,.06,-.43)
  return points
}

test('body likeness compares proportions independently of scale',()=>{
  const reference=pose(),model=moved(reference,{c:.7,s:0,tx:.2,ty:.1})
  const same=bodyLikeness(reference,model,1)
  assert.equal(same.score,100)
  assert.equal(same.silhouetteIoU,1)
  const broad=bodyLikeness(reference,pose(1.25))
  assert.equal(broad.worst,'shoulders')
  assert.ok(broad.score<90)
  assert.equal(broad.next[0].region,'body')
  const hidden=pose()
  hidden[27].confidence=hidden[28].confidence=.1
  assert.throws(()=>bodyLikeness(reference,hidden),/ankles/)
})

test('silhouette overlap normalizes height and centre',()=>{
  const box=(cx,top,height,width)=>(x,y)=>y<=top&&y>=top-height&&Math.abs(x-cx)<=width/2
  const a=box(0,.4,.8,.2),b=box(.3,.2,.4,.1),c=box(0,.4,.8,.4)
  const fa=maskFrame(a,1),fb=maskFrame(b,1.5),fc=maskFrame(c,1)
  assert.ok(Math.abs(fa.height-.8)<.02&&Math.abs(fb.cx-.3)<.02)
  assert.ok(silhouetteIoU(a,fa,b,fb)>.9)
  const wider=silhouetteIoU(a,fa,c,fc)
  assert.ok(wider>.4&&wider<.6)
  assert.equal(maskFrame(()=>false,1),null)
  assert.equal(likenessScore(0),100)
  assert.ok(likenessScore(5)>likenessScore(10))
})

// Exercise the real orchestration with the fitting and rendering boundaries
// replaced by deterministic local results.
const mocks={
  'photo-fit':`export async function fitPhotoViews({ctx,views,face}){
    ctx.calls.push((face?'face:':'body:')+views.map(v=>v.angle+(v.flip?'~':'')).join('+'))
    if(face&&ctx.failFace)throw Error(ctx.failFace)
    return {applied:true,message:(face?'Face':'Body')+' fitted',results:[{mode:face?'face':'body',changed:2}]}
  }`,
  'portrait-fit':`export async function fitPortraitImage({ctx,stage}){
    ctx.calls.push(stage)
    if(stage==='skin')throw Error('Enable material inheritance to fit the portrait surface.')
    return {applied:stage!=='brows',message:stage+' done'}
  }`,
  'project-catalog':`export const projectStore={id:'folder',async readImage(file){
    if(file==='missing.jpg')throw Error('nope')
    return new Uint8Array([255,216,255,224,1,2,3])
  }}`,
  storage:`export async function getAsset(id){return new Uint8Array([137,80,78,71,13,10,26,10])}`,
  packages:'export async function packageStatus(){return {installed:["face","pose"]}}',
  detect:'export const detect=async()=>({error:"No clear face"}),detectHead=detect',
  controls:'export function captureViews(){}',
  photo:'export const photo=()=>null'
}
const bundle=await build({
  entryPoints:['src/automation/reference.js'],bundle:true,write:false,format:'esm',platform:'node',
  plugins:[{name:'synthetic-reference',setup(builder){
    builder.onLoad({filter:/\/(wizard|app|auto-align|platform|automation)\/[^/]+\.js$/},({path})=>{
      const name=path.split('/').pop().slice(0,-3)
      if(Object.hasOwn(mocks,name)&&!(name==='controls'&&!path.includes('/automation/')))return {contents:mocks[name]}
    })
  }}]
})
const {run}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

function context(t){
  const urls=[]
  const original={create:URL.createObjectURL,revoke:URL.revokeObjectURL}
  URL.createObjectURL=()=>{const url='blob:'+urls.length;urls.push(url);return url}
  URL.revokeObjectURL=url=>urls.splice(urls.indexOf(url),1)
  t.after(()=>{URL.createObjectURL=original.create;URL.revokeObjectURL=original.revoke})
  const ctx={s:{engine:'epic',attachments:{faceReferenceFront:{id:'abc',flip:true}}},calls:[]}
  const progress=[]
  const options={signal:new AbortController().signal,progress:text=>progress.push(text),guard(){},files:true,capture:false}
  return {ctx,options,urls,progress}
}

test('match photo runs each step once, continues past declined stages and releases images',async t=>{
  const {ctx,options,urls}=context(t)
  const result=await run(ctx,'humanoit_match_photo',{
    face:{board:'Face front'},profile:{side:'left',image:{file:'left.jpg'}},
    body:{front:{file:'full.jpg'},back:{file:'back.jpg',flip:true}}
  },options)
  assert.deepEqual(ctx.calls,['body:Front+Back~','face:Front~+Left','eyes','brows','skin'])
  assert.deepEqual(result.steps.map(s=>[s.step,s.status]),[['body','applied'],['face','applied'],['eyes','applied'],['brows','unchanged'],['skin','skipped']])
  assert.match(result.notes[0],/viewport captures/)
  assert.equal(result.before,undefined)
  assert.deepEqual(urls,[])
  assert.equal(commands.humanoit_match_photo.outputSchema.safeParse(result).success,true)
})

test('match photo stops when the project changes and reports unreadable images',async t=>{
  const {ctx,options}=context(t)
  ctx.failFace='The character changed. Check the current project before fitting again.'
  const result=await run(ctx,'humanoit_match_photo',{face:{file:'me.jpg'},steps:['face','eyes']},options)
  assert.deepEqual(result.steps.map(s=>s.status),['failed'])
  assert.match(result.notes.at(-1),/Stopped/)
  await assert.rejects(run(ctx,'humanoit_fit_portrait',{stage:'eyes',image:{file:'missing.jpg'}},options),/Place a PNG/)
  await assert.rejects(run(ctx,'humanoit_fit_portrait',{stage:'eyes',image:{file:'me.jpg'}},{...options,files:false}),/allow project files/)
  const fitted=await run(ctx,'humanoit_fit_references',{target:'body',front:{file:'a.jpg'},side:{board:'Side'}},options).catch(e=>e)
  assert.match(fitted.message,/side reference/)
  const body=await run(ctx,'humanoit_fit_references',{target:'body',scope:'pose',front:{file:'a.jpg'}},options)
  assert.equal(commands.humanoit_fit_references.outputSchema.safeParse(body).success,true)
})
