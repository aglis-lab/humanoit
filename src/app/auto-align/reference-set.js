import {detect} from './detect.js'
import {faceMarks} from './features.js'
import {backdrop,segmentPhoto} from './segment.js'
import {headPoints} from './view-render.js'
import {calibrated,viewYaw} from '../../hair-studio/views/camera.js'
import {beardMap} from '../../hair-studio/views/beard.js'
import {orientationField} from '../../hair-studio/views/orientation.js'
import {signedDistance} from '../../hair-studio/views/raster.js'
import {extent,fitLandmarks,fitMirror,fitProfile,profileCurve,profileEdge} from '../../hair-studio/views/register.js'
import {panels,splitSheet,withMargins} from '../../hair-studio/views/sheet.js'

const names={front:'Front',threeQuarter:'Front',left:'Left',right:'Right'}
// Photographs and masks do not depend on the character. Read them once.
export async function readView(image,angle,{flip=false}={}){
  const view=await segmentPhoto(image,{flip})
  const {w,h,hair}=view,distance=signedDistance(hair),field=orientationField(view.gray,hair)
  const marks=angle==='back'?null:await detect(view.image,true).catch(()=>null)
  return {...view,angle,distance,field,beard:beardMap({...view,marks}),marks:marks?.points?marks:null,body:view.skin,size:Math.max(w,h)}
}

export async function splitImage(image,count){
  const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height
  const k=Math.min(1,1400/w),sw=Math.round(w*k),sh=Math.round(h*k)
  const small=document.createElement('canvas')
  small.width=sw;small.height=sh
  const g=small.getContext('2d',{willReadFrequently:true})
  g.drawImage(image,0,0,sw,sh)
  const solid=backdrop(g.getImageData(0,0,sw,sh).data,sw,sh)
  const found=solid?splitSheet(solid):[]
  const boxes=found.length===count?withMargins(found,sw,sh):panels(sw,sh,count)
  return boxes.map(({left,right,top,bottom})=>{
    const canvas=document.createElement('canvas')
    canvas.width=Math.round((right-left+1)/k);canvas.height=Math.round((bottom-top+1)/k)
    canvas.getContext('2d').drawImage(image,left/k,top/k,canvas.width,canvas.height,0,0,canvas.width,canvas.height)
    return canvas
  })
}

function marks3d(ctx,view,points){
  if(!view.marks)return []
  const {ratio}=view.marks
  return faceMarks(ctx.body,names[view.angle],view.marks).filter(row=>3*row.id+2<points.length).map(({id,photo,weight})=>({
    p:[points[3*id],points[3*id+1],points[3*id+2]],weight,
    u:(photo.x/ratio+.5)*view.w,v:(.5-photo.y)*view.h
  }))
}

