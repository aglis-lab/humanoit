import {smooth} from '../../math/mesh.js'
import {directionAt} from './orientation.js'
import {across,axes,inFrame,pixelX,pixelY} from './camera.js'
import {sample} from './raster.js'
import {hairline} from '../../portrait/scalp.js'

// One flow through the whole hairstyle. Voxels are carved by every photo, take
// their direction from the strands visible in front of them, and pass it on to
// the hair nobody can see. Neighbouring strands then move together.
const cell=5,depthCell=3
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]

// Distance from each camera plane to the nearest body surface, in portrait
// millimetres. Skin only hides hair that is actually behind it.
export function bodyDepth(view,{points,indices}){
  const half=330,cols=Math.ceil(2*half/depthCell),top=170,rows=Math.ceil(620/depthCell)
  const data=new Float32Array(cols*rows).fill(-Infinity)
  const {right,toward}=view,corner=[[0,0,0],[0,0,0],[0,0,0]]
  for(let i=0;i<indices.length;i+=3){
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity
    for(let k=0;k<3;k++){
      const j=3*indices[i+k],c=corner[k],x=points[j],y=points[j+1],z=points[j+2]
      c[0]=(x*right[0]+z*right[2]+half)/depthCell;c[1]=(top-y)/depthCell;c[2]=x*toward[0]+z*toward[2]
      x0=Math.min(x0,c[0]);x1=Math.max(x1,c[0]);y0=Math.min(y0,c[1]);y1=Math.max(y1,c[1])
    }
    if(x1<0||y1<0||x0>cols-1||y0>rows-1)continue
    const [a,b,c]=corner,area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
    for(let y=Math.max(0,Math.floor(y0));y<=Math.min(rows-1,Math.ceil(y1));y++)
      for(let x=Math.max(0,Math.floor(x0));x<=Math.min(cols-1,Math.ceil(x1));x++){
        let depth=Math.max(a[2],b[2],c[2])
        if(Math.abs(area)>.02){
          const u=((b[0]-x)*(c[1]-y)-(b[1]-y)*(c[0]-x))/area,v=((c[0]-x)*(a[1]-y)-(c[1]-y)*(a[0]-x))/area
          if(u<-.5||v<-.5||1-u-v<-.5)continue
          depth=Math.min(depth,u*a[2]+v*b[2]+(1-u-v)*c[2])
        }
        const k=y*cols+x
        if(depth>data[k])data[k]=depth
      }
  }
  return p=>{
    const x=Math.round((across(view,p)+half)/depthCell),y=Math.round((top-p[1])/depthCell)
    return x<0||y<0||x>=cols||y>=rows?-Infinity:data[y*cols+x]
  }
}
// Rough head and neck for callers without a mesh.
const roughDepth=p=>p[1]>-95?22:p[1]>-150?-22:-60

function transform(field,n,strides){
  const longest=Math.max(...n),f=new Float32Array(longest),v=new Int32Array(longest),z=new Float32Array(longest+1)
  for(let axis=0;axis<3;axis++){
    const a=(axis+1)%3,b=(axis+2)%3,m=n[axis],s=strides[axis]
    for(let i=0;i<n[a];i++)for(let j=0;j<n[b];j++){
      const start=i*strides[a]+j*strides[b]
      let k=-1
      for(let q=0;q<m;q++){
        f[q]=field[start+q*s]
        if(f[q]>=1e9)continue
        let cut=-Infinity
        while(k>=0){
          cut=(f[q]+q*q-f[v[k]]-v[k]*v[k])/(2*(q-v[k]))
          if(cut>z[k])break
          k--
        }
        if(k<0)cut=-Infinity
        v[++k]=q;z[k]=cut;z[k+1]=Infinity
      }
      if(k<0)continue
      for(let q=0,g=0;q<m;q++){
        while(z[g+1]<q)g++
        field[start+q*s]=(q-v[g])**2+f[v[g]]
      }
    }
  }
  return field
}

// Combed hair without a photo: away from the part, back over the crown, down.
export function combed(p,partX,side,out=[0,0,0]){
  // The part closes behind the crown.
  const top=smooth(35,95,p[1]),away=side*Math.exp(-(((p[0]-partX)/60)**2))*smooth(-75,-20,p[2])
  out[0]=1.25*top*away
  out[1]=-1+.55*top
  out[2]=-top*(.45*smooth(20,80,p[2])+.75*smooth(0,-70,p[2]))
  return out
}

