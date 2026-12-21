import * as T from 'three'
import {eyeFrame,eyeLines,eyeInks,eyeShape,strokePoints,eyeColor,irisOffset} from './anime-eyes.js'
import {mouthStrokes,mouthRows,noseRows} from './anime-mouth.js'
import {section} from './anime-surface.js'
import {lerp,sat,smooth} from './surface.js'

// Portable copy of the illustrated head for game exports. The viewport
// shades and outlines the head in its own shaders, so the copy carries flat
// skin, baked line work and expression shapes. A toon shader in the target
// engine supplies light, shadow and outline.

// ARKit names for the expressions the illustrated head can make. Shapes
// add up. The smile is symmetric, so each side carries half of it.
export const animeShapes=[
  {name:'eyeBlinkLeft',channels:{blinkLeft:1}},
  {name:'eyeSquintLeft',channels:{blinkLeft:.45}},
  {name:'eyeBlinkRight',channels:{blinkRight:1}},
  {name:'eyeSquintRight',channels:{blinkRight:.45}},
  {name:'browInnerUp',channels:{browLeft:1,browRight:1}},
  {name:'browOuterUpLeft',channels:{browLeft:1}},
  {name:'browOuterUpRight',channels:{browRight:1}},
  {name:'jawOpen',channels:{jawOpen:1}},
  {name:'mouthSmileLeft',channels:{smile:1},scale:.5},
  {name:'mouthSmileRight',channels:{smile:1},scale:.5},
  {name:'mouthPucker',channels:{pucker:1}},
  {name:'mouthFunnel',channels:{pucker:1}}
]

// Line work density. Full detail matches the viewport. A triangle budget
// draws the strokes with fewer samples instead of simplifying them.
export function animeDetail(max=null){
  if(!max)return {steps:48,bands:6,lids:3,mouth:56,nose:10,blush:[12,8]}
  const steps=Math.max(8,Math.min(48,Math.round(max/400)))
  return {steps,bands:3,lids:2,mouth:Math.max(8,Math.min(56,Math.round(steps*.6))),nose:6,blush:steps>=24?[10,7]:[6,4]}
}

// The eye texture spans the aperture with room for the iris to move.
const eyeSpan={u:1.5,v:1.25}
// Above the iris and its bulge, below the lid ink and lashes.
const lidClearance=.0038
const eyeUV=(u,v)=>[(u+eyeSpan.u)/(2*eyeSpan.u),(v+eyeSpan.v)/(2*eyeSpan.v)]
// Texture offset per unit of gaze, for KHR_texture_transform or an engine
// material offset. Left is the subject's left. The iris moves .38 and .31
// eye radii in the viewport.
export function gazeOffsets(side){
  return {left:[-side*.38/(2*eyeSpan.u),0],up:[0,-.31/(2*eyeSpan.v)]}
}

const toSRGB=c=>c<=.0031308?12.92*c:1.055*Math.pow(c,1/2.4)-.055
// Colours are linear RGB. The texture stores them in sRGB like the
// shaders write them, with straight alpha.
export function bakeTexture(name,w,h,fill){
  const data=new Uint8Array(w*h*4)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const [r,g,b,a=1]=fill(i,j),k=4*(j*w+i)
    data[k]=Math.round(sat(toSRGB(r))*255)
    data[k+1]=Math.round(sat(toSRGB(g))*255)
    data[k+2]=Math.round(sat(toSRGB(b))*255)
    data[k+3]=Math.round(sat(a)*255)
  }
  const tex=new T.DataTexture(data,w,h)
  tex.name=name
  tex.colorSpace=T.SRGBColorSpace
  tex.magFilter=tex.minFilter=T.LinearFilter
  tex.needsUpdate=true
  return tex
}

function gridIndex(count,bands){
  const stride=bands+1,index=[]
  for(let i=0;i<count;i++)for(let j=0;j<bands;j++){
    const k=i*stride+j
    index.push(k,k+stride,k+1,k+1,k+stride,k+stride+1)
  }
  return index
}
function ribbonIndex(segments,rows){
  const index=[]
  for(let i=0;i<segments;i++)for(let j=0;j<rows-1;j++){
    const k=i*rows+j
    index.push(k,k+1,k+rows,k+1,k+rows+1,k+rows)
  }
  return index
}