// Place every view on the current head. Run this again whenever the face or
// its proportions change, since the hair is sized against them.
export function calibrateViews(ctx,set){
  const points=headPoints(ctx),curve=profileCurve(points),out=[]
  const front=set.views.find(v=>v.angle==='front')
  const lens=fitLandmarks(marks3d(ctx,front,points),{yaw:0})
  if(!lens)throw Error('No face found in the front view. Show both eyes, the nose and the chin.')
  const warnings=new Map(set.views.map(v=>[v.angle,[]]))
  if(Math.abs(lens.yaw)>9)warnings.get('front').push('The head is turned '+Math.round(Math.abs(lens.yaw))+'°. A straight front view fits better.')
  // Symmetric framing keeps a small detector bias out of the outline.
  const base=calibrated({...front,yaw:Math.abs(lens.yaw)>9?lens.yaw:0},lens)
  base.errorMm=lens.errorMm
  // A bald head still has a crown and a neck to measure.
  const outline=v=>extent(v)??extent({...v,hair:v.solid})
  const box=outline(front)
  if(!box)throw Error('No head found in the front view.')
  const topMm=(base.cy-box.top)/base.scale,heightMm=(box.bottom-box.top)/base.scale
  for(const view of set.views){
    const notes=warnings.get(view.angle)
    let fit=null
    if(view===front){out.push({...base,warnings:notes});continue}
    const own=outline(view)
    if(!own){notes.push('No head found. Skipped.');continue}
    const start={scale:(own.bottom-own.top)/heightMm,cx:(own.left+own.right)/2,cy:0}
    start.cy=own.top+topMm*start.scale
    if(view.angle==='back')fit=fitMirror(view,base)
    else if(view.angle==='threeQuarter')fit=fitLandmarks(marks3d(ctx,view,points),{yaw:45})
    else{
      const side=view.angle==='left'?-1:1
      const edge=profileEdge(view,side)
      // Two starting sizes. Landmarks fail on many true profiles, and hair
      // height is misleading when the front and side cuts differ.
      const rough=fitLandmarks(marks3d(ctx,view,points),{yaw:viewYaw[view.angle],turn:false})
      const trials=[start,rough].filter(Boolean).map(s=>fitProfile(edge,curve,side,s)).filter(Boolean)
      fit=trials.sort((a,b)=>a.errorMm-b.errorMm)[0]??null
      if(fit?.errorMm>5)notes.push('The profile differs from the fitted face by '+fit.errorMm.toFixed(1)+' mm. Fit the face, then compare again.')
      if(!fit)notes.push('No clear face contour. Aligned by hair height only.')
    }
    if(view.angle==='threeQuarter'&&!fit)notes.push('No face found. Assumed a 45° turn, aligned by hair height only.')
    if(view.angle==='back'&&fit?.overlap<.82)notes.push('The outline differs from the front view. Generate both at the same scale and pose.')
    fit??={...start,yaw:viewYaw[view.angle],errorMm:null}
    if(view.angle==='threeQuarter'&&!(Math.abs(fit.yaw)>12&&Math.abs(fit.yaw)<75))
      {notes.push('Could not confirm a three-quarter turn. Skipped for hair.');continue}
    out.push({...calibrated({...view,yaw:fit.yaw??viewYaw[view.angle]},fit),errorMm:fit.errorMm??null,overlap:fit.overlap,warnings:notes})
  }
  for(const view of out){
    const b=outline(view)
    if(b.top<3)view.warnings.push('The crown touches the edge of the image.')
    if(b.bottom>view.h-4)view.warnings.push('The ends of the hair are cropped.')
    if(!view.plain)view.warnings.push('Busy background. A plain one gives a cleaner outline.')
    if(view.scale<1.4)view.warnings.push('Small head. Aim for at least 500 pixels from crown to chin.')
  }
  return {views:out,curve,skipped:set.views.filter(v=>!out.some(o=>o.angle===v.angle)).map(v=>({angle:v.angle,warnings:warnings.get(v.angle)}))}
}

// Landmarks found on a render of the current face, through the photo's camera,
// carry the same detector bias as those on the photo. Move the skin under each
// one by the difference, which leaves only the error in shape.
export function denseMarks(ctx,view,render,ids){
  if(!view.marks||!render?.points)return []
  const points=headPoints(ctx),n=points.length/3,size=6,grid=new Map(),out=[],used=new Set()
  const u=new Float32Array(n),v=new Float32Array(n),px=view.scale
  for(let i=0;i<n;i++){
    const p=points.subarray(3*i,3*i+3)
    if(p[2]<-10)continue
    u[i]=view.cx+px*(p[0]*view.right[0]+p[2]*view.right[2]);v[i]=view.cy-px*p[1]
    const key=Math.floor(u[i]/(size*px))+','+Math.floor(v[i]/(size*px))
    const list=grid.get(key)??[]
    list.push(i);grid.set(key,list)
  }
  const pixel=(marks,id)=>{const p=marks.points[id];return p?.confidence?[(p.x/marks.ratio+.5)*view.w,(.5-p.y)*view.h]:null}
  for(const [id,weight] of ids){
    const goal=pixel(view.marks,id),now=pixel(render,id)
    if(!goal||!now)continue
    // The nearest skin in front of the detected point.
    let best=-1,near=Infinity
    const gx=Math.floor(now[0]/(size*px)),gy=Math.floor(now[1]/(size*px))
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(const i of grid.get((gx+a)+','+(gy+b))??[]){
      const d=Math.hypot(u[i]-now[0],v[i]-now[1])/px-.12*points[3*i+2]
      if(d<near){near=d;best=i}
    }
    if(best<0||used.has(best)||Math.hypot(u[best]-now[0],v[best]-now[1])>6*px)continue
    used.add(best)
    const x=u[best]+goal[0]-now[0],y=v[best]+goal[1]-now[1]
    out.push({id:best,weight,photo:{x:(x/view.w-.5)*view.marks.ratio,y:.5-y/view.h,confidence:1}})
  }
  return out
}
