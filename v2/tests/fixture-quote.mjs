// Fixture callers simulate seeing the current company tariff before saving.
// Browser-submitted requests and dedicated negative quote tests do not use this.
export function rpcWithFixtureQuote(raw){
 return async function(name,...args){
  if(name==='v3_save_report'){
   try{
    const items=typeof args[3]==='string'?JSON.parse(args[3]):args[3];
    if(Array.isArray(items)&&items.every(x=>x&&typeof x.kind==='string'&&typeof x.unit==='string')&&items.some(x=>!Object.hasOwn(x,'expected_rate_kopecks'))){
     const state=await raw('v3_company_state',args[0]);
     const catalog=state.catalog??[];
     args[3]=JSON.stringify(items.map(x=>Object.hasOwn(x,'expected_rate_kopecks')?x:{...x,expected_rate_kopecks:catalog.find(c=>c.active!==false&&c.kind===x.kind.trim()&&c.unit===x.unit.trim())?.rate_kopecks??null}));
    }
   }catch{/* Preserve the actual target RPC and its authorization/validation denial. */}
  }
  return raw(name,...args);
 };
}
