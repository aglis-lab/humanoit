import * as T from 'three'
import {resolveBudget} from '../rig/budget-tiers.js'

// A triangle budget for the live viewport. Editing, picking, shadows from
// stills, exports and every solver keep the full mesh. Only the studio
// color and shadow draws borrow a reduced index list, which points at the
// same vertices, so sculpting, posing, cloth and expressions keep moving
// the low-poly surface live. The reduction follows the game export:
// the same role shares, region densities and dropped parts.

// Parts the live figure names by group rather than by mesh.
const groupRoles=new Map([
  ['Pleated dance skirt','garment'],
  ['Anime eyes','decal'],['Anime articulation','decal'],['Anime face rig','face'],
  ['Hair Studio','hair'],['Classic hair','hair'],['Illustrated hair','hair'],
  ['Fingernails','nails'],['Toe nail plates','nails']
])
const ownRoles=new Set(['body','brows','lashes','eyes','mouth','nails','overlay'])

export function liveRole(mesh,root,partRole){
  if(mesh.userData.previewGarmentId!=null)return 'garment'
  for(let node=mesh;node&&node!==root;node=node.parent)if(node.userData.ultrahumanGarment)return 'garment'
  const own=partRole(mesh)
  if(ownRoles.has(own))return own
  for(let node=mesh;node&&node!==root;node=node.parent){
    const role=groupRoles.get(node.name)
    if(role)return role
  }
  return own
}

// Identity of an attribute object, for the topology signature.
const ids=new WeakMap()
let nextId=1
const idOf=obj=>{
  let id=ids.get(obj)
  if(!id)ids.set(obj,id=nextId++)
  return id
}

// The triangles a geometry draws: its index inside the draw range, with
// groups clipped to that range and measured from its start.
export function drawnTriangles(geometry){
  const index=geometry.index,range=geometry.drawRange
  const start=Math.max(0,range.start),end=Math.min(index.count,range.start+range.count)
  const indices=Uint32Array.from(index.array.subarray(start,Math.max(start,end)))
  const source=geometry.groups.length?geometry.groups:[{start:0,count:Infinity,materialIndex:0}]
  const groups=[]
  for(const g of source){
    const a=Math.max(g.start,start),b=Math.min(g.start+g.count,end)
    if(b>a)groups.push({start:a-start,count:b-a,materialIndex:g.materialIndex??0})
  }
  return {indices,groups:groups.length?groups:[{start:0,count:indices.length,materialIndex:0}]}
}

// Edges of a triangle list, each shared edge once for consistently wound
// surfaces, as the topology guides draw them.
export function triangleEdges(indices){
  const edges=[]
  for(let k=0;k<indices.length;k+=3)for(let j=0;j<3;j++){
    const a=indices[k+j],b=indices[k+(j+1)%3]
    if(a<b)edges.push(a,b)
  }
  return Uint32Array.from(edges)
}

/**
 * @param {T.Object3D} root The figure group.
 * @param {object} body Body data with skinIndices, skinWeights and jointNames.
 * @param {()=>void} redraw Called when a reduction is ready to draw.
 * @param {T.LineSegments} [guides] The topology guides the wire view replaces.
 */
