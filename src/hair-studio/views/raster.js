// Small float rasters shared by the reference-view hair tools. Pixel centres
// are at integer coordinates with the origin at the top left.
export const raster=(w,h,data=new Float32Array(w*h))=>({w,h,data})

export function sample({w,h,data},x,y){
  x=Math.max(0,Math.min(w-1.001,x));y=Math.max(0,Math.min(h-1.001,y))
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,k=j*w+i
  return (data[k]*(1-u)+data[k+1]*u)*(1-v)+(data[k+w]*(1-u)+data[k+w+1]*u)*v
}

// Three box passes approximate a Gaussian at a cost independent of sigma.
export function blur(src,sigma){
  const {w,h}=src
  if(!(sigma>.3))return raster(w,h,src.data.slice())
  const radius=Math.max(1,Math.round(Math.sqrt(4*sigma*sigma+1)/2-.5))
  let a=src.data.slice(),b=new Float32Array(a.length)
  function pass(from,to,count,length,step,stride){
    for(let c=0;c<count;c++){
      const start=c*stride,last=start+(length-1)*step
      let sum=0
      for(let i=-radius;i<=radius;i++)sum+=from[Math.max(start,Math.min(last,start+i*step))]
      for(let i=0;i<length;i++){
        const k=start+i*step
        to[k]=sum/(2*radius+1)
        sum+=from[Math.min(last,k+(radius+1)*step)]-from[Math.max(start,k-radius*step)]
      }
    }
  }
  for(let i=0;i<3;i++){pass(a,b,h,w,1,w);pass(b,a,w,h,w,1)}
  return raster(w,h,a)
}

// Edge-preserving upsample of a coarse probability. The local linear model
// between guide brightness and probability recovers locks the network blurs.
export function guided(p,guide,radius,eps=1e-3){
  const {w,h}=p,n=w*h
  const mul=(a,b)=>{const d=new Float32Array(n);for(let i=0;i<n;i++)d[i]=a.data[i]*b.data[i];return raster(w,h,d)}
  const mi=blur(guide,radius),mp=blur(p,radius),ii=blur(mul(guide,guide),radius),ip=blur(mul(guide,p),radius)
  const a=raster(w,h),b=raster(w,h)
  for(let i=0;i<n;i++){
    a.data[i]=(ip.data[i]-mi.data[i]*mp.data[i])/(ii.data[i]-mi.data[i]**2+eps)
    b.data[i]=mp.data[i]-a.data[i]*mi.data[i]
  }
  const ma=blur(a,radius),mb=blur(b,radius),out=raster(w,h)
  for(let i=0;i<n;i++)out.data[i]=Math.max(0,Math.min(1,ma.data[i]*guide.data[i]+mb.data[i]))
  return out
}

// Exact squared Euclidean distance transform (Felzenszwalb and Huttenlocher).
function squared(inside,w,h){
  const far=1e12,f=new Float64Array(Math.max(w,h)),d=new Float64Array(f.length)
  const v=new Int32Array(f.length),z=new Float64Array(f.length+1),out=new Float64Array(w*h)
  for(let i=0;i<out.length;i++)out[i]=inside[i]?0:far
  function line(start,step,n){
    for(let i=0;i<n;i++)f[i]=out[start+i*step]
    let k=0
    v[0]=0;z[0]=-Infinity;z[1]=Infinity
    for(let q=1;q<n;q++){
      let s
      do{const r=v[k];s=(f[q]+q*q-f[r]-r*r)/(2*(q-r))}while(s<=z[k]&&--k>=0)
      v[++k]=q;z[k]=s;z[k+1]=Infinity
    }
    k=0
    for(let q=0;q<n;q++){
      while(z[k+1]<q)k++
      out[start+q*step]=(q-v[k])**2+f[v[k]]
    }
  }
  for(let x=0;x<w;x++)line(x,w,h)
  for(let y=0;y<h;y++)line(y*w,1,w)
  return out
}

// Pixels, positive inside the mask and negative outside.
export function signedDistance(mask){
  const {w,h,data}=mask,inside=new Uint8Array(w*h),outside=new Uint8Array(w*h)
  let any=false,all=true
  for(let i=0;i<inside.length;i++){
    if(data[i]>.5){inside[i]=1;any=true}else{outside[i]=1;all=false}
  }
  const out=raster(w,h)
  if(!any||all)return raster(w,h,out.data.fill(any?1e3:-1e3))
  const a=squared(inside,w,h),b=squared(outside,w,h)
  for(let i=0;i<out.data.length;i++)out.data[i]=inside[i]?Math.sqrt(b[i])-.5:.5-Math.sqrt(a[i])
  return out
}

// Drop islands smaller than a share of the largest one. A stray reflection
// or a collar must not widen the hairstyle.
export function largeParts(mask,share=.02){
  const {w,h,data}=mask,label=new Int32Array(w*h).fill(-1),sizes=[],stack=[]
  for(let s=0;s<label.length;s++){
    if(label[s]>=0||data[s]<=.5)continue
    const id=sizes.length
    let size=0
    stack.push(s);label[s]=id
    while(stack.length){
      const k=stack.pop(),x=k%w
      size++
      for(const n of [x?k-1:-1,x<w-1?k+1:-1,k-w,k+w])
        if(n>=0&&n<label.length&&label[n]<0&&data[n]>.5){label[n]=id;stack.push(n)}
    }
    sizes.push(size)
  }
  const least=share*Math.max(0,...sizes),out=raster(w,h)
  for(let i=0;i<label.length;i++)out.data[i]=label[i]>=0&&sizes[label[i]]>=least?data[i]:0
  return out
}
