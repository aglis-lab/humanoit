import {smooth} from '../../math/mesh.js'
import {random} from '../../portrait/surface.js'
import {hairline} from '../../portrait/scalp.js'
import {N,maxFibers,stride} from '../curves.js'
import {groupFibers} from '../flow.js'
import {scalpOrigin} from '../scalp-field.js'
import {directionAt} from './orientation.js'
import {hairDistance,inFrame,pixelX,pixelY} from './camera.js'
import {blur,sample} from './raster.js'
import {hairShell} from './shell.js'
import {combed,hairVolume} from './volume.js'
import {strandTones} from './pigment.js'
import {growBeard,seatBeard} from './beard.js'
import {contested,cutDepth,growCoils,measureCurl,overhang,shaved} from './coils.js'

export const fiberCount=maxFibers
const step=4,longest=170 // 4 mm steps, 680 mm at most
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
function unit(v){const l=Math.hypot(v[0],v[1],v[2])||1;v[0]/=l;v[1]/=l;v[2]/=l;return v}

// Where the crown divides, in millimetres from the centre. Just under the top
// of the front outline, strands left of the part lean one way and strands
// right of it lean the other. Find the split with the best agreement.
export function findPart(view){
  if(!view||Math.abs(view.toward[2])<.96)return null
  const columns=[]
  for(let x=-55;x<=55;x+=2.5){
    let sum=0,total=0
    for(let y=128;y>=48;y-=2.5){
      const u=view.cx+x*view.scale*Math.sign(view.right[0]),v=view.cy-y*view.scale
      if(!inFrame(view,u,v)||sample(view.distance,u,v)<3*view.scale)continue
      let [a,b,weight]=directionAt(view.field,u,v)
      // Point every strand downhill before reading its lean.
      if(b>0){a=-a;b=-b}
      a*=Math.sign(view.right[0])
      // A level strand could point either way.
      const w=weight*smooth(.12,.5,Math.abs(a))*smooth(.12,.42,Math.abs(b))
      sum+=a*w;total+=w
    }
    columns.push([x,sum,total])
  }
  let best=null
  for(let i=2;i<columns.length-2;i++){
    let score=0,total=0
    for(let j=0;j<columns.length;j++){
      // Roots cross right at the part. Hair further out is more consistent.
      const away=Math.abs(columns[j][0]-columns[i][0]),near=Math.exp(-((away/45)**2))*(.4+.6*smooth(4,18,away))
      score+=near*(j<i?-1:1)*columns[j][1];total+=near*columns[j][2]
    }
    if(!total)continue
    score=score/total-.0015*Math.abs(columns[i][0])
    if(!best||score>best.score)best={x:columns[i][0],score}
  }
  return best&&best.score>.12?best:null
}

// Even coverage of the scalp above the hairline. Skin visible in the front
// view removes roots, so a receding or high hairline is respected.
export function follicles(count,radius,views,rng,partX){
  const front=views.find(v=>v.toward[2]>.96),out=[]
  for(let tries=0;out.length<count&&tries<count*40;tries++){
    const azimuth=2*Math.PI*(rng()-.5),lat=Math.asin(2*rng()-1)
    if(lat<hairline(azimuth,false))continue
    const r=radius(azimuth,Math.min(1.55,lat)),c=Math.cos(lat)
    const p=[r*c*Math.sin(azimuth),r*Math.sin(lat),r*c*Math.cos(azimuth)]
    if(front&&p[2]>30&&p[1]>20&&hairDistance(front,p)<-2)continue
    // Strands lean away from the part on both sides. Set roots closer there so
    // the line stays as thin as the photo's.
    if(partX!==undefined&&p[1]>40){
      const off=p[0]-partX
      if(Math.abs(off)<16&&rng()<.62){
        const x=partX+Math.sign(off||1)*Math.abs(off)*.3,a=Math.atan2(x,p[2]),l=Math.asin(Math.min(1,p[1]/Math.hypot(x,p[1],p[2])))
        const q=radius(a,Math.min(1.55,l)),e=Math.cos(l)
        out.push({p:[q*e*Math.sin(a),q*Math.sin(l),q*e*Math.cos(a)],azimuth:a,lat:l})
        continue
      }
    }
    out.push({p,azimuth,lat})
  }
  if(out.length<count)throw Error('The reference shows too little hair on the scalp.')
  return out
}

