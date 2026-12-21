import * as T from 'three'
import {lerp,sat} from './surface.js'

// Head-local dimensions, expressed in head heights. Each eye has its own
// curved aperture. Gaze moves the iris behind the lid, without stretching
// the pupil or changing the shape of its reflections as the lid closes.
const center=.1855,level=.409,radius=.0905
const steps=48,bands=12
export const eyeFrame={center,level,radius}
// Stroke offsets above the skin, in head heights. The brow has a ridge.
export const eyeLines=[
  {key:'lid',name:'upper lid',ink:'lash',offset:.0058},
  {key:'wing',name:'lash wing',ink:'lash',offset:.0056},
  {key:'flick',name:'outer lash',ink:'lash',offset:.0056},
  {key:'fold',name:'lid crease',ink:'crease',offset:.003},
  {key:'brow',name:'brow',ink:'brow',offset:.003,relief:.037}
]
export const eyeInks={lash:0x43252a,crease:0xbd9282,brow:0x674539}
export const irisOffset=(u,f)=>.0015+.0006*(1-u*u)*4*f*(1-f)

// Aperture and line work of one eye in eye units: u runs from the inner
// to the outer corner, v upward from the eye level, both in eye radii.
// Each stroke returns [u, v, width] along its length.
export function eyeShape(channels={},label='Left'){
  const blink=sat(channels['blink'+label]??0)
  const raise=sat(channels['brow'+label]??0),smile=sat(channels.smile??0)
  const arch=t=>Math.pow(Math.sin(Math.PI*t),.645)
  const corner=t=>(.16-.01*t)*(1-arch(t))
  const closed=t=>arch(t)*(-.285+smile*.52)
  const top=t=>corner(t)+lerp(arch(t)*(.611+.201*(t-.5)),closed(t),blink)
  const bottom=t=>corner(t)+lerp(arch(t)*(-.751+smile*.247),closed(t),blink)
  // Continue around the outer corner in one ribbon. The denser
  // samples near the turn give both edges a common tangent.
  const lid=f=>{
    if(f>.75){
      const u=(f-.75)*4,t=u*u
      return [1-.254*t,bottom(1-.127*t),.274*(1-.25*blink)*(1-u)]
    }
    const t=1-(1-f/.75)**2
    const width=(.168+.178*t)*Math.min(1,t*5)*(1-.25*blink)
    return [2*t-1,top(t)+width*.28*(1-t*t*t),width]
  }
  const wingBase=top(.912),flickBase=top(.801)
  return {blink,raise,smile,top,bottom,lines:{lid,
    wing:t=>[.824+.483*t,wingBase+.014-.264*t+.126*t*t,.216*(1-t)*(1-.35*blink)],
    flick:t=>[.602+.461*t,flickBase+.012+.158*t*t,.21*(1-t)],
    fold:t=>[1.21*t-.918,.768+.316*t-.241*t*t+.142*Math.sin(Math.PI*t)-.29*blink,.059*arch(t)],
    brow:t=>[-1.072+t*2.26,1.444+.242*Math.pow(Math.sin(Math.PI*t),.825)+raise*(.27-.08*t),
      .161*arch(t)*(1.42-1.108*t)]}}
}

// Emit both edges of a stroke, and its ridge when relief is set, as
// (vertex, u, v, extra offset). Central differences give the normal.
export function strokePoints(curve,count,relief,emit){
  const stride=relief?3:2
  let prev=curve(0),p=prev
  for(let i=0;i<=count;i++){
    const next=curve(Math.min(1,(i+1)/count))
    const dx=next[0]-prev[0],dy=next[1]-prev[1]
    const scale=.5*p[2]/Math.max(1e-6,Math.hypot(dx,dy))
    const k=stride*i
    emit(k,p[0]+dy*scale,p[1]-dx*scale,0)
    if(relief)emit(k+1,p[0],p[1],relief*p[2])
    emit(k+stride-1,p[0]-dy*scale,p[1]+dx*scale,0)
    prev=p;p=next
  }
}

