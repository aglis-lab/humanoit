// Wording that keeps one person, haircut and head size across every view. The
// alignment in humanoit_load_views depends on that more than on beauty.
export const frontPrompt=describe=>'Studio character reference photograph, straight-on front view head and shoulders portrait of a fictional adult, '+describe.trim().replace(/[.\s]+$/,'')+
  '. Symmetrical level camera at eye height, neutral closed-mouth expression, eyes open and looking into the lens, both eyebrows visible, plain crew neck t-shirt, soft even studio lighting, plain light grey background, whole hairstyle inside the frame with space above the crown and below the ends, sharp individual hair strands, natural skin texture, photorealistic.'
const same='Same person, same identity, same hairstyle, same hair color, curl pattern, texture, part and length, same clothes in the same color, same soft studio lighting, same plain light grey background, same head size and head height in the frame, camera level at eye height, neutral expression, sharp individual hair strands, photorealistic.'
const view=text=>'Character turnaround sheet reference: '+text+' '+same
// Curtains and fringes hide the jaw, brows and forehead that a face fit needs.
const bare=view=>'Change only the hair: all hair is slicked back tightly away from the face'+view+' The full forehead, hairline, ears, cheeks and the entire jawline are uncovered. No loose strands. Same person, same identity, same face shape, eyes, eyebrows, nose, lips and skin, same clothes, same soft studio lighting, same plain light grey background, same head size and position in the frame, camera level at eye height, neutral expression, photorealistic.'
const editPrompts={
  faceFront:bare(', hidden behind the head.'),
  faceLeft:bare('. Exact 90 degree side profile, face pointing to the left edge of the image.'),
  faceRight:bare('. Exact 90 degree side profile, face pointing to the right edge of the image.'),
  left:view('exact 90 degree side profile view of this person, face pointing to the left edge of the image, only one eye visible, nose in clean silhouette against the background, shoulders seen from the side.'),
  right:view('exact 90 degree side profile view of this person, face pointing to the right edge of the image, only one eye visible, nose in clean silhouette against the background, shoulders seen from the side.'),
  back:view('exact back view of this person from directly behind, back of the head facing the camera, no face visible, hair exactly as long and as curly or straight as in the front view.'),
  threeQuarter:view('three-quarter view of this person, head and body turned 45 degrees toward the left edge of the image, both eyes visible, looking straight ahead in the direction of the head.')
}
export const views=Object.keys(editPrompts)
// The back is invented from the front, so the model needs the haircut in words.
// Without them it drifts to straight hair.
export const editPrompt=(name,hair)=>editPrompts[name]+(hair&&!name.startsWith('face')?' The hairstyle is '+hair.trim().replace(/[.\s]+$/,'')+', seen from this angle.':'')
