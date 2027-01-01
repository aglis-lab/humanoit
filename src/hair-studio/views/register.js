import {across,axes} from './camera.js'
import {sample} from './raster.js'

function solve(m,b){
  const n=b.length,a=m.map((row,i)=>[...row,b[i]])
  for(let i=0;i<n;i++){
    let p=i
    for(let r=i+1;r<n;r++)if(Math.abs(a[r][i])>Math.abs(a[p][i]))p=r
    if(Math.abs(a[p][i])<1e-9)return null
    ;[a[i],a[p]]=[a[p],a[i]]
    for(let r=0;r<n;r++)if(r!==i){
      const f=a[r][i]/a[i][i]
      for(let c=i;c<=n;c++)a[r][c]-=f*a[i][c]
    }
  }
  return a.map((row,i)=>row[n]/row[i])
}

// Marks pair a point on the fitted head in portrait millimetres with a pixel.
// A scaled orthographic camera is linear in the point, so the scale, position
// and head turn come from one robust least-squares fit. The turn is only free
// near the front, where the face shows enough width and depth to measure it.
export function fitLandmarks(marks,{yaw,turn=true}){
  const rows=marks.filter(m=>m.weight>0)
  if(rows.length<4)return null
  const {right}=axes(yaw)
  let weights=rows.map(m=>m.weight),best=null
  for(let pass=0;pass<8;pass++){
    // u = a X + b Z + cx, v = cy - s Y. Tie |(a,b)| to s by averaging.
    const A=Array.from({length:3},()=>[0,0,0]),B=[0,0,0]
    let sy=0,syy=0,sv=0,svy=0,sw=0
    for(const [i,{p,u,v}] of rows.entries()){
      const w=weights[i],f=turn?[p[0],p[2],1]:[p[0]*right[0]+p[2]*right[2],0,1]
      for(let r=0;r<3;r++){B[r]+=w*f[r]*u;for(let c=0;c<3;c++)A[r][c]+=w*f[r]*f[c]}
      sw+=w;sy+=w*p[1];syy+=w*p[1]*p[1];sv+=w*v;svy+=w*v*p[1]
    }
    if(!turn)A[1][1]+=1
    const h=solve(A,B)
    if(!h)return null
    const slope=(sw*svy-sy*sv)/(sw*syy-sy*sy)
    const vertical=-slope,horizontal=turn?Math.hypot(h[0],h[1]):Math.abs(h[0])
    if(!(vertical>0&&horizontal>0))return null
    // Vertical distances ignore the head turn, so they lead the scale.
    const scale=turn?.65*vertical+.35*horizontal:.5*vertical+.5*horizontal
    const angle=turn?Math.atan2(-h[1],h[0])*180/Math.PI:yaw
    const axis=axes(angle).right
    let mx=0,my=0
    for(const [i,{p,u,v}] of rows.entries()){
      mx+=weights[i]*(u-scale*(p[0]*axis[0]+p[2]*axis[2]))
      my+=weights[i]*(v+scale*p[1])
    }
    const fit={scale,yaw:angle,cx:mx/sw,cy:my/sw}
    const errors=rows.map(({p,u,v})=>Math.hypot(u-fit.cx-scale*(p[0]*axis[0]+p[2]*axis[2]),v-fit.cy+scale*p[1])/scale)
    fit.errorMm=errors.reduce((s,e,i)=>s+e*rows[i].weight,0)/rows.reduce((s,m)=>s+m.weight,0)
    best=fit
    weights=rows.map((m,i)=>m.weight/(1+(errors[i]/3)**2))
  }
  return best
}

