import assert from 'node:assert/strict'
import test from 'node:test'
import {blur,guided,largeParts,raster,sample,signedDistance} from '../../src/hair-studio/views/raster.js'
import {directionAt,orientationField} from '../../src/hair-studio/views/orientation.js'
import {across,calibrated,pixelX,pixelY,viewYaw} from '../../src/hair-studio/views/camera.js'
import {hairShell} from '../../src/hair-studio/views/shell.js'
import {beardMap,growBeard,seatBeard} from '../../src/hair-studio/views/beard.js'
import {calmTips,clearFace,crossesFace,findPart,fringe,growHair,offEars,seatNape,settlePart,shortenFiber} from '../../src/hair-studio/views/grow.js'
import {cutDepth,measureCurl} from '../../src/hair-studio/views/coils.js'
import {deltaE,hex,lab,parseHex} from '../../src/hair-studio/views/pigment.js'
import {N,facial,guides,maxFibers,napeHold,stride} from '../../src/hair-studio/curves.js'
import {encodeAsset,decodeAsset} from '../../src/hair-studio/import.js'
import {lockTones} from '../../src/hair-studio/locks/game-glb.js'
import {scalpDensity} from '../../src/studio/scalp-tint.js'
import {refineProportions} from '../../src/app/auto-align/proportions.js'
import {skullGap} from '../../src/app/auto-align/skull.js'
import {scalpOrigin} from '../../src/hair-studio/scalp-field.js'
import {random} from '../../src/portrait/surface.js'

const radius=(azimuth,lat)=>{
  const c=Math.cos(lat)
  return 1/Math.hypot(Math.sin(azimuth)*c/80,Math.sin(lat)/108,Math.cos(azimuth)*c/98)
}
// Draw a synthetic shoulder-length cut with vertical strands. The part is at
// partX and strands lean away from it on top.
function synthetic(angle,{partX=0,bottom=-200}={}){
  const w=420,h=520,scale=1,cx=210,cy=190,front=angle==='front',profile=angle==='left'||angle==='right'
  const hair=raster(w,h),body=raster(w,h),gray=raster(w,h)
  const facing=angle==='left'?-1:1
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const mx=(x-cx)/scale,my=(cy-y)/scale,k=y*w+x
    const width=profile?112:96
    const dome=my>0?Math.hypot(mx/width,my/126)<1:Math.abs(mx)<width&&my>bottom
    const face=front&&Math.abs(mx)<58&&my<48||profile&&mx*facing>30&&my<48
    if(dome&&!face)hair.data[k]=1
    if(face&&my>-120&&Math.hypot(mx/90,my/130)<1.2)body.data[k]=1
    const lean=front?(mx-partX)*(my>40?.9:0):0
    gray.data[k]=.35+.2*Math.sin((mx-(front&&my>40?Math.sign(mx-partX)*(126-my)*.8:0))*1.1+0*lean)
  }
  const distance=signedDistance(hair)
  return calibrated({yaw:viewYaw[angle],w,h,hair,body,gray,distance,field:orientationField(gray,hair)},{scale,cx,cy})
}

test('distance transforms and blurs agree with direct measurement',()=>{
  const mask=raster(40,30)
  for(let y=10;y<20;y++)for(let x=8;x<30;x++)mask.data[y*40+x]=1
  const d=signedDistance(mask)
  assert.equal(d.data[15*40+8],.5)
  assert.equal(d.data[15*40+7],-.5)
  assert.ok(Math.abs(d.data[5*40+3]-(.5-Math.hypot(5,5)))<1e-5)
  const flat=blur(raster(20,20,new Float32Array(400).fill(.4)),3)
  assert.ok(flat.data.every(v=>Math.abs(v-.4)<1e-5))
  mask.data[2*40+2]=1
  const kept=largeParts(mask,.02)
  assert.equal(kept.data[2*40+2],0)
  assert.equal(kept.data[15*40+15],1)
  assert.equal(signedDistance(raster(8,8)).data[0],-1000)
})

test('a guided upsample follows the photo edge',()=>{
  const guide=raster(60,20),coarse=raster(60,20)
  for(let y=0;y<20;y++)for(let x=0;x<60;x++){
    guide.data[y*60+x]=x<30?.2:.8
    coarse.data[y*60+x]=Math.max(0,Math.min(1,(40-x)/20))
  }
  const out=guided(coarse,guide,5)
  assert.ok(sample(out,28,10)-sample(out,31,10)>sample(coarse,28,10)-sample(coarse,31,10)+.1)
})

