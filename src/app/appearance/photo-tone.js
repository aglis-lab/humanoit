import {blur,raster,sample as at} from '../../hair-studio/views/raster.js'
import {mapSize as N,packFaceMap,toneRange,unpackFaceMap} from '../../skin/face-map.js'
import {location,readAtlas,unwrap} from './transfer.js'
import {distance} from '../auto-align/view-render.js'

const mm=N/180
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v))
const ramp=(a,b,v)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t)}
const linear=v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4
const field=()=>raster(N,N)
const middle=list=>list.sort((a,b)=>a-b)[list.length>>1]??0

// Where every head vertex lands in the render, and where the same spot is in
// the photo. Landmarks found in both images close the last millimetres.
export function pairPixels(body,points,view,shown){
  const {w,h,scale,cx,cy,right,toward}=view,pull=[]
  const place=(marks,id)=>{const p=marks.points[id];return [(p.x/marks.ratio+.5)*w,(.5-p.y)*h]}
  for(let id=0;id<468;id++)if(view.marks.points[id]&&shown.points[id]){
    const a=place(shown,id),b=place(view.marks,id)
    pull.push([a[0],a[1],b[0]-a[0],b[1]-a[1]])
  }
  const reach=2*(7*scale)**2
  return unwrap(body,id=>{
    const p=[points[3*id],points[3*id+1],points[3*id+2]]
    // The render has a real lens, so near parts look larger.
    const near=1000*distance/(1000*distance-(p[0]*toward[0]+p[2]*toward[2]))
    const u=w/2+((p[0]*right[0]+p[2]*right[2])*scale+cx-w/2)*near,v=h/2+(cy-h/2-p[1]*scale)*near
    let dx=0,dy=0,sum=1e-6
    for(const [x,y,a,b] of pull){
      const k=Math.exp(-((u-x)**2+(v-y)**2)/reach)
      dx+=k*a;dy+=k*b;sum+=k
    }
    return {u,v,px:u+dx/sum,py:v+dy/sum}
  })
}

// Bare, lit skin. Hair, brows, eyes, lips, nostrils and beard are filled in
// from the skin around them.
export function toneWeight(uv,view,goal){
  const cheeks=[],out=field(),{scale}=view
  for(let i=0;i<N*N;i++){
    const [x,y]=location(i)
    if(goal[i]&&Math.hypot((Math.abs(x)-37)/13,(y+18)/9)<1)cheeks.push(goal[i][1])
  }
  if(cheeks.length<200)return null
  const level=middle(cheeks),oval=(x,y,cx,cy,a,b)=>Math.hypot((x-cx)/a,(y-cy)/b)
  for(let i=0;i<N*N;i++){
    if(!goal[i]||uv.depth[i]<56)continue
    const [sx,y]=location(i),x=Math.abs(sx),u=uv.px[i],v=uv.py[i]
    if(view.face&&at(view.face,u,v)<.8||view.distance&&at(view.distance,u,v)>-3*scale||view.beard&&at(view.beard,u,v)>.08)continue
    if(oval(x,y,32,12,23,13)<1||oval(x,y,31,29,30,10)<1||oval(x,y,0,-62,31,14)<1||oval(x,y,8,-35,11,6)<1)continue
    out.data[i]=ramp(.35,.6,goal[i][1]/level)
  }
  // Stay clear of every edge. Hair and shadow bleed over it.
  const near=blur(out,1.8*mm)
  for(let i=0;i<N*N;i++)out.data[i]*=ramp(.82,.99,near.data[i])
  // A sliver by the ear or under the lip would read as a smudge.
  const wide=blur(out,6*mm)
  for(let i=0;i<N*N;i++)out.data[i]*=ramp(.22,.42,wide.data[i])
  return out
}