const smoothstep=(a,b,x)=>{const t=sat((x-a)/(b-a));return t*t*(3-2*t)}
const mixColor=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]
function oval(x,y,w,h,aa){
  const r=Math.hypot(x/w,y/h)
  return 1-smoothstep(1-aa,1+aa,r)
}
// The fragment shader below, evaluated in linear RGB for one eye at a
// fixed gaze. lid is the height within the aperture, 0 below and 1 above.
export function eyeColor(u,v,lid,side,{gazeX=0,gazeY=0,profile=0,aa=.015}={}){
  const px=(u+.096-gazeX)/.6,py=(v-.011-gazeY)/.798
  const r=Math.hypot(px,py)
  const light=smoothstep(-.21,1.04,-py)
  let iris=mixColor([.073,.034,.085],[.82,.475,.80],light)
  const lateral=smoothstep(.15,.65,Math.abs(px))
  iris=[iris[0]+.016*lateral,iris[1]+.008*lateral,iris[2]+.09*lateral]
  const pupil=oval(px+.089,py+.143,.28,.292,aa)
  iris=mixColor(iris,[.024,.008,.04],pupil*.795)
  const crescent=Math.exp(-85*Math.abs(r-.69)**2)*smoothstep(.36,.78,-py)
  iris=[iris[0]+.108*crescent,iris[1]+.083*crescent,iris[2]+.071*crescent]
  const ring=mixColor([.040,.015,.029],[.19,.079,.09],light)
  iris=mixColor(ring,iris,oval(px,py,.852,.872,aa))
  const white=mixColor([.99,.91,.92],[.59,.48,.54],smoothstep(.40,1,lid))
  let color=mixColor(white,iris,oval(px,py,1,1,aa))
  const shade=1-.42*smoothstep(.79,1,lid)
  color=color.map(c=>c*shade)
  const gx=px*side
  const key=oval(gx-(-.581+profile*.235),py-.254,.208,.154,aa)
  const fill=oval(gx-.462,py+.476,.075,.055,aa)
  return mixColor(color,[1,.966,1],Math.max(key,.56*fill)*(1-profile*.57))
}
function eyeMaterial(side){
  return new T.ShaderMaterial({
    name:'Violet iris and sclera',
    uniforms:{gaze:{value:new T.Vector2()},side:{value:side}},
    side:T.DoubleSide,toneMapped:false,
    vertexShader:`
      attribute float opening;
      varying vec2 localEye;
      varying float lid;
      varying float profile;
      void main(){
        lid=opening;
        vec3 axis=vec3(modelViewMatrix[0][2],modelViewMatrix[1][2],modelViewMatrix[2][2]);
        profile=smoothstep(.4,.98,abs(normalize(axis).x));
        localEye=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform vec2 gaze;
      uniform float side;
      varying vec2 localEye;
      varying float lid;
      varying float profile;
      float oval(vec2 uv,vec2 size){
        float r=length(uv/size);
        float aa=max(.015,.55*fwidth(r));
        return 1.-smoothstep(1.-aa,1.+aa,r);
      }
      void main(){
        vec2 p=(localEye-vec2(-.096,.011)-gaze)/vec2(.6,.798);
        float r=length(p);
        float light=smoothstep(-.21,1.04,-p.y);
        vec3 iris=mix(vec3(.073,.034,.085),vec3(.82,.475,.80),light);
        iris+=vec3(.016,.008,.09)*smoothstep(.15,.65,abs(p.x));
        float pupil=oval(p+vec2(.089,.143),vec2(.28,.292));
        iris=mix(iris,vec3(.024,.008,.04),pupil*.795);
        // Soft lower crescent, dark limbal ring and a cool upper lid shadow.
        iris+=vec3(.108,.083,.071)*exp(-85.*pow(abs(r-.69),2.))*smoothstep(.36,.78,-p.y);
        vec3 ring=mix(vec3(.040,.015,.029),vec3(.19,.079,.09),light);
        iris=mix(ring,iris,oval(p,vec2(.852,.872)));
        vec3 white=mix(vec3(.99,.91,.92),vec3(.59,.48,.54),smoothstep(.40,1.,lid));
        vec3 color=mix(white,iris,oval(p,vec2(1.)));
        color*=1.-.42*smoothstep(.79,1.,lid);
        // The reflection moves and dims toward grazing angles.
        // Both eyes catch the key on the same side of the face.
        vec2 glint=vec2(p.x*side,p.y);
        float key=oval(glint-vec2(-.581+profile*.235,.254),vec2(.208,.154));
        float fill=oval(glint-vec2(.462,-.476),vec2(.075,.055));
        color=mix(color,vec3(1.,.966,1.),max(key,.56*fill)*(1.-profile*.57));
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`
  })
}