test('the orientation field reads strand direction with y up',()=>{
  for(const degrees of [0,30,90,140]){
    const a=degrees*Math.PI/180,w=120,h=120,gray=raster(w,h),mask=raster(w,h,new Float32Array(w*h).fill(1))
    // Stripes that run along (cos a, sin a) in a y-up frame.
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)gray.data[y*w+x]=.5+.3*Math.sin((x*Math.sin(a)+y*Math.cos(a))*.9)
    const [u,v,strength]=directionAt(orientationField(gray,mask),60,60)
    assert.ok(Math.abs(u*Math.cos(a)+v*Math.sin(a))>.995,degrees+'°')
    assert.ok(strength>.8)
  }
})

test('view cameras agree on the character sides',()=>{
  const at=(angle,p)=>across(calibrated({yaw:viewYaw[angle]},{scale:2,cx:100,cy:100}),p)
  assert.ok(at('front',[10,0,0])>0)
  assert.ok(at('back',[10,0,0])<0)
  assert.ok(at('left',[0,0,10])<0,'left profile has the nose pointing left')
  assert.ok(at('right',[0,0,10])>0)
  const view=calibrated({yaw:0},{scale:2,cx:100,cy:100})
  assert.deepEqual([pixelX(view,[5,0,0]),pixelY(view,[0,5,0])],[110,90])
  assert.throws(()=>calibrated({yaw:0},{scale:0,cx:1,cy:1}),/Align/)
})

test('the shell meets the outline from each side and stays outside the scalp',()=>{
  const shell=hairShell(['front','left','back'].map(a=>synthetic(a)),radius)
  // Walk along the ray, since the axis follows the hair below the ears.
  const surface=(p,d)=>{const at=shell.locate(p);return p[d]+[at.x,at.y,at.z][d]*(at.outer-at.length)}
  assert.ok(Math.abs(surface([70,-20,0],0)-96)<4)
  assert.ok(Math.abs(surface([0,-20,-70],2)+112)<4)
  for(const p of [[30,80,20],[-60,30,-40],[10,-60,-80],[0,100,1]]){
    const at=shell.locate(p)
    assert.ok(at.outer>=at.inner+2.9)
  }
  assert.throws(()=>hairShell([synthetic('left')],radius),/front or back/)
})

test('growth fills a complete editable groom inside every outline',()=>{
  const views=['front','left','back'].map(a=>synthetic(a))
  const count=20000,groom=growHair(views,radius,{count})
  assert.equal(groom.fibers.length,count*stride)
  assert.equal(groom.src.length,guides*stride)
  assert.ok(groom.fibers.every(Number.isFinite))
  let outside=0,inFace=0,lowest=0,total=0
  for(let i=0;i<count;i++){
    const root=[0,1,2].map(d=>1000*(groom.fibers[i*stride+d]-scalpOrigin[d]))
    const r=radius(Math.atan2(root[0],root[2]),Math.asin(root[1]/Math.hypot(...root)))
    assert.ok(Math.abs(Math.hypot(...root)-r)<1,'roots stay on the scalp')
    for(let j=4;j<N;j++){
      const p=[0,1,2].map(d=>1000*(groom.fibers[i*stride+3*j+d]-scalpOrigin[d]))
      total++
      const front=views[0],d=sample(front.distance,pixelX(front,p),pixelY(front,p))
      if(p[2]>40&&Math.abs(p[0])<48&&p[1]<30&&p[1]>-100)inFace++
      if(d<-12&&p[2]>30)outside++
      lowest=Math.min(lowest,p[1])
    }
  }
  assert.ok(inFace/total<.004,'hair in the face '+inFace/total)
  assert.ok(outside/total<.02,'outside the outline '+outside/total)
  assert.ok(lowest<-185&&lowest>-240,'length '+lowest)
  const copy=decodeAsset(encodeAsset({strandOnly:true,src:groom.src,links:groom.links,fibers:groom.fibers,follicleIds:groom.follicleIds}))
  assert.deepEqual(copy.links,groom.links)
  // The same input must give the same hairstyle on every machine.
  assert.deepEqual(growHair(views,radius,{count}).fibers,groom.fibers)
})