// Scalp hair and, when the photos show one, a beard share the same fibers.
export function growHair(views,radius,{beard=true,bind,count=fiberCount,seed=71,...options}={}){
  const face=beard&&options.mesh?growBeard(views,options.mesh,{rng:random(seed+1),curl:options.curl??measureCurl(views)}):null
  if(!face)return growScalp(views,radius,{count,seed,...options})
  const {report,tones,fibers:scalp}=growScalp(views,radius,{count:count-face.count,seed,...options})
  const fibers=new Float32Array(count*stride),all=tones&&new Uint8Array(count*N).fill(118)
  fibers.set(scalp);fibers.set(face.fibers,scalp.length)
  if(bind)seatBeard(fibers,count-face.count,bind)
  all?.set(tones)
  return {...groupFibers(fibers),...(all&&{tones:all}),follicleIds:Uint32Array.from({length:count},(_,i)=>i),report:{...report,beard:face.count}}
}
// Follow the solved flow from root to tip. A second pass adds strands where the
// photos show hair that the first pass left thin.
function growScalp(views,radius,{count=fiberCount,seed=71,part,clump=.55,layers=.2,loose=.03,thickness=1,curl,mesh,onProgress}={}){
  const rng=random(seed),shell=hairShell(views,radius)
  const ends=Math.min(...views.map(lowestHair)),measured=measureCurl(views)
  // Coils of the length this grows stay above the jaw. Longer curls keep
  // enough direction to be traced.
  if((curl??measured)>.5&&ends>-135)return shortCoils(views,shell,radius,{count,rng,loose,mesh,curl:measured})
  const front=views.find(v=>v.toward[2]>.96)
  const found=part===undefined?findPart(front):{x:part,score:1}
  const partX=found?.x??0
  for(const view of views)if(view.gray)view.soft??=blur(view.gray,7*view.scale)
  const lowest=ends
  const sides=views.filter(v=>Math.abs(v.toward[0])>.96).map(lowestHair)
  const rest=sides.length&&lowest<-140?Math.min(...sides)-8:-Infinity
  const volume=hairVolume(views,shell,{partX,mesh,lowest,rest})
  const at={},fibers=new Float32Array(count*stride),lengths=new Float32Array(count)
  const path=new Float32Array(3*(longest+1)),hits=new Uint16Array(volume.size)
  const d=[0,0,0],comb=[0,0,0],inward=[0,0,0]
  let clipped=0

  // Pixel-level strand direction where this point is the visible surface.
  function detail(p,d){
    let best=.3,pick=null
    for(const [i,view] of views.entries()){
      const u=pixelX(view,p),v=pixelY(view,p)
      if(!inFrame(view,u,v)||sample(view.distance,u,v)<.5)continue
      const x=d[0]*view.right[0]+d[2]*view.right[2],y=d[1],l=Math.hypot(x,y)
      if(l<.45)continue
      const [a,b,reliable]=directionAt(view.field,u,v),agree=(a*x+b*y)/l
      const weight=reliable*volume.visible(i,p)*smooth(.5,.85,Math.abs(agree))
      if(weight>best){best=weight;pick=[view,agree<0?-a:a,agree<0?-b:b,l]}
    }
    if(!pick)return 0
    // Turn the direction inside the image plane and keep its depth.
    const [view,a,b,l]=pick,s=.85*Math.min(1,best),depth=dot(d,view.toward)
    const x=(1-s)*(d[0]*view.right[0]+d[2]*view.right[2])+s*a*l,y=(1-s)*d[1]+s*b*l
    d[0]=x*view.right[0]+depth*view.toward[0];d[1]=y;d[2]=x*view.right[2]+depth*view.toward[2]
    unit(d)
    return best
  }
  function trace(i,root,level,cut,wisp,retry,lead,whole=false){
    const p=root.slice(),side=Math.sign(root[0]-partX+(rng()-.5)*2)||1
    const tolerance=1+4*rng()**2+(wisp?5:0),rise=24+26*rng()+10*smooth(60,100,root[1])*Math.exp(-(((root[0]-partX)/18)**2)),drift=(rng()-.5)*(wisp?.35:.07)
    let previous=null,n=1,arc=0,astray=0
    // Part of a fringe tapers off over the skin. Without that every strand
    // would slide along the edge of the mask and draw its outline.
    const taper=rng()<.6
    path.set(p,0)
    // Start along a known path from this root, rising out of the scalp.
    for(const q of lead??[]){
      if(n>longest-(whole?1:20))break
      const last=3*(n-1),length=Math.hypot(q[0]-path[last],q[1]-path[last+1],q[2]-path[last+2])
      arc+=Math.min(length,step)
      shell.locate(q,at)
      const down=(at.length-at.inner-1)*(1-smooth(0,rise,arc))
      p[0]=q[0]-at.x*down;p[1]=q[1]-at.y*down;p[2]=q[2]-at.z*down
      path.set(p,3*n++)
    }
    if(lead?.length>1){
      const [a,b]=lead.slice(-2),l=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])||1
      previous=[0,1,2].map(d=>(b[d]-a[d])/l)
    }
    if(!whole)for(let k=n-1;k<longest;k++){
      combed(p,partX,side,comb);unit(comb)
      const known=volume.direction(p,d)
      if(!known)for(let j=0;j<3;j++)d[j]=previous?.[j]??comb[j]
      // The first centimetres leave the scalp on the correct side of the part.
      // A fringe the photo shows falling forward is left alone.
      const sure=known&&level>.45?detail(p,d):0
      const guide=(1-smooth(0,34,arc))*smooth(30,80,p[1])*Math.exp(-(((p[0]-partX)/30)**2))*(1-.8*sure*smooth(55,75,p[2]))
      for(let j=0;j<3;j++)d[j]=d[j]*(1-guide)+comb[j]*guide+(previous?previous[j]*.6:0)
      unit(d)
      // Hair on the shoulders keeps falling. It has nothing to curl around.
      if(p[1]<-115&&d[1]>-.45){d[1]=-.45;unit(d)}
      d[0]+=drift*-d[1]*.3
      for(let j=0;j<3;j++)p[j]+=d[j]*step
      arc+=step
      // Rise from the scalp to this strand's own layer, then stay there.
      shell.locate(p,at)
      if(!volume.draped(p)){
        const want=at.inner+1+(at.outer-at.inner-1)*level*smooth(0,rise,arc),move=(want-at.length)*.35
        p[0]+=at.x*move;p[1]+=at.y*move;p[2]+=at.z*move
      }
      const gap=volume.gap(p)
      let end=p[1]<volume.floor
      if(p[1]<-128&&volume.bare(p,tolerance+3))end=true
      else if(gap<1){
        volume.gradient(p,inward)
        const leaving=-dot(d,inward)/(Math.hypot(...inward)||1)
        // Out through the ends is a cut. Out sideways is a drift.
        // Shoulders only turn a strand, they never cut it.
        const resting=volume.flesh(p)
        const over=p[1]<30||taper&&p[2]>45&&arc>45
        if(resting?volume.bare(p,tolerance)||!volume.lay(p):gap<-tolerance&&leaving>.5&&over||gap<-16){end=true;clipped++}
        else if(!resting){
          const push=Math.min(3,1-gap)*(wisp?.25:.8)
          for(let j=0;j<3;j++)p[j]+=inward[j]*push
        }
      }
      // Stop at the last good point instead of crossing the face or open air.
      if(arc>30&&volume.gap(p)<(wisp?-9:-3.5)&&!volume.flesh(p)){
        if(++astray>=3){n=Math.max(2,n-2);break}
      }else astray=0
      const last=3*(n-1),x=p[0]-path[last],y=p[1]-path[last+1],z=p[2]-path[last+2],length=Math.hypot(x,y,z)
      // Pushed back as fast as it grows, the strand has nowhere left to go.
      if(length<1.2&&arc>30)end=true
      if(length>.2)previous=[x/length,y/length,z/length]
      path.set(p,3*n++)
      if(end&&n>5)break
    }
    if(retry&&n*step<70)return false
    lengths[i]=write(path,n,cut,fibers,i*stride)
    for(let j=0;j<N;j++){
      const s=i*stride+3*j,k=volume.index([0,1,2].map(c=>1000*(fibers[s+c]-scalpOrigin[c])))
      if(k>=0)hits[k]++
    }
    return true
  }
  const first=Math.round(count*.55),roots=follicles(first,radius,views,rng,found?partX:undefined)
  const tick=i=>{if(onProgress&&i%2000===1999)onProgress(i+1,count)}
  for(let i=0;i<first;i++){
    const wisp=rng()<loose,level=wisp?1+.05*rng():1-.82*rng()**1.5*thickness
    const cut=(rng()<layers?.55+.45*rng():1)*(1-.06*rng())
    // A strand that dies on the forehead starts again somewhere else.
    for(let t=0,root=roots[i].p;!trace(i,root,level,cut,wisp,t<4);t++)root=roots[Math.floor(rng()*first)].p
    tick(i)
  }
  // Walk back from thin spots to a follicle above them, then grow forward.
  // A thin fringe has no layers beneath it, so each voxel there needs more.
  const {surface}=volume,need=new Map(surface.map(k=>{
    // Strands fan out behind the crown, so the scalp there needs more roots.
    const p=volume.centre(k),fan=smooth(60,95,p[1])*Math.exp(-(((p[0]-partX)/32)**2))*smooth(15,-25,p[2])
    return [k,1+2.2*(1-smooth(4,14,volume.gap(p)))+3*fan]
  }))
  const locks=front&&mesh?fringe(front,views.indexOf(front),volume,rng):[]
  for(let i=first;i<count;i++){
    let root=null,level=.9,back=[]
    const lock=locks[i-first]
    if(lock){
      // Carry the lock from where it enters the hair back to its follicle.
      const p=lock.at(-1).slice()
      back=lock.slice()
      for(let j=0;j<60&&!root;j++){
        if(!volume.direction(p,d))break
        for(let c=0;c<3;c++)p[c]-=d[c]*step
        shell.locate(p,at)
        const move=(at.inner+1+(at.outer-at.inner-1)*.9-at.length)*.25
        p[0]+=at.x*move;p[1]+=at.y*move;p[2]+=at.z*move
        back.push(p.slice())
        const l=Math.hypot(...p),lat=Math.asin(p[1]/l),azimuth=Math.atan2(p[0],p[2])
        if(lat<hairline(azimuth,false)+.04+.12*rng())continue
        const r=radius(azimuth,Math.min(1.55,lat)),q=p.map(v=>v*r/l)
        if(q[2]<=30||hairDistance(front,q)>=-2)root=q
      }
      if(root){trace(i,root,1,1-.05*rng(),false,false,back.reverse(),true);continue}
      root=null;back=[]
    }
    for(let tries=0;tries<12&&!root;tries++){
      let k=-1
      for(let t=0;t<5;t++){
        const s=surface[Math.floor(rng()*surface.length)]
        if(k<0||hits[s]/need.get(s)<hits[k]/need.get(k))k=s
      }
      if(k<0)break
      const p=volume.centre(k).map(v=>v+(rng()-.5)*volume.cell)
      shell.locate(p,at)
      level=Math.max(.35,Math.min(1,at.level))
      // Follicles that reach the part would otherwise stack up on its line.
      const near=1.5+14*rng()**2
      let stop=20+70*rng()
      back=[p.slice()]
      for(let j=0;j<longest;j++){
        if(!volume.direction(p,d))break
        for(let c=0;c<3;c++)p[c]-=d[c]*step
        shell.locate(p,at)
        const move=(at.inner+1+(at.outer-at.inner-1)*level-at.length)*.35
        p[0]+=at.x*move;p[1]+=at.y*move;p[2]+=at.z*move
        back.push(p.slice())
        const l=Math.hypot(...p),lat=Math.asin(p[1]/l),azimuth=Math.atan2(p[0],p[2])
        if(lat<hairline(azimuth,false)+.02)continue
        stop-=step
        if(stop>0&&Math.abs(p[0]-partX)>near)continue
        const r=radius(azimuth,Math.min(1.55,lat)),q=p.map(v=>v*r/l)
        if(!front||q[2]<=30||q[1]<=20||hairDistance(front,q)>=-2)root=q
        break
      }
    }
    trace(i,root??roots[i%first].p,root?level:1-.8*rng(),1-.05*rng(),false,false,root?back.reverse():undefined)
    tick(i)
  }
  gather(fibers,rng,clump,p=>volume.gap(p))
  settlePart(fibers,partX)
  if(front&&mesh)clearFace(fibers,front,p=>volume.skin(views.indexOf(front),p),rng)
  calmTips(fibers)
  const grouped=groupFibers(fibers)
  const covered=surface.filter(k=>hits[k]>0).length/Math.max(1,surface.length)
  const tones=views.every(v=>v.gray)?strandTones(views,fibers,stride,scalpOrigin,volume.visible,rng):undefined
  return {...grouped,...(tones&&{tones}),follicleIds:Uint32Array.from({length:count},(_,i)=>i),
    report:{part:found?Math.round(partX*10)/10:null,curl:measured,shell,lengths,clipped,covered,front:!!front}}
}
// The ear covers part of the scalp. Collision lifts a short hair rooted there
// through the ear, where it floats.
export function offEars(roots,mesh){
  if(!mesh)return roots
  const {points}=mesh,lobes=[]
  for(let i=0;i<points.length;i+=3){
    const q=[points[i],points[i+1],points[i+2]],l=Math.hypot(...q)
    if(Math.abs(q[0])>70&&Math.abs(q[1])<55&&Math.abs(q[2])<60)lobes.push([q[0]/l,q[1]/l,q[2]/l,l])
  }
  return roots.filter(({p})=>{
    if(Math.abs(p[0])<50||Math.abs(p[1])>60)return true
    const l=Math.hypot(...p)
    return !lobes.some(q=>q[3]>l+5&&(q[0]*p[0]+q[1]*p[1]+q[2]*p[2])/l>.9988)
  })
}
// The fitted scalp keeps the width of the skull below it, where the neck draws
// in. Slide low roots in to the skin at their own height, with its normal, or a
// short nape hangs off the neck as a wedge.
export function seatNape(roots,mesh,size=6){
  if(!mesh)return roots
  const {points,indices}=mesh,rows=new Map()
  for(let i=0;i<indices.length;i+=3){
    const t=[0,1,2].map(k=>[0,1,2].map(d=>points[3*indices[i+k]+d])),ys=t.map(q=>q[1]),low=Math.min(...ys),high=Math.max(...ys)
    if(low>5||high<-140||Math.min(...t.map(q=>q[2]))>0||Math.max(...t.map(q=>Math.abs(q[0])))>72)continue
    for(let r=Math.floor(low/size);r<=Math.floor(high/size);r++){if(!rows.has(r))rows.set(r,[]);rows.get(r).push(t)}
  }
  return roots.map(root=>{
    const {p}=root,flat=Math.hypot(p[0],p[2]),w=smooth(8,-22,p[1])*smooth(-5,-25,p[2])
    if(!w)return root
    const way=[p[0]/flat,0,p[2]/flat]
    let far=0,normal=null
    for(const [a,b,c] of rows.get(Math.floor(p[1]/size))??[]){
      const e=b.map((v,d)=>v-a[d]),f=c.map((v,d)=>v-a[d]),h=[-way[2]*f[1],way[2]*f[0]-way[0]*f[2],way[0]*f[1]],det=dot(e,h)
      if(Math.abs(det)<1e-9)continue
      const s=[-a[0],p[1]-a[1],-a[2]],u=dot(s,h)/det,q=[s[1]*e[2]-s[2]*e[1],s[2]*e[0]-s[0]*e[2],s[0]*e[1]-s[1]*e[0]],v=dot(way,q)/det,t=dot(f,q)/det
      if(u<-1e-6||v<-1e-6||u+v>1+1e-6||t<=far)continue
      far=t;normal=unit([e[1]*f[2]-e[2]*f[1],e[2]*f[0]-e[0]*f[2],e[0]*f[1]-e[1]*f[0]])
    }
    if(!normal||far>=flat)return root
    if(dot(normal,way)<0)normal=normal.map(v=>-v)
    const move=w*(flat-far),out=unit(p.slice())
    return {...root,p:p.map((v,d)=>v-way[d]*move),normal:unit(normal.map((v,d)=>w*v+(1-w)*out[d]))}
  })
}
function shortCoils(views,shell,radius,{count,rng,loose,mesh,curl}){
  for(const view of views)if(view.gray)view.soft??=blur(view.gray,7*view.scale)
  const straight=views.filter(v=>Math.max(Math.abs(v.toward[0]),Math.abs(v.toward[2]))>.96)
  // The back photo knows where the neckline is. Without one, stop at an average.
  const behind=views.find(v=>v.toward[2]<-.96)
  const nape=(p,lat)=>{
    if(!behind||lat>-.3||p[2]>-20)return null
    const u=pixelX(behind,p),v=pixelY(behind,p)
    return inFrame(behind,u,v)&&sample(behind.distance,u,v)>-4*behind.scale*rng()
  }
  const open=offEars(seatNape(follicles(Math.round(count*1.6),radius,views,rng),mesh).map(root=>({...root,close:shaved(straight,root.p)})).filter(({p,close,azimuth,lat})=>
    // Close cuts are cleared around the ears and end above the neck.
    ((Math.abs(azimuth)-1.58)/.36)**2+(Math.min(0,.09-lat)/.14)**2>.75+.5*rng()&&(nape(p,lat)??lat>-.52-.14*rng()-.1*Math.max(0,Math.abs(azimuth)-2.4))&&(!close||contested(straight,p))),mesh)
  if(open.length<count*.3)throw Error('The reference shows too little hair on the scalp.')
  // A fade is bare scalp between short hairs. Thin the follicles there and the
  // skin reads through, as it does in the photo.
  const depth=cutDepth(straight),kept=depth?open.filter(({p})=>rng()<(p[2]<-30?.85:.45)+.55*smooth(.05,.6,depth(p)??1)):open
  const from=kept.length>count*.3?kept:open
  const roots=Array.from({length:Math.min(count,from.length)},(_,i)=>from[i])
  // Extra strands thicken the full parts, never the fade.
  const full=from.filter(({p})=>(depth?.(p)??1)>.5)
  while(roots.length<count)roots.push((full.length?full:from)[Math.floor(rng()*(full.length||from.length))])
  const {fibers,lengths,shade,coils}=growCoils(roots,shell,{rng,loose:Math.max(loose,.09),depth,over:overhang(straight)})
  const volume=hairVolume(views,shell,{mesh,lowest:-140})
  const tones=views.every(v=>v.gray)?strandTones(views,fibers,stride,scalpOrigin,volume.visible,rng,{gain:1.5}):undefined
  tones?.forEach((v,i)=>{tones[i]=Math.max(20,Math.min(253,Math.round(v*shade[i])))})
  return {...groupFibers(fibers),...(tones&&{tones}),follicleIds:Uint32Array.from({length:count},(_,i)=>i),
    report:{part:null,curl,coils,shell,lengths,clipped:0,covered:1,front:true}}
}
// Locks that cross the face are thinner than a voxel. Trace them in the photo
// itself, a few millimetres above the skin, from the tip up into the volume.
export function fringe(view,index,volume,rng,most=1400){
  const beyond=darkRidge(view)
  const s=view.scale,seeds=[],out=[],mirror=Math.sign(view.right[0])||1
  const place=(u,v,lift)=>{
    const p=[(u-view.cx)/s*mirror,(view.cy-v)/s,0]
    p[2]=volume.skin(index,p)+lift
    return p
  }
  for(let y=78;y>=-20;y-=1)for(let x=-62;x<=62;x+=1){
    const u=view.cx+x*s*mirror,v=view.cy-y*s
    if(!inFrame(view,u,v)||sample(view.distance,u,v)<.3)continue
    const p=place(u,v,5)
    if(p[2]>40&&volume.gap(p)<1.5)seeds.push([u,v])
  }
  if(!seeds.length)return out
  const total=Math.min(most,Math.round(seeds.length*1.1))
  for(let k=0;k<total;k++){
    const [u0,v0]=seeds[Math.floor(rng()*seeds.length)],lift=3+4*rng(),tip=[],up=[]
    for(const sign of [1,-1]){
      const list=sign>0?tip:up
      let u=u0+(rng()-.5)*s,v=v0+(rng()-.5)*s,old=null,exit=null
      for(let j=0;j<45;j++){
        let [a,b,reliable]=exit?[...old,1]:directionAt(view.field,u,v)
        // Down the strand for the tip, up it for the root.
        if(old?a*old[0]+b*old[1]<0:b*sign>0){a=-a;b=-b}
        if(reliable<.15&&old)[a,b]=old
        if(old){a=.5*a+.5*old[0];b=.5*b+.5*old[1]}
        const l=Math.hypot(a,b)||1;a/=l;b/=l;old=[a,b]
        u+=a*step*s;v-=b*step*s
        if(!inFrame(view,u,v))break
        if(exit||sample(view.distance,u,v)<-.6*s*rng()){
          // The mask loses a lock as it narrows. Follow it in the photo.
          if(!exit&&!(sign>0&&old&&beyond.crosses(u,v,old)))break
          exit??=old
          old=beyond(u,v,old,exit)
          if(!old)break
        }
        const p=place(u,v,lift)
        // Past the edge of the face there is no skin to follow.
        if(!Number.isFinite(p[2]))break
        list.push(p)
        if(sign<0&&volume.gap(p)>3)break
      }
    }
    // Ignore a scrap that never reaches the hairstyle.
    if(!up.length||volume.gap(up.at(-1))<0)continue
    out.push([...tip.reverse(),place(u0,v0,lift),...up])
  }
  return out
}
// A strand that starts on the part can climb before it picks a side. Hold it to
// the height of the hair around it, or it stands up as a spike.
export function settlePart(fibers,partX,reach=14,size=10){
  const cells=new Map(),knots=fibers.length/3,near=[]
  for(let k=0;k<knots;k++){
    const x=1000*(fibers[3*k]-scalpOrigin[0]),y=1000*(fibers[3*k+1]-scalpOrigin[1]),z=1000*(fibers[3*k+2]-scalpOrigin[2])
    if(y<80||Math.abs(x-partX)>reach)continue
    const id=Math.round(z/size)
    if(!cells.has(id))cells.set(id,[])
    cells.get(id).push(y);near.push([k,id,y])
  }
  for(const [id,list] of cells)cells.set(id,list.sort((a,b)=>a-b)[Math.floor(.9*(list.length-1))])
  let held=0
  for(const [k,id,y] of near)if(y>cells.get(id)+1.5){fibers[3*k+1]=scalpOrigin[1]+.001*(cells.get(id)+1.5);held++}
  return held
}
// Cut strands where they wander onto skin that is clean in the photo. One
// stray hair across a forehead is easier to see than a thousand good ones.
export function clearFace(fibers,view,skin,rng){
  const {gray,scale:s}=view,dark=.62*skinLevel(view),count=fibers.length/stride,lost=[]
  if(!dark)return 0
  let cuts=0
  for(let i=0;i<count;i++){
    const o=i*stride,at=j=>[0,1,2].map(d=>1000*(fibers[o+3*j+d]-scalpOrigin[d]))
    let end=N
    // Half steps, because a gap between two locks can fit between two knots.
    for(let h=1;h<=2*(N-1)&&end===N;h++){
      const j=Math.ceil(h/2),a=at(Math.floor(h/2)),b=at(j),p=a.map((x,d)=>(x+b[d])/2)
      if(p[2]<35||p[1]>85||p[1]<-85)continue
      const u=pixelX(view,p),v=pixelY(view,p)
      if(!inFrame(view,u,v)||sample(view.distance,u,v)>-1.5*s||sample(view.skin,u,v)<.6||sample(gray,u,v)<dark)continue
      if(p[2]>skin(p)-3)end=j
    }
    if(end===N)continue
    cuts++
    if(end<6){lost.push(i);continue}
    const old=fibers.slice(o,o+stride)
    for(let j=1;j<N;j++){
      const f=j/(N-1)*(end-1),a=Math.min(end-2,Math.floor(f)),t=f-a
      for(let d=0;d<3;d++)fibers[o+3*j+d]=old[3*a+d]*(1-t)+old[3*a+3+d]*t
    }
  }
  // Too short to keep. Thicken a strand that stayed instead of leaving a stub.
  const gone=new Set(lost)
  for(const i of lost){
    let k=0
    for(let t=0;t<40;t++){k=Math.floor(rng()*count);if(!gone.has(k))break}
    const shift=[0,1,2].map(()=>.0008*(rng()-.5))
    for(let j=0;j<N;j++)for(let d=0;d<3;d++)fibers[i*stride+3*j+d]=fibers[k*stride+3*j+d]+shift[d]
  }
  return cuts
}
function skinLevel({gray,skin}){
  let sum=0,n=0
  if(gray&&skin)for(let i=0;i<gray.data.length;i+=5)if(skin.data[i]>.9){sum+=gray.data[i];n++}
  return n<200?0:sum/n
}
// Next direction along a dark lock lying on skin, or null where it ends. It may
// bend a little, never enough to turn into an eyebrow or a lash line.
function darkRidge(view){
  const {gray,skin,scale:s}=view,dark=.5*skinLevel(view)
  if(!dark)return Object.assign(()=>null,{crosses:()=>false})
  const next=(u,v,old,exit)=>{
    let best=null
    for(let k=-3;k<=3;k++){
      const t=k*.07,a=old[0]*Math.cos(t)-old[1]*Math.sin(t),b=old[0]*Math.sin(t)+old[1]*Math.cos(t)
      if(a*exit[0]+b*exit[1]<.9)continue
      let tone=.004*Math.abs(k)
      for(let r=1;r<=5;r++)tone+=sample(gray,u+a*r*s,v-b*r*s)/5
      if(!best||tone<best.tone)best={tone,way:[a,b]}
    }
    return best&&sample(gray,u,v)<dark&&best.tone<dark*1.15?best.way:null
  }
  // A lock has lit skin on both sides. The shaded edge of a cheek does not.
  next.crosses=(u,v,[a,b])=>[1,-1].every(side=>[4,6,8,10,12,15].some(r=>
    sample(skin,u-side*b*r*s,v-side*a*r*s)>.3&&sample(gray,u-side*b*r*s,v-side*a*r*s)>1.3*dark))
  return next
}
export const lowestHair=view=>{
  const {w,h,data}=view.distance
  for(let y=h-1;y>=0;y--){
    let n=0
    for(let x=0;x<w;x++)if(data[y*w+x]>0&&++n>3)return (view.cy-y)/view.scale
  }
  return -100
}

