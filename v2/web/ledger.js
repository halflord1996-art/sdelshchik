import {directions,kindKey} from './directions.js';

// The amounts below are the starting prices from the legacy preview, not payroll.
const doorPrices={'Установка дверей':800,'Запенивание дверей':100,'Установка ручек':200,'Обмотка дверей':100,'Монтаж планок':200,'Полуторка':2000,'Панелька':200,'Сложная ручка':200,'Доводчик':200};
export const entryPriceKey=id=>'entry-rate:'+id;
export const rateKey=(id,kind)=>'rate:'+id+':'+kind;
export function defaultRate(id,kind){
 return id==='doors'&&Object.hasOwn(doorPrices,kind)?doorPrices[kind]*100:null;
}
export function lookupRate(rates,id,kind){
 const key=rateKey(id,kind);
 return Object.hasOwn(rates,key)?rates[key]:defaultRate(id,kind);
}
export function parseRate(value){
 const norm=String(value).trim().replace(',','.');
 if(!norm)return null;
 if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(norm))return NaN;
 const [rub,kop='']=norm.split('.');
 return Number(rub)*100+Number(kop.padEnd(2,'0'));
}
const rub=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0});
export const priceText=k=>Number.isSafeInteger(k)?rub.format(k/100):'Цена не задана';
export function publicKind(kind){
 for(const [id,d] of Object.entries(directions)){
  const name=d.kinds.find(k=>kindKey(id,k)===kind);
  if(name)return name;
 }
 return kind;
}
