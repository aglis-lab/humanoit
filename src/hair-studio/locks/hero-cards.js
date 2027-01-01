import {BufferGeometry,BufferAttribute,Vector3,Color,MathUtils,DataTexture,Group,Mesh,MeshPhysicalMaterial,LinearFilter,LinearMipmapLinearFilter,SRGBColorSpace,DoubleSide} from 'three'
import {N,stride,accentMask} from '../curves.js'
import {guideRootLengths,pigmentSampler} from '../root-pigment.js'
import {scalpOrigin} from '../scalp-field.js'

// Station indices sampled along each 24-knot 3D fiber (12 smooth stations = 11 quads / 22 tris per ribbon).
const stations=[0,2,4,6,8,10,12,14,16,18,20,N-1]
const S=stations.length

function hash(v){
  v=Math.imul(v^(v>>>16),0x7feb352d)
  v=Math.imul(v^(v>>>15),0x846ca68b)
  return ((v^(v>>>16))>>>0)/4294967296
}

// High-resolution 8-strip AAA procedural hair-card sheet (2048x2048).
// Zero solid rectangular backing: every strip is composed of crisp overlapping
// individual hair strands with feathered side edges and deeply staggered V-tips.
let cachedSheet=null
function heroCardSheet(){
  if(cachedSheet)return cachedSheet
  const w=2048,h=2048,cols=8,colW=w/cols
  const color=new Uint8Array(w*h*4)
  const normal=new Uint8Array(w*h*4)
  const rough=new Uint8Array(w*h*4)
  const aniso=new Uint8Array(w*h*4)
  const height=new Float32Array(w*h)
  const alpha=new Float32Array(w*h)
  const shade=new Float32Array(w*h)
  const rVar=new Float32Array(w*h)
  let seed=7391821
  const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}

  for(let c=0;c<cols;c++){
    const wispy=c>=4
    const count=wispy?76:132
    const x0=c*colW
    for(let s=0;s<count;s++){
      // Gaussian-like lateral distribution: denser lock core, feathery wispy edges.
      const r1=rand(),r2=rand()
      const centered=.5+(r1+r2-1)*(wispy?.42:.46)
      const uStart=Math.max(.04,Math.min(.96,centered))
      // Taper gently inward toward tip so every lock forms a graceful natural point.
      const uEnd=.5+(uStart-.5)*(.42+.36*rand())+(rand()-.5)*.06
      const waveAmp=(wispy?.022:.016)*(rand()-.5)
      const waveFreq=1.4+2.4*rand()
      const wavePhase=rand()*Math.PI*2
      const halfW=wispy?1.45+1.55*rand():1.85+2.05*rand()
      // Stagger tip endings broadly so tips break into feathery individual hairs.
      const edgeDist=Math.abs(uStart-.5)*2
      const tipEnd=Math.max(.46,Math.min(.995,(wispy?.96:.99)-.34*edgeDist*edgeDist-.22*rand()))
      const tipFade=.14+.14*rand()
      const rootFade=.02+.05*rand()
      const tone=.76+.46*rand()
      const depth=.40+.60*rand()
      const strandRough=.48+.24*rand()
      for(let y=0;y<h;y++){
        const v=y/(h-1)
        if(v>tipEnd)break
        const tTip=v>tipEnd-tipFade?Math.max(0,(tipEnd-v)/tipFade):1
        const tRoot=Math.min(1,v/rootFade)
        const env=Math.min(tRoot,tTip)
        if(env<=0)continue
        const rad=Math.max(.55,halfW*(.32+.68*Math.sqrt(env)))
        const u=uStart+(uEnd-uStart)*(v*v)+waveAmp*Math.sin(v*Math.PI*waveFreq+wavePhase)*Math.sin(v*Math.PI)
        const cx=x0+u*colW
        const iMin=Math.max(x0,Math.floor(cx-rad-1))
        const iMax=Math.min(x0+colW-1,Math.ceil(cx+rad+1))
        for(let x=iMin;x<=iMax;x++){
          const dx=(x-cx)/rad
          if(dx*dx>=1)continue
          const profile=Math.sqrt(1-dx*dx)
          const cov=Math.min(1,profile*env*(wispy?1.10:1.26))
          const idx=y*w+x
          const hVal=depth*profile*env
          if(hVal>=height[idx]){
            height[idx]=hVal
            shade[idx]=tone*(.88+.18*profile)
            rVar[idx]=strandRough
          }
          alpha[idx]=1-(1-alpha[idx])*(1-cov)
        }
      }
    }
  }
  for(let y=0;y<h;y++){
    const v=y/(h-1)
    const rootSoft=MathUtils.smoothstep(v,0,.035)
    // Roots are matte, mid-lengths carry rich warm silk sheen without silvery glare.
    const lengthRough=.66*(1-MathUtils.smoothstep(v,0,.22))+.50*MathUtils.smoothstep(v,0,.22)+.10*MathUtils.smoothstep(v,.76,1)
    for(let x=0;x<w;x++){
      const idx=y*w+x,k=idx*4
      const a=Math.min(1,alpha[idx]*(.40+.60*rootSoft))
      const luma=Math.max(132,Math.min(248,Math.round(224*(shade[idx]||.9))))
      color[k]=color[k+1]=color[k+2]=luma
      color[k+3]=Math.round(255*a)
      const hL=height[y*w+Math.max(0,x-1)],hR=height[y*w+Math.min(w-1,x+1)]
      const hD=height[Math.max(0,y-1)*w+x],hU=height[Math.min(h-1,y+1)*w+x]
      const nx=(hL-hR)*.72,ny=(hD-hU)*.32,nz=1
      const inv=1/Math.hypot(nx,ny,nz)
      normal[k]=Math.round((nx*inv*.5+.5)*255)
      normal[k+1]=Math.round((ny*inv*.5+.5)*255)
      normal[k+2]=Math.round((nz*inv*.5+.5)*255)
      normal[k+3]=255
      const rVal=Math.max(.42,Math.min(.88,.55*lengthRough+.45*(rVar[idx]||.58)))
      const rByte=Math.round(rVal*255)
      rough[k]=255;rough[k+1]=rByte;rough[k+2]=0;rough[k+3]=255
      aniso[k]=255;aniso[k+1]=128;aniso[k+2]=220;aniso[k+3]=255
    }
  }
  cachedSheet={w,h,color,normal,rough,aniso}
  return cachedSheet
}