export function hairVolume(views,shell,{partX=0,mesh,lowest=-400,rest=-Infinity}={}){
  const min=[-190,Math.max(-600,lowest-20),-225],max=[190,160,180]
  const n=min.map((v,d)=>Math.ceil((max[d]-v)/cell)+1),strides=[1,n[0],n[0]*n[1]],size=n[0]*n[1]*n[2]
  const inside=new Uint8Array(size),at={},depths=views.map(view=>mesh?bodyDepth(view,mesh):null)
  const point=(x,y,z)=>[min[0]+x*cell,min[1]+y*cell,min[2]+z*cell]
  // Below the jaw, hair rests on the shoulders instead of passing through.
  const chest=mesh&&bodyDepth(axes(0),mesh),spine=mesh&&bodyDepth(axes(180),mesh)
  const flesh=p=>!!mesh&&p[1]<-128&&chest(p)>p[2]-1&&spine(p)>-p[2]-1
  // Long hair also lies on the chest and back, outside the shell, wherever the
  // front or back photo shows it there.
  const faces=views.filter(v=>Math.abs(v.toward[2])>.96)
  function draped(p){
    if(!mesh||p[1]>-128)return false
    return faces.some(view=>{
      const lift=view.toward[2]>0?p[2]-chest(p):-p[2]-spine(p)
      return lift>0&&lift<16&&sample(view.distance,pixelX(view,p),pixelY(view,p))>0
    })
  }
  // Slide a point that entered the body out through the chest or back. False
  // on top of a shoulder, where there is no room to hang.
  function lay(p){
    const front=p[2]>0,out=front?chest(p)+3-p[2]:spine(p)+3+p[2]
    if(!(out>0))return true
    if(out>14)return false
    p[2]+=front?out:-out
    return true
  }
  // The photo on this side shows shirt or skin here instead of hair.
  // Open backdrop from any straight camera says the same.
  const bare=(p,margin)=>tooLow(p)||views.some(view=>{
    if(Math.max(Math.abs(view.toward[0]),Math.abs(view.toward[2]))<.96||Math.abs(view.toward[0])>.96&&resting(p))return false
    const u=pixelX(view,p),v=pixelY(view,p)
    if(!inFrame(view,u,v)||sample(view.distance,u,v)>=-margin*view.scale)return false
    return !!view.solid&&sample(view.solid,u,v)<.5||view.toward[2]*p[2]>0&&Math.abs(view.toward[2])>.96
  })
  // People stand differently in a side photo. Hair lying on the body follows
  // this body, and only the front or back photo can say where it ends.
  function resting(p){
    if(!mesh||p[1]>-105)return false
    const lift=p[2]>0?p[2]-chest(p):-p[2]-spine(p)
    return lift>-2&&lift<16
  }
  // The back photo can show longer hair than the side photo does. Split the
  // difference, or the extra length lies along the back as a tail.
  const tooLow=p=>p[2]<0&&p[1]<rest
  // No outline can shave a scalp that grows hair. The head in a photo is often
  // a few millimetres smaller than the fitted one.
  function rooted(p){
    if(p[1]<0)return false
    shell.locate(p,near)
    if(near.length>near.inner+9)return false
    const lat=Math.asin(Math.min(1,p[1]/near.length))
    return lat>hairline(near.azimuth,false)+.05&&(Math.abs(near.azimuth)>.9||lat>1.05)
  }
  const near={}
  function allowed(p){
    if(flesh(p)||tooLow(p))return false
    const lying=resting(p),grown=rooted(p)
    for(const [i,view] of views.entries()){
      if(lying&&Math.abs(view.toward[0])>.96)continue
      // A turned view is registered less exactly. It guides flow and color.
      if(Math.max(Math.abs(view.toward[0]),Math.abs(view.toward[2]))<.96)continue
      const u=pixelX(view,p),v=pixelY(view,p)
      if(!inFrame(view,u,v)||sample(view.distance,u,v)>-1.2*view.scale)continue
      const solid=sample(view.body,u,v)>.5||!!view.clothes&&sample(view.clothes,u,v)>.5
      // Empty backdrop means no hair at any depth. Skin and clothes only rule
      // out hair in front of them.
      if(!solid){
        if(grown)continue
        return false
      }
      const surface=depths[i]?.(p)??roughDepth(p)
      if(dot(view.toward,p)>(Number.isFinite(surface)?surface-8:roughDepth(p)))return false
    }
    return true
  }
  for(let z=0,k=0;z<n[2];z++)for(let y=0;y<n[1];y++)for(let x=0;x<n[0];x++,k++){
    const p=point(x,y,z)
    shell.locate(p,at)
    if(at.length<at.inner){
      // Below hair the head counts as inside, so only the outer edge pushes
      // back. Below the face it counts as outside.
      const lift=at.inner+4-at.length
      if(allowed([p[0]+at.x*lift,p[1]+at.y*lift,p[2]+at.z*lift]))inside[k]=2
    }
    else if((at.length<=at.outer+2||draped(p))&&allowed(p))inside[k]=1
  }
  const inner=transform(Float32Array.from(inside,v=>v?1e9:0),n,strides),far=transform(Float32Array.from(inside,v=>v?0:1e9),n,strides)
  const distance=inner.map((v,k)=>inside[k]?cell*(Math.sqrt(v)-.5):cell*(.5-Math.sqrt(far[k])))
  function trilinear(p,array){
    let sum=0
    const f=p.map((v,d)=>Math.max(0,Math.min(n[d]-1.001,(v-min[d])/cell))),i=f.map(Math.floor)
    const base=i[0]+i[1]*strides[1]+i[2]*strides[2]
    for(let c=0;c<8;c++){
      const a=c&1,b=c>>1&1,e=c>>2
      sum+=(a?f[0]-i[0]:1-f[0]+i[0])*(b?f[1]-i[1]:1-f[1]+i[1])*(e?f[2]-i[2]:1-f[2]+i[2])*array[base+a+b*strides[1]+e*strides[2]]
    }
    return sum
  }
  const gap=p=>trilinear(p,distance)
  // Points inward.
  function gradient(p,out=[0,0,0],h=cell){
    for(let d=0;d<3;d++){
      const q=p.slice();q[d]+=h
      const a=gap(q);q[d]-=2*h
      out[d]=(a-gap(q))/(2*h)
    }
    return out
  }

  // Which hair is in front, seen from each camera.
  const half=48,fronts=views.map(view=>{
    const map=new Float32Array((2*half+1)*n[1]).fill(-Infinity)
    for(let z=0,k=0;z<n[2];z++)for(let y=0;y<n[1];y++)for(let x=0;x<n[0];x++,k++){
      if(inside[k]!==1)continue
      const p=point(x,y,z),c=y*(2*half+1)+Math.max(0,Math.min(2*half,Math.round(across(view,p)/cell)+half))
      map[c]=Math.max(map[c],dot(view.toward,p))
    }
    return p=>{
      const y=Math.max(0,Math.min(n[1]-1,Math.round((p[1]-min[1])/cell)))
      return map[y*(2*half+1)+Math.max(0,Math.min(2*half,Math.round(across(view,p)/cell)+half))]
    }
  })
  const visible=(i,p)=>{
    const depth=dot(views[i].toward,p)
    return (depths[i]?.(p)??-Infinity)>depth+4?0:Math.exp(-(((fronts[i](p)-depth)/11)**2))
  }

  const active=[],seen=new Float32Array(size),data=new Float32Array(3*size),flow=new Float32Array(3*size),prior=new Float32Array(3*size)
  const normal=[0,0,0],comb=[0,0,0]
  for(let z=0,k=0;z<n[2];z++)for(let y=0;y<n[1];y++)for(let x=0;x<n[0];x++,k++){
    if(inside[k]!==1)continue
    const p=point(x,y,z)
    active.push(k)
    combed(p,partX,p[0]<partX?-1:1,comb)
    const len=Math.hypot(...comb)||1
    for(let d=0;d<3;d++)prior[3*k+d]=flow[3*k+d]=comb[d]/len
    shell.locate(p,at);gradient(p,normal,2*cell)
    const l=Math.hypot(...normal)||1,radial=[at.x,at.y,at.z]
    for(let d=0;d<3;d++)normal[d]=.55*radial[d]-.45*normal[d]/l
    const m=Math.hypot(...normal)||1
    for(let d=0;d<3;d++)normal[d]/=m
    for(const [i,view] of views.entries()){
      const facing=dot(normal,view.toward)
      if(facing<.2)continue
      const u=pixelX(view,p),v=pixelY(view,p)
      if(!inFrame(view,u,v)||sample(view.distance,u,v)<0)continue
      const shown=visible(i,p)
      if(shown<.03)continue
      const [a,b,reliable]=directionAt(view.field,u,v)
      const e=Math.max(-1.6,Math.min(1.6,-(a*(view.right[0]*normal[0]+view.right[2]*normal[2])+b*normal[1])/facing))
      const q=[a*view.right[0]+e*view.toward[0],b,a*view.right[2]+e*view.toward[2]],r=Math.hypot(...q)||1
      // A photo cannot tell root from tip. Gravity decides steep strands and
      // the combed direction decides the rest.
      const down=-q[1]/r,sense=dot(q,comb)/r/len+1.6*down*smooth(.25,.7,Math.abs(down))
      const weight=reliable*shown*smooth(.2,.65,facing)*(sense<0?-1:1)
      for(let d=0;d<3;d++)data[3*k+d]+=weight*q[d]/r
      seen[k]+=Math.abs(weight)
    }
  }
  const steps=[-1,1,-strides[1],strides[1],-strides[2],strides[2]]
  function spread(sweeps){
    for(let pass=0;pass<sweeps;pass++)for(let s=0;s<active.length;s++){
      const k=active[pass&1?active.length-1-s:s]
      let x=.02*prior[3*k]+6*data[3*k],y=.02*prior[3*k+1]+6*data[3*k+1],z=.02*prior[3*k+2]+6*data[3*k+2],w=.02+6*seen[k]
      for(const step of steps){
        const j=k+step
        if(inside[j]!==1)continue
        x+=flow[3*j];y+=flow[3*j+1];z+=flow[3*j+2];w++
      }
      flow[3*k]=x/w;flow[3*k+1]=y/w;flow[3*k+2]=z/w
    }
  }
  spread(24)
  // A voxel that disagrees with everything around it had its ends swapped.
  for(let round=0;round<2;round++){
    for(const k of active){
      if(!seen[k])continue
      let sum=0
      for(const step of steps){
        const j=k+step
        if(inside[j]===1)sum+=data[3*k]*flow[3*j]+data[3*k+1]*flow[3*j+1]+data[3*k+2]*flow[3*j+2]
      }
      if(sum<0)for(let d=0;d<3;d++)data[3*k+d]*=-1
    }
    spread(24)
  }
  function direction(p,out=[0,0,0]){
    const f=p.map((v,d)=>Math.max(0,Math.min(n[d]-1.001,(v-min[d])/cell))),i=f.map(Math.floor)
    const base=i[0]+i[1]*strides[1]+i[2]*strides[2]
    out[0]=out[1]=out[2]=0
    let total=0
    for(let c=0;c<8;c++){
      const a=c&1,b=c>>1&1,e=c>>2,j=base+a+b*strides[1]+e*strides[2]
      if(inside[j]!==1)continue
      const w=(a?f[0]-i[0]:1-f[0]+i[0])*(b?f[1]-i[1]:1-f[1]+i[1])*(e?f[2]-i[2]:1-f[2]+i[2])
      for(let d=0;d<3;d++)out[d]+=w*flow[3*j+d]
      total+=w
    }
    const l=Math.hypot(...out)
    if(total<.05||l<1e-4)return false
    for(let d=0;d<3;d++)out[d]/=l
    return true
  }
  // Surface voxels a photo shows as hair, for checking coverage afterwards.
  const surface=[]
  for(const k of active){
    const x=k%n[0],y=Math.floor(k/n[0])%n[1],z=Math.floor(k/strides[2]),p=point(x,y,z)
    if(views.some((view,i)=>{
      const u=pixelX(view,p),v=pixelY(view,p)
      return inFrame(view,u,v)&&sample(view.distance,u,v)>1.5*view.scale&&visible(i,p)>.55
    }))surface.push(k)
  }
  const index=p=>{
    const i=p.map((v,d)=>Math.round((v-min[d])/cell))
    return i.some((v,d)=>v<0||v>=n[d])?-1:i[0]+i[1]*strides[1]+i[2]*strides[2]
  }
  const centre=k=>point(k%n[0],Math.floor(k/n[0])%n[1],Math.floor(k/strides[2]))
  // Nearest body surface as seen from one photo.
  const skin=(i,p)=>depths[i]?.(p)??roughDepth(p)
  return {skin,flesh,lay,bare,draped,floor:min[1]+cell,gap,gradient,direction,visible,surface,index,centre,size,cell,count:active.length}
}
