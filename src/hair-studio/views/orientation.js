import {blur,raster,sample} from './raster.js'

// Strand direction from a photo. The structure tensor finds the axis along
// which brightness changes least. Lines have no sign, so the field stores the
// doubled angle, which can be averaged without opposite directions cancelling.
export function orientationField(gray,mask,{fine=1.6,broad=7}={}){
  const {w,h}=gray,g=blur(gray,.8).data,n=w*h
  const xx=raster(w,h),yy=raster(w,h),xy=raster(w,h),weight=raster(w,h)
  // The silhouette is the strongest edge in the image. Read only the interior.
  const inner=blur(mask,2)
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const k=y*w+x
    if(inner.data[k]<.97)continue
    const gx=(g[k+1]-g[k-1])*2+g[k-w+1]-g[k-w-1]+g[k+w+1]-g[k+w-1]
    const gy=(g[k+w]-g[k-w])*2+g[k+w-1]-g[k-w-1]+g[k+w+1]-g[k-w+1]
    xx.data[k]=gx*gx;yy.data[k]=gy*gy;xy.data[k]=gx*gy;weight.data[k]=1
  }
  const a=blur(xx,fine).data,b=blur(yy,fine).data,c=blur(xy,fine).data
  const re=raster(w,h),im=raster(w,h)
  for(let k=0;k<n;k++){
    if(!weight.data[k])continue
    // The strand runs across the gradient, which negates the doubled angle.
    const trace=a[k]+b[k]+2e-4
    re.data[k]=-(a[k]-b[k])/trace
    im.data[k]=-2*c[k]/trace
  }
  // Normalized smoothing at two scales. The broad pass carries direction
  // into flat or burnt-out areas and has little say where detail exists.
  const total=raster(w,h),fields=[[broad*.36,1],[broad,.25],[broad*4,.03]]
  const u=raster(w,h),v=raster(w,h)
  for(const [sigma,gain] of fields){
    const r=blur(re,sigma).data,i=blur(im,sigma).data,s=blur(weight,sigma).data
    for(let k=0;k<n;k++){u.data[k]+=gain*r[k];v.data[k]+=gain*i[k];total.data[k]+=gain*s[k]}
  }
  for(let k=0;k<n;k++)if(total.data[k]>1e-6){u.data[k]/=total.data[k];v.data[k]/=total.data[k]}
  return {w,h,re:u,im:v}
}

// Unit direction [right, up] and its reliability at a pixel. The caller owns
// the sign.
export function directionAt(field,x,y){
  const r=sample(field.re,x,y),i=sample(field.im,x,y),strength=Math.hypot(r,i)
  // Image y points down. Halve the angle, then flip to y up.
  const angle=.5*Math.atan2(i,r)
  return [Math.cos(angle),-Math.sin(angle),Math.min(1,strength*1.6)]
}