function average(values,weight,sigma){
  const part=field()
  for(let i=0;i<N*N;i++)part.data[i]=values.data[i]*weight.data[i]
  const a=blur(part,sigma),b=blur(weight,sigma)
  for(let i=0;i<N*N;i++)a.data[i]=b.data[i]>1e-3?a.data[i]/b.data[i]:0
  return {values:a,weight:b}
}
// Shine adds white light, which pulls skin toward gray. Find how much white
// sits on top of the usual skin hue and take it off. Returns linear color. Where
// shine covers most of the skin nothing is left to read, so the weight drops.
export function matte(atlas,weight){
  const ratios=[]
  for(let i=0;i<N*N;i+=3)if(weight.data[i]>.5&&atlas[i])ratios.push(linear(atlas[i][2])/(linear(atlas[i][0])+1e-3))
  if(!ratios.length)return atlas.map(()=>null)
  ratios.sort((a,b)=>a-b)
  const hue=Math.min(.85,ratios[Math.floor(.35*ratios.length)])
  return Array.from(atlas,(c,i)=>{
    if(!c||!weight.data[i])return null
    const v=c.map(linear),white=Math.max(0,(v[2]-hue*v[0])/(1-hue))
    weight.data[i]*=ramp(.65,.35,white/(v[1]+.01))*ramp(253,244,c[0])
    return v.map(x=>Math.max(.15*x,x-.95*white))
  })
}
export function gapBetween(goal,shown,weight){
  goal=matte(goal,weight);shown=matte(shown,weight)
  const gap=[field(),field(),field()]
  for(let i=0;i<N*N;i++){
    if(!weight.data[i])continue
    if(!goal[i]||!shown[i]){weight.data[i]=0;continue}
    for(let c=0;c<3;c++)gap[c].data[i]=Math.log((goal[i][c]+.012)/(shown[i][c]+.012))
  }
  // The base skin color owns the overall difference.
  for(const g of gap){
    const list=[]
    for(let i=0;i<N*N;i+=3)if(weight.data[i]>.5)list.push(g.data[i])
    const mid=middle(list)
    for(let i=0;i<N*N;i++)if(weight.data[i])g.data[i]-=mid
  }
  return gap
}
// The part of the gap that belongs to the skin. Broad shading comes mostly from
// the lamp and the shape, and small bright patches are shine. Hue changes slowly
// across a face, so fine color noise is dropped. Small dark marks are pigment.
export function skinIn(gap,weight){
  const lum=field(),out=[field(),field(),field()]
  for(let i=0;i<N*N;i++)lum.data[i]=.25*gap[0].data[i]+.65*gap[1].data[i]+.1*gap[2].data[i]
  const broad=average(lum,weight,11*mm),near=average(lum,weight,1.8*mm)
  const hue=gap.map(g=>{
    const part=field()
    for(let i=0;i<N*N;i++)part.data[i]=g.data[i]-lum.data[i]
    return average(part,weight,4.5*mm).values
  })
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i=y*N+x,j=y*N+N-1-x,low=broad.values.data[i]
    if(!weight.data[i])continue
    const other=broad.weight.data[j]>.02?broad.values.data[j]:low,soft=near.values.data[i],fine=lum.data[i]-soft
    // Melanin takes blue first and red last, so a freckle is brown, not gray.
    const keep=.4*(low+other)/2+.3*(soft-low)+.12*Math.max(0,fine),mark=2.35*Math.min(0,fine+.018)
    for(let c=0;c<3;c++)out[c].data[i]=keep+mark*[.5,1.05,1.5][c]+clamp(.85*hue[c].data[i],-.22,.22)
  }
  return out
}
// One round of correction. gain is a log factor per channel and map texel, gap
// what is still missing from it.
export function addTone(gain,gap,weight,depth,rate=.85){
  const total=gap.map((g,c)=>{
    const out=field()
    for(let i=0;i<N*N;i++)out.data[i]=gain[c].data[i]+(weight.data[i]?rate*g.data[i]:0)
    return out
  })
  const next=total.map(g=>{
    const out=field(),open=new Float32Array(N*N)
    for(let i=0;i<N*N;i++){out.data[i]=g.data[i]*weight.data[i];open[i]=1-weight.data[i]}
    for(const size of [2,7,24]){
      const soft=average(g,weight,size*mm)
      for(let i=0;i<N*N;i++){
        const t=open[i]*ramp(.004,.2,soft.weight.data[i])
        out.data[i]+=t*soft.values.data[i];open[i]-=t
      }
    }
    return out
  })
  // Meet the ears and neck without a seam. Shade along a turned cheek is
  // lighting, not pigment, so fade darkening further forward than color.
  for(let i=0;i<N*N;i++){
    const lum=.25*next[0].data[i]+.65*next[1].data[i]+.1*next[2].data[i]
    const fade=ramp(46,68,depth[i])*ramp(78,56,location(i)[1])*(lum<0?ramp(66,104,depth[i]):1)
    for(let c=0;c<3;c++)next[c].data[i]=fade?clamp(next[c].data[i]*fade,-toneRange,toneRange):0
  }
  return next
}
export function packTone(gain){
  const out=new Uint8Array(3*N*N)
  for(let i=0;i<N*N;i++)for(let c=0;c<3;c++)out[3*i+c]=Math.round(128+127*clamp(gain[c].data[i]/toneRange,-1,1))
  return packFaceMap(out)
}
export function unpackTone(value){
  const bytes=unpackFaceMap(value),gain=[field(),field(),field()]
  for(let i=0;i<N*N;i++)for(let c=0;c<3;c++)gain[c].data[i]=(bytes[3*i+c]-128)/127*toneRange
  return gain
}

