import {z} from 'zod'
import {validImage} from '../platform/project-file.js'

// Reference images come from the authorized Projects folder (file) or from
// the current project's reference board (board). Neither path accepts URLs,
// absolute paths or inline image data.
const boardSlots=['Front','Side','Back','Face front','Face left','Face right']
export const imageSource=z.union([
  z.strictObject({file:z.string().max(255).refine(validImage).describe('PNG, JPEG or WebP filename in the Projects folder.'),
    flip:z.boolean().optional().describe('Mirror the image before measuring.')}),
  z.strictObject({board:z.enum(boardSlots).describe('A reference already on this project\'s board.'),
    flip:z.boolean().optional().describe('Overrides the board\'s mirror setting.')})
])
const message=z.string().max(500)
const result=z.strictObject({mode:z.string().max(40),changed:z.int().nonnegative()})
const ratio=z.strictObject({id:z.string().max(40),label:z.string().max(80),reference:z.number(),model:z.number(),differencePercent:z.number()})
const advice=z.strictObject({region:z.string().max(40),tool:z.string().max(200)})
const png=z.strictObject({mimeType:z.literal('image/png'),data:z.string().max(24*1024*1024)})
export const likenessReport=z.strictObject({
  kind:z.enum(['face','body']),score:z.int().min(0).max(100),meanErrorPercent:z.number().nonnegative(),unit:z.string().max(60),
  regions:z.array(z.strictObject({id:z.string().max(40),label:z.string().max(80),errorPercent:z.number().nonnegative()})).max(12).optional(),
  ratios:z.array(ratio).max(24),silhouetteIoU:z.number().min(0).max(1).optional(),
  worst:z.string().max(40),next:z.array(advice).max(4)
})
const summary=z.strictObject({kind:z.enum(['face','body']),score:z.int().min(0).max(100),meanErrorPercent:z.number().nonnegative(),worst:z.string().max(40)})
export const bodyScopes=['both','body','pose']
export const faceScopes=['face','shape','eyes','mouth']
export const portraitStages=['skin','complexion','eyes','brows','lighting','lips']
export const matchSteps=['body','face','eyes','brows','skin','lips']

const bodyViews={front:imageSource.optional(),side:imageSource.optional(),back:imageSource.optional()}
export const commands={
  humanoit_fit_references:{
    description:'Fit the character to reference photos with Auto Align, the same solver as References → Auto Align. Body uses front (required), side and back full-length photos; scope both fits body and pose. Face uses a front portrait (required) and an optional left or right profile; scope face fits shape and eyes. One undoable edit. Check humanoit_likeness before and after. Photos only; fit drawings from the References panel. Requires control, plus project files for file images.',
    inputSchema:z.strictObject({
      target:z.enum(['body','face']),
      scope:z.enum([...bodyScopes,...faceScopes]).optional().describe('Body: both (default), body or pose. Face: face (default), shape, eyes or mouth.'),
      ...bodyViews,left:imageSource.optional(),right:imageSource.optional()
    }).superRefine((args,issue)=>{
      const body=args.target==='body'
      if(!args.front)issue.addIssue({code:'custom',message:'Supply a front image.'})
      if(args.scope&&!(body?bodyScopes:faceScopes).includes(args.scope))issue.addIssue({code:'custom',message:'Scope does not match the target.'})
      if(body&&(args.left||args.right)||!body&&(args.side||args.back))issue.addIssue({code:'custom',message:'Use front, side and back for the body; front, left and right for the face.'})
      if(args.left&&args.right)issue.addIssue({code:'custom',message:'Choose one face profile.'})
    }),
    outputSchema:z.strictObject({applied:z.boolean(),message,results:z.array(result).max(16)})
  },
  humanoit_fit_portrait:{
    description:'Fit one appearance stage from a clear front portrait: skin (complexion and eye color), complexion (keeps eye choices), eyes, brows, lighting or lips. Runs locally with no provider cost. One undoable edit or none when no reliable improvement is found. Fit the face shape first. Requires control, plus project files for a file image.',
    inputSchema:z.strictObject({stage:z.enum(portraitStages),image:imageSource}),
    outputSchema:z.strictObject({stage:z.enum(portraitStages),applied:z.boolean(),message})
  },
  humanoit_likeness:{
    description:'Measure how closely the character matches a reference. Face compares 478 landmarks of a front portrait with a bald front render after removing scale and rotation; errors are % of eye distance per region with shape ratios. Body compares limb ratios and the silhouette of a full-length front or back photo. Score 100 is identical; above 70 is close. Returns next steps and a side-by-side PNG (orange reference, cyan character). Makes no edits. Close the References board first. Requires control and viewport capture, plus project files for a file image.',
    inputSchema:z.strictObject({
      target:z.enum(['face','body']),image:imageSource,
      angle:z.enum(['front','back']).optional().describe('Body only. Defaults to front.'),
      overlay:z.boolean().optional().describe('Include the comparison PNG. Defaults to true.')
    }).refine(args=>args.target==='body'||!args.angle,'Angle applies to body only.'),
    outputSchema:likenessReport.extend({image:png.optional()}),
    readOnly:true
  },
  humanoit_match_photo:{
    description:'One-call likeness pass from reference photos, all local and free: body fit from full-length views, face shape fit, then eyes, brows and skin from the front portrait, with likeness scores before and after when viewport capture is allowed. Each step is its own undoable edit; a failed step is reported and the rest continue. Hair and clothing are separate. Requires control, plus project files for file images.',
    inputSchema:z.strictObject({
      face:imageSource.optional().describe('Clear front portrait.'),
      profile:z.strictObject({side:z.enum(['left','right']),image:imageSource}).optional().describe('Optional face profile.'),
      body:z.strictObject(bodyViews).optional().describe('Full-length photos. Front is required when body is supplied.'),
      steps:z.array(z.enum(matchSteps)).min(1).max(6).optional().describe('Defaults to body when body photos exist, then face, eyes, brows and skin when a portrait exists. Add lips explicitly.')
    }).superRefine((args,issue)=>{
      if(!args.face&&!args.body?.front)issue.addIssue({code:'custom',message:'Supply a front portrait or a front body photo.'})
      if(args.body&&!args.body.front)issue.addIssue({code:'custom',message:'Body photos need a front view.'})
      if(args.profile&&!args.face)issue.addIssue({code:'custom',message:'A profile needs a front portrait.'})
      if(args.steps&&new Set(args.steps).size!==args.steps.length)issue.addIssue({code:'custom',message:'Repeat no step.'})
    }),
    outputSchema:z.strictObject({
      steps:z.array(z.strictObject({step:z.enum(matchSteps),status:z.enum(['applied','unchanged','skipped','failed']),message})).max(6),
      before:summary.optional(),after:summary.optional(),notes:z.array(z.string().max(300)).max(6),image:png.optional()
    })
  }
}

// Any image read from the Projects folder needs the project files grant.
export function usesFiles(value){
  if(!value||typeof value!=='object')return false
  if(typeof value.file==='string')return true
  return Object.values(value).some(usesFiles)
}