// Compute each fiber's total 3D arc length and tip position.
function measureFibers(out,count){
  const lengths=new Float32Array(count)
  for(let i=0;i<count;i++){
    const base=i*stride
    let len=0
    for(let j=1;j<N;j++){
      const p=base+j*3
      len+=Math.hypot(out[p]-out[p-3],out[p+1]-out[p-2],out[p+2]-out[p-1])
    }
    lengths[i]=len
  }
  return lengths
}

// Stratified selection of representative 3D fibers across the whole scalp so
// crown, part line, temples, forehead curtain bangs, sides and back all get
// balanced, lush multi-layer coverage without bald gaps.
function selectFibers(fibers,lengths,targetCount=3600){
  const {out,inner}=fibers
  const count=lengths.length
  if(count<=targetCount)return Array.from({length:count},(_,i)=>i)

  const bins=new Map()
  for(let i=0;i<count;i++){
    if(lengths[i]<.012)continue
    const p=i*stride
    const rx=out[p]-scalpOrigin[0],ry=out[p+1]-scalpOrigin[1],rz=out[p+2]-scalpOrigin[2]
    const az=Math.floor((Math.atan2(rx,rz)+Math.PI)/(2*Math.PI)*24)
    const el=Math.floor(MathUtils.clamp((ry+.10)/.24,0,.999)*10)
    const isOuter=inner?!inner[i]:true
    const key=(az*10+el)*2+(isOuter?1:0)
    let list=bins.get(key)
    if(!list){list=[];bins.set(key,list)}
    list.push(i)
  }

  // Weight outer silhouette/surface bins higher (62%) while keeping solid inner fill (38%).
  const outerBins=[],innerBins=[]
  for(const [k,list] of bins.entries()){
    list.sort((a,b)=>hash(a+19)-hash(b+19))
    ;(k%2?outerBins:innerBins).push(list)
  }
  const selected=[]
  const pickFrom=(group,budget)=>{
    const total=group.reduce((s,l)=>s+l.length,0)
    if(!total||budget<=0)return
    for(const list of group){
      const take=Math.min(list.length,Math.max(1,Math.round(budget*list.length/total)))
      for(let k=0;k<take;k++)selected.push(list[k])
    }
  }
  const outerBudget=Math.round(targetCount*(inner?.64:1))
  pickFrom(outerBins,outerBudget)
  pickFrom(innerBins,Math.max(0,targetCount-selected.length))
  return selected
}

