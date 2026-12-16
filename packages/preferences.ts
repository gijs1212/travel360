import {z} from 'zod';
import {maxRotationSpeed} from './story.ts';

export const playbackSettings=z.object({
  autoplay:z.boolean(),
  photoSeconds:z.number().int().min(2).max(60),
  reading:z.enum(['slow','normal','fast','manual']),
  rotationDegreesPerSecond:z.number().int().min(0).max(maxRotationSpeed).optional(),
  videoPrefetchMiB:z.number().int().min(0).max(8).optional(),
});
const clockTime=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
export const notificationSettings=z.object({
  day:z.boolean().default(true),reply:z.boolean().default(true),joined:z.boolean().default(true),follow:z.boolean().default(true),
  dayEmail:z.boolean().default(true),
  mention:z.boolean().default(true),like:z.boolean().default(false),quiet:z.boolean().default(false),
  quietStart:clockTime.default('22:00'),quietEnd:clockTime.default('07:00'),
});
export type NotificationSettings=z.infer<typeof notificationSettings>;
export const defaultNotifications=notificationSettings.parse({});