test('the part comes from the front view',()=>{
  assert.ok(Math.abs(findPart(synthetic('front')).x)<=7)
  const off=findPart(synthetic('front',{partX:25}))
  assert.ok(Math.abs(off.x-25)<=8,String(off.x))
  assert.equal(findPart(synthetic('left')),null)
})

test('colors round-trip and compare perceptually',()=>{
  assert.equal(hex(parseHex('#694636')),'#694636')
  assert.ok(deltaE(lab(parseHex('#694636')),lab(parseHex('#6a4737')))<1)
  assert.ok(deltaE(lab(parseHex('#101010')),lab(parseHex('#d0b080')))>50)
})

const {fitLandmarks,fitProfile,profileCurve,profileEdge,fitMirror}=await import('../../src/hair-studio/views/register.js')
test('landmarks recover scale, position and head turn despite one bad mark',()=>{
  const points=[[-45,2,60],[45,2,60],[0,-35,98],[-25,-65,80],[25,-65,80],[0,-105,82],[-70,-20,5],[70,-20,5],[0,25,92]]
  for(const yaw of [0,38,-12]){
    const a=yaw*Math.PI/180,scale=2.4
    const marks=points.map((p,i)=>({p,weight:1,u:300+scale*(p[0]*Math.cos(a)-p[2]*Math.sin(a))+(i===7?40:0),v:260-scale*p[1]}))
    const fit=fitLandmarks(marks,{yaw:0})
    assert.ok(Math.abs(fit.scale-scale)<.08,String(fit.scale))
    assert.ok(Math.abs(fit.yaw-yaw)<3,yaw+' → '+fit.yaw)
    assert.ok(Math.hypot(fit.cx-300,fit.cy-260)<8)
  }
  assert.equal(fitLandmarks([],{yaw:0}),null)
})
test('a face profile registers on its contour without landmarks',()=>{
  // Forehead, brow, nose, lips and chin of a synthetic midline.
  const z=y=>86+14*Math.exp(-(((y+34)/11)**2))+5*Math.exp(-(((y+64)/7)**2))+6*Math.exp(-(((y+92)/10)**2))-.0022*Math.max(0,y)**2-(y<-104?(-104-y)*4:0)
  const points=[]
  for(let y=-112;y<=60;y++)points.push(0,y,z(y))
  const curve=profileCurve(Float32Array.from(points)),w=500,h=500,scale=2.2,cx=300,cy=210
  const skin=raster(w,h),hair=raster(w,h)
  for(let y=0;y<h;y++){
    const mm=(cy-y)/scale
    if(mm>60||mm<-112)continue
    for(let x=Math.round(cx-z(mm)*scale);x<cx;x++)skin.data[y*w+x]=1
  }
  const fit=fitProfile(profileEdge({w,h,skin,hair},-1),curve,-1,{scale:2.4,cx:330,cy:225})
  assert.ok(Math.abs(fit.scale-scale)<.04,String(fit.scale))
  assert.ok(Math.abs(fit.cy-cy)<3&&Math.abs(fit.cx-cx)<4,JSON.stringify(fit))
  assert.ok(fit.errorMm<1)
})
test('a back view registers as the mirror of the front outline',()=>{
  const front=synthetic('front'),back=synthetic('back')
  for(const v of [front,back]){v.solid=raster(v.w,v.h);v.solid.data.set(v.hair.data);for(let i=0;i<v.body.data.length;i++)if(v.body.data[i])v.solid.data[i]=1}
  const fit=fitMirror(back,front)
  assert.ok(fit.overlap>.9)
  assert.ok(Math.abs(fit.scale-1)<.04&&Math.abs(fit.cx-210)<4&&Math.abs(fit.cy-190)<5,JSON.stringify(fit))
})
test('strand tones survive a save and old files stay readable',()=>{
  const views=['front','back'].map(a=>synthetic(a)),{report,...data}=growHair(views,radius,{count:20000})
  assert.ok(data.tones instanceof Uint8Array&&data.tones.length===20000*N)
  assert.ok(new Set(data.tones).size>20)
  const bytes=encodeAsset({strandOnly:true,...data}),copy=decodeAsset(bytes)
  assert.deepEqual(copy.tones,data.tones)
  const {tones,...plain}=data,old=encodeAsset({strandOnly:true,...plain})
  assert.equal(old.byteLength,bytes.byteLength-20000*N)
  assert.equal(new Uint32Array(old,0,5)[4],0)
  assert.equal(decodeAsset(old).tones,undefined)
  assert.throws(()=>decodeAsset(bytes.slice(0,-1)),/Invalid/)
})
test('a photo of a smaller head cannot leave the crown bald',()=>{
  const side=synthetic('left'),shrunk=synthetic('left')
  // Pull the back of the head in by 24 mm, inside the synthetic scalp.
  const dx=Math.round(24*side.scale)*Math.sign(side.right[2]||1)
  for(let y=0;y<side.h;y++)for(let x=0;x<side.w;x++){
    const from=x-dx
    shrunk.hair.data[y*side.w+x]=Math.min(side.hair.data[y*side.w+x],from>=0&&from<side.w?side.hair.data[y*side.w+from]:0)
  }
  shrunk.distance=signedDistance(shrunk.hair)
  const {fibers}=growHair([synthetic('front'),synthetic('back'),shrunk],radius,{count:6000}),origin=[0,1.61,.01]
  for(let lat=.6;lat<1.4;lat+=.2){
    let passes=0
    for(let i=0;i<6000;i++)for(let j=0;j<N;j++){
      const k=3*(i*N+j),x=fibers[k]-origin[0],y=fibers[k+1]-origin[1],z=fibers[k+2]-origin[2],l=Math.hypot(x,y,z)
      if((y*Math.sin(lat)-z*Math.cos(lat))/l>.99){passes++;break}
    }
    assert.ok(passes>40,'bald at latitude '+lat.toFixed(1)+': '+passes)
  }
})
test('scalp density follows the roots and wraps behind the head',()=>{
  const roots=[]
  for(let i=0;i<20000;i++){
    const a=2*Math.PI*((i*.618034)%1),lat=.2+1.35*((i+.5)/20000)
    roots.push(.1*Math.cos(lat)*Math.sin(a),1.61+.1*Math.sin(lat),.01+.1*Math.cos(lat)*Math.cos(a))
  }
  const map=scalpDensity(Float32Array.from(roots)),at=(a,lat)=>map[Math.floor((lat/Math.PI+.5)*64)*128+Math.floor((a/(2*Math.PI)+.5)*128)%128]
  assert.ok(at(0,.8)>200&&at(3.13,.8)>200&&at(-3.13,.8)>200)
  assert.equal(at(0,-.4),0)
})
test('proportion refinement closes a measured gap and keeps the rest',async()=>{
  // A face whose eyes widen by a quarter percent per step of one control.
  const head={values:{},anatomy:{}},ctx={s:{head},body:{head:null},edit(change){const s=structuredClone(ctx.s);change(s);ctx.s=s}}
  const read=async()=>{
    const gap=-9+.25*(ctx.s.head.values.eyeWidth??0)
    return {meanError:1+Math.abs(gap)*.05,ratios:[{id:'eyeWidth',differencePercent:gap},{id:'noseWidth',differencePercent:1}]}
  }
  const result=await refineProportions(ctx,read,()=>{})
  assert.ok(result.changed)
  assert.ok(Math.abs((await read()).ratios[0].differencePercent)<2.5)
  assert.equal(ctx.s.head.values.noseWidth??0,0)
  // Brow groom controls move both sides symmetrically when browInner needs adjustment.
  const browCtx={s:{head:{values:{},anatomy:{}}},body:{head:null},edit(change){const s=structuredClone(browCtx.s);change(s);browCtx.s=s}}
  const readBrow=async()=>{
    const l=browCtx.s.head.anatomy?.left?.hairHead??0,r=browCtx.s.head.anatomy?.right?.hairHead??0
    const gap=8+.25*(l+r)/2
    return {meanError:1+Math.abs(gap)*.05,ratios:[{id:'browInner',differencePercent:gap}]}
  }
  const browRes=await refineProportions(browCtx,readBrow,()=>{})
  assert.ok(browRes.changed)
  assert.equal(browCtx.s.head.anatomy.left.hairHead,browCtx.s.head.anatomy.right.hairHead)
  assert.ok(Math.abs((await readBrow()).ratios[0].differencePercent)<2.5)
})

