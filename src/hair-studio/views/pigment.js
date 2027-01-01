import {pixelX,pixelY,inFrame} from './camera.js'
import {sample} from './raster.js'
import {clamp} from '../../math/mesh.js'

const linear=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}
const encode=v=>Math.round(255*Math.max(0,Math.min(1,v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055)))
export const hex=rgb=>'#'+rgb.map(v=>encode(v).toString(16).padStart(2,'0')).join('')
export const parseHex=c=>[1,3,5].map(i=>linear(parseInt(c.slice(i,i+2),16)))

// CIE Lab under D65, from linear sRGB.
export function lab([r,g,b]){
  const f=t=>t>.008856?Math.cbrt(t):7.787*t+16/116
  const x=f((.4124*r+.3576*g+.1805*b)/.95047),y=f(.2126*r+.7152*g+.0722*b),z=f((.0193*r+.1192*g+.9505*b)/1.08883)
  return [116*y-16,500*(x-y),200*(y-z)]
}
export const deltaE=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])

const luma=c=>.2126*c[0]+.7152*c[1]+.0722*c[2]
function band(list,lo,hi){
  if(!list.length)return null
  list.sort((a,b)=>luma(a)-luma(b))
  const a=Math.floor(list.length*lo),b=Math.max(a+1,Math.ceil(list.length*hi)),sum=[0,0,0]
  for(const c of list.slice(a,b))for(let d=0;d<3;d++)sum[d]+=c[d]
  return sum.map(v=>v/(b-a))
}

// Shadow, body and highlight color of the hair, whole and by height. Edges
// are skipped because the backdrop bleeds into them.
export function hairTones(view,{top=Infinity,bottom=-Infinity}={}){
  const {w,h,rgb,distance}=view,list=[],step=2,margin=2.5*(view.scale??1)
  for(let y=0;y<h;y+=step){
    const mm=view.scale?(view.cy-y)/view.scale:0
    if(mm>top||mm<bottom)continue
    for(let x=0;x<w;x+=step){
      const i=y*w+x
      if(distance.data[i]<margin)continue
      list.push([linear(rgb[4*i]),linear(rgb[4*i+1]),linear(rgb[4*i+2])])
    }
  }
  if(list.length<40)return null
  const shares=[[.05,.3],[.3,.75],[.78,.97]].map(([a,b])=>band(list,a,b))
  return {shadow:shares[0],body:shares[1],light:shares[2],count:list.length}
}

// How bright each guide runs in the photos relative to its surroundings.
// Painted highlights and lowlights follow whole locks, not single pixels.
export function guideTones(views,src,stride,origin){
  const count=src.length/stride,out=new Float32Array(count).fill(NaN),samples=[]
  for(let i=0;i<count;i++){
    let sum=0,total=0
    for(let k=9;k<stride;k+=3){
      const p=[0,1,2].map(d=>1000*(src[i*stride+k+d]-origin[d]))
      const length=Math.hypot(...p)||1
      for(const view of views){
        const facing=(p[0]*view.toward[0]+p[2]*view.toward[2])/length
        if(facing<.4)continue
        const u=pixelX(view,p),v=pixelY(view,p)
        if(!inFrame(view,u,v)||sample(view.distance,u,v)<view.scale)continue
        const local=sample(view.gray,u,v),around=sample(view.soft,u,v)
        sum+=facing*(local-around);total+=facing
      }
    }
    if(total>1){out[i]=sum/total;samples.push(out[i])}
  }
  return {values:out,samples:samples.sort((a,b)=>a-b)}
}

// Brightness along every strand against the hair around it, where a photo can
// see it. The streaks between locks are finer than any lock the guides carry,
// and one shade per strand would average them away. 128 is neutral.
export function strandTones(views,fibers,stride,origin,visible,rng,{gain=3.6}={}){
  const knots=stride/3,count=fibers.length/stride,out=new Uint8Array(count*knots),p=[0,0,0]
  // Hair under a jaw or behind the neck sits in broad shade no strand light
  // reaches. Keep a third of that difference as well as the local streaks.
  const whole=views.map(view=>{
    let sum=0,n=0
    for(let i=0;i<view.gray.data.length;i+=7)if(view.distance.data[i]>view.scale){sum+=view.gray.data[i];n++}
    return sum/Math.max(1,n)
  })
  // Some sides are lit more than others. Part of that is the hair itself.
  const common=Math.exp(whole.reduce((s,v)=>s+Math.log(v+.02),0)/whole.length)
  const level=whole.map(v=>Math.sqrt((v+.02)*common))
  const row=new Float32Array(knots)
  for(let i=0;i<count;i++){
    // Hidden strands are the shade between the locks.
    const hidden=Math.log(.5+.3*rng())
    // Single hairs differ too, below what a photo of a whole head resolves.
    const own=.95*(rng()+rng()-1)
    for(let j=0;j<knots;j++){
      let sum=0,total=0
      for(let d=0;d<3;d++)p[d]=1000*(fibers[i*stride+3*j+d]-origin[d])
      for(const [v,view] of views.entries()){
        const x=pixelX(view,p),y=pixelY(view,p)
        if(!inFrame(view,x,y)||sample(view.distance,x,y)<view.scale)continue
        const weight=visible(v,p)**2
        if(weight<.05)continue
        const around=sample(view.soft,x,y)+.02
        sum+=weight*(gain*Math.log((sample(view.gray,x,y)+.02)/around)+.4*Math.log(around/level[v]));total+=weight
      }
      const seen=Math.min(1,total*1.4)
      row[j]=(total?sum/total*seen:0)+hidden*(1-seen)
    }
    for(let j=0;j<knots;j++){
      const tone=own+.25*row[Math.max(0,j-1)]+.5*row[j]+.25*row[Math.min(knots-1,j+1)]
      out[i*knots+j]=Math.round(128*clamp(Math.exp(tone),.2,1.98))
    }
  }
  return out
}