// Project the photo's own skin color onto the head. Every round renders the
// result and checks that the skin moved by the wanted amount, so light,
// scattering and makeup already in the render cancel out.
// The photo now carries freckles and patches, so procedural ones step back.
export const quiet={skinMapTone:100,skinMapDepth:0,skinMapRed:0,skinClusters:0,skinFreckles:0,skinSpots:0,skinMottle:8}
export async function fitPhotoTone(ctx,view,points,read,guard,passes=3){
  const before={faceTone:ctx.s.look.faceTone,...Object.fromEntries(Object.keys(quiet).map(k=>[k,ctx.s.look[k]]))}
  const put=set=>{guard();ctx.edit(s=>{for(const [k,v] of Object.entries(set))if(v===undefined)delete s.look[k];else s.look[k]=v},'commit',{panel:true})}
  const photo=view.image.getContext('2d').getImageData(0,0,view.w,view.h)
  const stop=message=>{put(before);return {changed:false,message}}
  let gain=[field(),field(),field()],first,last
  put({...quiet,faceTone:packTone(gain)})
  const shot=await read()
  if(!shot)return stop('No face to project onto.')
  const uv=pairPixels(ctx.body,points,view,shot.marks),goal=readAtlas(uv,photo),start=readAtlas(uv,shot.pixels,true)
  const weight=toneWeight(uv,view,goal)
  if(!weight)return stop('Too little open skin in the front view.')
  const want=skinIn(gapBetween(goal,start,weight),weight)
  let left=want
  for(let pass=0;pass<=passes;pass++){
    if(pass){
      const now=await read()
      if(!now)return stop('No face to project onto.')
      const shown=readAtlas(uv,now.pixels,true)
      left=want.map((g,c)=>{
        const out=field()
        for(let i=0;i<N*N;i++)if(weight.data[i]&&shown[i])
          out.data[i]=g.data[i]-Math.log((linear(shown[i][c])+.012)/(linear(start[i][c])+.012))
        // Keep fine 1-2 mm freckles crisp while damping sub-millimetre noise.
        return average(out,weight,1.35*mm).values
      })
    }
    let sum=0,n=0
    for(let i=0;i<N*N;i++)if(weight.data[i]>.5){for(const g of left)sum+=Math.abs(g.data[i]);n+=3}
    last=100*sum/n
    first??=last
    if(pass===passes)break
    gain=addTone(gain,left,weight,uv.depth)
    put({faceTone:packTone(gain)})
  }
  if(last>=first)return stop('Photo color did not improve the skin.')
  return {changed:true,message:'Photo skin color error '+first.toFixed(1)+'% → '+last.toFixed(1)+'%.'}
}