test('a fringe lock is followed past the mask, across a brow and no further than its tip',()=>{
  const w=240,h=240,cx=120,cy=120,hair=raster(w,h),skin=raster(w,h),gray=raster(w,h)
  // A slanted lock that narrows to a point at y=-22. The mask loses it at y=20.
  const centre=y=>(70-y)*.35,half=y=>Math.min(7,(y+22)*.17)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const x=i-cx,y=cy-j,k=j*w+i,lock=y>-22&&y<80&&Math.abs(x-centre(y))<half(y),brow=Math.abs(y)<4&&Math.abs(x-20)<32
    gray.data[k]=lock?.16+.05*Math.sin((x-centre(y))*1.6):brow?.1:.7
    hair.data[k]=y>=70||lock&&y>20?1:0
    skin.data[k]=hair.data[k]||brow?0:1
  }
  const view=calibrated({yaw:0,w,h,hair,skin,body:skin,gray,distance:signedDistance(hair),field:orientationField(gray,hair)},{scale:1,cx,cy})
  const volume={skin:()=>90,gap:p=>p[1]-68}
  const locks=fringe(view,0,volume,random(5)),tips=locks.map(l=>l[0])
  assert.ok(locks.length>100)
  // Without the photo they would all end at the mask edge.
  assert.ok(tips.filter(p=>p[1]<0).length>locks.length*.4,'past the brow: '+tips.filter(p=>p[1]<0).length+'/'+locks.length)
  assert.ok(tips.every(p=>p[1]>-30),'lowest '+Math.min(...tips.map(p=>p[1])))
  assert.ok(tips.every(p=>Math.abs(p[0]-centre(p[1]))<14),'strayed '+Math.max(...tips.map(p=>Math.abs(p[0]-centre(p[1])))))
  // Skin of the same tone gives no ridge to follow.
  const plain=fringe({...view,gray:raster(w,h,gray.data.map((v,k)=>hair.data[k]?v:.7))},0,volume,random(5))
  assert.ok(plain.every(l=>l[0][1]>10))
})

