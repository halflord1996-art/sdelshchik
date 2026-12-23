// Keep the displayed company quote independent of later background refreshes.
// Only changing a work/unit or explicitly accepting a server quote replaces it.
export function captureQuote(row,lookup,{legacyRetry=false}={}){
 if(row.quoteKind===row.kind.trim()&&row.quoteUnit===row.unit.trim()&&Object.hasOwn(row,'quoteRate'))return row.quoteRate;
 if(legacyRetry)return null;
 row.quoteKind=row.kind.trim();row.quoteUnit=row.unit.trim();
 const rate=lookup(row.quoteKind,row.quoteUnit);
 row.quoteRate=rate==null?null:Number(rate);
 return row.quoteRate;
}
export function quotedShare(items,actor,partners=[],rateField='quoteRate'){
 const people=[...new Set([actor,...partners])].sort();
 let total=0n;
 for(const row of items){
  const rate=row[rateField],q=Number(row.quantity);
  if(rate==null||!Number.isSafeInteger(Number(rate))||!(q>0&&q<=100000))continue;
  total+=(BigInt(Number(rate))*BigInt(Math.round(q*1000))+500n)/1000n;
 }
 const count=BigInt(people.length||1),slot=BigInt(Math.max(0,people.indexOf(actor)));
 return {total:Number(total),share:Number(total/count+(slot<total%count?1n:0n))};
}
export function priceConflict(error,items){
 if(error?.code!=='P0001'||error?.message!=='Company prices changed')return null;
 try{
  const rows=JSON.parse(error.details);
  if(!Array.isArray(rows)||rows.length!==items.length)return null;
  const allowed=v=>v===null||Number.isSafeInteger(v)&&v>=0&&v<=1000000000;
  if(rows.some((r,i)=>r.kind!==items[i].kind||r.unit!==items[i].unit||Number(r.quantity)!==Number(items[i].quantity)||!allowed(r.expected_rate_kopecks)||!allowed(r.rate_kopecks)||r.expected_rate_kopecks!==items[i].expected_rate_kopecks))return null;
  return rows;
 }catch{return null;}
}