// Face edge in a profile photo, the skin pixel furthest toward the nose.
export function profileEdge(view,side){
  const {w,h,skin,hair}=view,rows=[]
  for(let y=0;y<h;y+=2){
    let edge=-1
    for(let i=2;i<w-2;i++){
      const x=side<0?i:w-1-i,k=y*w+x
      if(hair.data[k]>.5)break
      if(skin.data[k]>.5&&skin.data[k-1]>.4&&skin.data[k+1]>.4){edge=x;break}
    }
    if(edge>=0)rows.push([edge,y])
  }
  return rows
}
// Midline of the fitted face, forehead to throat, as [z,y] millimetres.
export function profileCurve(points,step=2){
  const rows=new Map()
  for(let i=0;i<points.length;i+=3){
    const [x,y,z]=points.subarray?points.subarray(i,i+3):points.slice(i,i+3)
    if(Math.abs(x)>9||y>62||y<-112||z<20)continue
    const k=Math.round(y/step)
    if(!(rows.get(k)>=z))rows.set(k,z)
  }
  return [...rows].map(([k,z])=>[z,k*step]).sort((a,b)=>b[1]-a[1])
}
// Slide and scale the photo contour onto the fitted one. The nose, lips and
// chin lock the height, which a forehead alone would leave loose.
export function fitProfile(edge,curve,side,start){
  if(edge.length<30||curve.length<30||!start)return null
  const table=new Map(curve.map(([z,y])=>[Math.round(y/2),z]))
  const at=y=>{
    const k=y/2,i=Math.floor(k),a=table.get(i),b=table.get(i+1)
    return a===undefined||b===undefined?null:a+(b-a)*(k-i)
  }
  function loss({scale,cx,cy}){
    let sum=0,n=0
    for(const [u,v] of edge){
      const z=at((cy-v)/scale)
      if(z===null)continue
      const d=(u-cx)*side/scale-z
      sum+=d*d/(1+d*d/36);n++
    }
    // Losing rows must cost more than a poor match.
    return n<curve.length*.45*scale?Infinity:sum/n
  }
  let best={...start,yaw:side<0?90:270},score=Infinity
  for(let s=.8;s<=1.21;s+=.02)for(let y=-24;y<=24;y+=3){
    const scale=start.scale*s,cy=start.cy+y*scale
    // The best horizontal offset for a given height is a median.
    const shifts=[]
    for(const [u,v] of edge){const z=at((cy-v)/scale);if(z!==null)shifts.push(u-side*z*scale)}
    if(shifts.length<20)continue
    shifts.sort((a,b)=>a-b)
    const next={...best,scale,cx:shifts[shifts.length>>1],cy},value=loss(next)
    if(value<score){score=value;best=next}
  }
  for(let step=1;step>.04;step*=.6)for(let pass=0;pass<6;pass++){
    const before=score
    for(const [key,size] of [['scale',best.scale*.01],['cx',best.scale*1.5],['cy',best.scale*1.5]])for(const sign of [-1,1]){
      const next={...best,[key]:best[key]+sign*step*size},value=loss(next)
      if(value<score){score=value;best=next}
    }
    if(before===score)break
  }
  return Number.isFinite(score)?{...best,errorMm:Math.sqrt(score)}:null
}

// Height of the hair and head outline in a view, in pixels.
export function extent(view){
  const {w,h,hair}=view
  let top=-1,bottom=-1,left=w,right=-1
  for(let y=0;y<h;y++){
    let n=0
    for(let x=0;x<w;x++)if(hair.data[y*w+x]>.5){n++;left=Math.min(left,x);right=Math.max(right,x)}
    if(n>=3){if(top<0)top=y;bottom=y}
  }
  return top<0?null:{top,bottom,left,right}
}

// Seen from the opposite side, an orthographic outline is its own mirror
// image. That registers a back view, which has no facial landmarks at all.
export function fitMirror(view,front){
  const a=extent(view),b=extent(front)
  if(!a||!b)return null
  const solid=(v,x,y)=>sample(v.solid,x,y)>.5
  // Compare the whole figure from the crown to the shoulders.
  const top=(front.cy-b.top)/front.scale,rows=[]
  for(let y=top+4;y>-150;y-=5)for(let x=-150;x<=150;x+=5)
    rows.push([x,y,solid(front,front.cx+x*front.scale,front.cy-y*front.scale)])
  function score({scale,cx,cy}){
    let both=0,either=0
    for(const [x,y,inside] of rows){
      const u=cx-x*scale,v=cy-y*scale
      if(u<0||v<0||u>view.w-1||v>view.h-1)continue
      const other=solid(view,u,v)
      if(inside&&other)both++
      if(inside||other)either++
    }
    return either?both/either:0
  }
  const width=(a.right-a.left)/(b.right-b.left)*front.scale
  let best=null,value=-1
  for(let s=.78;s<=1.23;s+=.03){
    const scale=width*s
    for(let x=-15;x<=15;x+=5){
      const next={scale,cx:(a.left+a.right)/2+x*scale*.5,cy:a.top+top*scale,yaw:180},v=score(next)
      if(v>value){value=v;best=next}
    }
  }
  for(let step=1;step>.05;step*=.6)for(let pass=0;pass<5;pass++){
    const before=value
    for(const [key,size] of [['scale',best.scale*.015],['cx',best.scale*2],['cy',best.scale*2]])for(const sign of [-1,1]){
      const next={...best,[key]:best[key]+sign*step*size},v=score(next)
      if(v>value){value=v;best=next}
    }
    if(before===value)break
  }
  return {...best,overlap:value}
}
export {across}