test('exported cards carry the mean streak of the fibers they replace',()=>{
  const tones=new Uint8Array(3*N).fill(128)
  tones.fill(64,0,N);tones.fill(192,N,2*N)
  const out=lockTones([[0,1],[0],[2],[]],tones)
  assert.deepEqual([out[0],out[N+3],out[2*N],out[3*N]],[1,.5,1,1])
  assert.ok(Math.abs(lockTones([[0]],tones,2)[0]-.25)<1e-6)
  assert.equal(lockTones([[0]],undefined),null)
})

test('short coils fill their height without a part, a fade stays close and shaved skin stays bare',()=>{
  // A 20 mm crop with curls instead of combed strands, faded to 2 mm by the ears.
  const make=angle=>{
    const view=synthetic(angle,{bottom:-30}),{w,h,scale,cx,cy}=view,hair=raster(w,h),gray=raster(w,h),body=raster(w,h),toward=angle==='left'?-1:1
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const x=(i-cx)/scale,y=(cy-j)/scale,k=j*w+i,thick=2+18*Math.max(0,Math.min(1,(y-20)/40)),wide=angle==='left'?98:80
      const head=Math.hypot(x/wide,y/108)<1,cap=y>-30&&Math.hypot(x/(wide+thick),y/(108+thick))<1
      const face=y<62&&(angle==='front'||angle==='left'&&x*toward>40)
      hair.data[k]=cap&&!face?1:0
      if(face&&head)body.data[k]=1
      gray.data[k]=.2+.15*Math.sin(Math.hypot(i%9-4,j%9-4)*2.2)
    }
    return calibrated({...view,hair,body,gray,distance:signedDistance(hair),field:orientationField(gray,hair)},{scale,cx,cy})
  }
  const views=['front','left','back'].map(make)
  assert.ok(measureCurl(views)>.5,'curl '+measureCurl(views))
  assert.ok(measureCurl(['front','left','back'].map(a=>synthetic(a)))<.5)
  const grown=growHair(views,radius,{count:4000})
  assert.equal(grown.report.part,null)
  assert.ok(grown.fibers.every(Number.isFinite))
  let top=0,side=0,sides=0,tops=0,turned=0
  for(let i=0;i<4000;i++){
    const at=j=>[0,1,2].map(d=>1000*(grown.fibers[i*stride+3*j+d]-scalpOrigin[d])),root=at(0)
    let far=0,bend=0,old=null
    for(let j=1;j<N;j++){
      const p=at(j),q=at(j-1),step=p.map((v,d)=>v-q[d]),l=Math.hypot(...step)||1
      const r=Math.hypot(...p),lat=Math.asin(p[1]/r)
      far=Math.max(far,r-radius(Math.atan2(p[0],p[2]),lat))
      if(old)bend+=Math.acos(Math.max(-1,Math.min(1,step.reduce((s,v,d)=>s+v*old[d],0)/l)))
      old=step.map(v=>v/l)
    }
    if(root[1]>85){top+=far;tops++;if(bend>6)turned++}
    else if(root[1]<15){side+=far;sides++}
  }
  assert.ok(top/tops>9&&top/tops<30,'top '+top/tops)
  assert.ok(turned>tops*.8,'coiled '+turned+'/'+tops)
  assert.ok(sides>50&&side/sides<8,'fade '+side/sides)
})

