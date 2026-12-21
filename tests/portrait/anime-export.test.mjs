import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createAnimeRig} from '../../src/portrait/anime.js'
import {animeFaceParts,animeDetail,animeShapes,gazeOffsets,headCut,applyHeadCut,followJoint,faceNormal} from '../../src/portrait/anime-export.js'
import {eyeColor} from '../../src/portrait/anime-eyes.js'
import {fitTriangleBudget,partRole} from '../../src/rig/budget.js'

// The procedural head, with a synthetic tube in place of the neck that
// joins a MetaHuman body. Only Humanoit geometry is involved.
function attachment(){
  const rig=createAnimeRig()
  const g=new T.CylinderGeometry(.15,.18,.3,24,6,true)
  g.translate(0,-.1,0)
  const y=g.attributes.position
  g.setAttribute('neck',new T.BufferAttribute(Float32Array.from({length:y.count},(_,i)=>(y.getY(i)+.25)/.3),1))
  const neck=new T.Mesh(g,new T.MeshBasicMaterial())
  neck.name='Anime neck'
  rig.group.add(neck)
  rig.group.scale.setScalar(.23)
  rig.group.position.set(0,1.46,.02)
  rig.group.updateMatrixWorld(true)
  return {...rig,pose:c=>rig.update(c),channels:()=>({}),dispose:rig.dispose}
}
const triangles=parts=>parts.reduce((s,p)=>s+p.geometry.index.count/3,0)

test('the export copy carries the head, line work and ARKit expression shapes',()=>{
  const anime=attachment()
  const result=animeFaceParts(anime,{},{local:new T.Matrix4()})
  const names=result.parts.map(p=>p.name)
  assert.equal(new Set(names).size,names.length,'part names are unique')
  for(const name of ['Anime face','Left ear','Right ear','Anime neck','Anime left eye','Anime right eye','Anime mouth','Anime nose',
    'Anime left upper lid skin','Anime left brow','Anime left blush'])assert(names.includes(name),name)
  const arkit=new Set(animeShapes.map(s=>s.name))
  for(const part of result.parts){
    const g=part.geometry
    assert(g.attributes.normal.count===g.attributes.position.count)
    for(const v of g.attributes.position.array)assert(Number.isFinite(v))
    for(const target of g.morphAttributes.position??[]){
      assert(arkit.has(target.name),target.name)
      assert.equal(target.count,g.attributes.position.count)
    }
    if(part.kind==='decal'){
      assert(part.seat.clearance.length===g.attributes.position.count)
      assert(part.seat.clearance.every(c=>c>0&&c<.003),'clearance in export units')
    }
  }
  const shapes=name=>new Set(result.parts.find(p=>p.name===name).geometry.morphAttributes.position?.map(a=>a.name))
  assert(shapes('Anime face').has('jawOpen'))
  assert(shapes('Anime left upper lid skin').has('eyeBlinkLeft'))
  assert(!shapes('Anime left upper lid skin').has('eyeBlinkRight'))
  assert(shapes('Anime right brow').has('browOuterUpRight'))
  assert(shapes('Anime mouth').has('mouthPucker'))
  assert.equal(result.parts.find(p=>p.name==='Anime neck').kind,'neck')
  assert(result.parts.find(p=>p.name==='Anime neck').follow.some(h=>h===1))
  for(const p of result.parts.filter(p=>p.material.map))
    for(const v of p.geometry.attributes.uv.array)assert(v>=0&&v<=1)
  for(const x of [...result.textures,...result.materials])x.dispose()
  anime.dispose()
})

test('the export samples the viewport curves and leaves the live rig as it was',()=>{
  const anime=attachment()
  anime.update({blinkLeft:.4,smile:.3})
  const live=name=>anime.group.getObjectByName(name).geometry.attributes.position.array.slice()
  const before=['Anime face','Left upper lid','Left brow'].map(live)
  anime.channels=()=>({blinkLeft:.4,smile:.3})
  const result=animeFaceParts(anime,{},{local:new T.Matrix4().copy(anime.group.matrixWorld).invert(),detail:animeDetail()})
  ;['Anime face','Left upper lid','Left brow'].forEach((name,i)=>assert.deepEqual(live(name),before[i],name))
  // Full detail draws the same strokes as the viewport at the same
  // expression. The export pose is neutral, so compare a neutral rig.
  const neutral=createAnimeRig()
  const stroke=neutral.group.getObjectByName('Left upper lid').geometry.attributes.position.array
  const copy=result.parts.find(p=>p.name==='Anime left upper lid').geometry.attributes.position.array
  assert.equal(copy.length,stroke.length)
  for(let i=0;i<copy.length;i++)assert(Math.abs(copy[i]-stroke[i])<1e-5)
  for(const x of [...result.textures,...result.materials])x.dispose()
  neutral.dispose();anime.dispose()
})

test('budgets draw the line work with fewer samples',()=>{
  const anime=attachment()
  const count=max=>{
    const r=animeFaceParts(anime,{},{local:new T.Matrix4(),detail:animeDetail(max)})
    for(const x of [...r.textures,...r.materials])x.dispose()
    return triangles(r.parts.filter(p=>p.kind==='decal'))
  }
  const full=count(null),low=count(12000),mobile=count(7000),tiny=count(4000)
  assert(full>low&&low>mobile&&mobile>tiny,[full,low,mobile,tiny].join(' '))
  assert(mobile<.25*7000&&tiny<.25*4000)
  anime.dispose()
})

