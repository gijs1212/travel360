import type {Asset,Trip} from './domain.ts';

export type MergeConflict={path:string;mine:unknown;theirs:unknown};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
type Placement={asset:Asset;activity:string;day:string;title:string;index:number};
function locations(trip:Trip):Map<string,Placement>{
  return new Map(trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.map((asset,index)=>[
    asset.id,{asset,activity:activity.id,day:day.title,title:activity.title,index},
  ] as const))));
}
function applyPlacements(trip:Trip,changes:Map<string,Placement|undefined>){
  if(!changes.size)return trip;
  const destinations=new Map<string,Placement[]>();
  for(const placement of changes.values())if(placement){
    const items=destinations.get(placement.activity)??[];
    items.push(placement);
    destinations.set(placement.activity,items);
  }
  return {...trip,days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>{
    const media:Asset[]=activity.media.filter(asset=>!changes.has(asset.id));
    for(const placement of (destinations.get(activity.id)??[]).sort((a,b)=>a.index-b.index))media.splice(placement.index,0,placement.asset);
    return {...activity,media};
  })}))};
}
export function mergeTrip(base:Trip,mine:Trip,theirs:Trip,choices:Record<string,'mine'|'theirs'>={}){
  const conflicts:MergeConflict[]=[];
  function conflict(path:string,a:unknown,b:unknown){
    if(!choices[path])conflicts.push({path,mine:a,theirs:b});
    return choices[path]==='mine'?a:b;
  }
  function merge(old:unknown,a:unknown,b:unknown,path:string):unknown{
    if(same(a,old))return b;
    if(same(b,old)||same(a,b))return a;
    if(Array.isArray(old)&&Array.isArray(a)&&Array.isArray(b)&&[...old,...a,...b].every(item=>item&&typeof item==='object'&&'id' in item)){
      const byId=(items:{id:string}[])=>new Map(items.map(item=>[item.id,item]));
      const initial=byId(old),left=byId(a),right=byId(b);
      const order=(items:{id:string}[])=>items.filter(item=>initial.has(item.id)&&left.has(item.id)&&right.has(item.id)).map(item=>item.id);
      const oldOrder=order(old),aOrder=order(a),bOrder=order(b);
      let selected=b as {id:string}[];
      if(same(bOrder,oldOrder)&&(!same(aOrder,oldOrder)||a.some(item=>!initial.has(item.id))))selected=a;
      else if(!same(aOrder,oldOrder)&&!same(aOrder,bOrder))
        selected=conflict(path+'.volgorde',a,b) as {id:string}[];
      const ids=selected.map(item=>item.id);
      for(const source of [a,b] as {id:string}[][]){
        const order=source.map(item=>item.id);
        for(const [index,id] of order.entries()){
          if(ids.includes(id))continue;
          const next=order.slice(index+1).find(item=>ids.includes(item));
          ids.splice(next===undefined?ids.length:ids.indexOf(next),0,id);
        }
      }
      return ids.flatMap(id=>{
        const previous=initial.get(id),leftItem=left.get(id),rightItem=right.get(id);
        const value=merge(previous,leftItem,rightItem,path+'['+id+']');
        return value===undefined?[]:[value];
      });
    }
    if(old&&a&&b&&[old,a,b].every(value=>typeof value==='object'&&!Array.isArray(value))){
      const initial=old as Record<string,unknown>,left=a as Record<string,unknown>,right=b as Record<string,unknown>;
      return Object.fromEntries([...new Set([...Object.keys(initial),...Object.keys(left),...Object.keys(right)])]
        .map(key=>[key,merge(initial[key],left[key],right[key],path+'.'+key)]));
    }
    return conflict(path,a,b);
  }
  const mineLocations=locations(mine),theirLocations=locations(theirs);
  const mineChanges=new Map<string,Placement|undefined>(),theirChanges=new Map<string,Placement|undefined>();
  for(const [id,previous] of locations(base)){
    const local=mineLocations.get(id),online=theirLocations.get(id);
    const moved=(item:Placement|undefined)=>!!item&&item.activity!==previous.activity;
    const changed=(item:Placement|undefined)=>!item||moved(item)||!same(item.asset,previous.asset);
    if(local?.activity===online?.activity||!(moved(local)&&changed(online)||moved(online)&&changed(local)))continue;
    const path='media['+id+'].locatie';
    const describe=(item:Placement|undefined)=>item&&({dag:item.day,activiteit:item.title,type:item.asset.type,bijschrift:item.asset.caption});
    conflict(path,describe(local),describe(online));
    if(choices[path]==='mine')theirChanges.set(id,local);
    else mineChanges.set(id,online);
  }
  const combined=merge(base,applyPlacements(mine,mineChanges),applyPlacements(theirs,theirChanges),'reis') as Trip;
  // Authorization and revision always follow the current server state.
  return {trip:{...combined,id:theirs.id,ownerId:theirs.ownerId,members:theirs.members,revision:theirs.revision,updatedAt:theirs.updatedAt},conflicts};
}
