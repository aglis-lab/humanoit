#!/usr/bin/env node
const args=process.argv.slice(2)
const cmd=args.shift()
const flags={}
for(let i=0;i<args.length;i++){
  if(args[i].startsWith('--')){
    const key=args[i].slice(2)
    const val=args[i+1]&&!args[i+1].startsWith('--')?args[++i]:'true'
    flags[key]=val
  }else if(!flags._){
    flags._=args[i]
  }
}

const base=(flags.url||process.env.HUMANOIT_STUDIO_URL||'http://127.0.0.1:5870').replace(/\/$/,'')

async function req(method,path,body){
  const res=await fetch(base+path,{
    method,
    ...(body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  })
  const data=await res.json().catch(()=>({error:'Invalid JSON response ('+res.status+')'}))
  if(!res.ok)throw Error(data.error||`HTTP ${res.status}`)
  return data
}

function usage(){
  console.log(`Humanoit Studio CLI (connects to ${base})
Start server:  npm run studio

Commands:
  status
  state
  reset         [--sex female|male] [--name "Name"]
  reset-head    (clean neutral head while keeping body & outfit)
  load-project  <file.humanoit>
  load-views    --front <img.png> [--threeQuarter ...] [--left ...] [--right ...] [--back ...] [--faceFront ...] [--faceLeft ...]
  match         [--stages lighting,face,precision,portrait,hair,color] [--renderMode strands|hybrid] [--out <dir>]
  compare       [--out <dir>]
  edit          --json '{"look":{"browColor":"#3a261b"}}'
  export        --out <file.glb> [--target ue5|godot|mixamo] [--hair cards|shell|auto] [--resolution 2048] [--triangles 0] [--outDir <dir>]
  inspect-glb   --glb <file.glb> [--out <dir>]
  save          --out <file.humanoit>
  shutdown`)
}

if(!cmd||cmd==='help'||cmd==='--help'){usage();process.exit(0)}

try{
  let out
  if(cmd==='status')out=await req('GET','/api/status')
  else if(cmd==='state')out=await req('GET','/api/state')
  else if(cmd==='reset')out=await req('POST','/api/reset',{sex:flags.sex,name:flags.name})
  else if(cmd==='reset-head')out=await req('POST','/api/reset-head',{})
  else if(cmd==='load-project')out=await req('POST','/api/load-project',{path:flags.path||flags._})
  else if(cmd==='load-views'){
    const body={}
    for(const k of ['front','threeQuarter','left','right','back','faceFront','faceLeft','faceRight'])
      if(flags[k])body[k]=flags[k]
    out=await req('POST','/api/load-views',body)
  }else if(cmd==='match'){
    const body={outDir:flags.out||flags.outDir}
    if(flags.stages)body.stages=flags.stages.split(',').map(s=>s.trim()).filter(Boolean)
    if(flags.renderMode)body.hair={renderMode:flags.renderMode}
    out=await req('POST','/api/match',body)
  }else if(cmd==='compare')out=await req('POST','/api/compare',{outDir:flags.out||flags.outDir})
  else if(cmd==='edit')out=await req('POST','/api/edit',JSON.parse(flags.json||'{}'))
  else if(cmd==='export')out=await req('POST','/api/export',{
    outPath:flags.out||flags._,
    target:flags.target||'ue5',
    hair:flags.hair||'cards',
    resolution:Number(flags.resolution)||2048,
    triangles:Number(flags.triangles)||null,
    inspect:flags.inspect!=='false',
    outDir:flags.outDir
  })
  else if(cmd==='inspect-glb')out=await req('POST','/api/inspect-glb',{glbPath:flags.glb||flags._,outDir:flags.out||flags.outDir})
  else if(cmd==='save')out=await req('POST','/api/save',{outPath:flags.out||flags._})
  else if(cmd==='shutdown')out=await req('POST','/api/shutdown',{})
  else throw Error('Unknown command: '+cmd)
  console.log(JSON.stringify(out,null,2))
}catch(e){
  console.error('Error:',e.message)
  process.exit(1)
}