function grid(count,bands,material,name){
  const geometry=new T.BufferGeometry(),indices=[]
  const stride=bands+1
  const position=new T.BufferAttribute(new Float32Array((count+1)*stride*3),3)
  position.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position',position)
  for(let i=0;i<count;i++)for(let j=0;j<bands;j++){
    const k=i*stride+j
    indices.push(k,k+stride,k+1,k+1,k+stride,k+stride+1)
  }
  geometry.setIndex(indices)
  const mesh=new T.Mesh(geometry,material)
  mesh.name=name
  return mesh
}

function eye(group,side,depth,inks){
  const label=side===1?'Left':'Right'
  const material=eyeMaterial(side)
  const iris=grid(steps,bands,material,label+' eye')
  group.add(iris)
  const vertices=iris.geometry.attributes.position
  const uv=new T.BufferAttribute(new Float32Array(vertices.count*2),2)
  const opening=new T.BufferAttribute(new Float32Array(vertices.count),1)
  iris.geometry.setAttribute('uv',uv)
  iris.geometry.setAttribute('opening',opening)
  for(let i=0;i<vertices.count;i++)opening.setX(i,(i%(bands+1))/bands)

  // Use the same depth function for lids and cornea. The latter recedes
  // into the outline so a lowered lid never cuts through the iris.
  function put(attr,k,u,v,offset){
    const x=side*(center+radius*u),y=level+radius*v
    attr.setXYZ(k,x,y,depth(x,y)+offset)
  }
  function commit(mesh){
    mesh.geometry.attributes.position.needsUpdate=true
    mesh.geometry.computeBoundingSphere()
  }
  // A tiny brow ridge prevents a flat stroke from vanishing as the
  // camera crosses the tangent of the forehead.
  const strokes=eyeLines.map(({key,name,ink,offset,relief})=>{
    const mesh=grid(steps,relief?2:1,inks[ink],label+' '+name)
    group.add(mesh)
    const attr=mesh.geometry.attributes.position
    return {key,draw:curve=>{
      strokePoints(curve,steps,relief,(k,u,v,extra)=>put(attr,k,u,v,offset+extra))
      commit(mesh)
    }}
  })
  let lastBlink,lastRaise,lastSmile
  return channels=>{
    const shape=eyeShape(channels,label)
    const {blink,raise,smile,top,bottom}=shape
    const gaze=material.uniforms.gaze.value
    gaze.set(side*T.MathUtils.clamp(channels.lookX??0,-1,1)*.38,T.MathUtils.clamp(channels.lookY??0,-1,1)*.31)
    if(lastBlink===blink&&lastRaise===raise&&lastSmile===smile)return
    lastBlink=blink;lastRaise=raise;lastSmile=smile
    iris.visible=blink<.999
    if(iris.visible){
      for(let i=0;i<=steps;i++){
        const t=i/steps,u=2*t-1,low=bottom(t),high=top(t)
        for(let j=0;j<=bands;j++){
          const f=j/bands,k=i*(bands+1)+j,v=lerp(low,high,f)
          put(vertices,k,u,v,irisOffset(u,f))
          uv.setXY(k,u,v)
        }
      }
      uv.needsUpdate=true
      commit(iris)
    }
    for(const {key,draw} of strokes)draw(shape.lines[key])
  }
}

export function createAnimeEyes(depth){
  const group=new T.Group()
  group.name='Anime eyes'
  const ink=color=>new T.MeshBasicMaterial({color,side:T.DoubleSide,toneMapped:false})
  const inks=Object.fromEntries(Object.entries(eyeInks).map(([key,color])=>[key,ink(color)]))
  const eyes=[eye(group,1,depth,inks),eye(group,-1,depth,inks)]
  function update(channels={}){
    for(const apply of eyes)apply(channels)
  }
  function dispose(){
    const materials=new Set()
    for(const child of group.children){
      child.geometry.dispose()
      materials.add(child.material)
    }
    for(const material of materials)material.dispose()
    group.removeFromParent()
    group.clear()
  }
  update()
  return {group,update,dispose,level}
}
