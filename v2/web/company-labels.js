// Company labels use only membership and object metadata already scoped to the
// current workspace. Names are not identifiers; do not merge objects by name.
const rows=value=>Array.isArray(value)?value:[];
const safeName=value=>typeof value==='string'&&value.trim()&&!/^(null|undefined|NaN|\[object Object\])$/i.test(value.trim())?value.trim():'';
export function actorLabel(id,explicit,state,company,fallback='Участник'){
 const person=rows(state?.members).find(m=>m.id===id)??rows(company?.members).find(m=>m.id===id);
 const role=person?.role??(id&&id===state?.my_user_id?state.my_role:null);
 const roleLabel={lead:'Руководитель',master:'Мастер',assistant:'Помощник'}[role]??fallback;
 const name=safeName(explicit)||safeName(person?.name);
 return name&&name.toLocaleLowerCase('ru')!==roleLabel.toLocaleLowerCase('ru')?name+' · '+roleLabel:roleLabel;
}
export const normalizeObjectName=value=>safeName(value).normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function canonicalName(value){return normalizeObjectName(value).replace(/^(жк|жилой комплекс)\s+/u,'');}
function editDistanceAtMost(a,b,limit){
 if(Math.abs(a.length-b.length)>limit)return false;
 let previous=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(previous[j]+1,next[j-1]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));
  if(Math.min(...next)>limit)return false;previous=next;
 }
 return previous[b.length]<=limit;
}
export function objectMatches(objects,value){
 const normalized=canonicalName(value);
 if(!normalized)return [];
 return rows(objects).filter(o=>{
  if(o.archived_at||o.merged_into)return false;
  const other=canonicalName(o.name);if(!other)return false;
  if(other===normalized)return true;
  if(Math.min(other.length,normalized.length)<3)return false;
  return (' '+other+' ').includes(' '+normalized+' ')||(' '+normalized+' ').includes(' '+other+' ')||
   (Math.min(other.length,normalized.length)>=5&&editDistanceAtMost(other,normalized,1));
 });
}
export function objectLabel(object,objects){
 if(!object)return 'Объект';
 const title=safeName(object.name)||'Объект';
 const duplicates=rows(objects).filter(o=>!!o.archived_at===!!object.archived_at&&normalizeObjectName(o.name)===normalizeObjectName(title));
 if(duplicates.length<2)return title;
 const date=typeof object.created_at==='string'?object.created_at.slice(0,10).split('-').reverse().join('.'):'';
 const creator=safeName(object.created_by_name);
 const key=String(object.id??'');
 let length=Math.min(8,key.length);
 while(length<key.length&&duplicates.some(o=>o.id!==object.id&&String(o.id).slice(0,length)===key.slice(0,length)))length=Math.min(key.length,length+4);
 return [title,creator,date,key?'№ '+key.slice(0,length):''].filter(Boolean).join(' · ');
}
