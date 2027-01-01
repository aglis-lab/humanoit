import {HEAD} from '../../head/archive.js'
import {maxPoints} from '../../head/precision.js'
import {relaxWeight} from '../../head/smoothing.js'
import {profileCurve,profileEdge} from '../../hair-studio/views/register.js'
import {compareProfile} from '../../hair-studio/views/metrics.js'
import {faceLikeness} from '../../automation/likeness-metrics.js'
import {calibrateViews} from './reference-set.js'
import {drawAligned,headPoints} from './view-render.js'
import {detect} from './detect.js'

// Symmetric landmark pairs [leftId, rightId, radiusMm, weight] and midline
// landmarks [id, radiusMm, weight] in MediaPipe 468-point face topology.
// Broad radii (34-42 mm on jaw/cheeks, 16-26 mm on nose/chin/brows) keep the
// sculpted surface silky smooth from every angle with zero cheek dimples.
const frontPairs=[
  // Jawline taper and gonial angle (broad smooth sweeps only)
  [172,397,38,.75],[149,378,34,.8],[148,377,30,.8],
  // Zygomatic cheekbones
  [234,454,40,.75],[93,323,38,.75],
  // Nose bridge sides and alar nostrils
  [102,331,15,.85],[48,278,15,.8],[98,327,15,.8],
  // Brow arch and temples
  [70,300,20,.75],[105,334,19,.8],[107,336,18,.75],
  [54,284,36,.65]
]
const frontMid=[
  [152,28,.9],  // chin tip
  [1,15,.9],    // nose tip
  [6,18,.8],    // nose bridge mid
  [168,20,.75]  // glabella / sellion
]

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))

function pixelOf(marks,id,view){
  const p=marks?.points?.[id]
  if(!p||!p.confidence)return null
  return [(p.x/marks.ratio+.5)*view.w,(.5-p.y)*view.h]
}

// Find the closest editable front-facing head vertex to a rendered 2D pixel.
function nearestEditableVertex(ctx,points,view,u,v,radiusMm){
  const rig=ctx.body.head,anchor=ctx.body.anchor
  const n=Math.min(HEAD,points.length/3),px=view.scale
  let best=-1,bestScore=Infinity
  for(let i=0;i<n;i++){
    if(!rig.canDetail(i))continue
    if(relaxWeight(anchor,i)<.28)continue
    const z=points[3*i+2]
    if(z<-5)continue
    const x=points[3*i],y=points[3*i+1]
    const pu=view.cx+px*(x*view.right[0]+z*view.right[2])
    const pv=view.cy-px*y
    const distMm=Math.hypot(pu-u,pv-v)/px
    if(distMm>Math.max(7,radiusMm*.45))continue
    // Slightly prefer front-most surface over recessed cavities.
    const score=distMm-.06*z
    if(score<bestScore){bestScore=score;best=i}
  }
  return best
}

// Find the closest editable midline vertex near a given sagittal height y (mm).
function nearestProfileVertex(ctx,points,targetY){
  const rig=ctx.body.head,anchor=ctx.body.anchor
  const n=Math.min(HEAD,points.length/3)
  let best=-1,bestScore=Infinity
  for(let i=0;i<n;i++){
    if(!rig.canDetail(i))continue
    if(relaxWeight(anchor,i)<.28)continue
    const x=points[3*i],y=points[3*i+1],z=points[3*i+2]
    if(Math.abs(x)>8||z<25)continue
    const dy=Math.abs(y-targetY)
    if(dy>6)continue
    const score=dy+Math.abs(x)*.6-.12*z
    if(score<bestScore){bestScore=score;best=i}
  }
  return best
}

// Enforce minimum 3D spacing between RBF handles so the kernel matrix stays
// well-conditioned and produces silky-smooth anatomical surfaces.
function placeHandles(candidates,points,existingIds,budget){
  const chosen=[],coords=[]
  for(const id of existingIds)coords.push([points[3*id],points[3*id+1],points[3*id+2],16])
  candidates.sort((a,b)=>b.priority-a.priority)
  for(const item of candidates){
    if(chosen.length>=budget)break
    const x=points[3*item.id],y=points[3*item.id+1],z=points[3*item.id+2]
    const minSpace=item.radius*.76
    const tooClose=coords.some(([ox,oy,oz,or])=>Math.hypot(x-ox,y-oy,z-oz)<Math.min(minSpace,or*.76))
    if(tooClose)continue
    chosen.push(item)
    coords.push([x,y,z,item.radius])
  }
  return chosen
}

