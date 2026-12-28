// Offline assembly only. No network, no deployment. Use verified 3.0 and 3.1 production artifacts.
// Preserve 3.1 recovery pages under same origin to resume protected journals without exporting plaintext.
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const [oldArg,newArg,outArg]=process.argv.slice(2);
if(!oldArg||!newArg||!outArg)throw Error('Usage: node ops/prepare-v31-rollback.mjs VERIFIED_3_0_DIST VERIFIED_3_1_DIST NEW_DIRECTORY');
const [oldDist,newDist,out]=[oldArg,newArg,outArg].map(x=>resolve(x));
if(out===oldDist||out===newDist||out.startsWith(oldDist+'/')||out.startsWith(newDist+'/'))throw Error('Output must be a separate directory');
for(const [dir,marker] of [[oldDist,'production-v3'],[newDist,'production-v31']]){
 const text=await readFile(resolve(dir,'index.html'),'utf8');if(!text.includes('name="sdel-release" content="'+marker+'"'))throw Error('Wrong build: '+marker);
}
await mkdir(out);await cp(oldDist,out,{recursive:true});
const recovery=resolve(out,'recovery-v31');await cp(newDist,recovery,{recursive:true});
const root=resolve(out,'index.html'),personal=await readFile(root,'utf8');
// This applies only to routine personal entries, never auth/recovery/deep links.
// Do not show an empty old journal or permit writing over a previously migrated journal.
await writeFile(root,personal.replace('</title>', '</title><script>(()=>{if(location.hash||[...new URLSearchParams(location.search).keys()].some(k=>k!=="utm_source"))return;try{if(Object.keys(localStorage).some(k=>k.startsWith("sdelshchik-production-v31:vault:")))location.replace("./recovery-v31/index.html");}catch{}})();</script>'));
const team=resolve(out,'team.html'),teamText=await readFile(team,'utf8');
// Inform users with encrypted drafts in this browser that 3.0 doesn't display them.
await writeFile(team,teamText.replace('</body>', '<script>(()=>{if(location.hash||[...new URLSearchParams(location.search).keys()].some(k=>k!=="open"&&k!=="utm_source"))return;try{if(!Object.keys(localStorage).some(k=>k.startsWith("[\\"sdelshchik-production-v2:")&&k.endsWith(":encrypted-drafts")))return;const p=document.createElement("p");p.textContent="Защищённые черновики 3.1 не видны в версии 3.0. Не создавайте повторно уже сохранённые работы. ";const a=document.createElement("a");a.href="./recovery-v31/team.html?open=records";a.textContent="Открыть защищённые черновики";p.append(a);document.body.prepend(p);}catch{}})();</script></body>'));
// Never remove browser records or auth. Retire only /preview/'s specific static caches. No forced reload.
await writeFile(resolve(out,'sw.js'),`const scope=new URL(self.registration.scope);
const enabled=scope.pathname==='/preview/';
self.addEventListener('install',e=>{if(enabled)e.waitUntil(self.skipWaiting())});
self.addEventListener('activate',e=>{if(enabled)e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('sdel-pwa:'+scope.href+':'))await caches.delete(k);await self.clients.claim();await self.registration.unregister()})())});
`);
console.log('Rollback prepared separately. Verify old site and same-origin protected recovery before publishing; do not deploy recovery code if rollback was due to a vulnerability in it.');
