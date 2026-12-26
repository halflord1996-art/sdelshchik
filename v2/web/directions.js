import {crewDirections} from './profession-catalog.js';
export const directions = crewDirections();
export const quickDirections = ['doors','electric','plumbing','tile','painting'];
export function listDirections(query, all, last) {
 const term=String(query??'').trim().toLowerCase().replaceAll('ё','е');
 const norm=s=>s.toLowerCase().replaceAll('ё','е');
 if(term)return Object.keys(directions).filter(id=>norm(directions[id].title).includes(term)||directions[id].kinds.some(k=>norm(k).includes(term))||((id==='tile'&&'плитка'.includes(term))||(id==='electric'&&'электрика'.includes(term))||(id==='welding'&&'сварка'.includes(term))));
 if(all)return [...quickDirections,...Object.keys(directions).filter(id=>!quickDirections.includes(id))];
 return last&&!quickDirections.includes(last)&&Object.hasOwn(directions,last)?[last,...quickDirections]:quickDirections;
}

export function kindKey(id,kind){
 const owner=Object.keys(directions).find(key=>directions[key].kinds.includes(kind));
 return owner===id?kind:kind+' · '+directions[id].title;
}
