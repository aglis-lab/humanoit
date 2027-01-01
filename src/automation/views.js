import {CommandError} from './errors.js'
import {commands,matchStages} from './views-protocol.js'
import {images} from './reference.js'
import {usesFiles} from './reference-protocol.js'
import {faceLikeness,faceRegions} from './likeness-metrics.js'
import {extent} from '../hair-studio/views/register.js'
import {measureCurl} from '../hair-studio/views/coils.js'
import {findPart} from '../hair-studio/views/grow.js'
import {hex} from '../hair-studio/views/pigment.js'

const sets=new WeakMap()
const fail=e=>e instanceof CommandError||e?.name==='AbortError'?e:new CommandError(String(e?.message||'Could not complete this step.').slice(0,180))
const round=(v,n=1)=>v===null||v===undefined?null:Number(v.toFixed(n))
const pause=()=>new Promise(resolve=>setTimeout(resolve,0))

function read(ctx,id){
  const set=sets.get(ctx)?.get(id)
  if(!set)throw new CommandError('Load the reference views again. They last until the editor reloads.')
  return set
}
export function getViewSet(ctx,id){return sets.get(ctx)?.get(id)??null}
function ready(ctx){
  if(ctx.s.engine!=='epic'||!ctx.body?.head)throw new CommandError('Open an editable MetaHuman character.')
  if(ctx.dom?.references?.active)throw new CommandError('Exit the reference board first.')
  if(ctx.motion?.active||ctx.motion?.dynamic)throw new CommandError('Pause playback first.')
}
async function decode(url){
  const image=new Image()
  image.src=url
  await image.decode().catch(()=>{throw new CommandError('Cannot read the reference image.')})
  return image
}

async function load(ctx,args,{signal,progress,guard,files}){
  const {packageStatus}=await import('../platform/packages.js')
  const status=await packageStatus(signal).catch(()=>null)
  for(const [id,label] of [['face','Face landmarks'],['segment','Hair and skin masks']])if(!status?.installed?.includes(id))
    throw new CommandError('Install '+label+' in Settings → Integrations → Packages.')
  const {calibrateViews,readView,splitImage}=await import('../app/auto-align/reference-set.js')
  const opened=images(ctx,files,signal),sources=[]
  try{
    if(args.sheet){
      const {url,flip}=await opened.open(args.sheet.image),parts=await splitImage(await decode(url),args.sheet.order.length)
      for(const [i,angle] of args.sheet.order.entries())sources.push({angle,image:parts[i],flip})
    }else for(const angle of ['front','threeQuarter','left','right','back'])if(args[angle]){
      const {url,flip}=await opened.open(args[angle])
      sources.push({angle,image:await decode(url),flip})
    }
    for(const [key,angle] of [['faceFront','front'],['faceLeft','left'],['faceRight','right']])if(args[key]){
      const {url,flip}=await opened.open(args[key])
      sources.push({angle,key,image:await decode(url),flip})
    }
    const views=[],face=[]
    for(const [i,source] of sources.entries()){
      progress('Reading '+source.angle+' · '+(i+1)+'/'+sources.length)
      await pause();guard()
      ;(source.key?face:views).push(await readView(source.image,source.angle,{flip:source.flip}).catch(e=>{throw new CommandError((source.key??source.angle)+': '+String(e.message).slice(0,150))}))
    }
    guard()
    const set={views,face:face.length?face:null},placed=calibrateViews(ctx,set),id=crypto.randomUUID()
    const bare=set.face?calibrateViews(ctx,{views:face}).views:[]
    const all=sets.get(ctx)??new Map()
    all.set(id,set)
    // Rasters are large. Keep the two most recent subjects.
    while(all.size>2)all.delete(all.keys().next().value)
    sets.set(ctx,all)
    const front=placed.views.find(v=>v.angle==='front')
    return {set:id,part:round(findPart(front)?.x),...(placed.skipped.length&&{skipped:placed.skipped}),views:[...placed.views,...bare].map(v=>{
      const box=extent(v)??{top:0,bottom:0}
      return {angle:bare.includes(v)?'face'+v.angle[0].toUpperCase()+v.angle.slice(1):v.angle,yaw:Math.round(v.yaw),pixelsPerMm:round(v.scale,2),alignmentMm:round(v.errorMm),plainBackground:v.plain,
        hairLengthMm:Math.round((box.bottom-box.top)/v.scale),warnings:v.warnings}
    })}
  }catch(e){throw fail(e)}finally{opened.close()}
}

