// Set a real abort deadline, rather than racing a promise that can later log in.
export function authFetch(endpoint, {deadlineMs=15000, fetcher=globalThis.fetch.bind(globalThis)}={}) {
 const origin=new URL(endpoint).origin;
 return async (input,init={})=>{
  const target=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(target.origin!==origin||!target.pathname.startsWith('/auth/v1/'))return fetcher(input,init);
  const controller=new AbortController();
  const parent=init.signal??(typeof Request!=='undefined'&&input instanceof Request?input.signal:null);
  const abort=()=>controller.abort(parent?.reason);
  if(parent?.aborted)abort();else parent?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>controller.abort(new DOMException('Auth request timed out','TimeoutError')),deadlineMs);
  try{
   // Auth endpoints return small JSON responses. Consume the body within the
   // same deadline so a response that stalls after headers cannot hang the form.
   const response=await fetcher(input,{...init,signal:controller.signal});
   const body=await response.arrayBuffer();
   return new Response([101,204,205,304].includes(response.status)?null:body,{status:response.status,statusText:response.statusText,headers:response.headers});
  }finally{
   clearTimeout(timer);
   parent?.removeEventListener('abort',abort);
  }
 };
}
export function authNetworkError(error) {
 return error?.name==='AuthRetryableFetchError'||error?.status===0||error?.name==='TimeoutError'||error?.name==='AbortError';
}
