// Pure likeness measurements between reference landmarks and landmarks
// detected on a render of the character. Points use MediaPipe order in image
// heights about the centre with y up, as returned by auto-align/detect.js.

const ring=(...ids)=>ids
export const faceRegions={
  leftEye:{label:'Eye (image left)',ids:ring(33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246)},
  rightEye:{label:'Eye (image right)',ids:ring(263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466)},
  leftBrow:{label:'Brow (image left)',ids:ring(70,63,105,66,107,55,65,52,53,46)},
  rightBrow:{label:'Brow (image right)',ids:ring(300,293,334,296,336,285,295,282,283,276)},
  nose:{label:'Nose',ids:ring(1,2,4,5,6,19,94,98,327,168,195,197,48,278,64,294,240,460)},
  mouth:{label:'Mouth',ids:ring(61,146,91,181,84,17,314,405,321,375,291,409,270,269,267,0,37,39,40,185)},
  jaw:{label:'Jaw and face outline',ids:ring(10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,
    148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109)}
}
// Ratios a viewer reads first. Each is a distance divided by a reference length.
const faceRatios=[
  ['faceShape','Face width / height',[234,454],[10,152]],
  ['eyeSpacing','Inner eye gap / face width',[133,362],[234,454]],
  ['eyeWidth','Eye width / face width',[33,133],[234,454]],
  ['noseWidth','Nose width / face width',[64,294],[234,454]],
  ['noseLength','Nose length / face height',[168,2],[10,152]],
  ['mouthWidth','Mouth width / face width',[61,291],[234,454]],
  ['lipHeight','Lip height / face height',[0,17],[10,152]],
  ['jawWidth','Jaw width / face width',[172,397],[234,454]],
  ['chinHeight','Chin height / face height',[17,152],[10,152]],
  ['browHeight','Brow to eye / face height',[105,159],[10,152]],
  // Small distances that carry the expression: hooded or wide eyes, a frown.
  ['eyeOpen','Eye opening / eye width',[159,145],[33,133]],
  ['browInner','Inner brow to eye / face height',[55,133],[10,152]],
  ['browOuter','Outer brow to eye / face height',[46,33],[10,152]],
  ['upperLip','Upper lip / face height',[0,13],[10,152]],
  ['philtrum','Nose to lip / face height',[2,0],[10,152]],
  ['chinWidth','Chin width / face width',[176,400],[234,454]]
]
const bodyRatios=[
  ['shoulders','Shoulder width',[11,12]],
  ['hips','Hip width',[23,24]],
  ['torso','Shoulder to hip',['shoulders','hips']],
  ['upperArm','Upper arm',[11,13],[12,14]],
  ['forearm','Forearm',[13,15],[14,16]],
  ['thigh','Thigh',[23,25],[24,26]],
  ['shin','Shin',[25,27],[26,28]],
  ['head','Nose to shoulders',[0,'shoulders']]
]
export const regionAdvice={
  leftEye:'humanoit_fit_references target face, scope eyes, then humanoit_fit_portrait stage eyes',
  rightEye:'humanoit_fit_references target face, scope eyes, then humanoit_fit_portrait stage eyes',
  leftBrow:'humanoit_fit_portrait stage brows',rightBrow:'humanoit_fit_portrait stage brows',
  nose:'humanoit_fit_references target face, scope shape',
  mouth:'humanoit_fit_references target face, scope mouth, then humanoit_fit_portrait stage lips',
  jaw:'humanoit_fit_references target face, scope shape',
  body:'humanoit_fit_references target body, scope body',
  pose:'humanoit_fit_references target body, scope pose'
}

const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const round=(v,n=2)=>Number(v.toFixed(n))
export const likenessScore=meanPercent=>Math.round(100*Math.exp(-Math.max(0,meanPercent)/10))

// Least-squares similarity transform (scale, rotation, translation) from
// src to dst. Umeyama in 2D with complex numbers. No reflection.
export function similarity(src,dst){
  const n=src.length
  if(n<2||dst.length!==n)throw Error('Need matching point sets.')
  let sx=0,sy=0,dx=0,dy=0
  for(let i=0;i<n;i++){sx+=src[i].x;sy+=src[i].y;dx+=dst[i].x;dy+=dst[i].y}
  sx/=n;sy/=n;dx/=n;dy/=n
  let a=0,b=0,norm=0
  for(let i=0;i<n;i++){
    const px=src[i].x-sx,py=src[i].y-sy,qx=dst[i].x-dx,qy=dst[i].y-dy
    a+=px*qx+py*qy;b+=px*qy-py*qx;norm+=px*px+py*py
  }
  if(!(norm>0))throw Error('Degenerate point set.')
  const c=a/norm,s=b/norm
  return {c,s,tx:dx-(c*sx-s*sy),ty:dy-(s*sx+c*sy),scale:Math.hypot(c,s),rotation:Math.atan2(s,c)}
}
export const transform=(t,p)=>({x:t.c*p.x-t.s*p.y+t.tx,y:t.s*p.x+t.c*p.y+t.ty})

function usable(points,ids,min=.5){return ids.every(i=>points[i]&&Number.isFinite(points[i].x)&&Number.isFinite(points[i].y)&&(points[i].confidence??1)>=min)}

