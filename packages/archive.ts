import {z} from 'zod';
import {trip} from './domain.ts';

const item=z.object({
  id:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,35}$/),
  sha256:z.string().regex(/^[0-9a-f]{64}$/),
  bytes:z.number().int().positive(),
});
export const manifest = z.object({
  schemaVersion:z.literal(1),
  trip,
  files:z.array(item.extend({path:z.string().regex(/^media\/[A-Za-z0-9_-]{1,36}\.(jpg|png|webp|mp4|mov|webm|mkv|avi|mpg)$/)})).max(2000),
  originals:z.array(item.extend({path:z.string().regex(/^originals\/[A-Za-z0-9_-]{1,36}\.(jpg|png|webp|mp4|mov|webm|mkv|avi|mpg)$/)})).max(2000).optional(),
});
export type Manifest = z.infer<typeof manifest>;

