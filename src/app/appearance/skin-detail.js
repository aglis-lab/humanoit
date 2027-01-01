import {blur,raster,sample} from '../../hair-studio/views/raster.js'

// Open skin on the cheeks, forehead and nose, away from brows, lips and nostrils.
const spots=[50,280,205,425,117,346,9,151,108,337,69,299,195]
// Too much oil shows first as white patches on the flanks of the nose. The
// tip shines in most photos, so it says little.
const nose=[129,358,126,355,217,437,198,420,174,399,193,417]
const at=(list,q)=>list[Math.max(0,Math.min(list.length-1,Math.round(q*(list.length-1))))]
const gray=(rgba,w,h)=>{
  const out=raster(w,h)
  for(let i=0;i<w*h;i++)out.data[i]=(.2126*rgba[4*i]+.7152*rgba[4*i+1]+.0722*rgba[4*i+2])/255
  return out
}
// Spots where the photo shows skin rather than hair or a beard.
export function openSpots(view){
  const {marks,w,h,scale}=view
  return spots.filter(id=>{
    const p=marks?.points[id]
    if(!p)return false
    const u=(p.x/marks.ratio+.5)*w,v=(.5-p.y)*h
    return u>0&&v>0&&u<w-1&&v<h-1&&sample(view.distance,u,v)<-6*scale&&!(view.beard&&sample(view.beard,u,v)>.08)
  })
}
// Fine contrast in the skin, split into bright glints and dark pores, and how
// far the broad shine rises above the skin around it.
export function measureSkinDetail({points,ratio},{data,width:w,height:h},scale,ids){
  const g=gray(data,w,h),near=blur(g,.8*scale),broad=blur(g,1.4*scale),radius=6*scale,levels=[]
  let up=0,down=0,n=0
  for(const id of ids){
    const p=points[id]
    if(!p)continue
    const cx=(p.x/ratio+.5)*w,cy=(.5-p.y)*h,fine=[]
    for(let y=Math.ceil(cy-radius);y<=cy+radius;y++)for(let x=Math.ceil(cx-radius);x<=cx+radius;x++){
      if(x<0||y<0||x>=w||y>=h||(x-cx)**2+(y-cy)**2>radius**2)continue
      const i=y*w+x
      fine.push((g.data[i]-near.data[i])/Math.max(.04,near.data[i]));levels.push(broad.data[i])
    }
    if(fine.length<60)continue
    // Percentiles, so a few freckles or moles do not count as texture.
    fine.sort((a,b)=>a-b)
    up+=at(fine,.92);down-=at(fine,.08);n++
  }
  if(n<3)return null
  levels.sort((a,b)=>a-b)
  const middle=Math.max(.02,at(levels,.5)),hot=[]
  for(const id of nose){
    const p=points[id]
    if(!p)continue
    const cx=(p.x/ratio+.5)*w,cy=(.5-p.y)*h,r=3*scale
    for(let y=Math.ceil(cy-r);y<=cy+r;y++)for(let x=Math.ceil(cx-r);x<=cx+r;x++)if(x>=0&&y>=0&&x<w&&y<h)hot.push(broad.data[y*w+x])
  }
  hot.sort((a,b)=>a-b)
  return {up:up/n,down:down/n,shine:at(levels,.96)/middle-1,glare:hot.length?at(hot,.95)/middle-1:0}
}
const gap=(a,b,least)=>Math.abs(Math.log(Math.max(least,a)/Math.max(least,b)))
export const skinDetailError=(a,b)=>gap(a.up,b.up,.002)+gap(a.down,b.down,.002)+.6*gap(a.shine,b.shine,.03)
  // More glare than the photo looks like plastic. Less is only a little matte.
  +4*Math.max(0,(b.glare??0)-(a.glare??0)-.05)

