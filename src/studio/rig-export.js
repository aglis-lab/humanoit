import {portableDentition} from './enamel-export.js'
import {portableTangents,shapeNormals} from '../rig/surface.js'
import {neutralStockings,stockingBinder,visibleGarments,garmentReport,isFittedStocking} from '../rig/garments.js'
import {portableNailFilm} from '../extremities/finger-nail-film.js'
import * as T from 'three'
import {applySkin4} from '../math/mesh.js'
import {exportGeometry,bakeOutfit} from './bake.js'
import {readyGarmentMaps} from '../clothing/shader.js'
import {withTearPixels} from '../clothing/tear-render.js'
import {epicExportNotice} from '../epic/export-terms.js'
import {animeFaceParts,headCut,applyHeadCut,ringColor,followJoint} from '../portrait/anime-export.js'
import {garmentBinder,importBinder,garmentCoverage,garmentMaterials,garmentOwner,garmentName,compactGarment,refineExportSurface} from '../clothing/export.js'

// Transform each world-space bind into a local transform without assuming
// storage order. The exported pose is the bind pose, preserving sculpt and
// nonlinear contact corrections already evaluated on the visible surface.
export function posedRig(b,m){
  const root=new T.Group();root.name='Skeleton'
  const rest=b.jointNames.map((name,i)=>new T.Matrix4().compose(
    new T.Vector3().fromArray(m.joints,3*i),new T.Quaternion().fromArray(m.rotations,i*4).normalize(),
    new T.Vector3().setScalar(m.scales?.[i]||1)
  ))
  const bones=b.jointNames.map(name=>Object.assign(new T.Bone(),{name}))
  for(let i=0;i<bones.length;i++){
    const parent=b.parents[i],bone=bones[i]
    const local=parent<0?rest[i]:rest[parent].clone().invert().multiply(rest[i])
    local.decompose(bone.position,bone.quaternion,bone.scale)
    ;(parent<0?root:bones[parent]).add(bone)
  }
  root.updateMatrixWorld(true)
  return {root,bones,skeleton:new T.Skeleton(bones)}
}
export function skinSurface(g,b,m){
  let skinIndices,skinWeights
  if(m.skin)({skinIndices,skinWeights}=applySkin4({...m.skin,baseIndex:b.baseIndex}))
  else{
    skinIndices=new Uint16Array(b.baseIndex.length*4);skinWeights=new Float32Array(skinIndices.length)
    for(let i=0;i<b.baseIndex.length;i++)for(let j=0;j<4;j++){
      skinIndices[i*4+j]=b.skinIndices[b.baseIndex[i]*4+j]
      skinWeights[i*4+j]=b.skinWeights[b.baseIndex[i]*4+j]
    }
  }
  for(let k=0;k<skinIndices.length;k+=4){
    let sum=0
    for(let j=0;j<4;j++)sum+=skinWeights[k+j]
    if(!(sum>0))throw Error('A vertex has no valid skin influences')
    for(let j=0;j<4;j++)skinWeights[k+j]/=sum
  }
  g.setAttribute('skinIndex',new T.BufferAttribute(skinIndices,4))
  g.setAttribute('skinWeight',new T.BufferAttribute(skinWeights,4))
}
function prepare(stage,title,resolution,rigged,assembly,shapes,items,face=null){
  const figure=stage.figure
  // A rigged export can keep the illustrated head instead of the source.
  if(face&&rigged&&figure.animeFaceActive&&figure.withAnimePortrait)
    return figure.withAnimePortrait(anime=>prepareSource(stage,title,resolution,rigged,assembly,shapes,items,anime&&{...anime,...face}))
  const collect=()=>prepareSource(stage,title,resolution,rigged,assembly,shapes,items)
  return figure.withSourcePortrait?figure.withSourcePortrait(collect):collect()
}
// The temporary hints the triangle budget reads are not part of the file.
function clearExportHints(out){
  out.traverse(obj=>{
    delete obj.userData.ultrahumanSeat
    delete obj.userData.ultrahumanAnime
    if(obj.geometry)delete obj.geometry.userData.ultrahumanLock
  })
}
// Bake subtle upper-lid ambient shadow and wet corneal clearcoat onto the
// exported eye map, since standard glTF viewers strip onBeforeCompile optics.
function portableEye(mat){
  const img=mat?.map?.image
  if(!img?.data||!img.width||!img.height)return null
  const w=img.width,h=img.height,src=img.data,data=new Uint8Array(src.length)
  const flip=!!mat.map.flipY
  for(let y=0;y<h;y++){
    const v=flip?1-(y+.5)/h:(y+.5)/h
    // Upper lid casts a soft descending shadow over the top ~28% of the eye globe.
    const topShadow=Math.max(0,Math.min(1,(v-.56)/.32))
    const upper=1-.56*topShadow*topShadow
    const botShadow=Math.max(0,Math.min(1,(.26-v)/.24))
    const lower=1-.22*botShadow*botShadow
    for(let x=0;x<w;x++){
      const u=(x+.5)/w
      const r=Math.hypot(u-.5,v-.5)*2
      const rim=Math.max(0,Math.min(1,(r-.68)/.35))
      const k=4*(y*w+x)
      const occ=upper*lower*(1-.14*rim)
      data[k]=Math.round(Math.min(255,src[k]*occ*(1+.04*rim)))
      data[k+1]=Math.round(Math.min(255,src[k+1]*occ*(1-.07*rim)))
      data[k+2]=Math.round(Math.min(255,src[k+2]*occ*(1-.08*rim)))
      data[k+3]=255
    }
  }
  const map=new T.DataTexture(data,w,h)
  map.name='Cornea and iris color'
  map.colorSpace=T.SRGBColorSpace
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.flipY=flip
  map.needsUpdate=true
  const out=new T.MeshPhysicalMaterial({
    name:'Cornea and iris',map,roughness:.14,metalness:0,
    clearcoat:1,clearcoatRoughness:.035,ior:1.38
  })
  return {mat:out,dispose(){map.dispose();out.dispose()}}
}