// Every score comes from an actual render through the reference camera.
export async function compareViews(ctx,set,{signal,progress,guard},{sheet=false,face=true}={}){
  ready(ctx)
  const [{calibrateViews},{drawAligned},metrics,{detect}]=await Promise.all([import('../app/auto-align/reference-set.js'),
    import('../app/auto-align/view-render.js'),import('../hair-studio/views/metrics.js'),import('../app/auto-align/detect.js')])
  const {views,curve}=calibrateViews(ctx,set),rows=[],tiles=[]
  // Judge the face on the uncovered pair when there is one.
  const bare=set.face?calibrateViews(ctx,{views:set.face}).views:[]
  const studio=ctx.stage.figure.studio,styled=!!studio?.root.visible,coiled=measureCurl(views)>.5
  // Mesh locks are built in the background after every change of the head.
  if(styled&&ctx.s.look.groom?.renderMode==='hybrid'&&studio.lockStatus?.phase!=='ready'){
    progress('Building hair locks')
    await studio.ensureLocks();signal.throwIfAborted();guard()
  }
  for(const view of views){
    signal.throwIfAborted()
    progress('Comparing '+view.angle)
    await pause();guard()
    const shot=drawAligned(ctx,view,{mask:true})
    const rgba=shot.image.getContext('2d').getImageData(0,0,shot.w,shot.h).data
    const hair=shot.outline?metrics.compareHair(view,{outline:shot.outline,rgba}):null
    let skin=null
    const row={angle:view.angle,hairScore:metrics.hairScore(hair,coiled),faceScore:null,skinDeltaE:null,
      hair:hair&&{overlap:hair.overlap,outlineMm:hair.outlineMm,flowDegrees:hair.flowDegrees,texture:hair.texture,tones:hair.tones}}
    const open=bare.find(v=>v.angle===view.angle)
    if(view.angle!=='back')skin=metrics.compareSkin(view,{rgba},hair?.mask)
    row.skinDeltaE=skin?.deltaE??null
    if(face&&view.angle==='front'&&(open??view).marks){
      const bald=styled||open?drawAligned(ctx,open??view,{hair:false}).image:shot.image
      const model=await detect(bald,true)
      if(model.points)try{
        const report=faceLikeness((open??view).marks.points,model.points)
        row.faceScore=report.score;row.faceRegions=report.regions.map(({id,errorPercent})=>({id,errorPercent}))
        row.proportions=report.ratios.map(({id,differencePercent})=>({id,differencePercent}))
      }catch{/* A partly covered face still has a hair score. */}
    }
    if(view.angle==='left'||view.angle==='right'){
      const profile=metrics.compareProfile(open??view,curve)
      if(profile){
        row.profileMm=profile.regions
        row.faceScore=Math.round(100*Math.exp(-profile.meanMm/9))
      }
    }
    rows.push(row)
    row.measured=hair;row.skin=skin
    if(sheet)tiles.push({view,image:shot.image})
  }
  const mean=list=>list.length?Math.round(list.reduce((a,b)=>a+b,0)/list.length):null
  const hair=mean(rows.flatMap(r=>r.hairScore??[])),faceMean=mean(rows.flatMap(r=>r.faceScore??[]))
  const overall=mean([hair,faceMean].filter(v=>v!==null))??0
  const report={overall,hair,face:faceMean,views:rows.map(({measured,skin,...row})=>row),next:advice(rows,styled,coiled)}
  Object.defineProperty(report,'measured',{value:rows.map(r=>({angle:r.angle,...r.measured})),enumerable:false})
  Object.defineProperty(report,'skin',{value:rows.flatMap(r=>r.skin?[{...r.skin,front:r.angle==='front'}]:[]),enumerable:false})
  if(sheet)report.image=draw(tiles)
  return report
}

