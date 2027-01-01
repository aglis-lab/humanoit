import {cutDepth,measureCurl} from '../../hair-studio/views/coils.js'
import {outline,rowAt} from '../../hair-studio/views/shell.js'
import {lowestHair} from '../../hair-studio/views/grow.js'
import {allPresets} from '../../head/catalog.js'
import {headPoints} from './view-render.js'

const median=list=>list.sort((a,b)=>a-b)[list.length>>1]
// Millimetres from the head to where a cropped cut says it should end. Positive
// means the head is too large. Null when the photo does not show it.
export function skullGap(views,points){
  const straight=views.filter(v=>Math.max(Math.abs(v.toward[0]),Math.abs(v.toward[2]))>.96),depth=cutDepth(straight)
  const edge=(view,side)=>{const rows=outline(view);return y=>side*rows[side>0?'hi':'lo'][Math.floor(rowAt(y))]}
  // Close cuts sit on the skin. Solid ones stand up at least this far.
  const hair=p=>2+7*(depth?.(p)??.5)
  const extent=(y,along)=>{let far=0;for(let i=0;i<points.length;i+=3)if(Math.abs(points[i+1]-y)<3)far=Math.max(far,along(points,i));return far}
  const gaps=(from,to,measure)=>{const out=[];for(let y=from;y<=to;y+=4){const v=measure(y);if(Number.isFinite(v))out.push(v)}return out.length>3?median(out):null}
  const front=views.find(v=>v.toward[2]>.96),side=views.find(v=>Math.abs(v.toward[0])>.96)
  // Above the ears and below the turn of the crown.
  const width=front&&gaps(28,64,y=>{
    const out=(edge(front,1)(y)+edge(front,-1)(y))/2,far=extent(y,(p,i)=>Math.abs(p[i]))
    return far-(out-hair([far,y,0]))
  })
  const behind=side&&gaps(4,64,y=>{
    // The face looks along toward, so the back is the other end of right.
    const out=edge(side,side.right[2]>0?-1:1)(y),far=extent(y,(p,i)=>-p[i+2])
    return far-(out-hair([0,y,-far]))
  })
  return {width:width??null,depth:behind??null}
}
export const cropped=views=>measureCurl(views)>.5&&Math.min(...views.map(lowestHair))>-135

// Photos of long hair hide the skull. A crop outlines it within millimetres, so
// the breadth and depth that no landmark sees are solved from there.
export function fitSkull(ctx,placed,guard,{least=1.2}={}){
  const notes=[],read=()=>skullGap(placed(),headPoints(ctx))
  if(!cropped(placed()))return {changed:false,message:'Long hair hides the skull.'}
  for(const [key,axis] of [['temples','width'],['skullDepth','depth']]){
    const start=read()[axis]
    if(start===null||Math.abs(start)<=least)continue
    const base=ctx.s.head,own=base.values?.[key]??allPresets[base.preset]?.values?.[key]??0
    const put=v=>{guard();ctx.edit(s=>{s.head={...base,values:{...base.values,[key]:v}}},'commit',{panel:true})}
    // Two secant steps from a small trial.
    let at=own,gap=start,best=[Math.abs(start),own],step=start>0?-20:20
    if(key==='skullDepth'&&Math.abs(own+step)>100)step=-step
    for(let i=0;i<3;i++){
      const next=Math.round(Math.max(-90,Math.min(90,at+step)))
      if(next===at)break
      put(next)
      const now=read()[axis]
      if(now===null)break
      if(Math.abs(now)<best[0])best=[Math.abs(now),next]
      const slope=(now-gap)/(next-at)
      at=next;gap=now
      if(Math.abs(slope)<.005||Math.abs(gap)<.4)break
      step=-gap/slope
    }
    put(best[1])
    if(best[1]!==own)notes.push(axis+' '+start.toFixed(1)+' → '+(read()[axis]??0).toFixed(1)+' mm')
  }
  return {changed:notes.length>0,message:notes.length?'Skull '+notes.join(', ')+' from the cut.':'The skull already fits the cut.'}
}
