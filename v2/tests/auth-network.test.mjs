import test from 'node:test';
import assert from 'node:assert/strict';
import {authFetch,authNetworkError} from '../web/auth-network.js';
const origin='https://example.supabase.co';
const token=origin+'/auth/v1/token?grant_type=password';
test('stalled auth fetch is aborted, not retried',async()=>{
 let calls=0;
 const fetcher=(_url,{signal})=>new Promise((_,reject)=>{
  calls++;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
 });
 await assert.rejects(authFetch(origin,{deadlineMs:10,fetcher})(token),{name:'TimeoutError'});
 assert.equal(calls,1);
});
test('auth body stall is aborted after response headers',async()=>{
 const fetcher=async(_url,{signal})=>new Response(new ReadableStream({start(c){signal.addEventListener('abort',()=>c.error(signal.reason),{once:true})}}));
 await assert.rejects(authFetch(origin,{deadlineMs:10,fetcher})(token),{name:'TimeoutError'});
});
test('auth success and invalid-password JSON status/headers preserved',async()=>{
 for(const status of [200,400]){
  const result=await authFetch(origin,{fetcher:async()=>new Response('{"ok":true}',{status,headers:{'x-supabase-api-version':'2024-01-01'}})})(token);
  assert.equal(result.status,status);assert.deepEqual(await result.json(),{ok:true});assert.equal(result.headers.get('x-supabase-api-version'),'2024-01-01');
 }
});
test('REST write has no auth timeout and caller signal unchanged',async()=>{
 const init={method:'POST',signal:new AbortController().signal};const expected=new Response('{}');
 const out=await authFetch(origin,{fetcher:async(url,opts)=>{assert.equal(url,origin+'/rest/v1/rpc/create_crew');assert.equal(opts,init);return expected}})(origin+'/rest/v1/rpc/create_crew',init);
 assert.equal(out,expected);
});
test('network error distinguished from invalid credentials or captcha',()=>{
 assert.equal(authNetworkError({name:'AuthRetryableFetchError',status:0}),true);
 assert.equal(authNetworkError({code:'invalid_credentials',status:400}),false);
 assert.equal(authNetworkError({code:'captcha_failed',status:400}),false);
});
