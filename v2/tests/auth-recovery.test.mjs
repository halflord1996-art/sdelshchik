import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryCallback,scrubAuthCallback,recoveryMessage,recoverySessionId} from '../web/auth-recovery.js';
const base='https://sdelshchik.ru/test-v3/team.html',token='pkce_'+'ab'.repeat(32);
test('only exact recovery link can initiate token exchange',()=>{
 assert.deepEqual(recoveryCallback(base+'?open=lead#type=recovery&token_hash='+token),{token});
 assert.deepEqual(recoveryCallback(base+'?type=recovery&token_hash='+token),{token});
 assert.deepEqual(recoveryCallback(base+'#type=signup&token_hash='+token),{token:null});
 assert.deepEqual(recoveryCallback(base+'#type=recovery&token_hash=oops'),{token:null});
 assert.deepEqual(recoveryCallback(base+'?code=x&type=recovery#token_hash='+token),{token:null});
 assert.deepEqual(recoveryCallback(base+'?token_hash='+token+'#type=recovery&token_hash='+token),{token:null});
 assert.equal(recoveryCallback(base+'#recover='+'ab'.repeat(32)),null);
 assert.equal(recoveryCallback(base+'?open=lead&code=pkce-test'),null);
});
test('callback cleanup removes secrets, codes and errors before analytics or auth',()=>{
 assert.equal(scrubAuthCallback(base+'?code=secret&flow_id=abc&error_description=secret#token_hash='+token),' /test-v3/team.html?open=lead'.trim());
});
test('verification/status errors are Russian without backend details',()=>{
 assert.match(recoveryMessage({status:429}),/Слишком много/);
 assert.match(recoveryMessage({status:403}),/просрочена/);
 assert.match(recoveryMessage({status:0}),/интернет/);
});
test('recovery marker identifies exact non-anonymous server session, never stores tokens',()=>{
 const jwt='header.'+Buffer.from(JSON.stringify({session_id:'session-uuid'})).toString('base64url')+'.signature';
 assert.equal(recoverySessionId({access_token:jwt,user:{id:'leader'}}),'leader:session-uuid');
 assert.equal(recoverySessionId({access_token:jwt,user:{id:'leader',is_anonymous:true}}),null);
 assert.equal(recoverySessionId({access_token:'bad',user:{id:'leader'}}),null);
});
