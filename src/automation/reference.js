import {CommandError} from './errors.js'
import {commands,usesFiles,matchSteps} from './reference-protocol.js'
import {faceLikeness,bodyLikeness,maskFrame,silhouetteIoU} from './likeness-metrics.js'
import {imageType} from '../platform/project-file.js'
import {slot} from '../app/reference-data.js'

const boardKeys={Front:['Front',false],Side:['Side',false],Back:['Back',false],
  'Face front':['Front',true],'Face left':['Left',true],'Face right':['Right',true]}
// Only short, deliberate messages may cross the bridge.
const fail=e=>e instanceof CommandError||e?.name==='AbortError'?e:new CommandError(String(e?.message||'Could not complete this step.').slice(0,180))

export function images(ctx,files,signal){
  const urls=[]
  async function open(source){
    signal.throwIfAborted()
    let bytes,flip=source.flip
    if(source.file){
      if(!files)throw new CommandError('Ask the user to allow project files in MCP settings.')
      const {projectStore}=await import('../app/project-catalog.js')
      if(!projectStore||projectStore.connected===false||!projectStore.readImage)
        throw new CommandError('Choose and authorize a Projects folder in Open or Save As.')
      bytes=await projectStore.readImage(source.file,projectStore.id).catch(()=>{
        throw new CommandError('Place a PNG, JPEG or WebP image under 32 MB in the Projects folder: '+source.file.slice(0,60))
      })
    }else{
      const [angle,face]=boardKeys[source.board]
      const item=ctx.s.attachments?.[slot(angle,face)]
      if(!item?.id)throw new CommandError('Add a '+source.board.toLowerCase()+' reference to the board first.')
      const {getAsset}=await import('../app/storage.js')
      bytes=new Uint8Array(await getAsset(item.id).catch(()=>{throw new CommandError('The '+source.board.toLowerCase()+' reference is unavailable.')}))
      flip??=!!item.flip
    }
    signal.throwIfAborted()
    const type=imageType(bytes)
    if(!type)throw new CommandError('Choose a PNG, JPEG or WebP reference.')
    const url=URL.createObjectURL(new Blob([bytes],{type}))
    urls.push(url)
    return {url,flip:!!flip}
  }
  return {open,close(){for(const url of urls.splice(0))URL.revokeObjectURL(url)}}
}

async function decode(url){
  const image=new Image()
  image.src=url
  await image.decode().catch(()=>{throw new CommandError('Cannot read the reference image.')})
  if(image.naturalWidth*image.naturalHeight>48e6)throw new CommandError('Choose a reference up to 48 megapixels.')
  return image
}

async function requirePackages(signal,body){
  const {packageStatus}=await import('../platform/packages.js')
  const status=await packageStatus(signal).catch(()=>null)
  if(!status?.installed?.includes('face')||body&&!status.installed.includes('pose'))
    throw new CommandError('Install '+(body?'Body and Face landmarks':'Face landmarks')+' in Settings → Integrations → Packages.')
}

// Render the actual character with the capture tool's framing. Face renders
// hide both hair renderers so the outline matches a bald measurement.
async function render(ctx,target,angle,guard){
  const {captureViews}=await import('./controls.js')
  const {photo}=await import('../app/photo.js')
  const {stage}=ctx
  if(!stage?.model)throw new CommandError('Wait for the character to finish loading.')
  const face=target==='face'
  const hidden=face?[stage.figure.portrait?.hair,stage.figure.studio?.root].filter(group=>group?.visible):[]
  let canvas
  try{
    for(const group of hidden)group.visible=false
    if(hidden.length)stage.renderer.shadowMap.needsUpdate=true
    guard()
    captureViews(ctx,{width:1024,height:1152,angle,focus:face?'head':'full',side:'both'},()=>{canvas=photo(ctx)})
  }finally{
    if(hidden.length){
      for(const group of hidden)group.visible=true
      stage.renderer.shadowMap.needsUpdate=true
      stage.render()
    }
  }
  if(!canvas)throw new CommandError('Viewport capture failed.')
  return canvas
}