// Decals are drawn in head space at the analytic depth plus a clearance.
// Each one is a fixed topology sampled at any expression.
function decal(name,material,index,count,write,uv=null,over=null){
  return {name,material,index,count,uv,write,over}
}

function eyeDecals(side,detail,materials){
  const label=side===1?'Left':'Right',lower=label.toLowerCase()
  const {center,level,radius}=eyeFrame
  const {steps,bands}=detail
  const at=(out,k,u,v,offset,depth,clearance)=>{
    const x=side*(center+radius*u),y=level+radius*v
    out[3*k]=x;out[3*k+1]=y;out[3*k+2]=depth(x,y)+offset
    clearance[k]=offset
  }
  // The aperture keeps its neutral shape and texture coordinates. Lid
  // skin closes over it, so the iris is covered rather than squeezed.
  const neutral=eyeShape({},label)
  const aperture=[],uv=[]
  for(let i=0;i<=steps;i++){
    const t=i/steps,u=2*t-1,low=neutral.bottom(t),high=neutral.top(t)
    for(let j=0;j<=bands;j++){
      const f=j/bands,v=lerp(low,high,f)
      aperture.push([u,v,irisOffset(u,f)])
      uv.push(...eyeUV(u,v))
    }
  }
  const parts=[decal('Anime '+lower+' eye',materials.eye(side),gridIndex(steps,bands),aperture.length,
    (out,clearance,channels,depth)=>aperture.forEach(([u,v,o],k)=>at(out,k,u,v,o,depth,clearance)),uv)]
  // The sheets lie between the iris and the lid ink. Several rows keep
  // their facets on the curved skin as they open over the iris.
  const rows=detail.lids??3
  for(const edge of ['top','bottom']){
    parts.push(decal('Anime '+lower+' '+(edge==='top'?'upper':'lower')+' lid skin',materials.skin,gridIndex(steps,rows),(steps+1)*(rows+1),
      (out,clearance,channels,depth)=>{
        const shape=eyeShape(channels,label)
        for(let i=0;i<=steps;i++){
          const t=i/steps,u=2*t-1,from=neutral[edge](t),to=shape[edge](t)
          for(let j=0;j<=rows;j++)at(out,i*(rows+1)+j,u,lerp(from,to,j/rows),lidClearance,depth,clearance)
        }
      },null,{surface:'Anime '+lower+' eye',clearance:lidClearance-irisOffset(0,.5)}))
  }
  for(const {key,name,ink,offset:drawn,relief} of eyeLines){
    // The crease stays above the lid skin that closes beneath it.
    const offset=ink==='crease'?Math.max(drawn,lidClearance+.0008):drawn
    const stride=relief?3:2
    parts.push(decal('Anime '+lower+' '+name,materials.ink(ink),gridIndex(steps,stride-1),(steps+1)*stride,
      (out,clearance,channels,depth)=>strokePoints(eyeShape(channels,label).lines[key],steps,relief,
        (k,u,v,extra)=>at(out,k,u,v,offset+extra,depth,clearance))))
  }
  return parts
}

function ribbonDecal(name,segments,rows,clearance,draw,material){
  return decal(name,material,ribbonIndex(segments,rows),(segments+1)*rows,(out,seat,channels,depth)=>{
    let k=0
    const strokes=mouthStrokes(channels)
    for(let i=0;i<=segments;i++)strokes[draw](2*i/segments-1,(x,y)=>{
      out[3*k]=x;out[3*k+1]=y;out[3*k+2]=depth(x,y)+clearance
      seat[k++]=clearance
    })
  },Array.from({length:(segments+1)*rows},(_,k)=>[(Math.floor(k/rows)+.5)/(segments+1),(k%rows+.5)/rows]).flat())
}