function advice(rows,styled,coiled){
  const list=[]
  if(!styled)list.push([99,'No hairstyle is applied. Fit the face, then call humanoit_grow_hair.'])
  for(const r of rows){
    if(r.hair){
      if(r.hair.overlap<.8)list.push([(1-r.hair.overlap)*60,r.angle+': hair outline differs by '+r.hair.outlineMm+' mm. Run humanoit_grow_hair after the face fit, or humanoit_groom_hair length and volume.'])
      if(r.hair.flowDegrees>26&&!coiled)list.push([r.hair.flowDegrees*.5,r.angle+': strands run '+r.hair.flowDegrees+'° away from the photo. Check options.part, then comb with humanoit_groom_hair.'])
      if(r.hair.tones?.body>8)list.push([r.hair.tones.body,r.angle+': hair color is off by ΔE '+r.hair.tones.body+'. Run humanoit_match_views with stages ["color"].'])
      if(r.hair.texture<.6)list.push([12,r.angle+': hair looks too smooth. Raise options.clump or lower gloss.'])
      if(r.hair.texture>1.7)list.push([12,r.angle+': hair looks too wiry. Lower options.clump or options.loose.'])
    }
    for(const f of r.faceRegions??[])if(f.errorPercent>4)list.push([f.errorPercent*3,r.angle+': '+f.id+' is off by '+f.errorPercent+'% of eye distance. Run humanoit_fit_references target face or use humanoit_set_controls.'])
    for(const p of r.proportions??[])if(Math.abs(p.differencePercent)>6)list.push([Math.abs(p.differencePercent),r.angle+': '+p.id+' is '+Math.abs(p.differencePercent)+'% too '+(p.differencePercent>0?'large':'small')+'. Adjust it with humanoit_set_controls.'])
    for(const p of r.profileMm??[])if(p.meanMm>2.5)list.push([p.meanMm*4,r.angle+': '+p.id+' sits '+Math.abs(p.signedMm)+' mm too far '+(p.signedMm>0?'back':'forward')+'. Refit the face with this profile.'])
    if(r.skinDeltaE>9)list.push([r.skinDeltaE,r.angle+': skin differs by ΔE '+r.skinDeltaE+'. Run humanoit_fit_portrait stage skin.'])
  }
  return list.sort((a,b)=>b[0]-a[0]).slice(0,6).map(([,text])=>text)
}

// References on top, matching renders below, one column per view.
function draw(tiles){
  const height=620,gap=6,canvas=document.createElement('canvas'),widths=tiles.map(({view})=>Math.round(height*view.w/view.h))
  canvas.width=widths.reduce((a,b)=>a+b+gap,-gap);canvas.height=2*height+gap
  const g=canvas.getContext('2d')
  g.fillStyle='#202124';g.fillRect(0,0,canvas.width,canvas.height)
  let x=0
  for(const [i,{view,image}] of tiles.entries()){
    g.drawImage(view.image,x,0,widths[i],height)
    g.drawImage(image,x,height+gap,widths[i],height)
    x+=widths[i]+gap
  }
  return {mimeType:'image/png',data:canvas.toDataURL('image/png').split(',')[1]}
}