test('strands are cut where the photo shows clean skin and kept on a dark lock',()=>{
  const w=200,h=200,cx=100,cy=100,hair=raster(w,h),skin=raster(w,h),gray=raster(w,h)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const x=i-cx,y=cy-j,k=j*w+i,lock=Math.abs(x-30)<4
    hair.data[k]=y>60?1:0;skin.data[k]=y>60?0:1;gray.data[k]=y>60||lock?.1:.7
  }
  const view=calibrated({yaw:0,w,h,hair,skin,gray,distance:signedDistance(hair)},{scale:1,cx,cy})
  const fibers=new Float32Array(3*stride)
  for(const [i,x] of [0,30,0].entries())for(let j=0;j<N;j++){
    // The third strand passes behind the head.
    const p=[x,90-4*j,i===2?-60:95]
    for(let d=0;d<3;d++)fibers[i*stride+3*j+d]=scalpOrigin[d]+.001*p[d]
  }
  const before=fibers.slice()
  assert.equal(clearFace(fibers,view,()=>90,random(3)),1)
  const end=1000*(fibers[stride-2]-scalpOrigin[1])
  assert.ok(end>50&&end<66,'ends at '+end)
  assert.deepEqual(fibers.slice(stride),before.slice(stride))
})

test('a strand cannot stand up out of the part',()=>{
  const fibers=new Float32Array(40*stride)
  for(let i=0;i<40;i++)for(let j=0;j<N;j++){
    const p=[(i%2?1:-1)*2*j,i===7&&j===1?120:106-j,0]
    for(let d=0;d<3;d++)fibers[i*stride+3*j+d]=scalpOrigin[d]+.001*p[d]
  }
  const before=fibers.slice()
  assert.equal(settlePart(fibers,0),1)
  assert.ok(1000*(fibers[7*stride+4]-scalpOrigin[1])<108)
  fibers[7*stride+4]=before[7*stride+4]
  assert.deepEqual(fibers,before)
})

// A flat grey face with landmarks where the beard finder looks for them.
function shavenFace(beard){
  const w=240,h=300,face=raster(w,h),gray=raster(w,h)
  for(let y=30;y<270;y++)for(let x=30;x<210;x++){
    face.data[y*w+x]=1
    gray.data[y*w+x]=beard&&y>190?.12:.6
  }
  const points=Array.from({length:478},()=>({x:0,y:0,confidence:1})),ratio=w/h
  const put=(id,x,y)=>{points[id]={x:(x/w-.5)*ratio,y:.5-y/h,confidence:1}}
  put(1,120,150);put(2,120,165);put(33,80,110);put(263,160,110);put(152,120,262);put(234,28,140);put(454,212,140)
  const ring=[61,146,91,181,84,17,314,405,321,375,291,409,270,269,267,0,37,39,40,185]
  ring.forEach((id,i)=>{const a=Math.PI-2*Math.PI*i/ring.length;put(id,120+30*Math.cos(a),205-12*Math.sin(a))})
  return {w,h,face,gray,marks:{points,ratio}}
}
test('a beard is found below the nose, leaves the lips clear and a shaven face has none',()=>{
  assert.equal(beardMap(shavenFace(false)),null)
  assert.equal(beardMap({...shavenFace(true),marks:null}),null)
  const map=beardMap(shavenFace(true)),at=(x,y)=>map.data[y*map.w+x]
  assert.ok(at(120,245)>.9&&at(60,230)>.9)
  assert.equal(at(120,205),0)
  assert.equal(at(120,100),0)
})

