// Offline SQL generation: this program never opens a DB connection.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {metadataSQL,preflightSQL,snapshotSQL} from './snapshot-core.mjs';
const [mode,source,schemaSha,keyFile,fingerprint]=process.argv.slice(2);
try {
 if(mode==='metadata')console.log(metadataSQL());
 else if(mode==='preflight')console.log(preflightSQL({source,expectedSchemaSha256:schemaSha}));
 else if(mode==='snapshot'){
  if(!process.env.SDEL_OPENPGP_MODULE||!keyFile||!fingerprint||!/^[a-fA-F0-9]{40}$/.test(fingerprint))throw Error('missing verified owner public key');
  const pgp=await import(pathToFileURL(resolve(process.env.SDEL_OPENPGP_MODULE)));
  const bytes=readFileSync(keyFile);
  if(bytes.length<192||bytes.length>12288)throw Error('public key length invalid');
  const keys=await pgp.readKeys({binaryKeys:new Uint8Array(bytes)});
  if(keys.length!==1||keys[0].isPrivate()||keys[0].getFingerprint().toLowerCase()!==fingerprint.toLowerCase())throw Error('key custody mismatch');
  const info=keys[0].getAlgorithmInfo();if(info.bits<3072||!info.algorithm.includes('rsa'))throw Error('expected owner RSA3072+ v4 key');
  await keys[0].getEncryptionKey(); // no expired or non-encryption key
  console.log(snapshotSQL({source,expectedSchemaSha256:schemaSha,publicKeyBase64:bytes.toString('base64')}));
 }else throw Error('unknown command');
}catch{console.error('Backup SQL generation refused; check exact public fingerprint, configuration and dependencies. No data retrieved.');process.exitCode=1;}
