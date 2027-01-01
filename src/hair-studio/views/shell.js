import {smooth} from '../../math/mesh.js'
import {axes} from './camera.js'

// The outer surface of the hairstyle, built from its outlines. Each height has
// four half-widths: right and left from the front and back views, front and
// back from the profiles. A superellipse joins them into a cross-section.
export const rowStep=2,rowTop=160,rowBottom=-620
export const rowCount=(rowTop-rowBottom)/rowStep+1
export const rowAt=y=>Math.max(0,Math.min(rowCount-1.001,(rowTop-y)/rowStep))
const spins=120,tilts=48,turn=2*Math.PI

// First and last hair pixel in each row, in millimetres along the view's
// right axis. Rows without hair stay empty.
export function outline(view){
  const lo=new Float32Array(rowCount).fill(NaN),hi=new Float32Array(rowCount).fill(NaN)
  const {w,h,data}=view.distance
  for(let r=0;r<rowCount;r++){
    const y=Math.round(view.cy-view.scale*(rowTop-r*rowStep))
    if(y<0||y>=h)continue
    // Ignore a single flyaway. Require a run of about 1.5 mm.
    const run=Math.max(2,Math.round(1.5*view.scale))
    let first=-1,last=-1,count=0
    for(let x=0;x<w;x++){
      if(data[y*w+x]>0){
        if(++count===run&&first<0)first=x-run+1
        if(count>=run)last=x
      }else count=0
    }
    if(first<0)continue
    lo[r]=(first-view.cx)/view.scale;hi[r]=(last-view.cx)/view.scale
  }
  return {lo,hi}
}

function average(rows){
  const out=new Float32Array(rowCount).fill(NaN)
  for(let r=0;r<rowCount;r++){
    let sum=0,n=0
    for(const row of rows)if(Number.isFinite(row[r])){sum+=row[r];n++}
    if(n)out[r]=sum/n
  }
  return out
}
// Extend the nearest known value, then remove pixel steps.
function finish(row,fallback,sigma=2){
  const known=[...row.keys()].filter(r=>Number.isFinite(row[r]))
  if(!known.length)return Float32Array.from(row,(_,r)=>fallback(rowTop-r*rowStep))
  const filled=Float32Array.from(row,(v,r)=>{
    if(Number.isFinite(v))return v
    let best=known[0]
    for(const k of known)if(Math.abs(k-r)<Math.abs(best-r))best=k
    return row[best]
  })
  const reach=Math.ceil(sigma*3)
  return filled.map((_,r)=>{
    let sum=0,total=0
    for(let d=-reach;d<=reach;d++){
      const v=filled[Math.max(0,Math.min(rowCount-1,r+d))],weight=Math.exp(-.5*(d/sigma)**2)
      sum+=v*weight;total+=weight
    }
    return sum/total
  })
}