function portableBrows(geometry,mat){
  const col=geometry.attributes.color
  if(!col||col.itemSize!==4)return null
  const arr=col.array.slice()
  for(let i=0;i<arr.length;i+=4){
    // Lift harsh jet-black spikes slightly and match the editor's subpixel softening.
    arr[i]=Math.max(.024,arr[i])
    arr[i+1]=Math.max(.016,arr[i+1])
    arr[i+2]=Math.max(.012,arr[i+2])
    arr[i+3]*=.74
  }
  geometry.setAttribute('color',new T.BufferAttribute(arr,4,col.normalized))
  const out=mat.clone()
  out.onBeforeCompile=()=>{}
  return {mat:out,dispose(){out.dispose()}}
}

function prepareSource(stage,title,resolution,rigged,assembly,shapes,items=[],anime=null){
  const figure=stage.figure,b=figure.body,m=stage.model
  const out=new T.Group()
  out.name=title
  const {root,bones,skeleton}=assembly??posedRig(b,m)
  if(rigged)out.add(root)
  const g=exportGeometry(figure)
  const material=rigged?bakeOutfit(stage,g,resolution):new T.MeshStandardMaterial({name:'Body'})
  if(rigged)skinSurface(g,b,m)
  if(!assembly&&m.refinement)refineExportSurface(g,m.refinement)
  const bind=(geometry,mat,name,garment=false)=>{
    // Only known body parts participate in name-based face and shape layouts.
    if(!garment){
      assembly?.skin(geometry,name,shapes)
      assembly?.multi?.apply(geometry,name)
      if(assembly&&mat.normalMap)portableTangents(geometry)
      if(shapes&&name==='Fitted body')shapeNormals(geometry,b,m)
    }
    const mesh=rigged&&geometry.attributes.skinWeight?new T.SkinnedMesh(geometry,mat):new T.Mesh(geometry,mat)
    mesh.name=name;out.add(mesh)
    if(mesh.isSkinnedMesh){
      mesh.bind(skeleton,new T.Matrix4())
      if(garment||!assembly?.multi||!assembly.mapping.has(name))mesh.normalizeSkinWeights()
      // Some cloth palettes pad a short row by repeating an existing joint
      // with weight zero. glTF reserves joint zero for unused components.
      const {skinIndex,skinWeight}=geometry.attributes
      for(let i=0;i<skinIndex.array.length;i++)if(!skinWeight.array[i])skinIndex.array[i]=0
    }
    return mesh
  }
  const origin=figure.group,local=new T.Matrix4(),owners=[]
  const head=bones[b.jointNames.indexOf('head')]
  const geometries=[g],baked=[],fabrics=garmentMaterials()
  let bindCloth,bindImport,cuticle
  function addGarment(geometry,mat,owner,name,inactiveMarks=0){
    const mesh=bind(geometry,mat,name,true)
    const {id,type}=owner
    mesh.userData.ultrahumanGarment={id,type,name:owner.name,snapshot:!assembly}
    if(inactiveMarks)mesh.userData.ultrahumanGarment.inactiveMarks=inactiveMarks
    owners.push(mesh.userData.ultrahumanGarment)
    return mesh
  }
  function accessory(obj){
    if(!obj.isMesh||obj===figure.mesh||obj.userData.eyePreview)return
    const garment=garmentOwner(obj,origin)
    // stage.update has already fitted the outfit to the exported body.
    // Only stockings need the dedicated neutral shell and seam support.
    const joint=obj.userData.jewelryJoint
    const item=garment&&(obj.knitItem??items.find(item=>item.id===garment.id))
    if(assembly&&item&&isFittedStocking(item))return
    const geometry=obj.geometry.clone()
    const fit=anime?.eyewear(obj)
    geometry.applyMatrix4(new T.Matrix4().multiplyMatrices(local,fit?fit.clone().multiply(obj.matrixWorld):obj.matrixWorld))
    geometries.push(geometry)
    if(garment){
      if(!compactGarment(geometry))return
      const name=garmentName(garment,obj)
      // Rigid pieces belong entirely to their chosen bone. Nearest-skin
      // weights would blend in a neighbouring finger on a closed hand.
      if(joint){
        const piece=addGarment(geometry,obj.material,garment,name)
        if(rigged)bones[b.jointNames.indexOf(joint)].attach(piece)
        return
      }
      let mat=obj.material
      if(rigged){
        if(obj.fitSamples){
          bindImport??=importBinder(b,g)
          bindImport(geometry,obj.fitSamples)
        }else{
          bindCloth??=garmentBinder(g)
          bindCloth(geometry)
        }
        if(item&&isFittedStocking(item)){
          if(!obj.knitShell)throw Error('Missing committed surface for “'+name+'”. Reopen this garment before exporting.')
          mat=fabrics.knit(mat,geometry,{resolution,name,shell:obj.knitShell,item})
        }else{
          garmentCoverage(geometry,mat)
          mat=fabrics.portable(mat,geometry)
          if([].concat(mat).some(m=>m.normalMap))portableTangents(geometry)
        }
      }
      addGarment(geometry,mat,garment,name)
      return
    }
    // Rigid nail plates follow the last phalanx in the exported skeleton.
    // Keep their two material groups out of the facial accessory binder.
    const plateJoint=obj.userData.toeJoint??obj.userData.fingerJoint
    if(plateJoint){
      const enamel=rigged&&obj.userData.fingerJoint&&portableNailFilm(geometry,obj.material[0])
      if(enamel){
        baked.push(enamel)
        // The studio can show the actual skin beneath the outer fold.
        // Keep a single opaque cuticle material on the portable rig.
        if(!cuticle){
          cuticle=obj.material[1].clone()
          cuticle.transparent=false
          baked.push(cuticle)
        }
      }
      const plate=new T.Mesh(geometry,enamel?[enamel,cuticle]:obj.material)
      plate.name=obj.name
      out.add(plate)
      if(rigged)bones[b.jointNames.indexOf(plateJoint)].attach(plate)
      return
    }
    const dental=rigged&&geometry.userData.dental&&portableDentition(geometry,obj.material)
    if(dental)baked.push(dental)
    const eye=!dental&&rigged&&obj.material?.name==='Cornea and iris'&&portableEye(obj.material)
    if(eye)baked.push(eye)
    const brow=!dental&&!eye&&rigged&&obj.material?.name==='Eyebrows'&&portableBrows(geometry,obj.material)
    if(brow)baked.push(brow)
    const mesh=bind(geometry,dental?.mat??eye?.mat??brow?.mat??obj.material,obj.name||'Accessory')
    if(rigged&&head&&!mesh.isSkinnedMesh)head.attach(mesh)
  }
  function dispose(){
    fabrics.dispose()
    for(const geometry of geometries)geometry.dispose()
    for(const layer of baked)layer.dispose()
    for(const texture of new Set([material.map,material.roughnessMap,material.normalMap]))texture?.dispose()
    material.dispose();skeleton.dispose()
  }
  // The illustrated head replaces the source head, face shapes and all.
  // Its neck follows the body skin below and the head above. The body
  // keeps its full surface until every binder has read it.
  let cut
  function animeFace(body){
    for(const key of Object.keys(g.morphAttributes))delete g.morphAttributes[key]
    g.morphTargetsRelative=false
    body.morphTargetInfluences=undefined
    body.morphTargetDictionary=undefined
    cut=headCut(g,b.baseIndex,anime.removed)
    const result=animeFaceParts(anime.attachment,anime.model,{local,detail:anime.detail,
      bodyColor:ringColor(g,cut.ring,material.map)})
    baked.push(...result.textures,...result.materials)
    const joint=b.jointNames.indexOf('head')
    for(const part of result.parts){
      geometries.push(part.geometry)
      if(part.follow){
        bindCloth??=garmentBinder(g)
        bindCloth(part.geometry)
        followJoint(part.geometry,part.follow,joint)
      }
      const mesh=bind(part.geometry,part.material,part.name,true)
      mesh.userData.ultrahumanAnime=part.kind
      if(part.seat)mesh.userData.ultrahumanSeat=part.seat
      if(!mesh.isSkinnedMesh&&head)head.attach(mesh)
    }
    out.userData.ultrahumanAnime={version:1,face:'anime',shapes:result.shapes,gaze:result.gaze}
  }
  try{
    const body=bind(g,material,'Fitted body')
    origin.updateMatrixWorld(true)
    local.copy(origin.matrixWorld).invert()
    origin.traverseVisible(accessory)
    if(anime)animeFace(body)
    if(assembly){
      let bindStocking
      neutralStockings(b,m,items,(item,obj,shell,inactiveMarks)=>{
        const geometry=shell.geometry.clone(),name=garmentName(item,obj)
        geometries.push(geometry)
        if(!compactGarment(geometry))throw Error('The stocking has no remaining faces.')
        bindStocking??=stockingBinder(b,g,bones.length)
        bindStocking(geometry,shell)
        const mat=fabrics.knit(obj.material,geometry,{resolution,name,shell,item})
        addGarment(geometry,mat,item,name,inactiveMarks)
      })
    }
    if(cut)applyHeadCut(g,cut)
    out.updateMatrixWorld(true)
    const garments=garmentReport(items,owners,assembly?.multi?'multi':assembly?'neutral':'posed')
    return {out,garments,dispose}
  }catch(error){dispose();throw error}
}
export async function glb(stage,title,resolution,rig,{state=rig?.state,onGarments}={}){
  await stage.figure.surface.library.ready()
  const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js')
  let assembly,stats
  const b=stage.figure.body,m=stage.model
  if(rig){
    const [{joinRig},{reduceWeights}]=await Promise.all([import('../rig/combined.js'),import('../rig/reduce.js')])
    assembly=joinRig(posedRig(b,m),b,m,rig.state.head)
    if(rig.game){
      stats={changed:0}
    }else if(rig.multi){
      const {multiWeightLayout}=await import('../rig/multi.js')
      assembly.multi=multiWeightLayout(assembly,b,m)
      stats={changed:0}
    }else{
      const {bodyMotionBasis,motionMetric}=await import('../rig/body-fit.js')
      await rig.progress?.('Reading motion samples…')
      const basis=await bodyMotionBasis(b,m,rig.state,t=>rig.progress?.('Sampling body motion · '+Math.round(t*100)+'%'))
      const metric=motionMetric(assembly,m,basis)
      const body=await metric.body(t=>rig.progress?.('Fitting body weights · '+Math.round(t*100)+'%'))
      stats=await reduceWeights(assembly,b,m,rig.state.head,{metric,progress:t=>rig.progress?.('Fitting facial weights · '+Math.round(t*100)+'%')})
      stats.changed+=body
    }
    await rig.progress?.('Baking materials…')
  }
  await readyGarmentMaps(stage.figure.group)
  const items=visibleGarments(state)
  const face=rig?.animeFace?{detail:rig.animeFace.detail}:null
  const {out,garments,dispose}=await withTearPixels(items,()=>prepare(stage,title,resolution,true,assembly,rig?.shapes,items,face))
  try{
    const animations=[]
    if(rig){
      const {animation,shapeReel}=await import('../rig/animation.js')
      if(rig.motion)animations.push(await animation(assembly,b,m,rig.state,rig.motion,(f,n)=>rig.progress?.('Sampling motion · '+(f+1)+' / '+n)))
      if(rig.reel&&rig.shapes?.length)animations.push(shapeReel(out))
      const anime=out.userData.ultrahumanAnime
      delete out.userData.ultrahumanAnime
      out.userData.ultrahuman={version:1,units:'metres',bind:'A',...assembly.stats,optimized:stats.changed,
        maxInfluences:assembly.multi?.maximum||4,weightSets:assembly.multi?.sets||1,shapes:rig.shapes?.length||0,shapeSource:'UE 5.9 MetaHuman ARKit poses on fitted neutral face',
        limitations:['Local calibration','No independent Mouth Close pose','No tongueRoll channel','Use joint motion and expression shapes separately']}
      if(rig.game){
        const {reduceGameRig}=await import('../rig/game.js')
        reduceGameRig(out,assembly,typeof rig.game==='object'?rig.game:undefined)
      }
      if(anime){
        out.userData.ultrahuman.animeFace=anime
        out.userData.ultrahuman.shapes=anime.shapes.length
        out.userData.ultrahuman.shapeSource='Illustrated Humanoit head'
        out.userData.ultrahuman.limitations=[...out.userData.ultrahuman.limitations,
          'Illustrated head: shading and outlines come from the target toon shader','Gaze moves the eye texture offset']
      }
      if(rig.triangles){
        // After the skeleton reduction, so face and hand regions read the
        // final bone names. Fails before writing if the range is unreachable.
        const {fitTriangleBudget}=await import('../rig/budget.js')
        const lod=await fitTriangleBudget(out,rig.triangles,{hiddenSkin:rig.hiddenSkin!==false,progress:rig.progress})
        rig.onTriangles?.(lod)
      }else if(rig.lod){
        const {optimizeGameScene}=await import('../rig/optimize.js')
        await optimizeGameScene(out,typeof rig.lod==='object'?rig.lod:{ratio:rig.lod})
      }
      await rig.progress?.('Writing animation rig…')
    }
    clearExportHints(out)
    if(garments.included.length||garments.omitted.length)out.userData.ultrahumanGarments=garments
    onGarments?.(garments)
    const credits=state?.engine==='epic'?epicExportNotice:[]
    const exporter=new GLTFExporter()
    exporter.register(writer=>({
      beforeParse(){writer.json.asset.copyright=credits.join('\n').trim()}
    }))
    const bytes=new Uint8Array(await exporter.parseAsync(out,{binary:true,onlyVisible:true,trs:true,animations}))
    if(!rig)return bytes
    const {compactGlb}=await import('../rig/sparse.js')
    return compactGlb(bytes)
  }finally{dispose()}
}
export async function obj(stage,title){
  const {OBJExporter}=await import('three/addons/exporters/OBJExporter.js')
  const {out,dispose}=prepare(stage,title,null,false)
  try{return new OBJExporter().parse(out)}
  finally{dispose()}
}