// Calibrated photographed hair color matching strand-detail.js self-shadowing
// without blowing dark/medium hair into neon orange or patchy crown blotches.
function fiberColor(sample,accentW,rootLen,t,arc,rawTone,photographed,strandsMatched,strength,ao){
  const color=sample(accentW,t,arc,0,rootLen)
  if(rawTone!==null){
    const rawS=(Math.max(1,rawTone)/128)**strength
    const s=Math.max(.76,Math.min(1.22,rawS>1.2?1.2+(rawS-1.2)/(1+1.5*(rawS-1.2)):rawS))
    const luma=.2126*color.r+.7152*color.g+.0722*color.b
    if(strandsMatched){
      const pale=MathUtils.smoothstep(luma,.18,.68)
      const transfer=.44+.44*pale
      color.r=MathUtils.lerp(color.r,luma*1.08,.22*(1-pale))*transfer
      color.g=MathUtils.lerp(color.g,luma*.98,.22*(1-pale))*transfer
      color.b=MathUtils.lerp(color.b,luma*.92,.22*(1-pale))*transfer
    }
    const baseLuma=.2126*color.r+.7152*color.g+.0722*color.b
    const dim=photographed*(1-Math.min(s,1))
    if(dim>0){
      color.r=MathUtils.lerp(color.r,baseLuma*1.12,.42*dim)
      color.g=MathUtils.lerp(color.g,baseLuma*.98,.42*dim)
      color.b=MathUtils.lerp(color.b,baseLuma*.90,.42*dim)
    }
    const low=Math.min(s,1),shine=Math.max(0,s-1)*.24
    color.r=Math.min(.92,color.r*low+shine*(baseLuma*1.06*.88+color.r*.12))
    color.g=Math.min(.92,color.g*low+shine*(baseLuma*.98*.88+color.g*.12))
    color.b=Math.min(.92,color.b*low+shine*(baseLuma*.96*.88+color.b*.12))
  }
  color.multiplyScalar(ao)
  return color
}