// Three amounts from 0 to 1 instead of a dozen sliders that trade off.
export function skinDetailLook([relief,grain,oil]){
  const pct=(lo,hi,t)=>Math.round(lo+(hi-lo)*t)
  return {skinTexture:pct(45,100,relief),skinNormal:pct(40,100,relief),skinCrevice:pct(40,95,relief),skinPoreScale:pct(92,128,relief),
    skinGrain:pct(0,100,grain),skinPoreZone:pct(4,34,grain),
    // Studio light strikes the nose from the side. Strong reflection there
    // burns white patches long before the cheeks shine like the photo.
    skinOil:pct(10,34,oil),skinSpecular:pct(20,30,oil),skinCheekOil:pct(8,66,oil),skinZone:pct(12,30,oil),
    skinOilBreak:pct(30,88,oil),skinRoughness:pct(64,52,oil),skinGloss:pct(42,60,oil)}
}
// read() renders the character and measures the same spots.
export async function fitSkinDetail(ctx,target,read,guard){
  const keys=Object.keys(skinDetailLook([0,0,0])),before=Object.fromEntries(keys.map(k=>[k,ctx.s.look[k]]))
  const put=set=>ctx.edit(s=>{for(const [k,v] of Object.entries(set))if(v===undefined)delete s.look[k];else s.look[k]=v},'commit',{panel:true})
  const first=await read()
  if(!first)return {changed:false,message:'Skin is covered or too small to compare.'}
  const start=skinDetailError(target,first)
  const trial=async mix=>{
    guard()
    put(skinDetailLook(mix))
    const now=await read()
    return now?skinDetailError(target,now):Infinity
  }
  let mix=[.5,.4,.35],best
  try{
    best=await trial(mix)
    for(let step=.3;step>.06;step*=.5)for(let k=0;k<3;k++)for(const sign of [1,-1]){
      const next=mix.map((v,j)=>j===k?Math.max(0,Math.min(1,v+sign*step)):v)
      if(next[k]===mix[k])continue
      const error=await trial(next)
      if(error<best-.01){best=error;mix=next;break}
    }
  }catch(e){put(before);throw e}
  const changed=best<start
  put(changed?skinDetailLook(mix):before)
  return {changed,message:'Skin detail error '+start.toFixed(2)+' → '+Math.min(start,best).toFixed(2)+'.'}
}

// The skin fit samples the chin and jaw. On a bearded face that would dye the
// skin with beard, so paint those pixels with the bare skin around them.
export function shave(rgba,view){
  const {w,h,scale,beard,face,distance}=view
  if(!beard)return null
  const cover=raster(w,h),bare=raster(w,h)
  for(let i=0;i<w*h;i++)cover.data[i]=beard.data[i]>.1?1:0
  const wide=blur(cover,1.5*scale),out=new Uint8ClampedArray(rgba)
  for(let i=0;i<w*h;i++)bare.data[i]=face.data[i]>.8&&wide.data[i]<.04&&distance.data[i]<-3*scale?1:0
  const channels=[0,1,2].map(c=>{const r=raster(w,h);for(let i=0;i<w*h;i++)r.data[i]=rgba[4*i+c]*bare.data[i];return r})
  const open=new Float32Array(w*h).fill(1),fill=[0,1,2].map(()=>new Float32Array(w*h))
  // Take the nearest skin first and reach further only where there is none.
  for(const size of [3,7,16,36]){
    const weight=blur(bare,size*scale),soft=channels.map(r=>blur(r,size*scale))
    for(let i=0;i<w*h;i++){
      if(!open[i])continue
      const t=open[i]*Math.min(1,weight.data[i]/.12)
      if(weight.data[i]<1e-4)continue
      for(let c=0;c<3;c++)fill[c][i]+=t*soft[c].data[i]/weight.data[i]
      open[i]-=t
    }
  }
  let painted=0
  for(let i=0;i<w*h;i++){
    const t=Math.min(1,wide.data[i]*3),known=1-open[i]
    if(t<.02||known<.05)continue
    painted++
    for(let c=0;c<3;c++)out[4*i+c]=rgba[4*i+c]*(1-t)+t*fill[c][i]/known
  }
  return painted?out:null
}