test('beard hairs start on the skin, stay short and follow a root correction',()=>{
  const face=shavenFace(true),view=calibrated({yaw:0,...face,beard:beardMap(face)},{scale:1,cx:120,cy:150})
  // One wall of skin facing the camera, lower face only.
  const points=[],indices=[]
  for(let y=0;y>=-110;y-=5)for(let x=-70;x<=70;x+=5)points.push(x,y,80)
  const cols=29,rows=23
  for(let r=0;r+1<rows;r++)for(let c=0;c+1<cols;c++){const a=r*cols+c;indices.push(a,a+cols,a+1,a+1,a+cols,a+cols+1)}
  const beard=growBeard([view],{points:Float32Array.from(points),indices:Uint32Array.from(indices)},{rng:random(5)})
  assert.ok(beard.count>500,'count '+beard?.count)
  for(let i=0;i<beard.count;i++){
    assert.ok(Math.abs(1000*(beard.fibers[i*stride+2]-scalpOrigin[2])-80)<.01)
    assert.ok(facial(beard.fibers,i*stride))
  }
  const before=beard.fibers.slice(),shift=(src,dst)=>{for(let i=0;i<src.length;i++)dst[i]=src[i]+(i%3?0:.002)}
  assert.ok(seatBeard(beard.fibers,0,shift)<.0001)
  for(let k=0;k<stride;k+=3)assert.ok(Math.abs(beard.fibers[k]-before[k]+.002)<.0001)
})

// Dark hair above, a lighter fade below it and bare skin at the bottom.
function fadedView(angle,half=80){
  const w=260,h=300,cx=130,cy=150,hair=raster(w,h),body=raster(w,h),gray=raster(w,h)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const y=cy-j,k=j*w+i
    if(Math.abs(i-cx)>half||y>105||y<-110)continue
    hair.data[k]=y>0?1:0;body.data[k]=y>0?0:1
    gray.data[k]=y>50?.08:y>0?.34:.6
  }
  return calibrated({yaw:viewYaw[angle],angle,w,h,hair,body,gray,distance:signedDistance(hair)},{scale:1,cx,cy})
}
test('a fade is read from the skin showing through, on both sides of the head',()=>{
  const depth=cutDepth([fadedView('left')])
  assert.ok(depth([80,75,0])>.9)
  assert.ok(depth([80,28,0])<.3&&depth([-80,28,0])<.3)
  // Nothing faces the back of the head here, and grey on grey says nothing.
  assert.equal(depth([0,10,-90]),null)
  const flat=fadedView('left');flat.gray.data.fill(.3)
  assert.equal(cutDepth([flat]),null)
})

test('a cropped outline shows how far the skull is off, a wider head reads larger',()=>{
  const views=[fadedView('front',80),fadedView('left',95)]
  const head=(x,z)=>{const p=[];for(let y=0;y<=70;y+=2)p.push(x,y,0,-x,y,0,0,y,z,0,y,-z);return Float32Array.from(p)}
  const near=skullGap(views,head(76,90)),wide=skullGap(views,head(86,100))
  assert.ok(Math.abs(wide.width-near.width-10)<1.5,JSON.stringify([near,wide]))
  assert.ok(Math.abs(wide.depth-near.depth-10)<1.5)
  assert.ok(Math.abs(near.width)<6)
})

test('a strand over the forehead counts as crossing the face, one down the back does not',()=>{
  const hang=z=>{const f=new Float32Array(stride);for(let j=0;j<N;j++)f.set([scalpOrigin[0],scalpOrigin[1]+.1-.005*j,scalpOrigin[2]+z],3*j);return f}
  assert.equal(crossesFace(hang(.09),0),true)
  assert.equal(crossesFace(hang(-.09),0),false)
})

test('a tip that jumps away from its strand is pulled back in line',()=>{
  const fibers=new Float32Array(2*stride)
  for(let i=0;i<2;i++)for(let j=0;j<N;j++)fibers[i*stride+3*j+1]=-.002*j
  fibers[stride-3]=.008
  assert.equal(calmTips(fibers),1)
  assert.ok(Math.abs(fibers[stride-3])<1e-6&&Math.abs(fibers[stride-2]+.002*(N-1))<1e-6)
})

