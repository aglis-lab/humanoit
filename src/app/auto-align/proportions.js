import {sliders,adjusted,motionGuard} from '../../precision/solve/parameters.js'

// Controls that move one facial proportion each, best first. The response is
// measured, so the direction of a control does not matter.
const levers={
  eyeWidth:['eyeWidth','eyeSize'],eyeSpacing:['eyeSpace'],noseWidth:['noseWidth'],noseLength:['noseLength'],
  mouthWidth:['mouthWidth'],lipHeight:['lowerLip','upperLip'],jawWidth:['jawWidth'],chinHeight:['chinLength'],
  browHeight:['browHeight','browPeakY','hairBodyY'],faceShape:['faceWidth'],
  eyeOpen:['eyeOpen','lidUpper'],browInner:['browInnerY','hairHead'],browOuter:['browOuterY','hairTail'],upperLip:['upperLip'],
  philtrum:['philtrum','mouthHeight'],chinWidth:['chinWidth'],
  // From the profile, two percent per millimetre.
  browDepth:['browDepth'],noseDepth:['noseDepth'],lipDepth:['mouthDepth'],chinDepth:['chinDepth']
}

// Close the gaps a least-squares fit leaves behind. Move one control, render,
// measure how the proportion answered, and solve for the step. read() returns
// {ratios, score} for the current face or null.
export async function refineProportions(ctx,read,guard,{least=2.5,passes=2}={}){
  let current=await read()
  if(!current)return {changed:false,message:'No face to measure.'}
  const safe=motionGuard(ctx.body.head,ctx.body,ctx.s.head,true),notes=[]
  const gap=(r,id)=>r.ratios.find(v=>v.id===id)?.differencePercent??0
  // Judge the whole face, so one ratio cannot be bought with another.
  const total=r=>r.meanError+.12*r.ratios.reduce((s,v)=>s+Math.min(45,Math.abs(v.differencePercent)),0)
  const put=head=>{guard();ctx.edit(s=>{s.head=head},'commit',{panel:true})}
  const start=structuredClone(current.ratios)
  for(let pass=0;pass<passes;pass++){
    const order=Object.keys(levers).map(id=>[id,Math.abs(gap(current,id))]).filter(([,v])=>v>least).sort((a,b)=>b[1]-a[1])
    if(!order.length)break
    let moved=false
    for(const [id] of order)for(const key of levers[id]){
      const want=gap(current,id)
      if(Math.abs(want)<=least)break
      const base=ctx.s.head,params=sliders(base,false,true).filter(p=>p.key===key)
      if(!params.length)continue
      const lo=Math.max(...params.map(p=>p.lo)),hi=Math.min(...params.map(p=>p.hi))
      if(hi-lo<.5)continue
      const limit=d=>Math.max(lo,Math.min(hi,d)),at=d=>adjusted(base,params,params.map(()=>d))
      const probe=limit(want>0?-6:6)
      if(Math.abs(probe)<1||!safe(at(probe)))continue
      put(at(probe))
      const tried=await read(),slope=tried?(gap(tried,id)-want)/probe:0
      let best=tried&&total(tried)<total(current)?{step:probe,read:tried}:null
      if(Math.abs(slope)>.02){
        // Full steps can trip the blink check. Settle for part of the way.
        for(const share of [.9,.55,.3]){
          const step=limit(Math.max(-40,Math.min(40,-want/slope*share)))
          if(Math.abs(step-probe)<1||!safe(at(step)))continue
          put(at(step))
          const next=await read()
          if(next&&total(next)<total(best?.read??current)-.02){best={step,read:next};break}
        }
      }
      put(best?at(best.step):base)
      if(best){current=best.read;moved=true}
    }
    if(!moved)break
  }
  for(const {id,differencePercent:a} of start){
    const b=gap(current,id)
    if(Math.abs(a-b)>=1)notes.push(id+' '+a+'% → '+b+'%')
  }
  return {changed:notes.length>0,message:notes.length?'Proportions: '+notes.join(', ')+'.':'Proportions already match.'}
}
