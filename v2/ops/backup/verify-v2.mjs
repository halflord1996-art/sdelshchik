// Owner-side cold readability check. Never emits decrypted rows or passwords.
// Put next to snapshot-core.mjs and the verified OpenPGP.js module from key kit.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateDocument} from './snapshot-core.mjs';
const [key,archive,expectedCipherHash,expectedFingerprint,source,schemaSha256]=process.argv.slice(2);
const hidden=async()=>new Promise((ok,no)=>{
 const i=process.stdin;if(!i.isTTY){no(Error('interactive terminal required'));return}
 process.stdout.write('Пароль закрытого ключа (не отображается): ');i.setRawMode(true);i.resume();i.setEncoding('utf8');let s='';
 const clean=()=>{i.off('data',data);i.setRawMode(false);i.pause();process.stdout.write('\n')};
 const data=(c)=>{for(const x of c){if(x==='\u0003'){clean();no(Error('cancelled'));return}if(x==='\r'||x==='\n'){clean();ok(s);return}if(x==='\u007f'||x==='\b')s=Array.from(s).slice(0,-1).join('');else if(x>=' ')s+=x;}};i.on('data',data);
});
try{
 if(!process.env.SDEL_OPENPGP_MODULE||!key||!archive||!/^[a-f0-9]{64}$/i.test(expectedCipherHash||'')||!/^[a-f0-9]{40}$/i.test(expectedFingerprint||''))throw Error('missing arguments');
 const pgp=await import(pathToFileURL(resolve(process.env.SDEL_OPENPGP_MODULE)));
 const bytes=readFileSync(archive);
 if(createHash('sha256').update(bytes).digest('hex')!==expectedCipherHash.toLowerCase())throw Error('wrong checksum');
 let pk=await pgp.readPrivateKey({binaryKey:readFileSync(key)});
 if(pk.isDecrypted()||pk.getFingerprint().toLowerCase()!==expectedFingerprint.toLowerCase())throw Error('wrong owner key');
 pk=await pgp.decryptKey({privateKey:pk,passphrase:await hidden()});
 const {data}=await pgp.decrypt({message:await pgp.readMessage({binaryMessage:bytes}),decryptionKeys:pk,format:'utf8'});
 const doc=JSON.parse(data);const info=validateDocument(doc,{source,schemaSha256});
 console.log(JSON.stringify({readable:true,snapshot_utc:doc.snapshot_utc,checked_inventory:info.tables,accounts:info.accounts,identities:info.identities,full_restore:false}));
}catch{console.error('Проверка не пройдена. Не удаляйте предыдущие копии. Проверьте ключ, пароль и SHA-256.');process.exitCode=1;}
