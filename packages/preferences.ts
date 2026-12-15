import {z} from 'zod';
import {maxRotationSpeed} from './story.ts';

export const playbackSettings=z.object({
  autoplay:z.boolean(),
  photoSeconds:z.number().int().min(2).max(60),
  reading:z.enum(['slow','normal','fast','manual']),
  rotationDegreesPerSecond:z.number().int().min(0).max(maxRotationSpeed).optional(),
  videoPrefetchMiB:z.number().int().min(0).max(8).optional(),
});