const orange='#ff8a1f',cyan='#27d3e6'
function panel(g,image,x,height){
  const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height
  const width=Math.round(height*w/h)
  g.drawImage(image,x,0,width,height)
  return {x,width,height,ratio:w/h}
}
function dots(g,points,box,color,radius=2,flip=false){
  g.fillStyle=color
  for(const p of points){
    if(!p||(p.confidence??1)<.3)continue
    const px=box.x+((flip?-p.x:p.x)/box.ratio+.5)*box.width,py=(.5-p.y)*box.height
    g.beginPath();g.arc(px,py,radius,0,Math.PI*2);g.fill()
  }
}
function sheet(reference,render,draw){
  const height=768
  const canvas=document.createElement('canvas')
  const rw=Math.round(height*(reference.naturalWidth||reference.width)/(reference.naturalHeight||reference.height))
  const mw=Math.round(height*render.width/render.height)
  canvas.width=rw+mw+8;canvas.height=height
  const g=canvas.getContext('2d')
  g.fillStyle='#202124';g.fillRect(0,0,canvas.width,height)
  const left=panel(g,reference,0,height),right=panel(g,render,rw+8,height)
  draw(g,left,right)
  return {mimeType:'image/png',data:canvas.toDataURL('image/png').split(',')[1]}
}

export async function measureLikeness(ctx,{target,angle='front',overlay=true},source,{signal,guard,progress}){
  if(ctx.s.engine!=='epic')throw new CommandError('Likeness requires the MetaHuman model.')
  if(ctx.dom?.references?.active)throw new CommandError('Exit the reference board before measuring likeness.')
  if(ctx.motion?.active)throw new CommandError('Stop motion playback before measuring likeness.')
  const body=target==='body'
  await requirePackages(signal,body)
  const {detect,detectHead}=await import('../app/auto-align/detect.js')
  const reference=await decode(source.url)
  progress('Detecting reference landmarks…')
  const ref=body?await detect(reference,false,source.flip):await detectHead(reference,source.flip)
  if(!ref?.points)throw new CommandError('Reference: '+(ref?.error||'no landmarks')+'. Use a clear, single-person photo.')
  guard()
  progress('Rendering the character…')
  const image=await render(ctx,target,angle,guard)
  const model=await detect(image,!body,false)
  if(!model?.points)throw new CommandError('No landmarks found on the render. Frame a lit, unobstructed character and retry.')
  guard()
  let report
  try{
    if(body){
      const iou=ref.inside&&model.inside?silhouetteIoU(ref.inside,maskFrame(ref.inside,ref.ratio),model.inside,maskFrame(model.inside,model.ratio)):null
      report=bodyLikeness(ref.points,model.points,iou??undefined)
    }else report=faceLikeness(ref.points,model.points)
  }catch(e){throw fail(e)}
  const {mapped,...result}=report
  if(overlay)result.image=sheet(reference,image,(g,left,right)=>{
    dots(g,ref.points,left,orange,body?4:1.6,source.flip)
    if(mapped)dots(g,mapped,right,orange,1.6)
    dots(g,model.points,right,cyan,body?4:1.6)
  })
  return result
}

async function fitReferences(ctx,args,opened,options){
  const {fitPhotoViews}=await import('../wizard/photo-fit.js')
  const face=args.target==='face'
  const names=face?[['front','Front'],['left','Left'],['right','Right']]:[['front','Front'],['side','Side'],['back','Back']]
  const views=[]
  for(const [key,angle] of names)if(args[key])views.push({angle,...await opened.open(args[key])})
  options.guard()
  try{
    return await fitPhotoViews({ctx,views,face,scope:args.scope??(face?'face':'both'),signal:options.signal,onProgress:options.progress})
  }catch(e){throw fail(e)}
}

async function fitPortrait(ctx,stage,source,{signal,progress}){
  const {fitPortraitImage}=await import('../wizard/portrait-fit.js')
  try{return await fitPortraitImage({ctx,url:source.url,stage,signal,onProgress:progress})}
  catch(e){throw fail(e)}
}

