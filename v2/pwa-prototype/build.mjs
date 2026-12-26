import { readFile, writeFile, readdir, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const source = fileURLToPath(new URL('./', import.meta.url));
const out = resolve(process.argv[2] || 'web/dist');
const html = await readFile(resolve(out, 'index.html'), 'utf8');
if (!html.includes('name="sdel-release" content="test-v31"')) throw Error('Only the test-v31 build may be prepared for installation');
const sprite = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#244e39"/><path fill="none" stroke="#fff" stroke-width="42" stroke-linecap="round" stroke-linejoin="round" d="m126 263 85 86 175-175"/></svg>`;
const manifest = {
  id:'/test-v31/',name:'Сдельщик',short_name:'Сдельщик',lang:'ru',
  start_url:'/test-v31/',scope:'/test-v31/',display:'standalone',
  background_color:'#e7ede6',theme_color:'#244e39',
  icons:[{src:'icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'},
    {src:'icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},
    {src:'icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'}]
};
await writeFile(resolve(out,'icon.svg'),sprite);
for (const file of ['install.js','install.css','offline-company.html','icon-192.png','icon-512.png','icon-180.png']) await copyFile(resolve(source,file),resolve(out,file));
await writeFile(resolve(out,'manifest.webmanifest'),JSON.stringify(manifest,null,2)+'\n');
for (const page of ['index.html','team.html']) { const sourceHtml=await readFile(resolve(out,page),'utf8'); await writeFile(resolve(out,page),sourceHtml.replace('</title>', '</title><link rel="manifest" href="./manifest.webmanifest"><meta name="theme-color" content="#244e39"><link rel="apple-touch-icon" href="./icon-180.png"><link rel="stylesheet" href="./install.css"><script defer src="./install.js"></script>')); }
// Gate the journal before any of its data functions run; only this test shell uses the vault.
const vaultJs=(await readdir(resolve(out,'assets'))).filter(x=>/^personalVault-.*\.js$/.test(x));
const vaultCss=(await readdir(resolve(out,'assets'))).filter(x=>/^personalVault-.*\.css$/.test(x));
if(vaultJs.length!==1||vaultCss.length!==1)throw Error('Missing isolated personal vault assets');
const journalHtml=await readFile(resolve(out,'index.html'),'utf8');
if(!journalHtml.includes('</main><script>')||!journalHtml.includes('<main>'))throw Error('Missing personal journal gate anchor');
await writeFile(resolve(out,'index.html'),journalHtml
 .replace('<main>','<main hidden>')
 .replace('</main><script>','</main><script id="sdel-personal-vault-boot" type="text/plain">')
 .replace('</title>',`</title><link rel="stylesheet" href="./assets/${vaultCss[0]}"><script type="module" src="./assets/${vaultJs[0]}"></script>`));
const assets = ['index.html','team.html','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','icon-180.png','install.js','install.css','offline-company.html',
  ...(await readdir(resolve(out,'assets'))).filter(x=>/^[a-zA-Z0-9_.-]+\.(js|css)$/.test(x)).map(x=>'assets/'+x)].sort();
const worker = await readFile(resolve(source,'worker.js'),'utf8');
const digest = createHash('sha256').update(worker);
for(const asset of assets) digest.update(asset).update(await readFile(resolve(out,asset)));
const version = digest.digest('hex').slice(0,20);
await writeFile(resolve(out,'sw.js'),worker.replace('__ASSETS__',JSON.stringify(assets)).replace('__VERSION__',version));
console.log('Isolated PWA shell:', version, assets.length, 'static files');
