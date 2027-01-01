// Offline assembly only. No network, no deployment. Use verified 3.0 and 3.1 production artifacts.
// Preserve 3.1 recovery pages under same origin to resume protected journals without exporting plaintext.
import {cp, mkdir, readFile, writeFile, readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
const [oldArg,newArg,outArg]=process.argv.slice(2);
if(!oldArg||!newArg||!outArg)throw Error('Usage: node ops/prepare-v31-rollback.mjs VERIFIED_3_0_DIST VERIFIED_3_1_DIST NEW_DIRECTORY');
const [oldDist,newDist,out]=[oldArg,newArg,outArg].map(x=>resolve(x));
if(out===oldDist||out===newDist||out.startsWith(oldDist+'/')||out.startsWith(newDist+'/'))throw Error('Output must be a separate directory');
for(const [dir,marker] of [[oldDist,'production-v3'],[newDist,'production-v31']]){
 const text=await readFile(resolve(dir,'index.html'),'utf8');if(!text.includes('name="sdel-release" content="'+marker+'"'))throw Error('Wrong build: '+marker);
}
// Sanity check: recovery must include the current durable-payout and
// fresh-history warning protocol; never allow an older unchecked 3.1 package.
// This is NOT an authenticity/hash check; callers still verify both dist SHAs.
const jsFiles=(await readdir(resolve(newDist,'assets'))).filter(f=>f.endsWith('.js'));
const jsChunks=await Promise.all(jsFiles.map(f=>readFile(resolve(newDist,'assets',f),'utf8')));
if(!jsChunks.some(s=>s.includes('sdel-v31-payment-retry'))||!jsChunks.some(s=>s.includes('Создать ЕЩЁ ОДНУ отдельную выплату')))throw Error('Recovery build lacks protected payout protocol');
await mkdir(out);await cp(oldDist,out,{recursive:true});
const recovery=resolve(out,'recovery-v31');await cp(newDist,recovery,{recursive:true});
const root=resolve(out,'index.html'),personal=await readFile(root,'utf8');
// This applies only to routine personal entries, never auth/recovery/deep links.
// Do not show an empty old journal or permit writing over a previously migrated journal.
await writeFile(root,personal.replace('</title>', '</title><script>(()=>{if(location.hash||[...new URLSearchParams(location.search).keys()].some(k=>k!=="utm_source"))return;try{if(Object.keys(localStorage).some(k=>k.startsWith("sdelshchik-production-v31:vault:")))location.replace("./recovery-v31/index.html");}catch{}})();</script>'));
const team=resolve(out,'team.html'),teamText=await readFile(team,'utf8');
if(!teamText.includes('<head>')||!teamText.includes('name="sdel-release" content="production-v3"'))throw Error('Wrong rollback team page');
// The exact historical 3.0 bundle has no durable payout reservation. Keep
// that bundle unchanged but refuse its payout RPC BEFORE network, even when
// the browser has no active service worker. All other business RPCs, reading
// history and payment confirmation are unchanged. A compatible V3 rebuild can
// instead carry the same payment protocol; this archival rollback is stricter.
const payoutOrigin='https://qewjvqdjuqjwrxiemjie.supabase.co',payoutPath='/rest/v1/rpc/v3_register_payment';
const payoutMessage='В режиме отката запись новой выплаты отключена. Проверь историю и открой защищённую версию для сверки и отправки.';
const payoutMatch=`const isPayout=(url,method)=>method.toUpperCase()==='POST'&&url.origin===${JSON.stringify(payoutOrigin)}&&url.pathname.replace(/\\/+$/,'')===${JSON.stringify(payoutPath)};
const blockedPayout=()=>new Response(JSON.stringify({code:'P0001',message:${JSON.stringify(payoutMessage)}}),{status:409,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});`;
const payoutGuard=`<script>(()=>{${payoutMatch}
const execute=globalThis.fetch.bind(globalThis);
globalThis.fetch=(input,init)=>{let url,method;try{url=new URL(typeof input==='string'||input instanceof URL?input:input.url,location.href);method=init?.method??input?.method??'GET';}catch{return execute(input,init);}
return isPayout(url,method)?Promise.resolve(blockedPayout()):execute(input,init);};
// Normal old-client form must stop even before its old code allocates an
// ephemeral sessionStorage key. The transport guard is the second layer.
document.addEventListener('submit',e=>{if(!e.target?.closest?.('.v3-payment-form'))return;
e.preventDefault();e.stopImmediatePropagation();const notice=document.querySelector('#dashboard-panel .crew-notice');if(notice)notice.textContent=${JSON.stringify(payoutMessage)};},true);
document.addEventListener('DOMContentLoaded',()=>{const p=document.createElement('p');p.setAttribute('role','status');p.dataset.testid='rollback-payment-guard';p.textContent=${JSON.stringify(payoutMessage)}+' ';const a=document.createElement('a');a.href='./recovery-v31/team.html?open=lead';a.textContent='Сверить выплаты в защищённой версии';p.append(a);document.body.prepend(p);},{once:true});
})();</script>`;
const guardedTeam=teamText.replace('<head>','<head>'+payoutGuard);
// Inform users with encrypted drafts in this browser that 3.0 doesn't display them.
await writeFile(team,guardedTeam.replace('</body>', '<script>(()=>{if(location.hash||[...new URLSearchParams(location.search).keys()].some(k=>k!=="open"&&k!=="utm_source"))return;try{if(!Object.keys(localStorage).some(k=>k.startsWith("[\\"sdelshchik-production-v2:")&&k.endsWith(":encrypted-drafts")))return;const p=document.createElement("p");p.textContent="Защищённые черновики 3.1 не видны в версии 3.0. Не создавайте повторно уже сохранённые работы. ";const a=document.createElement("a");a.href="./recovery-v31/team.html?open=records";a.textContent="Открыть защищённые черновики";p.append(a);document.body.prepend(p);}catch{}})();</script></body>'));
// Never remove browser records or auth. Retire only /preview/'s specific static caches.
// Keep a tiny network-only navigation guard until the next release replaces it.
// unregister() would leave the browser HTTP cache free to serve pre-rollback
// HTML (even after CacheStorage was cleared), skipping the recovery gate.
// No forced reload of existing tabs; don't interrupt in-flight drafts.
await writeFile(resolve(out,'sw.js'),`const scope=new URL(self.registration.scope);
const enabled=scope.pathname==='/preview/';
self.addEventListener('install',e=>{if(enabled)e.waitUntil(self.skipWaiting())});
self.addEventListener('activate',e=>{if(enabled)e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('sdel-pwa:'+scope.href+':'))await caches.delete(k);await self.clients.claim()})())});
const routes=new Set(['','index.html','team.html','feedback.html','former.html','recovery-v31/','recovery-v31/index.html','recovery-v31/team.html','recovery-v31/feedback.html','recovery-v31/former.html'].map(path=>new URL(path,scope).pathname));
${payoutMatch}
self.addEventListener('fetch',e=>{
 if(!enabled)return;
 const url=new URL(e.request.url);
 if(isPayout(url,e.request.method)){
  // A controlled stale 3.0 tab (or still-open /preview/ 3.1 tab) must not
  // create payouts during rollback. Only the expressly designated recovery
  // team page may use the tested compatible protocol. Unknown client: deny.
  e.respondWith((async()=>{const c=e.clientId?await self.clients.get(e.clientId):null;const page=c?new URL(c.url):null;
   return page?.origin===scope.origin&&page.pathname===new URL('recovery-v31/team.html',scope).pathname
    ?fetch(e.request):blockedPayout();})());
  return;
 }
 if(e.request.method!=='GET'||e.request.mode!=='navigate')return;
 if(url.origin!==scope.origin||!routes.has(url.pathname))return;
 // The exact requested navigation is forwarded, preserving auth callbacks.
 // Never use old cached HTML or an offline shell during rollback. Never store responses.
 e.respondWith(fetch(e.request,{cache:'no-store'}));
});
`);
console.log('Rollback prepared separately. Verify old site and same-origin protected recovery before publishing; do not deploy recovery code if rollback was due to a vulnerability in it.');
