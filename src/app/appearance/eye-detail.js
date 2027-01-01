import {lashSettings} from '../../portrait/head-properties.js'
import {paintEye} from '../../portrait/eye-settings.js'
import {lab,deltaE,parseHex,hex} from '../../hair-studio/views/pigment.js'

const lids=[
  {upper:[161,160,159,158,157],lower:[163,144,145,153,154],corners:[33,133],iris:468},
  {upper:[388,387,386,385,384],lower:[390,373,374,380,381],corners:[263,362],iris:473}
]
const linear=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}
const luma=c=>.2126*c[0]+.7152*c[1]+.0722*c[2]
// Iris color and lash darkness at the same landmarks in a photo or a render.
export function measureEyes({points,ratio},{data,width,height}){
  const pixel=(x,y)=>{
    const i=Math.floor((.5+x/ratio)*width),j=Math.floor((.5-y)*height)
    if(i<0||j<0||i>=width||j>=height)return null
    const k=4*(j*width+i)
    return [linear(data[k]),linear(data[k+1]),linear(data[k+2])]
  }
  const iris=[],upper=[],lower=[]
  for(const eye of lids){
    const [a,b]=eye.corners.map(i=>points[i]),span=Math.hypot(a.x-b.x,a.y-b.y)
    const centre=points[eye.iris],rim=points[eye.iris+1]
    if(!(span*height>24))continue
    if(centre&&rim){
      const r=Math.hypot(centre.x-rim.x,centre.y-rim.y)
      const top=points[eye.upper[2]].y,bottom=points[eye.lower[2]].y
      for(let i=0;i<72;i++)for(const s of [.5,.62,.74]){
        const angle=i*Math.PI/36,x=centre.x+r*s*Math.cos(angle),y=centre.y+r*s*Math.sin(angle)
        // Skip the lid shadow above and the tear line below.
        if(y>top-.18*(top-bottom)||y<bottom+.1*(top-bottom))continue
        const c=pixel(x,y)
        if(c)iris.push(c)
      }
    }
    for(const [ids,sign,list] of [[eye.upper,1,upper],[eye.lower,-1,lower]])for(const i of ids){
      const p=points[i],band=[]
      for(let s=.015;s<=.13;s+=.012){const c=pixel(p.x,p.y+sign*s*span);if(c)band.push(luma(c))}
      const skin=pixel(p.x,p.y+sign*.34*span)
      if(skin&&band.length)list.push(1-Math.min(1,band.reduce((x,y)=>x+y,0)/band.length/Math.max(.01,luma(skin))))
    }
  }
  if(iris.length<30||!upper.length)return null
  // Drop reflections before taking the median.
  iris.sort((x,y)=>luma(x)-luma(y))
  const kept=iris.slice(Math.floor(.08*iris.length),Math.ceil(.82*iris.length))
  const middle=[0,1,2].map(c=>kept.map(v=>v[c]).sort((x,y)=>x-y)[kept.length>>1])
  const mean=list=>list.reduce((x,y)=>x+y,0)/list.length
  return {iris:middle,upper:mean(upper),lower:mean(lower)}
}
const irisError=(a,b)=>deltaE(lab(a.iris),lab(b.iris))
const lashError=(a,b)=>45*Math.abs(a.upper-b.upper)+25*Math.abs(a.lower-b.lower)
const limit=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))

// read() renders the current character and measures it. Color and lashes have
// separate loops, so an overshoot in one cannot stop the other.
export async function fitEyeDetail(ctx,target,read,guard){
  let current=await read()
  if(!current)return {changed:false,message:'Eyes are covered or too small to compare.'}
  // The skin fit can leave theatrical lashes, too far out for the steps below.
  const lash=lashSettings(ctx.s.look.creatorLashes),calm={...lash,UpperLength:limit(lash.UpperLength,.26,.46),LowerLength:limit(lash.LowerLength,.1,.3),FibreWidth:limit(lash.FibreWidth,.2,.66)}
  const start=[irisError(target,current),lashError(target,current)]
  if(calm.UpperLength!==lash.UpperLength||calm.LowerLength!==lash.LowerLength||calm.FibreWidth!==lash.FibreWidth){
    guard()
    ctx.edit(s=>{s.look.eyeSource='studio';s.look.creatorLashes=calm},'commit',{panel:true})
    current=await read()??current
  }
  const end=[irisError(target,current),lashError(target,current)]
  async function solve(k,error,change){
    let rate=1
    for(let pass=0;pass<8&&end[k]>1.5;pass++){
      const {look}=ctx.s,before=structuredClone({eyeColor:look.eyeColor,eyeSides:look.eyeSides,eyeSource:look.eyeSource,creatorLashes:look.creatorLashes})
      guard()
      ctx.edit(s=>change(s.look,current,rate),'commit',{panel:true})
      const next=await read(),value=next?error(target,next):Infinity
      if(value<end[k]-.15){end[k]=value;current=next;continue}
      ctx.edit(s=>{for(const [key,v] of Object.entries(before))if(v===undefined)delete s.look[key];else s.look[key]=v},'commit',{panel:true})
      // Overshot. Try a smaller step from the same place.
      rate*=.5
      if(rate<.12)break
    }
  }
  await solve(1,lashError,(look,now,rate)=>{
    const lash=lashSettings(look.creatorLashes),up=rate*(target.upper-now.upper),low=rate*(target.lower-now.lower)
    look.eyeSource='studio'
    // Only darkness is measured, and length can fake it in both directions.
    // Hold length to a natural range and let width and pigment do the rest.
    look.creatorLashes={...lash,UpperLength:limit(lash.UpperLength+.5*up,.26,.46),LowerLength:limit(lash.LowerLength+.7*low,.1,.3),
      FibreWidth:limit(lash.FibreWidth+.9*up,.2,.66),Melanin:limit(lash.Melanin+.6*up,.2,1)}
  })
  await solve(0,irisError,(look,now,rate)=>{
    look.eyeSource='studio'
    paintEye(look,'both','eyeColor',hex(parseHex(look.eyeColor??'#845229').map((v,c)=>
      limit(v*limit((target.iris[c]+.003)/(now.iris[c]+.003),.5,2)**(.85*rate),.002,.9))))
  })
  return {changed:end.some((v,k)=>v<start[k]),
    message:'Iris ΔE '+start[0].toFixed(1)+' → '+end[0].toFixed(1)+', lash error '+start[1].toFixed(1)+' → '+end[1].toFixed(1)+'.'}
}