export function viewportBudget(root,body,redraw,guides){
  let choice='full',budget=null,lib=null,plan=null,timer=0,drift=0,generation=0,wire=false
  let welded,pendingKey=null
  const swapped=[],flagged=[]
  const overlay=new T.Group()
  overlay.name='Low-poly guides'
  overlay.visible=false
  const stats={choice,pending:false,before:0,after:0,min:0,max:0,inRange:true,dropped:[],ms:0}

  function regionsFor(geometry){
    if(!lib||!body.skinIndices||!body.skinWeights||!body.jointNames)return null
    if(!welded){
      const {skinIndices:si,skinWeights:sw}=body,size=4
      welded=lib.jointRegions(body.jointNames,sw.length/size,size,(i,j)=>si[i*size+j],(i,j)=>sw[i*size+j])
    }
    const n=geometry.attributes.position.count,map=geometry.userData.toWelded
    if(map){
      const out=new Uint8Array(n).fill(2)
      for(let i=0;i<n&&i<map.length;i++)if(map[i]<welded.length)out[i]=welded[map[i]]
      return out
    }
    return n===welded.length?welded:null
  }

  // Visible triangle meshes of the figure, in draw order.
  function collect(){
    const meshes=[]
    root.traverseVisible(obj=>{
      if(!obj.isMesh||obj.isInstancedMesh||!obj.geometry?.attributes.position)return
      if(![].concat(obj.material).some(m=>m?.visible))return
      meshes.push(obj)
    })
    return meshes
  }
  function signature(meshes){
    let key=''
    for(const m of meshes){
      const g=m.geometry,i=g.index
      key+=idOf(g)+'.'+(i?idOf(i)+'.'+i.version+'.'+g.drawRange.start+'.'+g.drawRange.count+'.'+g.groups.length:'n'+g.attributes.position.count)+'|'
    }
    return key
  }

  function build(){
    timer=0
    if(!budget||!lib)return
    const started=performance.now()
    const meshes=collect(),key=signature(meshes)
    const uses=new Map()
    for(const m of meshes)uses.set(m.geometry,(uses.get(m.geometry)??0)+1)
    const parts=[],dropped=[],seen=new Set()
    let fixed=0,before=0
    for(const mesh of meshes){
      const g=mesh.geometry
      if(seen.has(g))continue
      seen.add(g)
      const n=uses.get(g)
      if(!g.index){
        const count=Math.floor(g.attributes.position.count/3)*n
        fixed+=count;before+=count
        continue
      }
      const role=liveRole(mesh,root,lib.partRole),master=drawnTriangles(g)
      const triangles=master.indices.length/3*n
      before+=triangles
      if(budget.drop.includes(role)){dropped.push({geometry:g,role,triangles});continue}
      if(role==='decal'||!triangles){fixed+=triangles;continue}
      const positions=lib.floatPositions(g)
      parts.push({mesh,geometry:g,role,name:mesh.name||role,uses:n,positions,master,
        regions:role==='body'?regionsFor(g):null,fixed:null,steer:lib.steering(g,positions),before:triangles})
    }
    const target=Math.max(1,Math.floor(budget.max*.985)-fixed)
    const {results,total}=lib.fitParts(parts,target)
    const entries=parts.map((p,i)=>{
      const r=results[i],index=new T.BufferAttribute(r.indices instanceof Uint32Array?r.indices:Uint32Array.from(r.indices),1)
      const groups=p.geometry.groups.length?r.groups.map(g=>({start:g.start,count:g.count,materialIndex:g.materialIndex})):null
      return {geometry:p.geometry,index,groups,position:p.geometry.attributes.position,version:p.geometry.attributes.position.version}
    })
    for(const d of dropped)entries.push({geometry:d.geometry,drop:true})
    disposeOverlay()
    for(const e of entries){
      if(e.drop)continue
      const lines=new T.LineSegments(new T.BufferGeometry(),guides?.material)
      lines.geometry.setIndex(new T.BufferAttribute(triangleEdges(e.index.array),1))
      lines.matrixAutoUpdate=lines.matrixWorldAutoUpdate=false
      lines.frustumCulled=false;lines.renderOrder=3
      e.lines=lines
      overlay.add(lines)
    }
    const after=total+fixed
    plan={key,entries,meshes}
    Object.assign(stats,{pending:false,before,after,min:budget.min,max:budget.max,
      inRange:after<=budget.max,dropped:[...new Set(dropped.map(d=>d.role))],ms:Math.round(performance.now()-started)})
  }
  function schedule(delay){
    clearTimeout(timer)
    const run=++generation
    timer=setTimeout(async()=>{
      lib??=await loadLibrary()
      if(run!==generation)return
      build()
      redraw()
    },delay)
  }
  function disposeOverlay(){
    for(const lines of overlay.children)lines.geometry.dispose()
    overlay.clear()
  }

  function restore(){
    for(const s of swapped){
      const g=s.geometry
      g.index=s.index
      g.drawRange.start=s.start;g.drawRange.count=s.count
      if(s.groups)g.groups=s.groups
    }
    swapped.length=0
    for(const mesh of flagged)delete mesh.userData.viewportBudget
    flagged.length=0
    if(overlay.visible){
      overlay.visible=false
      if(guides)guides.visible=guides.userData.budgetVisible
    }
  }
  function swap(){
    for(const e of plan.entries){
      const g=e.geometry
      swapped.push({geometry:g,index:g.index,start:g.drawRange.start,count:g.drawRange.count,groups:e.groups&&g.groups})
      if(e.drop){g.drawRange.start=0;g.drawRange.count=0;continue}
      g.index=e.index
      g.drawRange.start=0;g.drawRange.count=Infinity
      if(e.groups)g.groups=e.groups
    }
    for(const mesh of plan.meshes){mesh.userData.viewportBudget=true;flagged.push(mesh)}
  }
  function showGuides(){
    overlay.visible=true
    if(guides){guides.userData.budgetVisible=guides.visible;guides.visible=false}
    for(const e of plan.entries){
      if(!e.lines)continue
      const mesh=plan.meshes.find(m=>m.geometry===e.geometry)
      e.lines.visible=!!mesh
      if(!mesh)continue
      e.lines.geometry.setAttribute('position',e.geometry.attributes.position)
      e.lines.matrixWorld.copy(mesh.matrixWorld)
    }
  }

  // Called before every scene draw. A changed topology draws the full
  // mesh until a new reduction is ready. A changed shape keeps the
  // current reduction and refines it once the edit settles.
  function prepare(camera){
    restore()
    if(!budget||!camera.userData.studioViewport)return
    const meshes=collect(),key=signature(meshes)
    if(!plan||plan.key!==key){
      // Wait for a run of topology changes, such as a tear drag, to end.
      if(pendingKey!==key){pendingKey=key;stats.pending=true;schedule(plan?300:0)}
      return
    }
    pendingKey=null
    plan.meshes=meshes
    if(plan.entries.some(e=>e.position&&e.position.version!==e.version)){
      clearTimeout(drift)
      drift=setTimeout(()=>{drift=0;if(budget&&!timer)schedule(0)},1200)
      for(const e of plan.entries)if(e.position)e.version=e.position.version
    }
    swap()
    if(wire)showGuides()
  }
  function set(next){
    next=next??'full'
    if(next===choice)return
    choice=stats.choice=next
    budget=resolveBudget(next)
    clearTimeout(timer);clearTimeout(drift);timer=drift=0;generation++
    restore()
    plan=pendingKey=null;disposeOverlay()
    Object.assign(stats,{pending:!!budget,before:0,after:0,dropped:[],inRange:true,
      min:budget?.min??0,max:budget?.max??0})
    if(budget)schedule(0)
  }
  return {overlay,stats,prepare,restore,set,
    get choice(){return choice},get active(){return !!budget},
    // The wire view shows the reduced triangles in place of the guides.
    set wire(on){wire=!!on},
    dispose(){clearTimeout(timer);clearTimeout(drift);generation++;restore();plan=null;disposeOverlay();overlay.removeFromParent()}}
}

async function loadLibrary(){
  const [budget,optimize]=await Promise.all([import('../rig/budget.js'),import('../rig/optimize.js')])
  await optimize.simplifierReady()
  return {partRole:budget.partRole,jointRegions:budget.jointRegions,steering:budget.steering,
    fitParts:budget.fitParts,floatPositions:optimize.floatPositions}
}
