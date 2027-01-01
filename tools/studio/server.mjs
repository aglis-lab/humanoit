import {spawn} from 'node:child_process'
import {copyFile,mkdir,mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createServer as createNetServer} from 'node:net'
import {once} from 'node:events'
import {homedir,tmpdir} from 'node:os'
import {basename,dirname,extname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'

const studioDir=dirname(fileURLToPath(import.meta.url))
const repoDir=resolve(studioDir,'../..')

async function exists(p){
  try{await stat(p);return true}catch{return false}
}
async function freePort(){
  const s=createNetServer()
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
  const {port}=s.address()
  s.close()
  return port
}
async function findBrowser(){
  const candidates=[
    process.env.HUMANOIT_BROWSER,
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean)
  for(const c of candidates)if(await exists(c))return c
  return undefined
}
async function findPackagesRoot(){
  const candidates=[
    process.env.HUMANOIT_PACKAGES_ROOT,
    join(homedir(),'Humanoit','PrivateAssets','Companion','Packages'),
    join(homedir(),'Library','Application Support','Humanoit','Packages')
  ].filter(Boolean)
  for(const c of candidates)if(await exists(c))return c
  return undefined
}

const glbInspectorHtml=`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#1a1c20}</style></head><body>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js'

const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
renderer.setSize(680,680)
renderer.toneMapping=T.ACESFilmicToneMapping
renderer.toneMappingExposure=1.0
renderer.outputColorSpace=T.SRGBColorSpace
document.body.append(renderer.domElement)

const pmrem=new T.PMREMGenerator(renderer)
const envTex=pmrem.fromScene(new RoomEnvironment(),0.04).texture

function setupScene(){
  const scene=new T.Scene()
  scene.background=new T.Color('#d6d9df')
  scene.environment=envTex
  scene.environmentIntensity=0.45
  const key=new T.DirectionalLight(0xfff7f0,1.45);key.position.set(1.1,2.0,2.5);scene.add(key)
  const fill=new T.DirectionalLight(0xeef4ff,0.55);fill.position.set(-1.7,1.5,1.6);scene.add(fill)
  const rim=new T.DirectionalLight(0xffffff,0.45);rim.position.set(0,2.1,-2.2);scene.add(rim)
  return scene
}

window.__inspectGlb=async(url)=>{
  const scene=setupScene()
  const gltf=await new GLTFLoader().loadAsync(url)
  scene.add(gltf.scene)
  gltf.scene.updateMatrixWorld(true)

  let triangles=0,morphs=0,bones=0
  const meshes=[],materials=new Map()
  gltf.scene.traverse(o=>{
    if(o.isBone)bones++
    if(o.isMesh){
      const g=o.geometry
      const tris=g.index?g.index.count/3:g.attributes.position.count/3
      triangles+=Math.round(tris)
      const morphCount=o.morphTargetInfluences?.length||0
      morphs=Math.max(morphs,morphCount)
      const mats=[].concat(o.material)
      for(const m of mats)if(m&&!materials.has(m.uuid)){
        const tex=m.map?.image
        materials.set(m.uuid,{
          name:m.name||'(unnamed)',
          type:m.type,
          transparent:!!m.transparent,
          depthWrite:m.depthWrite!==false,
          alphaTest:m.alphaTest||0,
          roughness:m.roughness,
          metalness:m.metalness,
          mapSize:tex?[tex.width||0,tex.height||0]:null,
          hasNormal:!!m.normalMap,
          hasRoughness:!!m.roughnessMap,
          hasAo:!!m.aoMap,
          hasAnisotropy:!!m.anisotropyMap
        })
      }
      meshes.push({name:o.name,triangles:Math.round(tris),morphs:morphCount,skinned:!!o.isSkinnedMesh,materials:mats.map(m=>m?.name||'')})
    }
  })

  const box=new T.Box3().setFromObject(gltf.scene)
  const height=box.max.y-box.min.y
  const headY=box.max.y-Math.min(0.145,height*0.095)
  const camera=new T.PerspectiveCamera(24,1,0.04,20)
  const shots={}
  const views=[
    ['front',0,0.88,headY],
    ['threeQuarter',-0.66,0.88,headY],
    ['left',-Math.PI/2,0.88,headY],
    ['back',Math.PI,0.88,headY],
    ['closeup',0,0.46,headY+0.008]
  ]
  for(const [name,yaw,dist,y] of views){
    camera.position.set(Math.sin(yaw)*dist,y,Math.cos(yaw)*dist)
    camera.lookAt(0,y,0)
    renderer.render(scene,camera)
    shots[name]=renderer.domElement.toDataURL('image/png').split(',')[1]
  }
  const sheet=document.createElement('canvas')
  sheet.width=5*420+4*6;sheet.height=420
  const g=sheet.getContext('2d')
  g.fillStyle='#1b1d22';g.fillRect(0,0,sheet.width,sheet.height)
  let x=0
  for(const [name] of views){
    const img=new Image()
    img.src='data:image/png;base64,'+shots[name]
    await img.decode()
    g.drawImage(img,x,0,420,420)
    g.fillStyle='rgba(0,0,0,0.55)';g.fillRect(x+8,8,118,22)
    g.fillStyle='#f4f6fa';g.font='600 12px system-ui';g.fillText('GLB · '+name,x+14,23)
    x+=426
  }
  const glbSheet=sheet.toDataURL('image/png').split(',')[1]
  gltf.scene.traverse(o=>{
    o.geometry?.dispose()
    for(const m of [].concat(o.material||[])){
      for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','anisotropyMap','alphaMap'])m[k]?.dispose?.()
      m.dispose?.()
    }
  })
  renderer.renderLists.dispose()
  return {
    stats:{triangles,bones,morphs,meshes:meshes.length,materials:materials.size,height:Number(height.toFixed(3))},
    meshes,materials:[...materials.values()],shots,glbSheet
  }
}

window.__compose3Way=async(compareB64,glbShots)=>{
  const cmp=new Image()
  cmp.src='data:image/png;base64,'+compareB64
  await cmp.decode()
  const halfH=Math.floor((cmp.height-6)/2)
  const out=document.createElement('canvas')
  out.width=cmp.width;out.height=cmp.height+6+halfH
  const g=out.getContext('2d')
  g.fillStyle='#1b1d22';g.fillRect(0,0,out.width,out.height)
  g.drawImage(cmp,0,0)
  const order=['front','threeQuarter','left','back']
  const colW=Math.floor((cmp.width-3*6)/4)
  let x=0
  for(const name of order){
    if(glbShots[name]){
      const img=new Image()
      img.src='data:image/png;base64,'+glbShots[name]
      await img.decode()
      const sx=Math.max(0,(img.width-img.height*(colW/halfH))/2)
      const sw=Math.min(img.width,img.height*(colW/halfH))
      g.drawImage(img,sx,0,sw,img.height,x,cmp.height+6,colW,halfH)
    }
    x+=colW+6
  }
  const labels=[['REFERENCE',12],['EDITOR',halfH+18],['EXPORTED GLB',cmp.height+18]]
  g.font='700 13px system-ui'
  for(const [text,y] of labels){
    const w=g.measureText(text).width+16
    g.fillStyle='rgba(0,0,0,0.68)';g.fillRect(8,y-4,w,22)
    g.fillStyle='#ffffff';g.fillText(text,16,y+11)
  }
  return out.toDataURL('image/png').split(',')[1]
}
window.__GLB_READY=true
</script></body></html>`

export async function startStudio({port=Number(process.env.HUMANOIT_STUDIO_PORT)||5870,packagesRoot}={}){
  const pkgRoot=packagesRoot??await findPackagesRoot()
  const vitePort=await freePort()
  const viteOrigin=`http://127.0.0.1:${vitePort}`
  const workDir=await mkdtemp(join(tmpdir(),'humanoit-studio-'))
  const projectsDir=join(workDir,'Humanoit','Projects')
  const previewDir=join(workDir,'previews')
  await mkdir(projectsDir,{recursive:true})
  await mkdir(previewDir,{recursive:true})

  const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--port',String(vitePort),'--strictPort'],{
    cwd:repoDir,
    stdio:['ignore','pipe','pipe'],
    env:{...process.env,HOME:workDir,...(pkgRoot?{HUMANOIT_PACKAGES_ROOT:pkgRoot}:{})}
  })
  let viteLog=''
  await new Promise((resolveReady,rejectReady)=>{
    const timer=setTimeout(()=>rejectReady(Error('Vite startup timeout: '+viteLog)),30000)
    const onData=chunk=>{
      viteLog+=chunk.toString()
      if(viteLog.includes(`:${vitePort}`)){clearTimeout(timer);resolveReady()}
    }
    vite.stdout.on('data',onData)
    vite.stderr.on('data',onData)
    vite.once('exit',code=>{clearTimeout(timer);rejectReady(Error(`Vite exited (${code}): ${viteLog}`))})
  })

  const executablePath=await findBrowser()
  const browser=await chromium.launch({
    ...(executablePath?{executablePath}:{}),
    args:['--use-gl=angle','--use-angle=metal']
  })
  const editorPage=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  editorPage.setDefaultTimeout(120000)
  editorPage.on('pageerror',e=>console.error('[studio:editor:error]',e.message))
  await editorPage.goto(`${viteOrigin}/?qa=1&motion=off`)
  await editorPage.waitForFunction(()=>window.forma&&!window.forma.loading&&document.documentElement.dataset.ready==='true',null,{timeout:60000})

  const state={
    ready:true,
    port,
    vitePort,
    packagesRoot:pkgRoot||null,
    projectPath:null,
    viewFiles:{},
    setId:null,
    lastReport:null,
    lastGlb:null,
    lastGlbPath:null,
    previews:new Set(),
    progress:'Idle',
    busy:false
  }

  let servedGlb=null
  let glbPage=null
  let queue=Promise.resolve()
  const withLock=fn=>{
    const run=queue.then(async()=>{
      state.busy=true
      try{return await fn()}finally{state.busy=false;state.progress='Idle'}
    })
    queue=run.catch(()=>{})
    return run
  }

  async function savePreview(name,b64,outDir){
    const buf=Buffer.from(b64,'base64')
    await writeFile(join(previewDir,name),buf)
    state.previews.add(name)
    if(outDir){
      await mkdir(outDir,{recursive:true})
      await writeFile(join(outDir,name),buf)
    }
    return join(outDir||previewDir,name)
  }

  async function ensureGlbPage(){
    if(glbPage)return glbPage
    glbPage=await browser.newPage({viewport:{width:700,height:700},reducedMotion:'reduce'})
    glbPage.setDefaultTimeout(60000)
    glbPage.on('pageerror',e=>console.error('[studio:glb:error]',e.message))
    await glbPage.goto(`http://127.0.0.1:${port}/internal/glb-inspector`)
    await glbPage.waitForFunction(()=>window.__GLB_READY===true,null,{timeout:30000})
    return glbPage
  }

  async function readJson(req){
    const chunks=[]
    for await (const chunk of req)chunks.push(chunk)
    const raw=Buffer.concat(chunks).toString('utf8').trim()
    return raw?JSON.parse(raw):{}
  }

  async function apiLoadProject({path:filePath}){
    if(!filePath)throw Error('Provide path to a .humanoit project file.')
    const abs=resolve(filePath)
    const name='project-'+Date.now()+extname(abs)
    await copyFile(abs,join(projectsDir,name))
    const info=await editorPage.evaluate(async file=>{
      const {readProject}=await import('/src/app/storage.js')
      const res=await fetch('/api/humanoit/projects/?file='+encodeURIComponent(file),{headers:{'X-Humanoit':'projects'}})
      if(!res.ok)throw Error('Failed to fetch project: '+res.status)
      const doc=await readProject(new Uint8Array(await res.arrayBuffer()),window.forma.library)
      await window.forma.replace(doc,{fit:false,keep:true,id:window.forma.saveId})
      return {name:window.forma.s.name,engine:window.forma.s.engine,hair:window.forma.s.look.hair}
    },name)
    await editorPage.waitForFunction(()=>window.forma&&!window.forma.loading,null,{timeout:60000})
    state.projectPath=abs
    return {loaded:true,path:abs,...info}
  }

  async function apiResetHead(){
    return await editorPage.evaluate(async()=>{
      const ctx=window.forma
      ctx.edit(s=>{
        s.head={...s.head,preset:'neutral',values:{},anatomy:{},precision:undefined}
        s.look={...s.look,faceTone:undefined,lipGloss:26,browSoftness:35}
      },'commit',{panel:true})
      ctx.draw();ctx.repaint()
      return {resetHead:true,name:ctx.s.name}
    })
  }

  async function apiReset({sex='female',name='Studio Character'}={}){
    const info=await editorPage.evaluate(async({sex,name})=>{
      const ctx=window.forma
      const snap=ctx.snapshot()
      snap.name=name
      snap.engine='epic'
      snap.sex=sex==='male'?1:0
      snap.head={...snap.head,precision:undefined,anatomy:{}}
      snap.look={...snap.look,hair:'none',groom:undefined,faceTone:undefined,skinSource:'studio',eyeSource:'studio',light:'softbox'}
      await ctx.replace(snap,{fit:true,keep:false,id:ctx.saveId})
      return {name:ctx.s.name,sex:ctx.s.sex,engine:ctx.s.engine}
    },{sex,name})
    state.projectPath=null
    return {reset:true,...info}
  }

  async function apiLoadViews(body){
    const slots=['front','threeQuarter','left','right','back','faceFront','faceLeft','faceRight']
    const args={}
    const loadedPaths={}
    for(const slot of slots){
      const src=body[slot]
      if(!src)continue
      const abs=resolve(typeof src==='string'?src:src.path)
      const ext=extname(abs)||'.png'
      const destName=`view-${slot}${ext}`
      await copyFile(abs,join(projectsDir,destName))
      args[slot]={file:destName,...(typeof src==='object'&&src.flip?{flip:true}:{})}
      loadedPaths[slot]=abs
    }
    if(!args.front)throw Error('Provide at least a "front" reference image path.')
    const res=await editorPage.evaluate(async viewArgs=>{
      const {runEditorCommand}=await import('/src/automation/editor.js')
      return await runEditorCommand(window.forma,'control','humanoit_load_views',viewArgs,{capture:true,files:true})
    },args)
    state.setId=res.set
    state.viewFiles=loadedPaths
    return res
  }

  async function apiCompare({outDir}={}){
    if(!state.setId)throw Error('Load reference views first via /api/load-views.')
    const result=await editorPage.evaluate(async setId=>{
      const {runEditorCommand}=await import('/src/automation/editor.js')
      const {calibrateViews}=await import('/src/app/auto-align/reference-set.js')
      const {drawAligned}=await import('/src/app/auto-align/view-render.js')
      const ctx=window.forma
      const report=await runEditorCommand(ctx,'control','humanoit_compare_views',{set:setId,image:true},{capture:true,files:true})
      const imgB64=report.image?.data||null
      const plain={...report}
      delete plain.image

      // Build 6 zoomed feature crops (eyes, brows, nose, mouth, left profile, back hair)
      let cropsB64=null
      try{
        const viewsMod=await import('/src/automation/views.js')
        const {views}=calibrateViews(ctx,viewsMod.getViewSet(ctx,setId)||{views:[]})
        if(views.length){
          const front=views.find(v=>v.angle==='front')
          const left=views.find(v=>v.angle==='left'||v.angle==='right')
          const back=views.find(v=>v.angle==='back')
          const fShot=front&&drawAligned(ctx,front,{mask:false})
          const lShot=left&&drawAligned(ctx,left,{mask:false})
          const bShot=back&&drawAligned(ctx,back,{mask:false})
          const panels=[]
          const addCrop=(label,view,shot,cx,cy,rad)=>{
            if(!view||!shot)return
            const x=Math.max(0,Math.min(view.w-2*rad,cx-rad))
            const y=Math.max(0,Math.min(view.h-2*rad,cy-rad))
            const s=Math.min(2*rad,view.w-x,view.h-y)
            panels.push({label,ref:view.image,mod:shot.image,x,y,s})
          }
          if(front&&fShot&&front.marks?.points){
            const pts=front.marks.points,r=front.marks.ratio
            const pt=i=>[(pts[i].x/r+.5)*front.w,(.5-pts[i].y)*front.h]
            const eyeL=pt(33),eyeR=pt(263),eyeSpan=Math.hypot(eyeR[0]-eyeL[0],eyeR[1]-eyeL[1])
            const midEye=[(eyeL[0]+eyeR[0])/2,(eyeL[1]+eyeR[1])/2]
            const nose=pt(1),mouth=pt(13)
            addCrop('EYES',front,fShot,midEye[0],midEye[1],eyeSpan*0.85)
            addCrop('BROWS',front,fShot,midEye[0],midEye[1]-eyeSpan*0.26,eyeSpan*0.85)
            addCrop('NOSE',front,fShot,nose[0],nose[1]-eyeSpan*0.05,eyeSpan*0.65)
            addCrop('MOUTH',front,fShot,mouth[0],mouth[1],eyeSpan*0.65)
          }
          if(left&&lShot)addCrop('PROFILE',left,lShot,left.w*0.5,left.h*0.46,Math.min(left.w,left.h)*0.34)
          if(back&&bShot)addCrop('BACK HAIR',back,bShot,back.w*0.5,back.h*0.44,Math.min(back.w,back.h)*0.40)
          if(panels.length){
            const tile=260,gap=8,cols=3,rows=Math.ceil(panels.length/cols)
            const c=document.createElement('canvas')
            c.width=cols*(tile*2+gap)+gap;c.height=rows*(tile+24+gap)+gap
            const g=c.getContext('2d')
            g.fillStyle='#1b1d22';g.fillRect(0,0,c.width,c.height)
            panels.forEach((p,idx)=>{
              const col=idx%cols,row=Math.floor(idx/cols)
              const ox=gap+col*(tile*2+gap),oy=gap+row*(tile+24+gap)
              g.fillStyle='#2a2e38';g.fillRect(ox,oy,tile*2,22)
              g.fillStyle='#e8edf5';g.font='700 12px system-ui'
              g.fillText(p.label+' · REF (LEFT) vs EDITOR (RIGHT)',ox+8,oy+15)
              g.drawImage(p.ref,p.x,p.y,p.s,p.s,ox,oy+24,tile,tile)
              g.drawImage(p.mod,p.x,p.y,p.s,p.s,ox+tile+2,oy+24,tile-2,tile)
            })
            cropsB64=c.toDataURL('image/png').split(',')[1]
          }
        }
      }catch(e){console.warn('crops skipped:',e.message)}
      return {report:plain,compareB64:imgB64,cropsB64}
    },state.setId)

    state.lastReport=result.report
    const files={}
    if(result.compareB64)files.compare=await savePreview('compare.png',result.compareB64,outDir)
    if(result.cropsB64)files.crops=await savePreview('crops.png',result.cropsB64,outDir)
    return {report:result.report,files}
  }

  async function apiMatch({stages,hair,outDir}={}){
    if(!state.setId)throw Error('Load reference views first via /api/load-views.')
    const res=await editorPage.evaluate(async({setId,stages,hair})=>{
      const {runEditorCommand}=await import('/src/automation/editor.js')
      const args={set:setId}
      if(stages?.length)args.stages=stages
      if(hair)args.hair=hair
      const r=await runEditorCommand(window.forma,'control','humanoit_match_views',args,{capture:true,files:true})
      const imgB64=r.image?.data||null
      const plain={...r};delete plain.image
      return {result:plain,compareB64:imgB64}
    },{setId:state.setId,stages,hair})
    state.lastReport=res.result.after
    const files={}
    if(res.compareB64)files.compare=await savePreview('compare.png',res.compareB64,outDir)
    const cmp=await apiCompare({outDir})
    return {...res.result,files:{...files,...cmp.files}}
  }

  async function apiState(){
    return await editorPage.evaluate(()=>{
      const s=window.forma.s
      const {look,head}=s
      const extremeValues=Object.entries(head?.values||{}).filter(([,v])=>Math.abs(v)>=75)
      const extremeAnatomy=Object.entries(head?.anatomy?.left||{}).filter(([,v])=>Math.abs(v)>=65)
      const warnings=[]
      if(extremeValues.length)warnings.push('Extreme shape sliders: '+extremeValues.map(([k,v])=>`${k}=${Math.round(v)}`).join(', '))
      if(extremeAnatomy.length)warnings.push('Extreme anatomy sliders: '+extremeAnatomy.map(([k,v])=>`${k}=${Math.round(v)}`).join(', '))
      if((head?.anatomy?.left?.jawBorder||0)>35||(head?.anatomy?.left?.chinSquare||0)>15)warnings.push('Blocky/square jaw sliders active')
      if((look.lipGloss||0)>55)warnings.push('Glossy plastic lips: lipGloss='+look.lipGloss)
      if((look.browSoftness??30)<15)warnings.push('Hard eyebrow edge: browSoftness='+look.browSoftness)
      return {
        name:s.name,
        engine:s.engine,
        sex:s.sex,
        warnings,
        headValues:head?.values||{},
        look:{
          skin:look.skin,skinSource:look.skinSource,light:look.light,
          hair:look.hair,hairColor:look.hairColor,
          browColor:look.browColor,browDensity:look.browDensity,browLength:look.browLength,browSoftness:look.browSoftness,
          eyeColor:look.eyeColor,eyeSource:look.eyeSource,eyeWetness:look.eyeWetness,
          lipColor:look.lipColor,lipTint:look.lipTint,
          hasFaceTone:!!look.faceTone,
          groom:look.groom?{
            cut:look.groom.cut,renderMode:look.groom.renderMode,
            rootColor:look.groom.rootColor,streaks:look.groom.streaks,
            gloss:look.groom.gloss,clump:look.groom.clump,roots:look.groom.roots,tips:look.groom.tips
          }:null
        },
        precisionPoints:Object.keys(head?.precision?.points||{}).length,
        precisionStrength:head?.precision?.strength??1
      }
    })
  }

  async function apiEdit(patch){
    return await editorPage.evaluate(async p=>{
      const ctx=window.forma
      if(p.controls){
        const {runEditorCommand}=await import('/src/automation/editor.js')
        await runEditorCommand(ctx,'control','humanoit_set_controls',{controls:p.controls},{capture:false,files:false})
      }
      if(p.look||p.groom||p.precision||p.head){
        ctx.edit(s=>{
          if(p.look)Object.assign(s.look,p.look)
          if(p.groom&&s.look.groom)Object.assign(s.look.groom,p.groom)
          if(p.head)Object.assign(s.head,p.head)
          if(p.precision!==undefined)s.head.precision=p.precision
        },'commit',{panel:true})
      }
      ctx.draw();ctx.repaint()
      return {ok:true}
    },patch)
  }

  async function apiInspectGlb({glbPath,outDir}={}){
    const abs=resolve(glbPath||state.lastGlbPath||'')
    if(!abs||!await exists(abs))throw Error('GLB file not found: '+abs)
    servedGlb=await readFile(abs)
    const page=await ensureGlbPage()
    const info=await page.evaluate(async url=>await window.__inspectGlb(url),`/internal/current.glb?t=${Date.now()}`)
    const files={}
    for(const [name,b64] of Object.entries(info.shots))files[name]=await savePreview(`glb-${name}.png`,b64,outDir)
    files.glbSheet=await savePreview('glb-sheet.png',info.glbSheet,outDir)
    if(state.previews.has('compare.png')){
      const cmpB64=(await readFile(join(previewDir,'compare.png'))).toString('base64')
      const threeWay=await page.evaluate(async({c,s})=>await window.__compose3Way(c,s),{c:cmpB64,s:info.shots})
      files.compare3Way=await savePreview('compare-3way.png',threeWay,outDir)
    }
    state.lastGlbPath=abs
    state.lastGlb={path:abs,bytes:servedGlb.byteLength,stats:info.stats,meshes:info.meshes,materials:info.materials}
    return {...state.lastGlb,files}
  }

  async function apiExport({outPath,target='ue5',hair='cards',triangles=null,resolution=2048,inspect=true,outDir}={}){
    if(!outPath)throw Error('Provide outPath for the exported .glb file.')
    const absOut=resolve(outPath)
    await mkdir(dirname(absOut),{recursive:true})
    const exported=await editorPage.evaluate(async opts=>{
      const ctx=window.forma
      const prevRes=ctx.resolution
      ctx.resolution=opts.resolution||2048
      try{
        const {exportGame}=await import('/src/rig/local.js')
        const {slug}=await import('/src/app/ui.js')
        let garments=null,lod=null,face=null
        const rigOpt=opts.target==='ue5'||opts.target==='godot'||opts.target==='mixamo'?{preset:opts.target}:true
        const bytes=await exportGame(ctx,slug(ctx.s.name),r=>{garments=r},{
          rig:rigOpt,
          triangles:opts.triangles||null,
          hair:opts.hair||'cards',
          face:'native',
          onTriangles:r=>{lod=r},
          onFace:f=>{face=f}
        })
        let binary=''
        const chunk=0x8000
        for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk))
        return {b64:btoa(binary),bytes:bytes.byteLength,garments,lod,face}
      }finally{ctx.resolution=prevRes}
    },{target,hair,triangles,resolution})

    const buf=Buffer.from(exported.b64,'base64')
    await writeFile(absOut,buf)
    state.lastGlbPath=absOut
    const result={exported:true,path:absOut,bytes:buf.byteLength,mb:Number((buf.byteLength/1e6).toFixed(2)),garments:exported.garments,lod:exported.lod,face:exported.face}
    if(inspect){
      const insp=await apiInspectGlb({glbPath:absOut,outDir})
      result.inspection={stats:insp.stats,meshes:insp.meshes,materials:insp.materials,files:insp.files}
    }
    return result
  }

  async function apiSave({outPath}={}){
    if(!outPath)throw Error('Provide outPath for the .humanoit project.')
    const absOut=resolve(outPath)
    await mkdir(dirname(absOut),{recursive:true})
    const b64=await editorPage.evaluate(async()=>{
      const {bundle}=await import('/src/app/storage.js')
      const bytes=await bundle(window.forma.snapshot())
      let binary=''
      const chunk=0x8000
      for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk))
      return btoa(binary)
    })
    const buf=Buffer.from(b64,'base64')
    await writeFile(absOut,buf)
    state.projectPath=absOut
    return {saved:true,path:absOut,bytes:buf.byteLength}
  }

  let shuttingDown=false
  async function shutdown(){
    if(shuttingDown)return
    shuttingDown=true
    try{server.close()}catch{}
    try{await browser.close()}catch{}
    try{vite.kill('SIGKILL')}catch{}
    try{await rm(workDir,{recursive:true,force:true})}catch{}
  }

  const uiHtml=await readFile(join(studioDir,'ui.html'),'utf8')
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,`http://127.0.0.1:${port}`)
    const send=(code,obj)=>{
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
      res.end(JSON.stringify(obj))
    }
    try{
      if(req.method==='GET'&&url.pathname==='/'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
        return res.end(uiHtml)
      }
      if(req.method==='GET'&&url.pathname==='/internal/glb-inspector'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
        return res.end(glbInspectorHtml)
      }
      if(req.method==='GET'&&url.pathname==='/internal/current.glb'){
        if(!servedGlb){res.writeHead(404);return res.end('No GLB')}
        res.writeHead(200,{'Content-Type':'model/gltf-binary','Cache-Control':'no-store'})
        return res.end(servedGlb)
      }
      if(req.method==='GET'&&url.pathname.startsWith('/three/')){
        const rel=url.pathname.slice('/three/'.length)
        const target=resolve(repoDir,'node_modules','three',rel)
        if(!target.startsWith(resolve(repoDir,'node_modules','three'))){res.writeHead(403);return res.end()}
        const data=await readFile(target)
        res.writeHead(200,{'Content-Type':target.endsWith('.js')?'application/javascript':'application/octet-stream'})
        return res.end(data)
      }
      if(req.method==='GET'&&url.pathname.startsWith('/api/preview/')){
        const name=basename(url.pathname.slice('/api/preview/'.length))
        const target=join(previewDir,name)
        if(!await exists(target)){res.writeHead(404);return res.end('Not found')}
        res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'})
        return res.end(await readFile(target))
      }
      if(req.method==='GET'&&url.pathname==='/api/status'){
        return send(200,{...state,previews:[...state.previews]})
      }
      if(req.method==='GET'&&url.pathname==='/api/state'){
        return send(200,await withLock(()=>apiState()))
      }
      if(req.method==='POST'){
        const body=await readJson(req)
        if(url.pathname==='/api/load-project')return send(200,await withLock(()=>apiLoadProject(body)))
        if(url.pathname==='/api/reset')return send(200,await withLock(()=>apiReset(body)))
        if(url.pathname==='/api/reset-head')return send(200,await withLock(()=>apiResetHead()))
        if(url.pathname==='/api/load-views')return send(200,await withLock(()=>apiLoadViews(body)))
        if(url.pathname==='/api/compare')return send(200,await withLock(()=>apiCompare(body)))
        if(url.pathname==='/api/match')return send(200,await withLock(()=>apiMatch(body)))
        if(url.pathname==='/api/edit')return send(200,await withLock(()=>apiEdit(body)))
        if(url.pathname==='/api/export')return send(200,await withLock(()=>apiExport(body)))
        if(url.pathname==='/api/inspect-glb')return send(200,await withLock(()=>apiInspectGlb(body)))
        if(url.pathname==='/api/save')return send(200,await withLock(()=>apiSave(body)))
        if(url.pathname==='/api/shutdown'){send(200,{shuttingDown:true});setTimeout(()=>shutdown().then(()=>process.exit(0)),150);return}
      }
      send(404,{error:'Unknown route'})
    }catch(e){
      send(500,{error:String(e?.message||e)})
    }
  })

  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  console.log(`Humanoit Studio ready at http://127.0.0.1:${port}/ (Vite :${vitePort})`)
  return {server,port,shutdown}
}

if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url))){
  const args=process.argv.slice(2)
  const portIdx=args.indexOf('--port')
  const port=portIdx>=0?Number(args[portIdx+1]):undefined
  const app=await startStudio({port})
  process.on('SIGINT',()=>app.shutdown().then(()=>process.exit(0)))
  process.on('SIGTERM',()=>app.shutdown().then(()=>process.exit(0)))
}