test('the eye texture and gaze offsets follow the viewport iris',()=>{
  const sclera=eyeColor(1.3,0,.5,1),pupil=eyeColor(-.185,-.13,.5,1)
  assert(sclera.every(c=>c>.5),'sclera is light')
  assert(pupil.every(c=>c<.2),'pupil is dark')
  // The key glint sits on the same side of the face for both eyes.
  const glint=side=>eyeColor(-.096+.6*side*-.581,.011+.798*.254,.5,side)
  assert(glint(1)[0]>.9&&glint(-1)[0]>.9)
  assert.deepEqual(gazeOffsets(1).up,gazeOffsets(-1).up)
  assert.equal(gazeOffsets(1).left[0],-gazeOffsets(-1).left[0])
  const n=faceNormal(0,.3,.4)
  assert(n.z>.5&&Math.abs(n.length()-1)<1e-6)
})

test('the head cut removes source triangles and locks the ring',()=>{
  // Two quads: the upper one belongs to the head. Vertices 4 and 5 are
  // split copies of welded vertex 2 and 3 for a UV seam.
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array([0,0,0,1,0,0,0,1,0,1,1,0,0,1,0,1,1,0,0,2,0,1,2,0]),3))
  g.setAttribute('uv',new T.BufferAttribute(new Float32Array(16),2))
  g.setIndex([0,1,2,1,3,2,4,5,6,5,7,6])
  const baseIndex=[0,1,2,3,2,3,4,5],removed=Uint8Array.from([0,0,0,0,1,1])
  const cut=headCut(g,baseIndex,removed)
  assert.deepEqual(cut.keep,[0,1,2,1,3,2])
  applyHeadCut(g,cut)
  assert.equal(g.attributes.position.count,4)
  assert.equal(g.attributes.uv.count,4)
  assert.deepEqual(Array.from(g.userData.ultrahumanLock),[0,0,1,1])
})

test('neck weights blend toward the head joint',()=>{
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(9),3))
  g.setAttribute('skinIndex',new T.BufferAttribute(new Uint16Array([1,2,0,0,1,2,0,0,1,2,0,0]),4))
  g.setAttribute('skinWeight',new T.BufferAttribute(new Float32Array([.5,.5,0,0,.5,.5,0,0,.5,.5,0,0]),4))
  followJoint(g,Float32Array.from([0,.5,1]),7)
  const row=v=>{const m={};for(let j=0;j<4;j++){const w=g.attributes.skinWeight.getComponent(v,j);if(w)m[g.attributes.skinIndex.getComponent(v,j)]=w}return m}
  assert.deepEqual(row(0),{1:.5,2:.5})
  assert.deepEqual(row(1),{1:.25,2:.25,7:.5})
  assert.deepEqual(row(2),{7:1})
})

test('a budget simplifies the illustrated face, keeps its line work and reseats it',async()=>{
  const anime=attachment()
  const result=animeFaceParts(anime,{},{local:new T.Matrix4(),detail:animeDetail(4000)})
  const out=new T.Group()
  out.userData.ultrahuman={}
  for(const part of result.parts){
    const mesh=new T.Mesh(part.geometry,part.material)
    mesh.name=part.name
    mesh.userData.ultrahumanAnime=part.kind
    if(part.seat)mesh.userData.ultrahumanSeat=part.seat
    out.add(mesh)
  }
  const decals=result.parts.filter(p=>p.kind==='decal')
  const decalTriangles=triangles(decals)
  const neck=result.parts.find(p=>p.name==='Anime neck').geometry
  const border=[]
  neck.userData.ultrahumanLock.forEach((l,i)=>{if(l)border.push([neck.attributes.position.getX(i),neck.attributes.position.getY(i),neck.attributes.position.getZ(i)].join())})
  assert.equal(partRole(out.getObjectByName('Anime left brow')),'decal')
  assert.equal(partRole(out.getObjectByName('Anime face')),'face')
  const lod=await fitTriangleBudget(out,{max:4000,min:2000})
  assert(lod.inRange,String(lod.trianglesAfter))
  assert.equal(triangles(decals),decalTriangles,'line work is not simplified')
  assert(lod.parts.find(p=>p.name==='Anime face').after<41184/10)
  // The seam to the body keeps every locked vertex.
  const kept=new Set()
  for(let i=0;i<neck.attributes.position.count;i++)kept.add([neck.attributes.position.getX(i),neck.attributes.position.getY(i),neck.attributes.position.getZ(i)].join())
  for(const p of border)assert(kept.has(p))
  // Every decal vertex stays in front of the reduced face.
  const face=out.getObjectByName('Anime face')
  const {MeshBVH}=await import('three-mesh-bvh')
  const bvh=new MeshBVH(face.geometry.clone())
  const ray=new T.Ray(),forward=new T.Vector3(...decals[0].seat.forward)
  let behind=0,checked=0
  for(const part of decals){
    const p=part.geometry.attributes.position
    for(let i=0;i<p.count;i++){
      const q=new T.Vector3().fromBufferAttribute(p,i)
      ray.origin.copy(q).addScaledVector(forward,.05);ray.direction.copy(forward).negate()
      const hit=bvh.raycastFirst(ray,T.DoubleSide,0,.1)
      if(!hit)continue
      checked++
      if(q.clone().sub(hit.point).dot(forward)<.5*part.seat.clearance[i])behind++
    }
  }
  assert(checked>500)
  assert.equal(behind,0)
  for(const x of [...result.textures,...result.materials])x.dispose()
  anime.dispose()
})
