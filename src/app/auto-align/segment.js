import {modelBytes} from '../package-install.js'
import {ImageSegmenter} from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import {blur,guided,largeParts,raster,sample} from '../../hair-studio/views/raster.js'

// Classes of the selfie multiclass segmenter.
const kinds=['background','hair','body','face','clothes','other']
let model
function segmenter(){
  return model??=modelBytes('segment').then(modelAssetBuffer=>ImageSegmenter.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
    baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',outputCategoryMask:false,outputConfidenceMasks:true
  })).catch(error=>{model=null;throw error})
}

function classify(net,source,box,w,h,out){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  canvas.getContext('2d').drawImage(source,box.x,box.y,box.size,box.size,0,0,512,512)
  const result=net.segment(canvas)
  try{
    const masks=result.confidenceMasks.map(m=>raster(m.width,m.height,m.getAsFloat32Array().slice()))
    const x0=Math.max(0,Math.floor(box.x)),x1=Math.min(w,Math.ceil(box.x+box.size))
    const y0=Math.max(0,Math.floor(box.y)),y1=Math.min(h,Math.ceil(box.y+box.size))
    for(let c=0;c<kinds.length;c++)for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const m=masks[c]
      out[c].data[y*w+x]=sample(m,(x+.5-box.x)/box.size*m.w-.5,(y+.5-box.y)/box.size*m.h-.5)
    }
  }finally{result.close?.()}
}

// A seamless studio backdrop gives a far sharper outline than the network.
// Fit its brightness ramp from the borders and measure each pixel against it.
export function backdrop(rgb,w,h){
  const rows=[]
  for(let y=0;y<h;y+=4)for(const x of [2,5,8,w-9,w-6,w-3])if(y<h*.45)rows.push([x/w-.5,y/h-.5,(y*w+x)*4])
  for(let x=0;x<w;x+=4)rows.push([x/w-.5,-.5,(3*w+x)*4])
  const plane=[]
  for(let c=0;c<3;c++){
    const m=[[0,0,0],[0,0,0],[0,0,0]],b=[0,0,0]
    for(const [x,y,k] of rows){
      const f=[1,x,y],v=rgb[k+c]
      for(let i=0;i<3;i++){b[i]+=f[i]*v;for(let j=0;j<3;j++)m[i][j]+=f[i]*f[j]}
    }
    for(let i=0;i<3;i++){
      m[i][i]+=1e-6
      for(let r=i+1;r<3;r++){
        const f=m[r][i]/m[i][i]
        for(let j=i;j<3;j++)m[r][j]-=f*m[i][j]
        b[r]-=f*b[i]
      }
    }
    const s=[0,0,0]
    for(let i=2;i>=0;i--){s[i]=b[i];for(let j=i+1;j<3;j++)s[i]-=m[i][j]*s[j];s[i]/=m[i][i]}
    plane.push(s)
  }
  const at=(x,y,c)=>plane[c][0]+plane[c][1]*(x/w-.5)+plane[c][2]*(y/h-.5)
  let error=0
  for(const [x,y,k] of rows)for(let c=0;c<3;c++)error+=(rgb[k+c]-at((x+.5)*w,(y+.5)*h,c))**2
  error=Math.sqrt(error/(rows.length*3))
  if(error>9)return null
  const out=raster(w,h),low=Math.max(8,3*error),high=low+16
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=(y*w+x)*4,d=Math.hypot(rgb[k]-at(x,y,0),rgb[k+1]-at(x,y,1),rgb[k+2]-at(x,y,2))
    const t=Math.max(0,Math.min(1,(d-low)/(high-low)))
    out.data[y*w+x]=t*t*(3-2*t)
  }
  return out
}

// Read hair, skin and clothing from one photo of one person. Rasters share a
// working grid of at most {size} pixels on the long side.
export async function segmentPhoto(image,{flip=false,size=1152}={}){
  const net=await segmenter()
  const iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height
  const k=Math.min(1,size/Math.max(iw,ih)),w=Math.max(8,Math.round(iw*k)),h=Math.max(8,Math.round(ih*k))
  const canvas=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  const g=canvas.getContext('2d',{willReadFrequently:true})
  if(flip)g.setTransform(-1,0,0,1,w,0)
  g.drawImage(image,0,0,w,h)
  g.setTransform(1,0,0,1,0,0)
  const rgb=g.getImageData(0,0,w,h).data
  const maps=kinds.map(()=>raster(w,h))
  maps[0].data.fill(1)
  const whole=Math.max(w,h)
  classify(net,canvas,{x:(w-whole)/2,y:(h-whole)/2,size:whole},w,h,maps)
  // The network sees 256 pixels. Look again at just the head and hair.
  let x0=w,x1=0,y0=h,y1=0,count=0
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
    const i=y*w+x
    if(maps[1].data[i]+maps[3].data[i]<.5)continue
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);count++
  }
  if(count<200)throw Error('No head found. Use a clear reference of one person.')
  const side=Math.max(x1-x0,y1-y0)*1.18
  if(side<.86*whole)classify(net,canvas,{x:(x0+x1-side)/2,y:(y0+y1-side)/2,size:side},w,h,maps)
  const gray=raster(w,h)
  for(let i=0;i<w*h;i++)gray.data[i]=(.2126*rgb[4*i]+.7152*rgb[4*i+1]+.0722*rgb[4*i+2])/255
  const radius=Math.max(3,side/90)
  const [,hair,body,face,clothes]=maps.map(m=>guided(m,gray,radius,2e-3))
  const matte=backdrop(rgb,w,h)
  if(matte){
    // Hair can share the backdrop's color. Away from the edge, where the
    // network is sure of a person, a color match is not a hole.
    const sure=blur(raster(w,h,maps[0].data.map(v=>1-v)),Math.max(2,side/110))
    for(let i=0;i<w*h;i++){
      const t=Math.max(0,Math.min(1,(sure.data[i]-.72)/.2))
      matte.data[i]=Math.max(matte.data[i],t*t*(3-2*t))
    }
  }
  if(matte)for(let i=0;i<w*h;i++){
    // Inside the figure, the background class no longer competes. Hand its
    // share to the likeliest neighbour so thin locks at the edge survive.
    const solid=matte.data[i],known=hair.data[i]+body.data[i]+face.data[i]+clothes.data[i]
    const gain=solid*(known>.08?Math.min(4,1/known):1)
    for(const m of [hair,body,face,clothes])m.data[i]*=gain
  }
  const skin=raster(w,h),solid=raster(w,h)
  for(let i=0;i<w*h;i++){
    skin.data[i]=Math.min(1,body.data[i]+face.data[i])
    solid.data[i]=matte?matte.data[i]:Math.min(1,1-maps[0].data[i])
  }
  const mask=raster(w,h)
  for(let i=0;i<w*h;i++)
    mask.data[i]=hair.data[i]>.42&&hair.data[i]>=skin.data[i]&&hair.data[i]>=clothes.data[i]?1:0
  return {w,h,rgb,gray,hair:largeParts(mask,.015),face,skin,clothes,solid,plain:!!matte,pixelRatio:k,image:canvas}
}