async function grow(ctx,set,options,{signal,progress,guard}){
  ready(ctx)
  const {preference}=await import('../app/preferences.js')
  if(preference('hideResearchHair'))throw new CommandError('Portrait hair is hidden in Settings → Export → Asset use.')
  const [{calibrateViews},{bodyMesh,fittedScalp,rootBinding},{referenceStyle},{encodeAsset},{setHairStyle},{saveAsset}]=await Promise.all([import('../app/auto-align/reference-set.js'),import('../app/auto-align/view-render.js'),
    import('../hair-studio/views/style.js'),import('../hair-studio/import.js'),import('../hair-studio/library.js'),import('../app/storage.js')])
  const {views}=calibrateViews(ctx,set),studio=ctx.stage.figure.studio
  if(!studio)throw new CommandError('Open a MetaHuman character before growing hair.')
  progress('Growing hair from '+views.length+' views')
  await pause();guard()
  let style
  try{style=referenceStyle(views,fittedScalp(ctx),{...options,mesh:bodyMesh(ctx),bind:rootBinding(ctx)})}catch(e){throw fail(e)}
  signal.throwIfAborted()
  const item=await saveAsset(encodeAsset(style.data),style.name)
  guard()
  const next=ctx.snapshot(),headwear=ctx.s.look.head
  setHairStyle(next,{groom:style.groom,color:style.color,item,name:style.name})
  next.look.head=headwear
  if(!await ctx.task('Fitting hair…',()=>ctx.replace(next,{fit:false,keep:true,id:ctx.saveId})))
    throw new CommandError('The editor could not apply the hairstyle.')
  return {applied:true,part:style.report.part,color:style.color,highlight:style.report.tones.light,rootColor:style.groom.rootColor,
    message:'Grew '+style.data.links.length+' fibers from '+views.map(v=>v.angle).join(', ')+'. Compare the views next.'}
}

// The studio lights and fiber shading change a dye before it reaches the eye.
// Solve for the pigment whose render has the photographed color.
async function matchColor(ctx,set,options){
  const {parseHex}=await import('../hair-studio/views/pigment.js')
  const {look}=ctx.s
  if(look.hair!=='studio'||!look.groom||look.groom.pending)return {changed:false,message:'No finished hairstyle to color.'}
  const measure=async()=>{
    const report=await compareViews(ctx,set,options,{face:false}),list=report.measured.filter(m=>m.reference&&m.model)
    if(!list.length)return null
    const average=(side,key)=>[0,1,2].map(c=>list.reduce((s,m)=>s+m[side][key][c],0)/list.length)
    const error=list.reduce((s,m)=>s+(m.tones.shadow+2*m.tones.body+m.tones.light)/4,0)/list.length
    return {error,average}
  }
  let best=await measure()
  if(!best)return {changed:false,message:'Hair is hidden or too small to compare.'}
  const start=best.error,level=c=>.2126*c[0]+.7152*c[1]+.0722*c[2]
  // How far the bright locks stand out, in stops.
  const span=(m,side)=>Math.log((level(m.average(side,'light'))+.002)/(level(m.average(side,'shadow'))+.002))
  let applied=0,rate=1
  for(let pass=0;pass<8;pass++){
    options.progress('Matching hair color · pass '+(pass+1))
    const {average}=best,now=ctx.s.look,groom=structuredClone(now.groom)
    const correct=(color,key)=>{
      const target=average('reference',key),shown=average('model',key)
      const rgb=parseHex(color).map((v,c)=>Math.max(.0015,Math.min(.92,v*Math.max(.45,Math.min(1.85,(target[c]+.002)/(shown[c]+.002)))**(.75*rate))))
      // Guard against self-shadow compensation driving medium/dark brown hair into neon orange.
      const y=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]
      const maxRatio=y<.32?2.45:3.2
      if(rgb[0]>Math.max(rgb[1],.012)*maxRatio){
        const lift=Math.min(rgb[0]/maxRatio,rgb[1]*1.35)
        rgb[1]=Math.max(rgb[1],lift)
        rgb[0]=Math.min(rgb[0],rgb[1]*maxRatio)
      }
      return hex(rgb)
    }
    const color=correct(now.hairColor,'body')
    groom.rootColor=correct(groom.rootColor??now.hairColor,'shadow')
    groom.streaks=Math.round(Math.max(55,Math.min(165,(groom.streaks??100)*Math.max(.65,Math.min(1.45,span(best,'reference')/Math.max(.1,span(best,'model'))))**rate)))
    const before={color:now.hairColor,groom:now.groom}
    options.guard()
    ctx.edit(s=>{s.look.hairColor=color;s.look.groom=groom},'commit',{panel:true})
    const next=await measure()
    if(!next||next.error>best.error-.1){
      ctx.edit(s=>{s.look.hairColor=before.color;s.look.groom=before.groom},'commit',{panel:true})
      // Overshot. Try a smaller correction from the same place.
      rate*=.5
      if(rate<.2)break
      continue
    }
    best=next;applied++
  }
  return {changed:applied>0,message:'Hair color ΔE '+start.toFixed(1)+' → '+best.error.toFixed(1)+', streaks '+(ctx.s.look.groom.streaks??100)+'%.'}
}

