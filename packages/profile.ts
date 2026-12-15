import {z} from 'zod';
import {id,title} from './domain.ts';
export const profile=z.object({
  uid:id,name:title,bio:z.string().max(1200).default(''),language:z.enum(['nl','en']).default('nl'),
  visibility:z.enum(['public','friends','private']).default('public'),
  showStats:z.boolean().default(true),avatarId:id.optional(),
});
export type UserProfile=z.infer<typeof profile>;
