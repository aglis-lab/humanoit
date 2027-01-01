// Create a front portrait and matching side, back and three-quarter views with
// a local image model. Nothing is bundled or uploaded. The first run lets mflux
// download FLUX.2 klein (Apache 2.0, about 8.5 GB) to your model cache.
import {spawn} from 'node:child_process'
import {copyFile,mkdir,access,rename} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {editPrompt,frontPrompt,views as known} from './reference-prompts.mjs'

const usage=`Usage:
  npm run references -- --out <folder> --describe "29 year old woman, hazel eyes, ..."
  npm run references -- --out <folder> --from front.png

  --describe  Age, face, eyes, brows, lips, skin, hair cut, color and part
  --from      Use an existing front portrait and create only the other views
  --hair      The haircut in words, such as "short tight black coils, tapered sides".
              Keeps the back and sides true to the front. Recommended
  --views     Comma-separated. Default: left,back,threeQuarter,faceFront,faceLeft.
              Face views have the hair tied back and need their matching side view
  --seed      Default: 11
  --bin       Folder with the mflux commands, when they are not on PATH

Needs Apple silicon and mflux 0.25 or later: uv tool install mflux`
const {values:o}=parseArgs({options:{out:{type:'string'},describe:{type:'string'},from:{type:'string'},hair:{type:'string'},
  views:{type:'string',default:'left,back,threeQuarter,faceFront,faceLeft'},seed:{type:'string',default:'11'},bin:{type:'string'},help:{type:'boolean'}}})
if(o.help||!o.out||!o.describe===!o.from){console.log(usage);process.exit(o.help?0:1)}
const views=o.views.split(',').filter(Boolean),seed=Number(o.seed)
const unknown=views.find(v=>!known.includes(v))
if(unknown||!Number.isInteger(seed)||seed<0){console.error(unknown?'Unknown view: '+unknown:'Use a whole number for --seed.');process.exit(1)}

function run(command,args){
  return new Promise((done,reject)=>{
    const child=spawn(o.bin?join(resolve(o.bin),command):command,args,{stdio:'inherit',env:{...process.env,HF_HUB_DISABLE_TELEMETRY:'1'}})
    child.on('error',e=>reject(Error(e.code==='ENOENT'?'mflux is not installed. Run: uv tool install mflux':e.message)))
    child.on('exit',code=>code?reject(Error(command+' stopped with code '+code+'.')):done())
  })
}
const common=['--model','flux2-klein-4b','--quantize','8','--steps','4','--width','1024','--height','1280','--seed',String(seed)]
const out=resolve(o.out),front=join(out,'front.png')
// A failed run must not leave a half-written view behind.
async function create(command,name,args){
  const part=join(out,'.'+name+'.png')
  await run(command,[...common,...args,'--output',part])
  await rename(part,join(out,name+'.png'))
}
try{
  await mkdir(out,{recursive:true})
  if(o.from){
    await access(resolve(o.from))
    if(resolve(o.from)!==front)await copyFile(resolve(o.from),front)
  }else await create('mflux-generate-flux2','front',['--prompt',frontPrompt(o.describe)])
  for(const view of views){
    // A bare profile starts from the finished profile, not from the front.
    const source=view==='faceLeft'||view==='faceRight'?join(out,view.slice(4).toLowerCase()+'.png'):front
    await access(source).catch(()=>{throw Error('Create '+view.slice(4).toLowerCase()+' before '+view+'.')})
    await create('mflux-generate-flux2-edit',view,['--image-paths',source,'--prompt',editPrompt(view,o.hair)])
  }
  console.log('Saved front, '+views.join(', ')+' in '+out+'\nLook at every view before using it. Reject one with a different hairstyle, head size or face.')
}catch(e){console.error(e.message);process.exit(1)}