// The light and tissue fits only correct a skin that is already close. Starting
// a dark complexion from pale skin makes the light fit turn the lamp away.
async function matchTone(ctx,set,options){
  const {parseHex}=await import('../hair-studio/views/pigment.js')
  const measure=async()=>{
    const {skin}=await compareViews(ctx,set,options,{face:false})
    if(!skin.length)return null
    // The photos are lit differently. The front one is what people compare.
    const weight=v=>v.front?2.5:1,all=skin.reduce((s,v)=>s+weight(v),0)
    const mean=side=>[0,1,2].map(c=>skin.reduce((s,v)=>s+weight(v)*v[side][c],0)/all)
    return {error:skin.reduce((s,v)=>s+weight(v)*v.deltaE,0)/all,goal:mean('reference'),shown:mean('model')}
  }
  let best=await measure()
  if(!best)return 'Too little skin to compare.'
  const start=best.error
  for(let pass=0,rate=1;pass<8&&rate>.2;pass++){
    options.progress('Matching skin tone · pass '+(pass+1))
    const before=ctx.s.look.skin
    const skin=hex(parseHex(before).map((v,c)=>Math.max(.002,Math.min(.78,v*Math.max(.3,Math.min(3,(best.goal[c]+.002)/(best.shown[c]+.002)))**(.8*rate)))))
    options.guard()
    ctx.edit(s=>{s.look.skinSource='studio';s.look.skin=skin},'commit',{panel:true})
    const next=await measure()
    if(next&&next.error<best.error-.1){best=next;continue}
    ctx.edit(s=>{s.look.skin=before},'commit',{panel:true})
    rate*=.5
  }
  return 'Skin tone ΔE '+start.toFixed(1)+' → '+best.error.toFixed(1)+'.'
}