// Smooth the traced path, cut it to length and space the knots evenly.
function write(path,n,keep,out,start){
  const copy=path.slice(0,3*n)
  for(let pass=0;pass<3;pass++){
    for(let i=1;i<n-1;i++)for(let d=0;d<3;d++){
      const k=3*i+d
      path[k]=.5*copy[k]+.25*(copy[k-3]+copy[k+3])
    }
    copy.set(path.subarray(0,3*n))
  }
  const arc=new Float32Array(n)
  for(let i=1;i<n;i++)arc[i]=arc[i-1]+Math.hypot(copy[3*i]-copy[3*i-3],copy[3*i+1]-copy[3*i-2],copy[3*i+2]-copy[3*i-1])
  const total=Math.max(12,arc[n-1]*keep)
  for(let j=0,i=0;j<N;j++){
    const want=Math.min(arc[n-1],total*j/(N-1))
    while(i<n-2&&arc[i+1]<want)i++
    const t=Math.max(0,Math.min(1,(want-arc[i])/(arc[i+1]-arc[i]||1)))
    for(let d=0;d<3;d++)
      out[start+3*j+d]=scalpOrigin[d]+.001*(copy[3*i+d]*(1-t)+copy[3*i+3+d]*t)
  }
  return total
}

// Hair falls in locks made of fine wisps. Strands close up on a wisp soon after
// the root, wisps lean toward their lock at the ends, and the gaps between them
// show the darker hair below. Every wisp and strand also wanders a little, or
// the surface reads as satin. Roots stay in place.
// Knots are evenly spaced, so a last step that suddenly doubles is a tip that
// was moved without its strand. It would whip across the face.
export function calmTips(fibers){
  let calmed=0
  for(let k=stride-3;k<fibers.length;k+=stride){
    const step=(a,b)=>Math.hypot(fibers[a]-fibers[b],fibers[a+1]-fibers[b+1],fibers[a+2]-fibers[b+2])
    for(const e of [k-3,k])if(step(e,e-3)>1.8*step(e-3,e-6)){for(let d=0;d<3;d++)fibers[e+d]=2*fibers[e-3+d]-fibers[e-6+d];calmed++}
  }
  return calmed
}
export function gather(fibers,rng,amount,gap){
  const {links}=groupFibers(fibers),count=links.length
  if(!(amount>0))return groupFibers(fibers)
  const original=fibers.slice(),members=new Map()
  for(let i=0;i<count;i++){
    const list=members.get(links[i])??[]
    list.push(i);members.set(links[i],list)
  }
  const stations=[24,42,60].map(k=>k-k%3),pull=Math.min(.94,.5+.75*amount)
  const wave=(size,arc)=>{
    const [a,b,c,d]=[rng()*6.283,rng()*6.283,rng()*6.283,rng()*6.283],e=.8+.5*rng(),f=.8+.5*rng()
    return (s,out)=>{
      const x=6.283*s/arc
      out[0]=size*(.7*Math.sin(x*e+a)+.3*Math.sin(2.3*x*f+b));out[2]=size*(.7*Math.sin(x*f+c)+.3*Math.sin(2.1*x*e+d));out[1]=0
    }
  }
  const drift=[0,0,0],own=[0,0,0],next=[0,0,0]
  for(const list of members.values()){
    const size=Math.max(1,Math.round(list.length/7)),middle=new Float32Array(stride)
    for(const id of list)for(let k=0;k<stride;k++)middle[k]+=original[id*stride+k]/list.length
    const wisps=Array.from({length:size},()=>{
      const id=list[Math.floor(rng()*list.length)]
      return {path:original.subarray(id*stride,(id+1)*stride),wander:wave(.0009+.0016*rng(),.07+.06*rng()),tight:pull*(.82+.18*rng()),lean:amount*(.3+.6*rng())}
    })
    for(const id of list){
      const s=id*stride,stray=rng()<.07&&!crossesFace(original,s),fly=stray&&rng()<.1?.004+.011*rng()**1.5:0
      let best=wisps[0],near=Infinity
      for(const w of wisps){
        let e=0
        for(const k of stations)e+=(w.path[k]-original[s+k])**2+(w.path[k+1]-original[s+k+1])**2+(w.path[k+2]-original[s+k+2])**2
        if(e<near){near=e;best=w}
      }
      const jitter=wave(fly?.0008+.0014*rng():stray?.0018+.003*rng():.00012+.00028*rng(),fly?.16:stray?.09:.05+.05*rng())
      let arc=0
      for(let j=1;j<N;j++){
        const t=j/(N-1),k=s+3*j,c=3*j
        arc+=Math.hypot(original[k]-original[k-3],original[k+1]-original[k-2],original[k+2]-original[k-1])
        // Below the head the wisps of a lock run together into one point.
        const end=stray?0:smooth(.55,1,t)*smooth(.02,-.09,original[k+1]-scalpOrigin[1])
        const close=(stray?.25:best.tight+(.96-best.tight)*end)*smooth(.02,.42,t),lean=best.lean*smooth(.35,1,t)+(.82-best.lean)*amount/.55*end,free=smooth(0,.3,t)
        best.wander(arc,drift);jitter(arc,own)
        for(let d=0;d<3;d++){
          const centre=best.path[c+d]+(middle[c+d]-best.path[c+d])*lean
          // Limit the reach so a stray member cannot cross the head.
          const far=.016+.014*end,move=Math.max(-far,Math.min(far,(centre-original[k+d])*close))
          next[d]=original[k+d]+move+free*(drift[d]+own[d])
        }
        if(fly){
          // A few single hairs lift off the outline, more toward the tip.
          const x=original[k]-scalpOrigin[0],y=Math.max(0,original[k+1]-scalpOrigin[1]),z=original[k+2]-scalpOrigin[2],l=Math.hypot(x,y,z)||1,lift=fly*smooth(.08,.8,t)
          next[0]+=lift*x/l;next[1]+=lift*y/l;next[2]+=lift*z/l
        }
        if(gap&&gap(next.map((v,d)=>1000*(v-scalpOrigin[d])))<(fly?-16:stray?-6:-2.5))continue
        fibers.set(next,k)
      }
      // The strands around a wisp end before its core, so it narrows to a point.
      const hang=smooth(-.02,-.11,fibers[s+stride-2]-scalpOrigin[1]),apart=Math.sqrt(near/stations.length)
      if(!stray)shortenFiber(fibers,s,1-amount*hang*(.07*smooth(.001,.007,apart)+.12*rng()**4))
    }
  }
  return groupFibers(fibers)
}
// One loose hair across the forehead draws the eye. Strays stay off the face.
export function crossesFace(fibers,start){
  for(let k=start;k<start+stride;k+=3)
    if(fibers[k+2]-scalpOrigin[2]>.055&&fibers[k+1]-scalpOrigin[1]<.075)return true
  return false
}
// Keep the first part of a strand and space its knots evenly again.
export function shortenFiber(fibers,start,keep){
  if(!(keep<1))return
  const old=fibers.slice(start,start+stride)
  for(let j=1;j<N;j++){
    const f=j*keep,a=Math.min(N-2,Math.floor(f)),t=f-a
    for(let d=0;d<3;d++)fibers[start+3*j+d]=old[3*a+d]*(1-t)+old[3*a+3+d]*t
  }
}
