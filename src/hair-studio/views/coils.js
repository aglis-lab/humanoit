import {smooth} from '../../math/mesh.js'
import {N,stride} from '../curves.js'
import {scalpOrigin} from '../scalp-field.js'
import {directionAt} from './orientation.js'
import {inFrame,pixelX,pixelY} from './camera.js'
import {blur,raster,sample} from './raster.js'

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const unit=v=>{const l=Math.hypot(...v)||1;return v.map(x=>x/l)}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]

// Combed hair keeps one direction over centimetres. Coils turn every few
// millimetres, so the averaged direction cancels out. 0 is combed, 1 is coiled.
export function measureCurl(views){
  let sum=0,n=0
  for(const view of views){
    const {w,h,data}=view.distance,step=Math.max(2,Math.round(view.scale))
    for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step)if(data[y*w+x]>4*view.scale){sum+=directionAt(view.field,x,y)[2];n++}
  }
  return n>50?1-smooth(.6,.85,sum/n):0
}

// The photo shows bare skin on the scalp here, seen close to face on.
export function shaved(views,p,margin=1.5){
  // Two photos rarely agree on a temple. Believe the one facing it, or both
  // edges get cut and a loose tuft is left between them.
  const out=unit(p),mirror=v=>[-v[0],v[1],v[2]]
  let best=.6,bare=false
  for(const view of views)for(const flip of [false,true]){
    const facing=dot(flip?mirror(out):out,view.toward)*(flip?.8:1)
    if(facing<best)continue
    const q=flip?mirror(p):p,u=pixelX(view,q),v=pixelY(view,q)
    if(!inFrame(view,u,v))continue
    best=facing
    bare=sample(view.distance,u,v)<-margin*view.scale&&sample(view.body,u,v)>.5
  }
  return bare
}
// Another photo still shows hair there. Barbers fade that edge, so grow it short.
export const contested=(views,p)=>views.some(view=>{
  const u=pixelX(view,p),v=pixelY(view,p)
  return dot(unit(p),view.toward)>.25&&inFrame(view,u,v)&&sample(view.distance,u,v)>0
})

// How many millimetres a point sticks out past the photographed hair: over the
// skin in the photo facing it, and against the backdrop in any photo.
export const overhang=views=>p=>{
  let bare=0,sky=0
  for(const view of views)for(const flip of Math.abs(view.toward[0])>.96?[1,-1]:[1]){
    const q=[p[0]*flip,p[1],p[2]],u=pixelX(view,q),v=pixelY(view,q)
    if(!inFrame(view,u,v))continue
    const out=-sample(view.distance,u,v)/view.scale
    if(sample(view.body,u,v)<.5)sky=Math.max(sky,out)
    else if(dot(unit(q),view.toward)>.35)bare=Math.max(bare,out)
  }
  return [bare,sky]
}

// Average the hair alone, or a forehead would read as a thin hairline.
function within(gray,distance,sigma){
  const part=raster(gray.w,gray.h),share=raster(gray.w,gray.h)
  for(let i=0;i<part.data.length;i++)if(distance.data[i]>0){part.data[i]=gray.data[i];share.data[i]=1}
  const a=blur(part,sigma),b=blur(share,sigma)
  for(let i=0;i<a.data.length;i++)a.data[i]/=Math.max(.02,b.data[i])
  return a
}
// How full the cut is here, from 0 for a close fade to 1 for solid hair. Skin
// shines through short hair, so a fade sits between the two in brightness.
// Null when hair and skin are too alike to tell.
export function cutDepth(views){
  const seen=views.flatMap(view=>{
    const hair=[],skin=[],{gray,distance,body,scale}=view
    if(!gray||!body)return []
    for(let i=0;i<gray.data.length;i+=5){
      if(distance.data[i]>6*scale)hair.push(gray.data[i])
      else if(distance.data[i]<-3*scale&&body.data[i]>.9)skin.push(gray.data[i])
    }
    if(hair.length<100||skin.length<100)return []
    const at=(list,q)=>list.sort((a,b)=>a-b)[Math.floor(q*(list.length-1))],dark=at(hair,.4),pale=at(skin,.5)
    return pale-dark>.14?[{view,dark,pale,soft:within(gray,distance,2.5*scale)}]:[]
  })
  if(!seen.length)return null
  return p=>{
    const out=unit(p)
    let sum=0,total=0
    for(const {view,dark,pale,soft} of seen)for(const side of [1,-1]){
      const q=[p[0]*side,p[1],p[2]],facing=dot([out[0]*side,out[1],out[2]],view.toward)
      if(facing<.3)continue
      const u=pixelX(view,q),v=pixelY(view,q),edge=inFrame(view,u,v)?sample(view.distance,u,v)/view.scale:-1
      if(edge<=0)continue
      const thin=smooth(.14,.5,(sample(soft,u,v)-dark)/(pale-dark))
      // Below the crown a cut thins toward its edge. Over the forehead it hangs.
      const rim=smooth(0,11,edge),low=1-smooth(12,45,p[1])
      const weight=facing**4*(side>0?1:.5)
      sum+=weight*(1-thin)*(1-low+low*rim);total+=weight
    }
    return total>.01?sum/total:null
  }
}