const plain=({image,...report})=>report
const skinScore=r=>{
  const list=r.views.flatMap(v=>v.skinDeltaE??[])
  return list.length?Math.round(100*Math.exp(-list.reduce((a,b)=>a+b,0)/list.length/18)):null
}
async function faceMarks(ctx,faces,{progress,guard}){
  const [{calibrateViews,denseMarks},{drawAligned},{detect}]=await Promise.all([import('../app/auto-align/reference-set.js'),
    import('../app/auto-align/view-render.js'),import('../app/auto-align/detect.js')])
  progress('Measuring the face')
  await pause();guard()
  const front=calibrateViews(ctx,{views:faces}).views.find(v=>v.angle==='front')
  const {image}=drawAligned(ctx,front,{hair:false}),marks=await detect(image,true)
  const ids=Object.entries(faceRegions).flatMap(([region,list])=>list.ids.map(id=>[id,region==='jaw'?.5:.4]))
  return marks.points?denseMarks(ctx,front,marks,ids):[]
}
const pixels=c=>c.getContext('2d').getImageData(0,0,c.width,c.height)
// A bare render through the front camera, with its landmarks.
async function faceProbe(ctx,faces,{progress,guard},label){
  const [{calibrateViews},{drawAligned},{detect}]=await Promise.all([import('../app/auto-align/reference-set.js'),
    import('../app/auto-align/view-render.js'),import('../app/auto-align/detect.js')])
  return async()=>{
    progress(label)
    await pause();guard()
    const {image}=drawAligned(ctx,calibrateViews(ctx,{views:faces}).views.find(v=>v.angle==='front'),{hair:false}),marks=await detect(image,true)
    return marks.points?{image,marks}:null
  }
}
async function eyeDetail(ctx,set,options){
  const {fitEyeDetail,measureEyes}=await import('../app/appearance/eye-detail.js')
  const faces=set.face??set.views,measured=list=>{const v=list?.find(v=>v.angle==='front');return v?.marks?measureEyes(v.marks,pixels(v.image)):null}
  // Lashes need the uncovered photo. Iris color comes from the main front
  // view, like the skin.
  const open=measured(faces),main=measured(set.views)
  if(!open)return 'Eyes are too small in the front view.'
  const probe=await faceProbe(ctx,faces,options,'Matching irises and lashes')
  return (await fitEyeDetail(ctx,{...open,iris:main?.iris??open.iris},async()=>{
    const shot=await probe()
    return shot&&measureEyes(shot.marks,pixels(shot.image))
  },options.guard)).message
}
async function skinDetail(ctx,set,options){
  const [{fitSkinDetail,measureSkinDetail,openSpots},{calibrateViews}]=await Promise.all([import('../app/appearance/skin-detail.js'),import('../app/auto-align/reference-set.js')])
  // Texture belongs to the photo the skin color comes from.
  const front=calibrateViews(ctx,set).views.find(v=>v.angle==='front'),spots=front.marks?openSpots(front):[]
  const goal=spots.length&&measureSkinDetail(front.marks,pixels(front.image),front.scale,spots)
  if(!goal)return 'Too little open skin in the front view.'
  const probe=await faceProbe(ctx,set.views,options,'Matching skin texture')
  return (await fitSkinDetail(ctx,goal,async()=>{
    const shot=await probe()
    return shot&&measureSkinDetail(shot.marks,pixels(shot.image),front.scale,spots)
  },options.guard)).message
}
async function photoTone(ctx,set,options){
  const [{fitPhotoTone},{calibrateViews},{headPoints}]=await Promise.all([import('../app/appearance/photo-tone.js'),
    import('../app/auto-align/reference-set.js'),import('../app/auto-align/view-render.js')])
  const faces=set.face??set.views,front=calibrateViews(ctx,{views:faces}).views.find(v=>v.angle==='front')
  if(!front?.marks)return 'No face in the front view.'
  const probe=await faceProbe(ctx,faces,options,'Projecting the photo onto the skin')
  return (await fitPhotoTone(ctx,front,headPoints(ctx),async()=>{
    const shot=await probe()
    return shot&&{marks:shot.marks,pixels:pixels(shot.image)}
  },options.guard)).message
}
async function proportions(ctx,set,options){
  const {refineProportions}=await import('../app/auto-align/proportions.js')
  const faces=set.face??set.views,goal=faces.find(v=>v.angle==='front')?.marks
  if(!goal)return 'No face in the front view.'
  const probe=await faceProbe(ctx,faces,options,'Refining proportions')
  const [{calibrateViews},{compareProfile}]=await Promise.all([import('../app/auto-align/reference-set.js'),import('../hair-studio/views/metrics.js')])
  // Depth only shows from the side. Without this a front ratio could be bought
  // with a flat brow.
  const names={brow:'browDepth',nose:'noseDepth',lips:'lipDepth',chin:'chinDepth'}
  function depths(){
    const {views,curve}=calibrateViews(ctx,{views:faces}),side=views.find(v=>Math.abs(v.toward[0])>.96),profile=side&&compareProfile(side,curve)
    return profile?profile.regions.map(r=>({id:names[r.id],differencePercent:Number((-2*r.signedMm).toFixed(1))})):[]
  }
  return (await refineProportions(ctx,async()=>{
    const shot=await probe()
    if(!shot)return null
    const report=faceLikeness(goal.points,shot.marks.points)
    return {ratios:[...report.ratios,...depths()],meanError:report.meanErrorPercent}
  },options.guard)).message
}
async function skull(ctx,set,{progress,guard}){
  const [{calibrateViews},{fitSkull}]=await Promise.all([import('../app/auto-align/reference-set.js'),import('../app/auto-align/skull.js')])
  progress('Measuring the skull')
  await pause();guard()
  return fitSkull(ctx,()=>calibrateViews(ctx,set).views,guard).message
}
async function match(ctx,args,set,options){
  const {signal,progress,guard}=options,stages=args.stages??matchStages,rows=[]
  const {fitPhotoViews}=await import('../wizard/photo-fit.js')
  const {fitPortraitImage}=await import('../wizard/portrait-fit.js')
  const before=await compareViews(ctx,set,options)
  let current=before
  const history=ctx.undo.slice(),origin=ctx.checkpoint()
  // Another project may have been opened while a stage was running.
  const owned=()=>ctx.origin===origin.origin&&!ctx.loading&&!ctx.pending
  async function restore(state){
    if(!await ctx.task('Restoring…',()=>ctx.replace(state,{fit:false,keep:true,id:ctx.saveId})))
      throw new CommandError('Could not restore the character after a failed step. Undo once.')
  }
  // Reuse the exact pixels that were segmented and measured.
  const urls=new Map(),{shave}=await import('../app/appearance/skin-detail.js')
  const faces=set.face??set.views
  // Shape comes from the uncovered face. Color comes from the main front view,
  // because a second photo never repeats the same light and complexion.
  // The skin fit wants the photo without its beard.
  async function bareUrl(){
    const {calibrateViews}=await import('../app/auto-align/reference-set.js')
    const view=calibrateViews(ctx,set).views.find(v=>v.angle==='front'),clean=view.beard&&shave(pixels(view.image).data,view)
    if(!clean)return url('front',true)
    if(!urls.has('bare')){
      const canvas=document.createElement('canvas')
      canvas.width=view.w;canvas.height=view.h
      canvas.getContext('2d').putImageData(new ImageData(clean,view.w,view.h),0,0)
      urls.set('bare',URL.createObjectURL(await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))))
    }
    return urls.get('bare')
  }
  async function url(angle,styled=false){
    const view=(styled?set.views:faces).find(v=>v.angle===angle)??set.views.find(v=>v.angle===angle)
    if(!view)return null
    if(!urls.has(view)){
      const blob=await new Promise(resolve=>view.image.toBlob(resolve,'image/png'))
      urls.set(view,URL.createObjectURL(blob))
    }
    return urls.get(view)
  }
  // Keep a stage only if the renders got closer to the photos.
  async function attempt(stage,run,value,{floor=0,optional=true}={}){
    signal.throwIfAborted()
    const state=ctx.snapshot()
    let message,next
    try{
      message=await run()
      guard()
      next=await compareViews(ctx,set,options)
    }catch(e){
      // Trials are live edits. Never leave one behind, unless someone else
      // has changed the project since.
      if(owned())await restore(state)
      if(e?.name==='AbortError'||!owned())throw e
      rows.push({stage,status:'failed',message:String(e?.message||'Step failed.').slice(0,300)})
      return
    }
    const a=value(current),b=value(next)
    if(optional&&a!==null&&b!==null&&b<a-floor){
      await restore(state)
      rows.push({stage,status:'reverted',message:(message+' Score '+a+' → '+b+'.').slice(0,400)})
      return
    }
    rows.push({stage,status:b!==null&&b>(a??-1)?'improved':'kept',message:(message+' Score '+(a??'–')+' → '+(b??'–')+'.').slice(0,400)})
    current=next
  }
  try{
    for(const stage of stages){
      if(stage==='lighting'){
        // Reference sheets use soft, neutral light. A colored mood would push
        // its cast into every pigment fitted afterwards.
        await attempt('lighting',async()=>{
          ctx.edit(s=>{s.look.light='softbox'},'commit',{panel:true})
          await matchTone(ctx,set,options)
          return (await fitPortraitImage({ctx,url:await url('front',true),stage:'lighting',signal,onProgress:progress,lights:['softbox','daylight']})).message.slice(0,200)
        },skinScore,{optional:false})
      }else if(stage==='face'){
        // The profile carries depth. A second pass starts from the first fit
        // and usually closes the nose and chin.
        for(let pass=0;pass<4;pass++){
          const side=['left','right'].find(a=>faces.some(v=>v.angle===a))??['left','right'].find(a=>set.views.some(v=>v.angle===a)),views=[{angle:'Front',url:await url('front')}]
          if(side)views.push({angle:side==='left'?'Left':'Right',url:await url(side)})
          const count=rows.length
          await attempt('face',async()=>(await fitPhotoViews({ctx,views,face:true,scope:'face',signal,onProgress:progress,dense:{Front:await faceMarks(ctx,faces,options)}})).message.slice(0,200),r=>r.face)
          if(rows[count]?.status!=='improved')break
        }
      }else if(stage==='precision'){
        const {fitPrecisionFace}=await import('../app/auto-align/precision-face.js')
        await attempt('precision',async()=>(await fitPrecisionFace(ctx,set,options)).message,r=>r.face,{floor:1})
      }else if(stage==='portrait'){
        for(const part of ['eyes','lip-shape','brows','skin','lips']){
          // Shape stages answer to the landmarks, color stages to the skin.
          const tone=part==='skin'||part==='lips'
          // The eye and lip fits move the same controls, so refine after them.
          if(part==='brows')await attempt('portrait',()=>proportions(ctx,set,options),r=>r.face,{floor:3})
          await attempt('portrait',async()=>part+': '+(await fitPortraitImage({ctx,url:part==='skin'?await bareUrl():await url('front',tone),stage:part,signal,onProgress:progress})).message.slice(0,200)
            // The fit shifts the overall tone. Settle that before judging it.
            +(part==='skin'?' '+await matchTone(ctx,set,options):''),
            tone?skinScore:r=>r.face,{floor:tone?3:2})
        }
        await attempt('portrait',async()=>await photoTone(ctx,set,options)+' '+await matchTone(ctx,set,options),skinScore,{floor:5})
        await attempt('portrait',()=>skinDetail(ctx,set,options),skinScore,{floor:4})
        await attempt('portrait',()=>matchTone(ctx,set,options),skinScore)
        // Skin fitting guesses lashes and iris color once. Correct both against
        // renders, since eyes carry the likeness.
        await attempt('portrait',()=>eyeDetail(ctx,set,options),r=>r.face,{floor:2})
      }else if(stage==='hair'){
        await attempt('hair',()=>skull(ctx,set,options),r=>r.face,{floor:3})
        await attempt('hair',async()=>(await grow(ctx,set,args.hair,options)).message,r=>r.hair,{optional:current.hair!==null})
        // Landmarks shift by several percent between a bald head and one with a
        // dark scalp, like the photo's. Lashes move them too. Settle the shape
        // again now that both are in place. The hair follows the head.
        // It weighs every ratio itself, which the coarser score barely counts.
        if(stages.includes('portrait'))await attempt('portrait',()=>proportions(ctx,set,options),r=>r.face,{floor:3})
      }else if(stage==='color')
        await attempt('color',async()=>(await matchColor(ctx,set,options)).message,r=>r.hair,{floor:1})
    }
    const after=await compareViews(ctx,set,options,{sheet:true})
    return {before:plain(before),after:plain(after),stages:rows,image:after.image}
  }finally{
    for(const value of urls.values())URL.revokeObjectURL(value)
    // Dozens of measured trials would push the person's own edits out of the
    // history. Leave a single step back to where they started.
    if(owned()&&ctx.undo.at(-1)!==history.at(-1)){
      ctx.undo.splice(0,ctx.undo.length,...history.slice(-89),origin)
      ctx.files.recovery.changed()
    }
  }
}

export async function run(ctx,name,args,options){
  ready(ctx)
  // A new hairstyle is stored with the project.
  const stores=name==='humanoit_match_views'&&(args.stages??matchStages).includes('hair')
  if((stores||usesFiles(args))&&!options.files)throw new CommandError('Ask the user to allow project files in MCP settings.')
  try{
    switch(name){
      case 'humanoit_load_views':return await load(ctx,args,options)
      case 'humanoit_compare_views':return await compareViews(ctx,read(ctx,args.set),options,{sheet:args.image!==false})
      case 'humanoit_grow_hair':return await grow(ctx,read(ctx,args.set),args.options,options)
      case 'humanoit_match_views':return await match(ctx,args,read(ctx,args.set),options)
      default:throw new CommandError('Unknown view operation.')
    }
  }catch(e){throw fail(e)}
}
export {commands}