export function faceLikeness(reference,model){
  if(!(reference?.length>=468)||!(model?.length>=468))throw Error('Need a detected face in both images.')
  const ids=[...new Set(Object.values(faceRegions).flatMap(r=>r.ids))].filter(i=>usable(reference,[i],.01)&&usable(model,[i],.01))
  if(ids.length<60)throw Error('Too few shared face landmarks. Use a clear front portrait.')
  const t=similarity(ids.map(i=>reference[i]),ids.map(i=>model[i]))
  const mapped=reference.map(p=>transform(t,p))
  const iod=dist(model[33],model[263])
  if(!(iod>0))throw Error('Eyes not found in the render.')
  const regions=Object.entries(faceRegions).map(([id,{label,ids}])=>{
    const errors=ids.map(i=>dist(mapped[i],model[i])/iod*100)
    return {id,label,errorPercent:round(errors.reduce((a,b)=>a+b,0)/errors.length)}
  })
  const meanError=regions.reduce((a,r)=>a+r.errorPercent,0)/regions.length
  const ratios=faceRatios.map(([id,label,[a,b],[c,d]])=>{
    const ref=dist(reference[a],reference[b])/dist(reference[c],reference[d])
    const fit=dist(model[a],model[b])/dist(model[c],model[d])
    return {id,label,reference:round(ref,3),model:round(fit,3),differencePercent:round((fit-ref)/ref*100,1)}
  }).filter(r=>Number.isFinite(r.reference)&&Number.isFinite(r.model))
  const worst=[...regions].sort((a,b)=>b.errorPercent-a.errorPercent)
  return {
    kind:'face',score:likenessScore(meanError),meanErrorPercent:round(meanError),unit:'% of eye distance',
    regions,ratios,worst:worst[0].id,
    next:worst.filter(r=>r.errorPercent>=Math.max(3,meanError)).slice(0,3).map(r=>({region:r.id,tool:regionAdvice[r.id]})),
    mapped
  }
}

function joint(points,key){
  if(key==='shoulders'||key==='hips'){
    const [a,b]=key==='shoulders'?[11,12]:[23,24]
    if(!usable(points,[a,b]))return null
    return {x:(points[a].x+points[b].x)/2,y:(points[a].y+points[b].y)/2}
  }
  return usable(points,[key])?points[key]:null
}
function segment(points,[a,b]){
  const p=joint(points,a),q=joint(points,b)
  return p&&q?dist(p,q):null
}
function bodyScale(points){
  const top=joint(points,'shoulders'),feet=[27,28].filter(i=>usable(points,[i]))
  if(!top||!feet.length)return null
  const y=feet.reduce((s,i)=>s+points[i].y,0)/feet.length
  return Math.abs(top.y-y)||null
}

export function bodyLikeness(reference,model,silhouette){
  if(!(reference?.length>=33)||!(model?.length>=33))throw Error('Need a detected pose in both images.')
  const rs=bodyScale(reference),ms=bodyScale(model)
  if(!rs||!ms)throw Error('Show the shoulders and ankles in both images.')
  const ratios=[]
  for(const [id,label,...pairs] of bodyRatios){
    const value=points=>{
      const lengths=pairs.map(pair=>segment(points,pair)).filter(v=>v!=null)
      return lengths.length?lengths.reduce((a,b)=>a+b,0)/lengths.length:null
    }
    const ref=value(reference),fit=value(model)
    if(ref==null||fit==null||!(ref>0))continue
    const r=ref/rs,m=fit/ms
    ratios.push({id,label,reference:round(r,3),model:round(m,3),differencePercent:round((m-r)/r*100,1)})
  }
  if(ratios.length<3)throw Error('Too few visible body landmarks. Show the full figure.')
  const meanError=ratios.reduce((a,r)=>a+Math.abs(r.differencePercent),0)/ratios.length
  const iou=silhouette?round(silhouette,3):undefined
  // Clothing and hair widen a photo silhouette. Weight it lightly.
  const blended=iou==null?meanError:.7*meanError+.3*(1-iou)*40
  const worst=[...ratios].sort((a,b)=>Math.abs(b.differencePercent)-Math.abs(a.differencePercent))
  return {
    kind:'body',score:likenessScore(blended),meanErrorPercent:round(meanError),unit:'% of shoulder-to-ankle height',
    ratios,...(iou!=null&&{silhouetteIoU:iou}),worst:worst[0].id,
    next:Math.abs(worst[0].differencePercent)>=4?[{region:'body',tool:regionAdvice.body}]:[]
  }
}

// Scan a segmentation sampler (x,y in image heights, y up) to find the
// figure's vertical extent and horizontal centre.
export function maskFrame(inside,ratio,rows=160){
  let top=null,bottom=null,sum=0,count=0
  const cols=Math.max(8,Math.round(rows*ratio))
  for(let r=0;r<rows;r++){
    const y=.5-(r+.5)/rows
    for(let c=0;c<cols;c++){
      const x=((c+.5)/cols-.5)*ratio
      if(inside(x,y)){
        top??=y;bottom=y;sum+=x;count++
      }
    }
  }
  if(!count||top===bottom)return null
  return {top,bottom,cx:sum/count,height:top-bottom}
}

// Intersection over union of two figures after normalizing each to unit
// height and centring it. Measures overall build, not pose.
export function silhouetteIoU(refInside,refFrame,modelInside,modelFrame,samples=96){
  if(!refFrame||!modelFrame)return null
  let both=0,either=0
  for(let r=0;r<samples;r++){
    const v=(r+.5)/samples
    for(let c=0;c<samples;c++){
      const u=((c+.5)/samples-.5)*1.2
      const a=refInside(refFrame.cx+u*refFrame.height,refFrame.top-v*refFrame.height)
      const b=modelInside(modelFrame.cx+u*modelFrame.height,modelFrame.top-v*modelFrame.height)
      if(a&&b)both++
      if(a||b)either++
    }
  }
  return either?both/either:null
}
