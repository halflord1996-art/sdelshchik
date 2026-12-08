import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionRetry,needsSession} from '../web/session-retry.js';
const denied={status:401,error:{code:'PGRST303'}};
const good={status:200,data:'work-id'};
function client(resolveRefresh){let count=0,user='device';return {
 count:()=>count,switchUser:id=>{user=id},
 auth:{getSession:async()=>({data:{session:{user:{id:user}}}}),
 refreshSession:async()=>{count++;if(resolveRefresh)return resolveRefresh();return {data:{session:{user:{id:user}}}};}}
};}
test('four doors survive an expired session; only the second request is saved',async()=>{
 const api=client(),run=sessionRetry(api);let sends=0,saves=[];
 const payload={p_kind:'Установка дверей',p_quantity:4};
 const r=await run('device',async()=>{if(++sends===1)return denied;saves.push(payload);return good;});
 assert.equal(r,good);assert.equal(api.count(),1);assert.equal(sends,2);
 assert.deepEqual(saves,[{p_kind:'Установка дверей',p_quantity:4}]);
});
test('no repeat if server receipt is uncertain or denied for another reason',async()=>{
 for(const bad of [{status:0,error:{message:'Offline'}},{status:403,error:{code:'42501'}}]){
  const api=client();let sends=0;
  assert.equal(await sessionRetry(api)('device',async()=>{sends++;return bad;}),bad);
  assert.equal(sends,1);assert.equal(api.count(),0);
 }
});
test('stop on another expired response, failed refresh or switched user',async()=>{
 let sends=0;const api=client();
 assert.equal(await sessionRetry(api)('device',async()=>{sends++;return denied;}),denied);
 assert.equal(sends,2);assert.equal(api.count(),1);assert.equal(needsSession(denied),true);
 for(const refresh of [()=>({error:{code:'refresh_token_not_found'}}),()=>({data:{session:{user:{id:'another'}}}})]){
  let sends=0;const api=client(refresh);
  assert.equal(await sessionRetry(api)('device',async()=>{sends++;return denied;}),denied);
  assert.equal(sends,1);
 }
});