// Combine front landmark error and side profile mm error into a single scalar loss.
async function measureFaceError(ctx,faces){
  const {views,curve}=calibrateViews(ctx,{views:faces})
  const front=views.find(v=>v.angle==='front')
  if(!front?.marks)return null
  const shot=drawAligned(ctx,front,{hair:false})
  const marks=await detect(shot.image,true)
  if(!marks?.points)return null
  const report=faceLikeness(front.marks.points,marks.points)
  const side=views.find(v=>v.angle==='left'||v.angle==='right')
  const profile=side?compareProfile(side,curve):null
  const profileMm=profile?.meanMm??0
  return {
    front,side,marks,report,profile,
    score:report.score,
    loss:report.meanErrorPercent+0.75*profileMm,
    profileMm
  }
}

// Direct 3D precision sculpting pass using Humanoit's native head.precision RBF
// displacement layer. Fits fine front-view landmark residuals (jaw, cheeks, nose,
// brows, chin) and sagittal profile depth residuals while strictly preserving
// eye/lip opening protections and 51-blendshape animation compatibility.
export async function fitPrecisionFace(ctx,set,{progress,guard,passes=2}={}){
  const rig=ctx.body?.head
  if(!rig?.canDetail||!rig?.precisionOffset)return {changed:false,message:'Precision face sculpting requires an editable MetaHuman head.'}
  const faces=set.face??set.views
  const initial=await measureFaceError(ctx,faces)
  if(!initial)return {changed:false,message:'No clear front face for precision sculpting.'}

  const startHead=structuredClone(ctx.s.head)
  let current=initial,improvedPasses=0,totalHandles=0

  for(let pass=0;pass<passes;pass++){
    progress?.('Sculpting 3D precision face · pass '+(pass+1)+'/'+passes)
    guard?.()
    const points=headPoints(ctx)
    const layer=ctx.s.head.precision?.version===1?ctx.s.head.precision:{version:1,strength:1,points:{}}
    const existingIds=Object.keys(layer.points).map(Number)
    const budget=Math.min(20,maxPoints-existingIds.length)
    if(budget<=4)break

    const {front,side,marks}=current
    const candidates=[]
    const maxStep=pass===0?2.1:1.3
    const maxTotal=3.4

    // 1. Symmetric front landmark pairs -> bilateral-regularized (dx, dy) mm deltas.
    for(const [lid,rid,radius,weight] of frontPairs){
      const gl=pixelOf(front.marks,lid,front),nl=pixelOf(marks,lid,front)
      const gr=pixelOf(front.marks,rid,front),nr=pixelOf(marks,rid,front)
      if(!gl||!nl||!gr||!nr)continue
      const ldx=(gl[0]-nl[0])/front.scale,ldy=-(gl[1]-nl[1])/front.scale
      const rdx=(gr[0]-nr[0])/front.scale,rdy=-(gr[1]-nr[1])/front.scale
      // 65% bilateral symmetry + 35% side-specific to suppress landmark noise.
      const symX=(ldx-rdx)*.5,symY=(ldy+rdy)*.5
      const flx=clamp((.65*symX+.35*ldx)*weight,-maxStep,maxStep)
      const fly=clamp((.65*symY+.35*ldy)*weight,-maxStep,maxStep)
      const frx=clamp((-.65*symX+.35*rdx)*weight,-maxStep,maxStep)
      const fry=clamp((.65*symY+.35*rdy)*weight,-maxStep,maxStep)
      if(Math.hypot(flx,fly)>.35){
        const id=nearestEditableVertex(ctx,points,front,nl[0],nl[1],radius)
        if(id>=0)candidates.push({id,delta:[flx,fly,0],radius,priority:Math.hypot(flx,fly)*weight})
      }
      if(Math.hypot(frx,fry)>.35){
        const id=nearestEditableVertex(ctx,points,front,nr[0],nr[1],radius)
        if(id>=0)candidates.push({id,delta:[frx,fry,0],radius,priority:Math.hypot(frx,fry)*weight})
      }
    }

    // 2. Midline front landmarks -> vertical & slight horizontal refinement.
    for(const [midId,radius,weight] of frontMid){
      const g=pixelOf(front.marks,midId,front),n=pixelOf(marks,midId,front)
      if(!g||!n)continue
      const dx=clamp((g[0]-n[0])/front.scale*.4*weight,-maxStep*.6,maxStep*.6)
      const dy=clamp(-(g[1]-n[1])/front.scale*weight,-maxStep,maxStep)
      if(Math.hypot(dx,dy)>.35){
        const id=nearestEditableVertex(ctx,points,front,n[0],n[1],radius)
        if(id>=0)candidates.push({id,delta:[dx,dy,0],radius,priority:Math.hypot(dx,dy)*weight*1.15})
      }
    }

    // 3. Side profile contour -> Z-depth sculpting along forehead, brow, nose, chin.
    if(side){
      const sign=side.angle==='left'?-1:1
      const edge=profileEdge(side,sign)
      const curve=profileCurve(points,2)
      const table=new Map(curve.map(([z,y])=>[Math.round(y/2),z]))
      const zAt=y=>{
        const k=y/2,i=Math.floor(k),a=table.get(i),b=table.get(i+1)
        return a===undefined||b===undefined?null:a+(b-a)*(k-i)
      }
      // Sample clean profile bands avoiding lip seam (-54..-72 mm)
      const bands=[
        {y:44,r:22,w:.7},{y:26,r:16,w:.85},{y:10,r:14,w:.85},
        {y:-6,r:13,w:.95},{y:-22,r:12,w:.95},{y:-34,r:12,w:.8},
        {y:-84,r:18,w:.95},{y:-98,r:18,w:.85}
      ]
      for(const band of bands){
        const errs=[]
        for(const [u,v] of edge){
          const y=(side.cy-v)/side.scale
          if(Math.abs(y-band.y)>4.5)continue
          const z=zAt(y)
          if(z===null)continue
          const photoZ=(u-side.cx)*sign/side.scale
          errs.push(photoZ-z)
        }
        if(errs.length<2)continue
        errs.sort((a,b)=>a-b)
        const dz=clamp(errs[errs.length>>1]*band.w,-maxStep,maxStep)
        if(Math.abs(dz)<.45)continue
        const id=nearestProfileVertex(ctx,points,band.y)
        if(id>=0)candidates.push({id,delta:[0,0,dz],radius:band.r,priority:Math.abs(dz)*band.w*1.2})
      }
    }

    const selected=placeHandles(candidates,points,existingIds,budget)
    if(!selected.length)break

    const origins=selected.map(h=>rig.precisionOffset(layer,h.id))
    const prevPrecision=ctx.s.head.precision?structuredClone(ctx.s.head.precision):undefined
    let accepted=false
    for(const scale of [.85,.55,.3]){
      const nextPoints={...layer.points}
      selected.forEach((h,idx)=>{
        const base=origins[idx]
        nextPoints[h.id]=[
          clamp(base[0]+h.delta[0]*scale,-maxTotal,maxTotal),
          clamp(base[1]+h.delta[1]*scale,-maxTotal,maxTotal),
          clamp(base[2]+h.delta[2]*scale,-maxTotal,maxTotal),
          h.radius
        ]
      })
      guard?.()
      ctx.edit(s=>{s.head.precision={version:1,strength:layer.strength??1,points:nextPoints}},'commit',{panel:true})
      const next=await measureFaceError(ctx,faces)
      if(next&&next.loss<current.loss-.04){
        current=next
        improvedPasses++
        totalHandles=Object.keys(nextPoints).length
        accepted=true
        break
      }
    }
    if(!accepted){
      guard?.()
      ctx.edit(s=>{
        if(prevPrecision===undefined)delete s.head.precision
        else s.head.precision=prevPrecision
      },'commit',{panel:true})
      break
    }
  }

  if(!improvedPasses){
    guard?.()
    ctx.edit(s=>{s.head=startHead},'commit',{panel:true})
    return {changed:false,message:'Precision 3D face kept baseline (error '+initial.loss.toFixed(2)+').'}
  }
  return {
    changed:true,
    handles:totalHandles,
    message:'Precision 3D face ('+totalHandles+' handles): landmark error '+initial.report.meanErrorPercent.toFixed(2)+'% → '+current.report.meanErrorPercent.toFixed(2)+'%, profile '+initial.profileMm.toFixed(1)+' → '+current.profileMm.toFixed(1)+' mm.'
  }
}