// The tint of each ribbon row over the skin. The cavity rows only show
// with the jaw open, so they take their colour from the open mouth.
// Line work is opaque with the skin blended in: viewers and engines
// disagree on sorting and lighting transparent layers, and a lit opaque
// layer with the skin's normals cannot show its outline.
const over=(skin,tint,alpha)=>[lerp(skin.r,tint[0],alpha),lerp(skin.g,tint[1],alpha),lerp(skin.b,tint[2],alpha),1]
function ribbonTexture(name,segments,rows,draw,skin,cavity=()=>false){
  const sample=channels=>{
    const strokes=mouthStrokes(channels),cells=[]
    for(let i=0;i<=segments;i++){
      const column=[]
      strokes[draw](2*i/segments-1,(x,y,tint,alpha)=>column.push([tint.r,tint.g,tint.b,alpha]))
      cells.push(column)
    }
    return cells
  }
  const closed=sample({}),open=sample({jawOpen:1})
  return bakeTexture(name,segments+1,rows,(i,j)=>{
    const [r,g,b,a]=(cavity(j)?open:closed)[i][j]
    return over(skin,[r,g,b],a)
  })
}

// The patch ends just below the eyes, so it never tints the iris. Its
// clearance clears the facets of a curved cheek and stays below the lids.
const blushRange={x:[.04,.33],y:[.17,.35]},blushClearance=.0025
function blushDecals(detail,material){
  const [nx,ny]=detail.blush
  const count=(nx+1)*(ny+1),index=gridIndex(nx,ny)
  const uv=[]
  for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++)uv.push(i/nx,j/ny)
  const point=(i,j)=>{
    const y=lerp(blushRange.y[0],blushRange.y[1],j/ny)
    const edge=Math.min(blushRange.x[1],.96*section(y).width)
    return [lerp(blushRange.x[0],edge,i/nx),y]
  }
  return [1,-1].map(side=>decal('Anime '+(side>0?'left':'right')+' blush',material,
    side>0?index:index.map((v,k)=>index[k-k%3+[0,2,1][k%3]]),count,(out,seat,channels,depth)=>{
      let k=0
      for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++){
        const [u,y]=point(i,j),x=side*u
        out[3*k]=x;out[3*k+1]=y;out[3*k+2]=depth(x,y)+blushClearance
        seat[k++]=blushClearance
      }
    },uv))
}
// The skin shader blends a warm cheek over the lit colour. The patch
// fades at its edges so it never ends in a visible line.
function blushTexture(depth,skin){
  const n=32,[nx,ny]=[n,n]
  return bakeTexture('Anime blush',n,n,(i,j)=>{
    const a=i/(nx-1),b=j/(ny-1)
    const y=lerp(blushRange.y[0],blushRange.y[1],b)
    const x=lerp(blushRange.x[0],Math.min(blushRange.x[1],.96*section(y).width),a)
    const cx=(x-.219)*9,cy=(y-.296)*16
    const front=smooth(-.22,.31,depth(x,y))
    const fade=(1-smooth(.8,1,a))*smooth(0,.15,a)*(1-smooth(.85,1,b))*smooth(0,.15,b)
    return over(skin,[1,.32,.26],.2*Math.exp(-(cx*cx+cy*cy))*front*fade)
  })
}

function boundary(index,count){
  const edges=new Map(),lock=new Uint8Array(count)
  for(let k=0;k<index.length;k+=3)for(let e=0;e<3;e++){
    const a=index[k+e],b=index[k+(e+1)%3],key=a<b?a*count+b:b*count+a
    edges.set(key,(edges.get(key)??0)+1)
  }
  for(const [key,n] of edges)if(n===1){lock[Math.floor(key/count)]=1;lock[key%count]=1}
  return lock
}

// Keep only the vertices an index uses, in order of first use.
function compact(index,count){
  const remap=new Int32Array(count).fill(-1),order=[]
  const out=new Uint32Array(index.length)
  for(let k=0;k<index.length;k++){
    const v=index[k]
    if(remap[v]<0){remap[v]=order.length;order.push(v)}
    out[k]=remap[v]
  }
  return {index:out,order}
}
const pick=(array,order,size)=>{
  const out=new Float32Array(order.length*size)
  order.forEach((v,k)=>{for(let c=0;c<size;c++)out[k*size+c]=array[v*size+c]})
  return out
}

function transform(array,matrix){
  const v=new T.Vector3()
  for(let i=0;i<array.length;i+=3)v.fromArray(array,i).applyMatrix4(matrix).toArray(array,i)
  return array
}
function transformNormals(array,matrix){
  const n=new T.Matrix3().getNormalMatrix(matrix),v=new T.Vector3()
  for(let i=0;i<array.length;i+=3)v.fromArray(array,i).applyMatrix3(n).normalize().toArray(array,i)
  return array
}
const flipped=index=>index.map((v,k)=>index[k-k%3+[0,2,1][k%3]])