const short=r=>r&&({kind:r.kind,score:r.score,meanErrorPercent:r.meanErrorPercent,worst:r.worst})
async function matchPhoto(ctx,args,opened,options){
  const {signal,progress,capture}=options
  const face=args.face&&await opened.open(args.face)
  const profile=args.profile&&{angle:args.profile.side==='left'?'Left':'Right',...await opened.open(args.profile.image)}
  const bodyViews=[]
  for(const [key,angle] of [['front','Front'],['side','Side'],['back','Back']])
    if(args.body?.[key])bodyViews.push({angle,...await opened.open(args.body[key])})
  const steps=args.steps??matchSteps.filter(step=>step==='body'?bodyViews.length:face&&step!=='lips')
  const notes=[],rows=[]
  const target=face?'face':'body',reference=face??bodyViews[0]
  async function score(final){
    if(!capture){
      if(!final)notes.push('Allow viewport captures to score likeness before and after.')
      return
    }
    try{return await measureLikeness(ctx,{target,overlay:final},reference,{...options,progress:text=>progress((final?'After · ':'Before · ')+text)})}
    catch(e){
      if(e?.name==='AbortError')throw e
      notes.push((final?'After':'Before')+' score unavailable · '+String(e.message).slice(0,200))
    }
  }
  const before=await score(false)
  const {fitPhotoViews}=await import('../wizard/photo-fit.js')
  const {fitPortraitImage}=await import('../wizard/portrait-fit.js')
  for(const step of steps){
    signal.throwIfAborted()
    const need=step==='body'?bodyViews.length:face
    if(!need){rows.push({step,status:'skipped',message:step==='body'?'No body photos supplied.':'No front portrait supplied.'});continue}
    progress('Step '+(rows.length+1)+'/'+steps.length+' · '+step)
    try{
      const result=step==='body'?await fitPhotoViews({ctx,views:bodyViews,face:false,scope:'both',signal,onProgress:progress}):
        step==='face'?await fitPhotoViews({ctx,views:[{angle:'Front',...face},...(profile?[profile]:[])],face:true,scope:'face',signal,onProgress:progress}):
          await fitPortraitImage({ctx,url:face.url,stage:step,signal,onProgress:progress})
      rows.push({step,status:result.applied?'applied':'unchanged',message:result.message.slice(0,500)})
    }catch(e){
      if(e?.name==='AbortError')throw e
      const text=String(e?.message||'Step failed.').slice(0,500)
      rows.push({step,status:/inheritance|Install|Packages/.test(text)?'skipped':'failed',message:text})
      // Never continue on top of a project that changed underneath the pass.
      if(/changed/.test(text)){notes.push('Stopped because the project changed. Inspect it before continuing.');break}
    }
  }
  const after=await score(true)
  return {steps:rows,...(before&&{before:short(before)}),...(after&&{after:short(after)}),notes,...(after?.image&&{image:after.image})}
}

export async function run(ctx,name,args,{signal,progress,guard,files,capture}){
  if(ctx.s.engine!=='epic')throw new CommandError('Reference fitting requires the MetaHuman model.')
  if(usesFiles(args)&&!files)throw new CommandError('Ask the user to allow project files in MCP settings.')
  const opened=images(ctx,files,signal)
  const options={signal,progress,guard,capture}
  try{
    switch(name){
      case 'humanoit_fit_references':return await fitReferences(ctx,args,opened,options)
      case 'humanoit_fit_portrait':{
        const result=await fitPortrait(ctx,args.stage,await opened.open(args.image),options)
        return {stage:args.stage,...result}
      }
      case 'humanoit_likeness':return await measureLikeness(ctx,args,await opened.open(args.image),options)
      case 'humanoit_match_photo':return await matchPhoto(ctx,args,opened,options)
      default:throw new CommandError('Unknown reference operation.')
    }
  }finally{opened.close()}
}
export {commands}