// Short coils have no flow to follow. Strands gather into small springs that
// stand on the scalp, fill the photographed height and fall over at the top.
// Where the cut is close they become single short hairs, which makes a fade.
export function growCoils(roots,shell,{rng,size=4.5,loose=.05,depth,over}){
  const count=roots.length,fibers=new Float32Array(count*stride),lengths=new Float32Array(count),shade=new Float32Array(count*N).fill(1),at={}
  // Pick evenly spread centres, then give every follicle its nearest one.
  const spacing=1.4*size,grid=new Map(),centres=[]
  const cell=p=>p.map(v=>Math.floor(v/spacing))
  const near=p=>{
    const [a,b,c]=cell(p);let best=null,least=Infinity
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)for(const q of grid.get((a+i)+','+(b+j)+','+(c+k))??[]){
      const d=Math.hypot(p[0]-q.p[0],p[1]-q.p[1],p[2]-q.p[2])
      if(d<least){least=d;best=q}
    }
    return least<spacing?best:null
  }
  for(const {p} of roots)if(!near(p)){
    const out=unit(p),side=unit(cross(out,Math.abs(out[1])<.9?[0,1,0]:[1,0,0])),up=cross(side,out),turn=6.283*rng()
    const fall=side.map((v,d)=>v*Math.cos(turn)+up[d]*Math.sin(turn))
    const q={p,out,fall:unit([fall[0],fall[1]-.25,fall[2]]),phase:6.283*rng(),spin:rng()<.5?-1:1,size:size*(.55+.65*rng()),reach:.82+.34*rng()**2,turns:1.6+1.4*rng(),tilt:.55+.6*rng(),roll:1.35*(2*rng()-1)}
    centres.push(q)
    const key=cell(p).join(),list=grid.get(key)??[]
    list.push(q);grid.set(key,list)
  }
  // One dark patch in a fade would stand up as a loose ball of curls. Hair is
  // only as long as the hair around it allows.
  const settled=p=>{
    const here=depth?.(p)
    if(!(here>.15))return here
    const out=unit(p),side=unit(cross(out,Math.abs(out[1])<.9?[0,1,0]:[1,0,0])),up=cross(side,out)
    let sum=0,n=0
    for(let k=0;k<8;k++){
      const a=k*.785,d=depth(p.map((v,c)=>v+9*(side[c]*Math.cos(a)+up[c]*Math.sin(a))))
      sum+=d??0;n++
    }
    return Math.min(here,smooth(.12,.5,sum/n))
  }
  const roomAt=p=>{
    shell.locate(p,at)
    // An outline is a few millimetres off the fitted skull, which is most of a
    // short cut. Keep some body on top and stay close at the ears and nape.
    const body=settled(p)??smooth(12,48,p[1])
    return Math.max(2+body*(8.5+3.5*smooth(20,60,p[1])),Math.min(4+36*body,at.outer-at.inner))
  }
  // A curl that would hang past the photographed edge leans another way first,
  // then gets shorter. Without this loose rings land on the forehead.
  if(over)for(const q of centres){
    const height=roomAt(q.p)*q.reach,side=cross(q.out,q.fall),own=q.fall
    const reaches=(fall,fit)=>{
      const h=height*fit,r=q.size*Math.min(1,h/(3.4*q.size))
      let bare=0,sky=0
      for(const t of [.6,1])for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const [x,y]=over(q.p.map((v,d)=>v+q.out[d]*((h-r)*Math.min(1,t*1.4)+b*r*.5)+fall[d]*(h*q.tilt*t*t+a*r)+side[d]*b*r))
        bare=Math.max(bare,x);sky=Math.max(sky,y)
      }
      // The fitted skull can sit outside a photo's outline. Trim there, never
      // shave.
      return Math.max(bare,fit>.7?sky:0)
    }
    let best=null
    search:for(const fit of [1,.8,.62,.46,.32,.2])for(const turn of [0,1.2,-1.2,2.4,-2.4,3.14]){
      const fall=own.map((v,d)=>v*Math.cos(turn)+side[d]*Math.sin(turn)),worst=reaches(fall,fit)
      if(!best||worst<best.worst-.3)best={worst,fall,fit}
      if(worst<2)break search
    }
    q.fall=best.fall;q.fit=best.fit
  }
  for(const [i,{p,close,normal=unit(p)}] of roots.entries()){
    const q=near(p),stray=rng()<loose&&p[1]>5&&(q.fit??1)>.9,room=roomAt(p)
    const height=(close?2:room*(q.fit??1))*q.reach*(stray?1.06+.18*rng():.84+.2*rng())
    // Close cuts lie flat, longer ones spring up. A trimmed curl stays a curl.
    const coil=smooth(4,8.5,height/Math.max(.62,q.fit??1)),down=unit([p[0]*.004,-1,-.35-.4*smooth(20,80,p[2])])
    const flat=unit(down.map((v,d)=>v-dot(down,normal)*normal[d]+.22*normal[d]+.25*(rng()-.5)))
    const radius=q.size*Math.min(1,height/(3.4*q.size))*(stray?1.7:.85+.3*rng()),own=stray?1.5:.2+.95*rng()**2,angle=6.283*rng(),phase=q.phase+(stray?2*rng():.35*(rng()-.5))
    // Every curl turns in its own plane. Flat ones look like loose wire from
    // the side.
    const x=unit(cross(q.out,q.fall)),y=q.fall.map((v,d)=>v*Math.cos(q.roll)+q.out[d]*Math.sin(q.roll)),short=Math.min(8.5,3.4+.9*height)*(.75+.5*rng()),sway=.5*(rng()-.5)
    const edge=cross(normal,flat)
    let last=p
    for(let j=0;j<N;j++){
      const t=j/(N-1),open=smooth(0,.3,t),a=phase+q.spin*6.283*q.turns*t
      // The axis rises, then leans over and drops slightly at the end.
      const rise=(height-radius)*Math.sin(Math.min(1,t*1.25)*1.571),lean=height*q.tilt*t*t
      const gather=.5*smooth(0,.4,t),point=[0,0,0]
      for(let d=0;d<3;d++){
        const base=p[d]*(1-gather)+q.p[d]*gather
        const spring=base+q.out[d]*rise+q.fall[d]*lean+open*(radius+own*Math.cos(angle+3*t))*(x[d]*Math.cos(a)+y[d]*Math.sin(a))+open*own*Math.sin(angle)*q.out[d]
        point[d]=coil*spring+(1-coil)*(p[d]+flat[d]*short*t+edge[d]*sway*short*t*t)
      }
      // Stay above the scalp around this root. The shell is only a rough
      // column at the ears and nape and would hold short hair off the skin.
      const off=point.map((v,d)=>v-p[d]),above=dot(off,normal),along=dot(off,off)-above*above
      const lift=Math.min(.6,3*t)-along/190-above
      if(j&&lift>0)for(let d=0;d<3;d++)point[d]+=normal[d]*lift
      // Light reaches the crest of a coil and dies among the roots.
      shade[i*N+j]=1-coil*(1-(.3+1.05*smooth(.25,1.05,(above+lift*(lift>0))/room)))
      if(j)lengths[i]+=Math.hypot(point[0]-last[0],point[1]-last[1],point[2]-last[2])
      for(let d=0;d<3;d++)fibers[i*stride+3*j+d]=scalpOrigin[d]+.001*point[d]
      last=point
    }
  }
  return {fibers,lengths,shade,coils:centres.length}
}
