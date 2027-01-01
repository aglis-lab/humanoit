import {blur,raster,signedDistance} from './raster.js'
import {directionAt,orientationField} from './orientation.js'
import {deltaE,hairTones,lab} from './pigment.js'
import {profileEdge} from './register.js'

const round=(v,n=1)=>Number(v.toFixed(n))
// Fiber centrelines are one pixel wide. Close the gaps between neighbours.
export function closeOutline(outline,w,h,scale){
  const src=raster(w,h)
  for(let i=0;i<src.data.length;i++)src.data[i]=outline[i]?1:0
  const soft=blur(src,Math.max(1,.8*scale))
  for(let i=0;i<src.data.length;i++)src.data[i]=soft.data[i]>.3?1:0
  return src
}
export function grayFrom(rgba,w,h){
  const out=raster(w,h)
  for(let i=0;i<w*h;i++)out.data[i]=(.2126*rgba[4*i]+.7152*rgba[4*i+1]+.0722*rgba[4*i+2])/255
  return out
}
// Fine contrast against the local average, relative to brightness. Low values
// read as a solid helmet, high ones as wire.
function texture(gray,mask,scale){
  const soft=blur(gray,1.6*scale),inner=blur(mask,1.5*scale)
  let sum=0,level=0,n=0
  for(let i=0;i<gray.data.length;i++)if(inner.data[i]>.98){sum+=(gray.data[i]-soft.data[i])**2;level+=soft.data[i];n++}
  return n?Math.sqrt(sum/n)/Math.max(.03,level/n):0
}
function skinTone(rgba,masks,w,h){
  const list=[]
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
    const i=y*w+x
    if(!masks.every(m=>m(i)))continue
    list.push([0,1,2].map(c=>{const v=rgba[4*i+c]/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}))
  }
  if(list.length<80)return null
  return [0,1,2].map(c=>{const s=list.map(v=>v[c]).sort((a,b)=>a-b);return s[s.length>>1]})
}

// Compare one calibrated reference with a render through the same camera.
export function compareHair(view,render){
  const {w,h,scale}=view
  let {outline}=render
  if(view.beard){
    // The photo's hair mask leaves the beard out. Do the same for the render.
    outline=outline.slice()
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(view.beard.zone(x,y)&&!(view.hair.data[y*w+x]>.5))outline[y*w+x]=0
  }
  const mask=closeOutline(outline,w,h,scale)
  let both=0,either=0
  for(let i=0;i<w*h;i++){
    const a=view.hair.data[i]>.5,b=mask.data[i]>.5
    if(a&&b)both++
    if(a||b)either++
  }
  if(!either)return null
  const distance=signedDistance(mask)
  let gap=0,count=0
  const edge=(own,other)=>{
    for(let i=0;i<w*h;i++)if(own.data[i]>0&&own.data[i]<=1){gap+=Math.min(40,Math.abs(other.data[i])/scale);count++}
  }
  edge(view.distance,distance);edge(distance,view.distance)
  const gray=grayFrom(render.rgba,w,h),field=orientationField(gray,mask)
  let angle=0,total=0
  for(let y=0;y<h;y+=3)for(let x=0;x<w;x+=3){
    const i=y*w+x
    if(view.distance.data[i]<3*scale||distance.data[i]<3*scale)continue
    const [a,b,p]=directionAt(view.field,x,y),[c,d,q]=directionAt(field,x,y),weight=p*q
    angle+=weight*Math.acos(Math.min(1,Math.abs(a*c+b*d)))*180/Math.PI;total+=weight
  }
  const reference=hairTones(view),model=hairTones({...view,rgb:render.rgba,hair:mask,distance})
  const tones=reference&&model?Object.fromEntries(['shadow','body','light'].map(k=>[k,round(deltaE(lab(reference[k]),lab(model[k])))])):null
  const detail=texture(gray,mask,scale)/Math.max(.001,texture(view.gray,view.hair,scale))
  return {overlap:round(both/either,3),outlineMm:round(gap/Math.max(1,count)),flowDegrees:total?round(angle/total):null,
    tones,texture:round(detail,2),reference,model,mask}
}

export function compareSkin(view,render,hairMask){
  // Read lit, unobstructed facial skin. Eyes, brows and lips fall outside the
  // median, and both images use exactly the same pixels.
  const shown=i=>view.face.data[i]>.8&&!(view.distance.data[i]>-3*view.scale)&&!(hairMask?.data[i]>.5)
  const bare=i=>render.rgba[4*i+3]>250
  const a=skinTone(view.rgb,[shown],view.w,view.h),b=skinTone(render.rgba,[shown,bare],view.w,view.h)
  return a&&b?{deltaE:round(deltaE(lab(a),lab(b))),reference:a,model:b}:null
}

const bands=[['brow',45,8],['nose',8,-48],['lips',-48,-82],['chin',-82,-112]]
// Signed distance from the fitted face to the photographed profile. Positive
// means the photo projects further out.
export function compareProfile(view,curve){
  const side=view.toward[0]>0?-1:1,edge=profileEdge(view,side)
  const table=new Map(curve.map(([z,y])=>[Math.round(y/2),z])),rows=[]
  for(const [u,v] of edge){
    const y=(view.cy-v)/view.scale,k=Math.round(y/2)
    if(table.has(k))rows.push([y,(u-view.cx)*side/view.scale-table.get(k)])
  }
  if(rows.length<20)return null
  const mean=list=>list.length?round(list.reduce((s,r)=>s+Math.abs(r[1]),0)/list.length):null
  const signed=list=>list.length?round(list.reduce((s,r)=>s+r[1],0)/list.length):null
  return {meanMm:mean(rows),regions:bands.map(([id,hi,lo])=>{
    const list=rows.filter(([y])=>y<=hi&&y>lo)
    return {id,meanMm:mean(list),signedMm:signed(list)}
  }).filter(r=>r.meanMm!==null)}
}

const decay=(v,scale)=>100*Math.exp(-Math.max(0,v)/scale)
// 100 is identical. Each part keeps its own unit so a good color match can
// never hide a wrong outline.
export function hairScore(r,coiled=false){
  if(!r)return null
  const parts=[[.34,100*Math.max(0,(r.overlap-.4)/.6)],[.2,decay(r.outlineMm,12)]]
  if(r.flowDegrees!==null&&!coiled)parts.push([.2,decay(Math.max(0,r.flowDegrees-6),28)])
  if(r.tones)parts.push([.16,decay((r.tones.shadow+2*r.tones.body+r.tones.light)/4,18)])
  parts.push([.1,decay(Math.abs(Math.log(Math.max(.05,r.texture))),.9)])
  return Math.round(parts.reduce((s,[w,v])=>s+w*v,0)/parts.reduce((s,[w])=>s+w,0))
}
