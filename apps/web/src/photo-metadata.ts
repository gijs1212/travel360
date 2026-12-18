import {parse} from 'exifr';
import {point} from '../../../packages/domain.ts';

export async function readPhotoLocation(file:File){
  const tags=await parse(file,{pick:['GPSLatitude','GPSLatitudeRef','GPSLongitude','GPSLongitudeRef']}).catch(()=>undefined);
  const result=point.safeParse([tags?.longitude,tags?.latitude]);
  return result.success?result.data:undefined;
}