// The viewport lights the face as two smooth volumes, ignoring the small
// relief of the nose, lips and sockets. Exporting those normals gives a
// toon shader the same clean face shadows. The front turns down only
// gently, so a plain viewer lit from above keeps the chin as light as the
// viewport does. Positions are in head heights.
export function faceNormal(x,y,z,out=new T.Vector3()){
  const plane=new T.Vector3(x*1.29,(y-.48)*.45,z).normalize()
  const dome=new T.Vector3(x*1.48,y-.607,(z+.012)*1.18).normalize()
  return out.copy(dome).lerp(plane,smooth(-.262,-.066,z)).normalize()
}
// Lit and shaded skin of the viewport, as sRGB hex for toon materials.
function skinTones(uniforms,skin){
  const shadow=uniforms.animeShadow?.value??.5,warmth=uniforms.animeWarmth?.value??.5
  const day=[1.175,1.546,1.586]
  const tone=[lerp(.95,1.01,warmth),lerp(1.045,.725,warmth),lerp(1.06,.664,warmth)]
  const t=Math.min(1.4,2*shadow)
  const color=k=>new T.Color(skin.r*k[0],skin.g*k[1],skin.b*k[2]).getHexString()
  return {lit:'#'+color(day),shade:'#'+color(day.map((d,i)=>lerp(d,tone[i],t)))}
}

// Surface normal of the analytic depth z(x, y), facing +z.
function depthNormals(positions,depth){
  const out=new Float32Array(positions.length),h=1e-3,v=new T.Vector3()
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1]
    const dx=(depth(x+h,y)-depth(x-h,y))/(2*h),dy=(depth(x,y+h)-depth(x,y-h))/(2*h)
    v.set(-dx,-dy,1).normalize().toArray(out,i)
  }
  return out
}

