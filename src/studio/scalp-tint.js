import * as T from 'three'
import {stride} from '../hair-studio/curves.js'

// Skin under dense hair reads darker than bare skin. Density comes from the
// actual follicles, so the hairline, a bald crown and a shaved side stay clean.
const w=128,h=64,origin=[0,1.61,.01],tau=2*Math.PI

export const scalpTintGLSL=`
uniform sampler2D scalpDensity;
uniform vec4 scalpTint;
vec3 tintScalp(vec3 pigment,vec3 p){
  if(scalpTint.a<=0.||p.y<1.5)return pigment;
  vec3 d=p-vec3(0.,1.61,.01);
  vec2 at=vec2(atan(d.x,d.z)/6.2831853+.5,asin(clamp(d.y/max(.001,length(d)),-1.,1.))/3.1415927+.5);
  // The wrap at the back of the head would otherwise pick a tiny mip.
  float cover=textureLod(scalpDensity,at,0.).r*scalpTint.a*smoothstep(1.5,1.54,p.y);
  return pigment*mix(vec3(1.),scalpTint.rgb,cover);
}`

// Even coverage reads 1. Roots are rest positions in metres. Stubble hides
// less skin than long hair, so each root counts by its strand length.
export function scalpDensity(roots,lengths){
  const count=roots.length/3,data=new Float32Array(w*h),out=new Uint8Array(w*h)
  for(let i=0;i<roots.length;i+=3){
    const x=roots[i]-origin[0],y=roots[i+1]-origin[1],z=roots[i+2]-origin[2],l=Math.hypot(x,y,z)
    // A beard shades itself. This map is too coarse to stop at the lips.
    if(!l||z>0&&y<-.015)continue
    const u=Math.floor((Math.atan2(x,z)/tau+.5)*w)%w,v=Math.min(h-1,Math.floor((Math.asin(y/l)/Math.PI+.5)*h))
    data[v*w+u]+=lengths?Math.max(.08,Math.min(1,lengths[i/3]/.014)):1
  }
  // A row covers less scalp toward the crown. Spread by angle, not by texel.
  const wide=new Float32Array(w*h)
  for(let v=0;v<h;v++){
    const c=Math.max(.02,Math.cos(((v+.5)/h-.5)*Math.PI)),reach=Math.min(w/2-1,Math.round(1.6/c))
    for(let u=0;u<w;u++){
      let sum=0
      for(let k=-reach;k<=reach;k++)sum+=data[v*w+(u+k+w)%w]
      wide[v*w+u]=sum/((2*reach+1)*c)
    }
  }
  // Roughly the share of the sphere that grows hair.
  const even=count/(w*h)/.42
  for(let v=0;v<h;v++)for(let u=0;u<w;u++){
    let sum=0,n=0
    for(let k=-1;k<=1;k++)if(v+k>=0&&v+k<h){const s=k?1:2;sum+=s*wide[(v+k)*w+u];n+=s}
    out[v*w+u]=Math.round(255*Math.min(1,sum/n/even/.45))
  }
  return out
}

export function scalpTint(){
  const texture=new T.DataTexture(new Uint8Array(w*h),w,h,T.RedFormat)
  texture.wrapS=T.RepeatWrapping
  texture.minFilter=texture.magFilter=T.LinearFilter
  texture.unpackAlignment=1
  texture.needsUpdate=true
  const uniforms={scalpDensity:{value:texture},scalpTint:{value:new T.Vector4(1,1,1,0)}},color=new T.Color()
  let source
  function update(studio,look,shown){
    const groom=look.groom,base=studio?.base,amount=(groom?.scalpTint??0)*.01,tint=uniforms.scalpTint.value
    if(!shown||look.hair!=='studio'||groom?.pending||!base||!(amount>0)){tint.w=0;return}
    const paths=base.fibers??base.src
    if(source!==paths){
      source=paths
      const roots=new Float32Array(paths.length/stride*3),lengths=new Float32Array(paths.length/stride)
      for(let i=0,j=0;i<paths.length;i+=stride,j++){
        roots.set(paths.subarray(i,i+3),3*j)
        for(let k=i+3;k<i+stride;k+=3)lengths[j]+=Math.hypot(paths[k]-paths[k-3],paths[k+1]-paths[k-2],paths[k+2]-paths[k-1])
      }
      texture.image.data.set(scalpDensity(roots,lengths))
      texture.needsUpdate=true
    }
    // Follicles and shade between the roots, not a painted cap.
    color.set(groom.rootColor??look.hairColor)
    const peak=Math.max(color.r,color.g,color.b,.001),depth=.1+.25*Math.min(1,peak*2)
    tint.set(depth*(.5+.5*color.r/peak),depth*(.5+.5*color.g/peak),depth*(.5+.5*color.b/peak),Math.min(1,amount))
  }
  return {uniforms,update,dispose(){texture.dispose()}}
}
