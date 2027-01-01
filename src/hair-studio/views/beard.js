import {smooth} from '../../math/mesh.js'
import {N,stride} from '../curves.js'
import {scalpOrigin} from '../scalp-field.js'
import {inFrame,pixelX,pixelY} from './camera.js'
import {blur,raster,sample} from './raster.js'
import {bodyDepth} from './volume.js'

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
// Hair binds to the template head by direction, then moves to the fitted face,
// which can slide a root several millimetres. Offset each beard hair by that
// slide so it is drawn where the photo shows it.
export function seatBeard(fibers,first,bind){
  const count=fibers.length/stride-first,placed=new Float32Array(3*count),src=new Float32Array(3*count),seated=new Float32Array(3*count)
  for(let i=0;i<count;i++)placed.set(fibers.subarray((first+i)*stride,(first+i)*stride+3),3*i)
  src.set(placed)
  let worst=0
  for(let pass=0;pass<4;pass++){
    bind(src,seated)
    worst=0
    for(let i=0;i<src.length;i++){const e=placed[i]-seated[i];worst=Math.max(worst,Math.abs(e));if(pass<3)src[i]+=.9*Math.max(-.006,Math.min(.006,e))}
  }
  for(let i=0;i<count;i++)for(let k=0;k<stride;k++)fibers[(first+i)*stride+k]+=src[3*i+k%3]-placed[3*i+k%3]
  return worst
}
const unit=v=>{const l=Math.hypot(...v)||1;return v.map(x=>x/l)}
// Outer lips, in order around the mouth.
const lips=[61,146,91,181,84,17,314,405,321,375,291,409,270,269,267,0,37,39,40,185]

function within(ring,x,y){
  let inside=false
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [a,b]=ring[i],[c,d]=ring[j]
    if(b>y!==d>y&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside
  }
  return inside
}

// The segmenter files a beard under face. It is the part below the nose, or in
// front of the ear, that is far darker than the skin above it. Lips and the
// shade under the jaw do not count. Null for a clean shave.
export function beardMap({w,h,gray,face,hair,marks}){
  if(!marks?.points||marks.points.length<468)return null
  const at=id=>{const p=marks.points[id];return [(p.x/marks.ratio+.5)*w,(.5-p.y)*h]}
  const tip=at(1),base=at(2)[1],eye=Math.max(at(33)[1],at(263)[1]),chin=at(152)[1]
  // The visible ear is the far one from the nose. A profile hides the other.
  const ears=[at(234)[0]-tip[0],at(454)[0]-tip[0]],mouth=lips.map(at)
  const reach=side=>Math.max(...ears.map(e=>Math.sign(e)===side?Math.abs(e):0))
  const zone=(x,y)=>{
    const ear=reach(Math.sign(x-tip[0])||1),far=Math.abs(x-tip[0])
    return far<ear*.98&&(y>base||y>eye-.45*(base-eye)&&far>ear*.74)
  }
  const bright=[]
  for(let y=0;y<Math.min(h,base);y+=2)for(let x=0;x<w;x+=2)if(face.data[y*w+x]>.9)bright.push(gray.data[y*w+x])
  if(bright.length<200||chin-base<20)return null
  bright.sort((a,b)=>a-b)
  const level=bright[Math.floor(bright.length*.7)],soft=blur(gray,Math.max(1.5,(chin-base)/45)),out=raster(w,h)
  let sum=0,count=0
  for(let y=Math.max(0,Math.floor(eye-.45*(base-eye)));y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x
    // A sideburn runs into the hair, where the two masks trade places.
    if(!zone(x,y)||face.data[i]<.5&&!(y<base&&hair?.data[i]>.3)||within(mouth,x,y))continue
    out.data[i]=1-smooth(.46,.92,soft.data[i]/level)
    if(y>base+.45*(chin-base)&&y<chin){sum+=out.data[i];count++}
  }
  return count>100&&sum/count>.3?{...out,zone,share:sum/count}:null
}