// Build the export copy. anime is the attachment, m the exported model,
// local maps figure space to export space. bodyColor is the linear skin
// colour at the neck cut, if the body carries a texture.
export function animeFaceParts(anime,m,{local,detail=animeDetail(),bodyColor=null}={}){
  const textures=[],materialList=[]
  const keep=x=>{(x.isTexture?textures:materialList).push(x);return x}
  const skin=keep(new T.MeshStandardMaterial({name:'Anime skin',color:anime.skinColor.clone(),roughness:.9}))
  // Base colour matches the body albedo. A toon setup can use the tones.
  skin.userData.toon=skinTones(anime.head.material.uniforms??{},anime.skinColor)
  const inks={}
  const eyes={}
  const materials={skin,
    ink:key=>inks[key]??=keep(new T.MeshBasicMaterial({name:'Anime '+key+' ink',color:eyeInks[key],side:T.DoubleSide})),
    eye:side=>eyes[side]}
  // Lit like the skin, so the margins that carry only skin match it.
  const decalMaterial=(name,map)=>{
    const material=keep(new T.MeshStandardMaterial({name,map:keep(map),roughness:skin.roughness}))
    material.userData.toon=skin.userData.toon
    return material
  }
  const restore=anime.channels(m)
  const group=anime.group
  try{
    anime.pose({},m)
    const depth=anime.depth
    // Textures at the neutral expression and gaze.
    for(const side of [1,-1]){
      const label=side===1?'Left':'Right',neutral=eyeShape({},label),size=256
      const map=keep(bakeTexture('Anime '+label.toLowerCase()+' eye',size,size,(i,j)=>{
        const u=-eyeSpan.u+2*eyeSpan.u*(i+.5)/size,v=-eyeSpan.v+2*eyeSpan.v*(j+.5)/size
        const t=sat((u+1)/2),low=neutral.bottom(t),high=neutral.top(t)
        return eyeColor(u,v,sat((v-low)/Math.max(1e-6,high-low)),side,{aa:.02})
      }))
      eyes[side]=keep(new T.MeshBasicMaterial({name:'Anime '+label.toLowerCase()+' eye',map,side:T.DoubleSide}))
    }
    const mouth=decalMaterial('Anime mouth',ribbonTexture('Anime mouth',detail.mouth,mouthRows,'mouth',skin.color,j=>j>=3&&j<=11))
    const nose=decalMaterial('Anime nose',ribbonTexture('Anime nose',detail.nose,noseRows,'nose',skin.color))
    const blush=decalMaterial('Anime blush',blushTexture(depth,skin.color))
    const decals=[
      ...eyeDecals(1,detail,materials),...eyeDecals(-1,detail,materials),
      ribbonDecal('Anime mouth',detail.mouth,mouthRows,.0026,'mouth',mouth),
      ribbonDecal('Anime nose',detail.nose,noseRows,.0015,'nose',nose),
      ...blushDecals(detail,blush)
    ]
    group.updateMatrixWorld(true)
    const headMatrix=new T.Matrix4().multiplyMatrices(local,group.matrixWorld)
    const scale=new T.Vector3().setFromMatrixColumn(headMatrix,2).length()
    const forward=new T.Vector3(0,0,1).transformDirection(headMatrix).toArray()

    // Skin parts of the live rig: the face, both ears and the neck.
    const face=anime.head,neck=group.getObjectByName('Anime neck')
    const skins=[face,group.getObjectByName('Left ear'),group.getObjectByName('Right ear'),neck].map(mesh=>{
      const g=mesh.geometry,matrix=new T.Matrix4().multiplyMatrices(local,mesh.matrixWorld)
      const {index,order}=compact(g.index.array,g.attributes.position.count)
      return {mesh,name:mesh.name,matrix,index,order}
    })
    const sample=channels=>{
      anime.pose(channels,m)
      const out=skins.map(s=>transform(pick(s.mesh.geometry.attributes.position.array,s.order,3),s.matrix))
      for(const d of decals){
        const p=new Float32Array(3*d.count),seat=new Float32Array(d.count)
        d.write(p,seat,channels,anime.depth)
        d.seat??=seat
        out.push(transform(p,headMatrix))
      }
      return out
    }
    // The face and the lit layers over it take the lighting volumes at
    // their posed positions. Their shapes carry the change, so a layer and
    // the skin under it shade alike however far the jaw moves them.
    const lit=d=>d.material.isMeshStandardMaterial
    const volume=(p,matrix)=>{
      const n=new Float32Array(p.length),v=new T.Vector3()
      for(let k=0;k<p.length;k+=3)faceNormal(p[k],p[k+1],p[k+2],v).toArray(n,k)
      return transformNormals(n,matrix)
    }
    const volumes=channels=>{
      anime.pose(channels,m)
      const out=skins.map((s,i)=>i===0?volume(pick(s.mesh.geometry.attributes.position.array,s.order,3),s.matrix):null)
      for(const d of decals){
        const p=new Float32Array(3*d.count)
        d.write(p,new Float32Array(d.count),channels,anime.depth)
        out.push(lit(d)?volume(p,headMatrix):null)
      }
      return out
    }
    const restVolumes=volumes({})
    const base=sample({})
    const decalNormals=decals.map((d,i)=>{
      if(lit(d))return restVolumes[skins.length+i]
      const p=new Float32Array(3*d.count)
      d.write(p,new Float32Array(d.count),{},anime.depth)
      // Unlit ink takes the surface normal.
      return transformNormals(depthNormals(p,anime.depth),headMatrix)
    })
    const neckWeights=pick(neck.geometry.attributes.neck.array,skins[3].order,1)
    // Face normals come from the lighting volumes. The neck turns toward
    // them below the jaw, so the seam carries no shading step.
    const skinNormals=skins.map((s,i)=>{
      const normals=pick(s.mesh.geometry.attributes.normal.array,s.order,3)
      const p=pick(s.mesh.geometry.attributes.position.array,s.order,3)
      const n=new T.Vector3(),f=new T.Vector3()
      if(s.mesh===face||s.mesh===neck)for(let v=0;v<p.length/3;v++){
        const h=s.mesh===face?1:smooth(.6,1,neckWeights[v])
        if(!h)continue
        faceNormal(p[3*v],p[3*v+1],p[3*v+2],f)
        n.fromArray(normals,3*v).lerp(f,h).normalize().toArray(normals,3*v)
      }
      return transformNormals(normals,s.matrix)
    })
    const targets=base.map(()=>[]),normalTargets=base.map(()=>[])
    for(const shape of animeShapes){
      const turned=volumes(shape.channels)
      const posed=sample(shape.channels),k=shape.scale??1
      posed.forEach((p,i)=>{
        const delta=new Float32Array(p.length)
        let moved=false
        for(let j=0;j<p.length;j++){
          const d=(p[j]-base[i][j])*k
          if(Math.abs(d)>1e-7){delta[j]=d;moved=true}
        }
        if(!moved)return
        const attr=new T.BufferAttribute(delta,3)
        attr.name=shape.name
        targets[i].push(attr)
        if(!restVolumes[i])return
        const turn=new Float32Array(p.length)
        for(let j=0;j<p.length;j++)turn[j]=(turned[i][j]-restVolumes[i][j])*k
        const normal=new T.BufferAttribute(turn,3)
        normal.name=shape.name
        normalTargets[i].push(normal)
      })
    }
    const parts=[]
    const build=(i,{name,material,index,uv,normals,kind,mirror=false})=>{
      const geometry=new T.BufferGeometry()
      geometry.setAttribute('position',new T.BufferAttribute(base[i],3))
      geometry.setAttribute('normal',new T.BufferAttribute(normals,3))
      if(uv)geometry.setAttribute('uv',new T.BufferAttribute(Float32Array.from(uv),2))
      const list=mirror?flipped(Array.from(index)):Array.from(index)
      geometry.setIndex(list)
      if(targets[i].length){
        geometry.morphAttributes.position=targets[i]
        if(normalTargets[i].length)geometry.morphAttributes.normal=normalTargets[i]
        geometry.morphTargetsRelative=true
      }
      geometry.computeBoundingSphere()
      const part={name,geometry,material,kind}
      parts.push(part)
      return part
    }
    // Lid sheets face the camera however their strips were wound.
    const facing=(index,i,normals)=>{
      const p=base[i],t=targets[i][0]
      const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),n=new T.Vector3().fromArray(normals,0)
      for(let k=0;k<index.length;k+=3){
        const read=(v,id)=>{v.fromArray(p,3*id);if(t)v.x+=t.array[3*id],v.y+=t.array[3*id+1],v.z+=t.array[3*id+2]}
        read(a,index[k]);read(b,index[k+1]);read(c,index[k+2])
        const cross=b.sub(a).cross(c.sub(a))
        if(cross.lengthSq()>1e-14)return cross.dot(n)<0
      }
      return false
    }
    skins.forEach((s,i)=>{
      const mirror=s.matrix.determinant()<0
      if(s.mesh===neck){
        // The neck blends from the body colour at the cut to the head.
        const rows=32,top=skin.color
        const low=bodyColor??top
        const ramp=keep(bakeTexture('Anime neck',2,rows,(x,j)=>{
          const w=smooth(0,.35,j/(rows-1))
          return [lerp(low.r,top.r,w),lerp(low.g,top.g,w),lerp(low.b,top.b,w)]
        }))
        const neckMaterial=keep(new T.MeshStandardMaterial({name:'Anime neck',map:ramp,roughness:.9}))
        const uv=Array.from(neckWeights,w=>[.5,(sat(w)*(rows-1)+.5)/rows]).flat()
        const part=build(i,{name:s.name,material:neckMaterial,index:s.index,uv,normals:skinNormals[i],kind:'neck',mirror})
        // Upper rows follow the head. The collar keeps the body skin.
        part.follow=Float32Array.from(neckWeights,w=>smooth(.55,.95,w))
        part.geometry.userData.ultrahumanLock=boundary(part.geometry.index.array,base[i].length/3)
        return
      }
      const part=build(i,{name:s.name,material:skin,index:s.index,normals:skinNormals[i],kind:'skin',mirror})
      part.geometry.userData.ultrahumanLock=boundary(part.geometry.index.array,base[i].length/3)
    })
    decals.forEach((d,j)=>{
      const i=skins.length+j,normals=decalNormals[j]
      const sheet=d.material===skin
      const part=build(i,{name:d.name,material:d.material,index:d.index,uv:d.uv,normals,kind:'decal',
        mirror:sheet&&facing(d.index,i,normals)})
      // The lid skin only ever covers the iris, so it rests on the iris.
      part.seat=d.over?{surface:d.over.surface,clearance:new Float32Array(d.count).fill(d.over.clearance*scale),forward}:
        {surface:face.name,clearance:Float32Array.from(d.seat,c=>c*scale),forward}
    })
    return {parts,textures,materials:materialList,shapes:animeShapes.map(s=>s.name),
      gaze:{transform:'KHR_texture_transform offset per unit of gaze',left:'subject left',
        materials:{'Anime left eye':gazeOffsets(1),'Anime right eye':gazeOffsets(-1)}}}
  }catch(error){
    for(const x of [...textures,...materialList])x.dispose()
    throw error
  }finally{
    anime.pose(restore,m)
  }
}

