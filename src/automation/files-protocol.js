import {z} from 'zod'
import {valid,validAsset,extensions} from '../platform/project-file.js'

// All names are single path components in the editor's Projects folder.
const project=z.string().max(255).refine(valid)
const basename=z.string().min(1).max(80).refine(name=>name.trim()===name&&
  !extensions.test(name)&&!name.toLowerCase().endsWith('.glb')&&valid(name+'.humanoit'))
const fileResult=z.strictObject({file:project})
const preset=z.enum(['rigged','animation','game'])
const textureSize=z.literal([512,1024,2048,4096])
const triangles=z.union([z.enum(['full','hero','standard','low','mobile','tiny']),
  z.strictObject({max:z.int().min(500).max(200000),min:z.int().nonnegative().optional()})])
const triangleReport=z.strictObject({budget:z.string(),min:z.int().nonnegative(),max:z.int().positive(),count:z.int().nonnegative(),
  before:z.int().nonnegative(),hiddenSkin:z.int().nonnegative(),removed:z.array(z.string()).max(64)})
export const commands={
  humanoit_list_projects:{
    description:'List project filenames in the authorized Projects folder, 100 at a time. Requires project access.',
    inputSchema:z.strictObject({offset:z.int().nonnegative().optional()}),
    outputSchema:z.strictObject({files:z.array(project).max(100),nextOffset:z.int().nonnegative().nullable(),current:project.nullable()}),
    readOnly:true
  },
  humanoit_open_project:{
    description:'Open a project or switch to its existing tab by filename including extension, in the authorized Projects folder. Leaves other tabs open.',
    inputSchema:z.strictObject({name:project}),outputSchema:fileResult
  },
  humanoit_save_project:{
    description:'Save the active .humanoit project in place, or supply a new name without extension for Save As. Set expectedFile to the exact current filename to guard against a project switch. Requires project access. Existing copies are never replaced by Save As.',
    inputSchema:z.strictObject({name:basename.optional(),expectedFile:project.optional()}),outputSchema:fileResult
  },
  humanoit_export:{
    description:'Export a new GLB to the authorized Projects folder. Supply a name without extension. Animation requires a built rig. Review any terms in the editor. Uses current editor texture size unless specified. '+
      'For the game preset only, triangles fits the whole file into a range: hero 20k–30k, standard 12k–20k, low 7k–12k, mobile 4k–7k, tiny 2k–4k, or {max, min}. '+
      'hair chooses auto, cards or the opaque shell. hiddenSkin (default true) removes skin under opaque clothing. '+
      'face anime (default) keeps the illustrated head when the Anime face rig is on, with flat skin, baked line work and 12 ARKit shapes; native exports the source head.',
    inputSchema:z.strictObject({preset,name:basename.optional(),textureSize:textureSize.optional(),
      triangles:triangles.optional(),hair:z.enum(['auto','cards','shell']).optional(),hiddenSkin:z.boolean().optional(),
      face:z.enum(['anime','native']).optional()}),
    outputSchema:z.strictObject({file:z.string().refine(validAsset),bytes:z.int().positive(),preset,textureSize,triangles:triangleReport.optional(),
      face:z.enum(['anime','native']).optional()})
  }
}
