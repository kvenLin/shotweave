import guide0 from '../skills/shotweave-director/references/microacting.md'
import guide1 from '../skills/shotweave-director/references/facial-actions.md'
import guide2 from '../skills/shotweave-director/references/skin-realism.md'
import imageRealism from '../skills/shotweave-director/references/image-realism.md'
import guide3 from '../skills/shotweave-director/references/dialogue-performance.md'
import guide4 from '../skills/shotweave-director/references/spatial-direction.md'
import guide5 from '../skills/shotweave-director/references/cinematography.md'
import guide6 from '../skills/shotweave-director/references/performance-review.md'
import filmProduction from '../skills/shotweave-director/references/film-production.md'
import visualDesign from '../skills/shotweave-art-director/references/visual-design.md'
import artReview from '../skills/shotweave-art-director/references/review.md'
import type { topics } from './acting'
export const topicGuides: Record<(typeof topics)[number], string> = {
  microacting: guide0,
  'facial-actions': guide1,
  'skin-realism': guide2,
  'image-realism': imageRealism,
  'dialogue-performance': guide3,
  'spatial-direction': guide4,
  cinematography: guide5,
  'performance-review': guide6,
  'film-production': filmProduction,
  'visual-design': visualDesign,
  'art-review': artReview,
}