// Remove the source head from the exported body. removed flags welded
// vertices, baseIndex maps each split vertex to its welded vertex. The
// vertices on the cut stay locked so the neck seam cannot open.
export function headCut(geometry,baseIndex,removed){
  const index=geometry.index.array,keep=[]
  const edge=new Uint8Array(removed.length)
  for(let k=0;k<index.length;k+=3){
    const a=baseIndex[index[k]],b=baseIndex[index[k+1]],c=baseIndex[index[k+2]]
    const cut=removed[a]+removed[b]+removed[c]
    if(!cut){keep.push(index[k],index[k+1],index[k+2]);continue}
    if(cut<3)for(const v of [a,b,c])if(!removed[v])edge[v]=1
  }
  const ring=Uint8Array.from({length:geometry.attributes.position.count},(_,v)=>edge[baseIndex[v]])
  return {keep,ring}
}
export function applyHeadCut(geometry,{keep,ring}){
  const {index,order}=compact(keep,geometry.attributes.position.count)
  const remap=attr=>{
    const out=new attr.array.constructor(order.length*attr.itemSize)
    order.forEach((v,k)=>{for(let c=0;c<attr.itemSize;c++)out[k*attr.itemSize+c]=attr.array[v*attr.itemSize+c]})
    const next=new T.BufferAttribute(out,attr.itemSize,attr.normalized)
    next.name=attr.name
    return next
  }
  for(const [name,attr] of Object.entries(geometry.attributes))geometry.setAttribute(name,remap(attr))
  for(const [name,list] of Object.entries(geometry.morphAttributes))geometry.morphAttributes[name]=list.map(remap)
  geometry.setIndex(new T.BufferAttribute(order.length<=65535?Uint16Array.from(index):index,1))
  geometry.clearGroups()
  geometry.userData.ultrahumanLock=Uint8Array.from(order,v=>ring[v])
  geometry.computeBoundingSphere()
}

