// Recovery links are one-time bearer capabilities, never put them in storage or logs.
// The email template points at the existing root callback, with the token in a fragment.
export function recoveryCallback(href){
 const u=new URL(href),q=u.searchParams,h=new URLSearchParams(u.hash.slice(1));
 const marked=q.has('token_hash')||h.has('token_hash')||q.get('type')==='recovery'||h.get('type')==='recovery';
 const tokens=[...q.getAll('token_hash'),...h.getAll('token_hash')];
 if(!marked)return null;
 if(tokens.length!==1||!/^[-_a-zA-Z0-9]{16,512}$/.test(tokens[0])||[...q.getAll('type'),...h.getAll('type')].some(t=>t!=='recovery')||(q.get('type')!=='recovery'&&h.get('type')!=='recovery')||q.has('code')||q.has('error')||h.has('error')||q.has('error_code')||h.has('error_code'))return {token:null};
 return {token:tokens[0]};
}
export function scrubAuthCallback(href){
 const u=new URL(href);
 for(const name of ['token_hash','type','error','error_code','error_description','code','flow_id','access_token','refresh_token','expires_at','expires_in','token_type'])u.searchParams.delete(name);
 u.searchParams.set('open','lead');u.hash='';
 return u.pathname+'?'+u.searchParams.toString();
}
export function recoveryMessage(e){
 if(e?.code==='over_email_send_rate_limit'||e?.code==='over_request_rate_limit'||e?.status===429)return 'Слишком много запросов. Подожди и повтори позже. Если понадобится, запроси новое письмо.';
 if(e?.code==='otp_expired'||e?.code==='flow_state_expired'||e?.status===401||e?.status===403||e?.status===400)return 'Ссылка недействительна, уже использована или просрочена. Запроси новое письмо для сброса пароля.';
 return 'Не удалось проверить ссылку. Проверь интернет и попробуй ещё раз. Если ссылка уже использована, запроси новое письмо.';
}
// Only a non-secret UI marker for a positively verified recovery session is persisted.
export function recoverySessionId(session){
 try {
  if(!session?.user?.id||session.user.is_anonymous)return null;
  const payload=JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
  return typeof payload.session_id==='string'&&payload.session_id?session.user.id+':'+payload.session_id:null;
 } catch {return null;}
}