// Build AAA hero hair cards directly from the fitted 3D fibers.
// Produces slender, curved, tapered 3D multi-strand ribbons with smooth macro
// lighting normals, physical spherical depth AO, crisp 2048px strand normals
// and roughness, and zero cardboard planks or Z-fighting.
export function heroHairCards(fibers,look,innerBaseMesh=null){
  const {out,ids,tones,inner}=fibers
  const count=Math.floor(out.length/stride)
  const lengths=measureFibers(out,count)
  const selected=selectFibers(fibers,lengths,3800)

  const tint=new Color(look.hairColor)
  const sample=pigmentSampler(look.groom,tint)
  const weights=accentMask(look.groom)
  const roots=guideRootLengths(look.groom)
  const rawStrength=(look.groom.streaks??100)*.01
  const strength=Math.max(.35,Math.min(1.65,rawStrength))
  const photographed=tones?Math.min(1,Math.max(0,rawStrength)):0
  const strandsMatched=photographed>0&&look.groom.renderMode!=='hybrid'
  const rootDark=(look.groom.roots??32)*.01
  const tipLight=(look.groom.tips??15)*.004

  const makeBucket=()=>({pos:[],nrm:[],uv:[],col:[],idx:[]})
  const coreBucket=makeBucket()
  const wispBucket=makeBucket()

  const p=new Vector3(),pPrev=new Vector3(),pNext=new Vector3()
  const tang=new Vector3(),rad=new Vector3(),side=new Vector3(),prevSide=new Vector3()
  const geoN=new Vector3(),smoothN=new Vector3(),vtx=new Vector3()

  for(let si=0;si<selected.length;si++){
    const f=selected[si]
    const base=f*stride
    const len=lengths[f]
    if(len<.015)continue
    const isOuter=inner?!inner[f]:true
    const tipBase=base+(N-1)*3
    const tipX=out[tipBase],tipY=out[tipBase+1],tipZ=out[tipBase+2]
    const isFringe=tipZ>.032&&tipY>1.51&&Math.abs(tipX)<.085
    const isFaceFrame=tipZ>.015&&tipY>1.42&&Math.abs(tipX)<.092
    const isWisp=isFringe||(isOuter&&isFaceFrame&&si%2===0)||(isOuter&&si%5===0)

    const bucket=isWisp?wispBucket:coreBucket
    const colIdx=isWisp?4+(si%4):(si%4)
    const uMin=(colIdx+.02)/8,uMax=(colIdx+.98)/8

    // Slender, organic ribbon widths (3-5 mm for fringe/wisps, 6-12 mm for body/fill).
    const hRand=hash(f+913)
    const baseHalfW=isFringe?.0020+.0012*hRand:isWisp?.0030+.0016*hRand:isOuter?.0042+.0022*hRand:.0062+.0028*hRand
    // Gentle per-ribbon roll gives true 3D volume from all viewing angles.
    const rollAngle=(hash(f+419)-.5)*(isFringe?.26:.72)
    const cosR=Math.cos(rollAngle),sinR=Math.sin(rollAngle)
    const guideId=ids?.[f]??0
    const accentW=weights[guideId]??0
    const rootLen=roots?.[guideId]
    // Subtle fiber-to-fiber melanin variation so neighboring ribbons read as real locks.
    const strandTone=.86+.26*hash(f+277)

    const vStart=bucket.pos.length/3
    let arc=0
    prevSide.set(0,0,0)

    for(let k=0;k<S;k++){
      const j=stations[k]
      const t=j/(N-1)
      const q=base+j*3
      p.fromArray(out,q)
      if(k>0){
        const pq=base+stations[k-1]*3
        arc+=Math.hypot(p.x-out[pq],p.y-out[pq+1],p.z-out[pq+2])
      }
      pPrev.fromArray(out,base+Math.max(0,j-1)*3)
      pNext.fromArray(out,base+Math.min(N-1,j+1)*3)
      tang.subVectors(pNext,pPrev)
      if(tang.lengthSq()<1e-12)tang.set(0,-1,0)
      else tang.normalize()

      // Smooth radial outward direction from head/neck spine.
      const spineY=Math.min(scalpOrigin[1],p.y)
      rad.set(p.x-scalpOrigin[0],(p.y-spineY)*.85+.01,p.z-scalpOrigin[2])
      if(rad.lengthSq()<1e-8)rad.set(0,1,0)
      else rad.normalize()

      side.crossVectors(tang,rad)
      if(side.lengthSq()<1e-8)side.set(1,0,0)
      else side.normalize()
      if(k>0&&side.dot(prevSide)<0)side.negate()
      prevSide.copy(side)

      geoN.crossVectors(side,tang).normalize()
      if(geoN.dot(rad)<0)geoN.negate()

      // Apply slight organic roll around fiber tangent.
      const bx=side.x*cosR+geoN.x*sinR
      const by=side.y*cosR+geoN.y*sinR
      const bz=side.z*cosR+geoN.z*sinR

      // Blend lighting normal 82% toward smooth macro scalp normal so light wraps
      // smoothly across the hairdo instead of faceting individual ribbons.
      smoothN.copy(geoN).lerp(rad,.82).normalize()

      // Graceful root-to-tip taper: full through mid-length, whisper-fine at tips.
      const rootW=.58+.42*MathUtils.smoothstep(t,0,.14)
      const tipW=1-.76*(t**2.2)
      const hw=baseHalfW*rootW*tipW

      // Physical spherical depth AO: inner layers shaded darker, outer waves luminous.
      const distSkull=Math.hypot(p.x-scalpOrigin[0],Math.max(0,p.y-scalpOrigin[1]),p.z-scalpOrigin[2])
      const shellAo=.58+.42*MathUtils.smoothstep(distSkull,.078,.118)
      const layerAo=isFringe?.84:isOuter?.96:.62
      const rootAo=1-rootDark*.52*(1-MathUtils.smoothstep(t,0,.22))
      const tipBoost=1+tipLight*MathUtils.smoothstep(t,.32,1)
      const ao=shellAo*layerAo*rootAo*tipBoost*strandTone
      const rawTone=tones?tones[f*N+j]:null
      const c=fiberColor(sample,accentW,rootLen,t,arc,rawTone,photographed,strandsMatched,strength,ao)
      const rB=Math.min(255,Math.round(255*c.r))
      const gB=Math.min(255,Math.round(255*c.g))
      const bB=Math.min(255,Math.round(255*c.b))

      for(const sgn of [-1,1]){
        vtx.set(p.x+bx*hw*sgn,p.y+by*hw*sgn,p.z+bz*hw*sgn)
        bucket.pos.push(vtx.x,vtx.y,vtx.z)
        bucket.nrm.push(smoothN.x,smoothN.y,smoothN.z)
        bucket.uv.push(sgn<0?uMin:uMax,t)
        bucket.col.push(rB,gB,bB,255)
      }
      if(k>0){
        const a=vStart+(k-1)*2,b=a+1,c0=a+2,d=a+3
        bucket.idx.push(a,b,c0,b,d,c0)
      }
    }
  }

  const sheet=heroCardSheet()
  const makeTex=(data,srgb=false)=>{
    const tex=new DataTexture(data.slice(),sheet.w,sheet.h)
    tex.magFilter=LinearFilter
    tex.minFilter=LinearMipmapLinearFilter
    tex.generateMipmaps=true
    if(srgb)tex.colorSpace=SRGBColorSpace
    tex.needsUpdate=true
    return tex
  }
  const map=makeTex(sheet.color,true)
  const normalMap=makeTex(sheet.normal,false)
  const roughnessMap=makeTex(sheet.rough,false)
  const anisotropyMap=makeTex(sheet.aniso,false)
  const gloss=(look.groom.gloss??35)*.01

  const buildMesh=(b,name,alphaTest)=>{
    if(!b.idx.length)return null
    const geo=new BufferGeometry()
    geo.setAttribute('position',new BufferAttribute(Float32Array.from(b.pos),3))
    geo.setAttribute('normal',new BufferAttribute(Float32Array.from(b.nrm),3))
    geo.setAttribute('uv',new BufferAttribute(Float32Array.from(b.uv),2))
    geo.setAttribute('color',new BufferAttribute(Uint8Array.from(b.col),4,true))
    geo.setIndex(b.idx)
    geo.computeTangents()
    const mat=new MeshPhysicalMaterial({
      name,map,normalMap,roughnessMap,metalnessMap:roughnessMap,anisotropyMap,
      anisotropy:.28+.24*gloss,
      specularIntensity:.46,
      roughness:1,
      metalness:0,
      alphaTest,
      transparent:false,
      depthWrite:true,
      side:DoubleSide,
      vertexColors:true
    })
    const m=new Mesh(geo,mat)
    m.name=name
    return m
  }

  const root=new Group()
  root.name='Baked hair cards'
  const owned=[]
  if(innerBaseMesh){
    root.add(innerBaseMesh)
    owned.push(innerBaseMesh)
  }
  const parts=[
    buildMesh(coreBucket,'Hair cards core',.36),
    buildMesh(wispBucket,'Hair cards wisps',.24)
  ].filter(Boolean)
  for(const part of parts)root.add(part)
  root.dispose=()=>{
    for(const o of owned)o.dispose()
    for(const part of parts){part.geometry.dispose();part.material.dispose()}
    map.dispose();normalMap.dispose();roughnessMap.dispose();anisotropyMap.dispose()
  }
  return root
}