test('short hair keeps off the scalp behind an ear',()=>{
  const mesh={points:Float32Array.from([78,10,0,95,10,-5,96,20,-5])}
  const roots=[[78,10,-4],[70,40,0],[0,20,95],[-78,10,-4]].map(p=>({p}))
  assert.deepEqual(offEars(roots,mesh),roots.slice(1))
  assert.equal(offEars(roots),roots)
})

test('a sideburn counts as facial hair, a short fringe does not',()=>{
  const hair=(x,y,z)=>{const p=new Float32Array(stride);for(let j=0;j<N;j++)p.set([x,y-.0003*j,z],3*j);return p}
  assert.ok(facial(hair(.07,1.62,.03),0))
  assert.ok(!facial(hair(.02,1.64,.1),0)&&!facial(hair(.07,1.68,.03),0)&&!facial(hair(.07,1.62,-.03),0))
})
test('assets hold 20,000 to 40,000 strands and refuse a count outside that',()=>{
  const make=count=>{
    const src=new Float32Array(guides*stride),fibers=new Float32Array(count*stride)
    for(const [out,n] of [[src,guides],[fibers,count]])for(let i=0;i<n;i++)for(let j=0;j<N;j++)
      out.set([.0001*(i%400),1.7-.004*j,.05],i*stride+3*j)
    return {strandOnly:true,src,fibers,links:Uint16Array.from({length:count},(_,i)=>i%guides),follicleIds:Uint32Array.from({length:count},(_,i)=>i)}
  }
  for(const count of [20000,maxFibers]){
    const copy=decodeAsset(encodeAsset(make(count)))
    assert.equal(copy.links.length,count)
    assert.equal(copy.fibers.length,count*stride)
    assert.equal(copy.follicleIds.at(-1),count-1)
  }
  for(const count of [19999,maxFibers+1])assert.throws(()=>encodeAsset(make(count)))
})
test('a shortened strand keeps its root, its path and even knots',()=>{
  const fibers=new Float32Array(2*stride)
  for(let i=0;i<2;i++)for(let j=0;j<N;j++)fibers.set([i,-j,0],i*stride+3*j)
  shortenFiber(fibers,stride,.5)
  assert.ok(fibers[stride+1]===0)
  assert.ok(Math.abs(fibers[2*stride-2]+(N-1)/2)<1e-5)
  for(let j=1;j<N;j++)assert.ok(Math.abs(fibers[stride+3*j-2]-fibers[stride+3*j+1]-.5)<1e-5)
  assert.equal(fibers[stride-2],1-N)
})
test('a low nape root slides in to the neck and leaves the scalp alone',()=>{
  // A flat neck 45 mm behind the centre.
  const mesh={points:Float32Array.from([-60,-140,-45,60,-140,-45,60,5,-45,-60,5,-45]),indices:Uint32Array.from([0,1,2,0,2,3])}
  const roots=[{p:[0,-60,-62],azimuth:Math.PI,lat:-.7},{p:[0,60,-90],azimuth:Math.PI,lat:.6},{p:[0,-60,62],azimuth:0,lat:-.7}]
  const [low,high,front]=seatNape(roots,mesh)
  assert.ok(Math.abs(low.p[2]+45)<1e-3&&low.p[1]===-60)
  assert.ok(low.normal[2]<-.99)
  assert.deepEqual(high.p,[0,60,-90])
  assert.deepEqual(front.p,[0,-60,62])
  assert.deepEqual(roots[0].p,[0,-60,-62])
  assert.equal(seatNape(roots,undefined),roots)
})
test('only short hair at the nape lets go of the head binding',()=>{
  const strand=(y,z,step)=>Float32Array.from({length:stride},(_,i)=>[0,y-step*Math.floor(i/3),z][i%3])
  assert.equal(napeHold(strand(1.55,-.05,.0003),0),0)
  assert.equal(napeHold(strand(1.55,-.05,.005),0),1)
  assert.equal(napeHold(strand(1.65,-.05,.0003),0),1)
  assert.equal(napeHold(strand(1.55,.05,.0003),0),1)
})