// radius(azimuth,latitude) is the fitted scalp in millimetres.
export function hairShell(views,radius,{minimum=3}={}){
  const sides={right:[],left:[],front:[],back:[]}
  for(const view of views){
    const {right}=axes(view.yaw),{lo,hi}=outline(view)
    const negative=row=>row.map(v=>-v)
    if(Math.abs(right[0])>.96){
      if(right[0]>0){sides.right.push(hi);sides.left.push(negative(lo))}
      else{sides.right.push(negative(lo));sides.left.push(hi)}
    }else if(Math.abs(right[2])>.96){
      if(right[2]>0){sides.front.push(hi);sides.back.push(negative(lo))}
      else{sides.front.push(negative(lo));sides.back.push(hi)}
    }
  }
  if(!sides.right.length)throw Error('A front or back view is required to size the hairstyle.')
  // Without a profile, assume the same clearance as seen from the front.
  const skull=(azimuth,y)=>{
    const lat=Math.max(-1.1,Math.min(1.5,Math.asin(Math.max(-1,Math.min(1,y/112)))))
    return radius(azimuth,lat)*Math.cos(lat)
  }
  const right=finish(average(sides.right),()=>90),left=finish(average(sides.left),()=>90)
  const clearance=y=>{
    const r=Math.round(rowAt(y))
    return Math.max(4,(right[r]+left[r])/2-skull(Math.PI/2,Math.max(-60,y)))
  }
  const depth=azimuth=>y=>skull(azimuth,Math.max(-60,y))+clearance(y)
  const front=finish(average(sides.front),depth(0)),back=finish(average(sides.back),depth(Math.PI))
  const row=(values,y)=>{const f=rowAt(y),i=Math.floor(f);return values[i]+(values[i+1]-values[i])*(f-i)}
  // Heights above the outline are outside. The top comes from any view.
  let top=-Infinity
  for(const view of views){
    const {lo}=outline(view)
    const r=lo.findIndex(Number.isFinite)
    if(r>=0)top=Math.max(top,rowTop-r*rowStep)
  }
  // The axis follows the middle of the hair below the ears.
  const shift=y=>{
    const f=smooth(0,90,-y)
    return f*Math.max(-45,Math.min(5,.5*(row(front,y)-row(back,y))))
  }
  function contains(x,y,z){
    if(y>top)return false
    const c=shift(Math.min(0,y)),dz=z-c
    const a=Math.max(1,x<0?row(left,y):row(right,y))
    const b=Math.max(1,dz<0?row(back,y)+c:row(front,y)-c)
    return (Math.abs(x)/a)**2.3+(Math.abs(dz)/b)**2.3<=1
  }
  // Tabulate both surfaces by azimuth and tilt above the ears, by azimuth and
  // height below them. The two charts agree on the ring where they meet.
  const upper=new Float32Array(spins*tilts),upperIn=new Float32Array(spins*tilts)
  const drop=Math.floor(-rowBottom/4)+1
  const lower=new Float32Array(spins*drop),lowerIn=new Float32Array(spins*drop)
  function reach(cx,cy,cz,dx,dy,dz){
    let lo=0,hi=360
    for(let i=0;i<22;i++){
      const m=(lo+hi)/2
      if(contains(cx+dx*m,cy+dy*m,cz+dz*m))lo=m
      else hi=m
    }
    return lo
  }
  const hasSide=views.some(v=>Math.abs(v.toward[0])>.85)
  const pad=hasSide?4:6
  for(let s=0;s<spins;s++){
    const a=turn*s/spins-Math.PI,sin=Math.sin(a),cos=Math.cos(a)
    for(let t=0;t<tilts;t++){
      const lat=Math.PI/2*t/(tilts-1),c=Math.cos(lat),k=t*spins+s
      upperIn[k]=radius(a,Math.min(1.55,lat))
      // Hair has body even where a photo outlines a slightly smaller head.
      // When a side profile view is present, trust its back-of-head silhouette.
      const body=Math.max(smooth(.8,1.4,Math.abs(a)),smooth(1,1.35,lat))
      upper[k]=Math.max(upperIn[k]+minimum+pad*body,reach(0,0,0,sin*c,Math.sin(lat),cos*c))
    }
    for(let d=0;d<drop;d++){
      const y=-4*d,c=shift(y),k=d*spins+s
      // Skull to the jaw, then a neck column. The shoulders are handled later
      // by the editor's contact field.
      const head=skull(a,Math.max(-95,y)),neck=58
      const inner=head+(neck-head)*smooth(70,105,-y)
      lowerIn[k]=Math.max(20,inner-c*cos*smooth(0,90,-y))
      lower[k]=Math.max(lowerIn[k]+minimum,reach(0,y,c,sin,0,cos))
    }
  }
  function lookup(table,rows,azimuth,f){
    const s=(azimuth+Math.PI)/turn*spins,i=Math.floor(s),u=s-i,j=Math.max(0,Math.min(rows-2,Math.floor(f))),v=Math.max(0,Math.min(1,f-j))
    const a=((i%spins)+spins)%spins,b=(a+1)%spins,m=j*spins,n=m+spins
    return (table[m+a]*(1-u)+table[m+b]*u)*(1-v)+(table[n+a]*(1-u)+table[n+b]*u)*v
  }
  // Polar chart around the head: ray direction, distance and both surfaces.
  function locate(p,out={}){
    const above=p[1]>0
    const cy=above?0:p[1],cz=above?0:shift(p[1])
    const x=p[0],y=p[1]-cy,z=p[2]-cz,length=Math.hypot(x,y,z)||1e-6
    const azimuth=Math.atan2(x,z)
    let inner,outer
    if(above){
      const f=Math.asin(Math.min(1,y/length))/(Math.PI/2)*(tilts-1)
      inner=lookup(upperIn,tilts,azimuth,f);outer=lookup(upper,tilts,azimuth,f)
    }else{
      const f=-p[1]/4
      inner=lookup(lowerIn,drop,azimuth,f);outer=lookup(lower,drop,azimuth,f)
    }
    out.x=x/length;out.y=y/length;out.z=z/length
    out.length=length;out.inner=inner;out.outer=outer;out.azimuth=azimuth
    out.level=(length-inner)/Math.max(1,outer-inner)
    return out
  }
  return {locate,contains,top,rows:{right,left,front,back}}
}