// Short strands rooted on the fitted face wherever the photos show a beard.
// The side nobody photographed mirrors the other one.
export function growBeard(views,{points,indices},{rng,most=8000,curl=0}={}){
  const seen=views.filter(v=>v.beard).map(view=>({view,depth:bodyDepth(view,{points,indices})}))
  if(!seen.length)return null
  const spots=[],corner=[[],[],[]]
  const density=(p,n)=>{
    let best=0,value=0
    for(const {view,depth} of seen)for(const flip of [1,-1]){
      const q=[p[0]*flip,p[1],p[2]],facing=dot([n[0]*flip,n[1],n[2]],view.toward)*(flip>0?1:.8)
      if(facing<Math.max(.3,best)||depth(q)>dot(view.toward,q)+4)continue
      const u=pixelX(view,q),v=pixelY(view,q)
      if(!inFrame(view,u,v)||Math.max(sample(view.face,u,v),q[1]>-62&&view.hair?sample(view.hair,u,v):0)<.4)continue
      best=facing;value=sample(view.beard,u,v)
    }
    return value
  }
  let total=0
  for(let i=0;i<indices.length;i+=3){
    for(let k=0;k<3;k++)for(let d=0;d<3;d++)corner[k][d]=points[3*indices[i+k]+d]
    const [a,b,c]=corner,p=[0,1,2].map(d=>(a[d]+b[d]+c[d])/3)
    if(p[2]<5||p[1]>40||p[1]<-135)continue
    const e=b.map((v,d)=>v-a[d]),f=c.map((v,d)=>v-a[d]),n=[e[1]*f[2]-e[2]*f[1],e[2]*f[0]-e[0]*f[2],e[0]*f[1]-e[1]*f[0]],size=Math.hypot(...n)/2
    if(size<1e-4)continue
    const normal=n.map(v=>v/(2*size))
    // The front of the ear faces forward. A sideburn grows on the cheek beside it.
    if(p[1]>-60&&Math.abs(p[0])>62&&normal[0]*Math.sign(p[0])<.6)continue
    const lip=smooth(-72,-55,p[1])*(1-smooth(26,34,Math.abs(p[0]))),cover=Math.min(1,density(p,normal)*(1+.5*lip))
    if(cover<.08)continue
    total+=size*cover
    spots.push({corners:corner.map(v=>v.slice()),normal,cover,total})
  }
  if(total<150)return null
  // Around a hundred fine hairs per square centimetre.
  const count=Math.min(most,Math.round(total*1.05)),fibers=new Float32Array(count*stride),lengths=new Float32Array(count)
  for(let i=0;i<count;i++){
    const want=rng()*total
    let lo=0,hi=spots.length-1
    while(lo<hi){const mid=lo+hi>>1;if(spots[mid].total<want)lo=mid+1;else hi=mid}
    const {corners:[a,b,c],normal,cover}=spots[lo],s=Math.sqrt(rng()),t=rng()
    const p=a.map((v,d)=>v*(1-s)+b[d]*s*(1-t)+c[d]*s*t)
    // Hair falls down the cheek, parts away under the nose and gathers forward
    // at the chin.
    const lip=smooth(-72,-55,p[1])*(1-smooth(26,34,Math.abs(p[0]))),front=smooth(60,85,p[2])*smooth(-78,-92,p[1])
    const fall=[Math.sign(p[0]||1)*(.75*lip)-.1*Math.sign(p[0])*(1-lip)+.45*(rng()-.5),-1+.25*lip,.3*front+.3*(rng()-.5)]
    const along=dot(fall,normal),lay=unit(fall.map((v,d)=>v-along*normal[d])),side=unit([lay[1]*normal[2]-lay[2]*normal[1],lay[2]*normal[0]-lay[0]*normal[2],lay[0]*normal[1]-lay[1]*normal[0]])
    // Fitting a long chin stretches these by up to half. Hairs under the lip
    // stay short, or single ones hang over the bare skin like wire.
    const fold=smooth(-72,-80,p[1])*(1-smooth(-98,-106,p[1]))*(1-smooth(18,28,Math.abs(p[0])))
    const length=Math.min(9.5,(2.8+5.2*cover+2.5*front*cover)*(.6+.75*rng()))*(1-.5*fold),lift=.12+.2*rng(),bend=(rng()-.5)*1.2,turn=6.283*rng(),coil=.45*curl*smooth(3,7,length)
    // A straight hair would cut through the chin below the fold under the lip,
    // and contact would then kink it. Lift the whole hair clear, or trim it.
    let keep=1,rise=0
    const facing=seen.reduce((a,b)=>dot(normal,b.view.toward)>dot(normal,a.view.toward)?b:a)
    if(dot(normal,facing.view.toward)>.3)for(let j=2;j<=6;j++){
      const u=j/6,q=p.map((v,d)=>v+lay[d]*length*u*.92+normal[d]*lift*length*u*(1-.45*u)+side[d]*bend*length*u*u)
      const deep=facing.depth(q)-dot(facing.view.toward,q)
      if(deep>2.5){keep=Math.max(.35,(j-1)/6);break}
      rise=Math.max(rise,Math.min(2.5,deep+.3)/u)
    }
    lengths[i]=length*keep
    for(let j=0;j<N;j++){
      const u=j/(N-1),s=length*keep*u,open=coil*smooth(0,.4,u)
      for(let d=0;d<3;d++){
        const q=p[d]+lay[d]*s*.92+normal[d]*(.15*u+rise*keep*u+lift*s*(1-.45*u)+open*Math.sin(turn+9*u))+side[d]*(bend*s*u+open*Math.cos(turn+9*u))
        fibers[i*stride+3*j+d]=scalpOrigin[d]+.001*q
      }
    }
  }
  return {count,fibers,lengths,area:Math.round(total/100)}
}
