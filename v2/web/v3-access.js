// Invite/recovery values only ever travel in the URL fragment, not query args.
export function parseAccessToken(value,mode){
 const source=String(value??'').trim();
 const direct=/^[a-f0-9]{64}$/i.test(source)?source:null;
 if(direct)return direct.toLowerCase();
 if(!['invite','recover'].includes(mode))return null;
 try{
  const url=new URL(source);
  if(url.protocol!=='https:'&&url.origin!=='http://127.0.0.1:4173')return null;
  const token=new URLSearchParams(url.hash.slice(1)).get(mode);
  return /^[a-f0-9]{64}$/i.test(token??'')?token.toLowerCase():null;
 }catch{return null;}
}
export function fragmentInvite(hash){
 const token=new URLSearchParams(String(hash).replace(/^#/,'' )).get('invite');
 return /^[a-f0-9]{64}$/i.test(token??'')?token.toLowerCase():null;
}

export function fragmentRecovery(hash){
 const token=new URLSearchParams(String(hash).replace(/^#/,'' )).get('recover');
 return /^[a-f0-9]{64}$/i.test(token??'')?token.toLowerCase():null;
}