// Mean linear colour of the body texture under the cut ring.
export function ringColor(geometry,ring,map){
  const data=map?.image?.data,uv=geometry.attributes.uv
  if(!data||!uv)return null
  const {width:w,height:h}=map.image
  let r=0,g=0,b=0,n=0
  for(let v=0;v<ring.length;v++){
    if(!ring[v])continue
    const x=Math.min(w-1,Math.max(0,Math.floor(uv.getX(v)*w))),y=Math.min(h-1,Math.max(0,Math.floor(uv.getY(v)*h)))
    const k=4*(y*w+x)
    if(!data[k+3])continue
    r+=data[k];g+=data[k+1];b+=data[k+2];n++
  }
  if(!n)return null
  return new T.Color().setRGB(r/n/255,g/n/255,b/n/255,map.colorSpace===T.SRGBColorSpace?T.SRGBColorSpace:T.LinearSRGBColorSpace)
}

// Blend skin weights toward a single joint by a per-vertex amount.
export function followJoint(geometry,amount,joint){
  const {skinIndex,skinWeight}=geometry.attributes
  for(let v=0;v<amount.length;v++){
    const h=amount[v]
    if(!(h>0))continue
    const row=new Map()
    for(let j=0;j<4;j++){
      const id=skinIndex.getComponent(v,j),w=skinWeight.getComponent(v,j)*(1-h)
      if(w>0)row.set(id,(row.get(id)??0)+w)
    }
    row.set(joint,(row.get(joint)??0)+h)
    const top=[...row].sort((a,b)=>b[1]-a[1]).slice(0,4)
    const sum=top.reduce((s,x)=>s+x[1],0)
    for(let j=0;j<4;j++){
      skinIndex.setComponent(v,j,top[j]?.[0]??0)
      skinWeight.setComponent(v,j,top[j]?top[j][1]/sum:0)
    }
  }
  skinIndex.needsUpdate=skinWeight.needsUpdate=true
}
