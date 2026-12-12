import test from 'node:test';
import assert from 'node:assert/strict';
import {BUCKET,createFeedbackSender,redactMetadata,validateFeedback} from '../web/feedback-core.js';

test('category, message size and screenshot consent are enforced',()=>{
 assert.equal(validateFeedback('bug','  broken  ',false,false),'broken');
 assert.throws(()=>validateFeedback('other','note',false,false),/тему/);
 assert.throws(()=>validateFeedback('bug',' ',false,false),/сообщение/);
 assert.throws(()=>validateFeedback('bug','x'.repeat(2001),false,false),/сообщение/);
 assert.throws(()=>validateFeedback('bug','note',true,false),/скриншот/);
});
test('attachment is reconstructed from pixels, not original bytes or metadata',async()=>{
 const pixels={width:4000,height:2000,close(){calls.push('closed');}};
 const blob={size:17,type:'image/jpeg'};
 const calls=[];
 const canvas={getContext:()=>({fillRect(){},drawImage(bitmap,x,y,w,h){calls.push([bitmap,w,h]);}}),toBlob(cb,type){assert.equal(type,'image/jpeg');cb(blob);}};
 const original={name:'sensitive-filename.png',type:'image/png',size:50};
 assert.equal(await redactMetadata(original,{decode:async f=>{assert.equal(f,original);return pixels;},makeCanvas:()=>canvas}),blob);
 assert.deepEqual(calls,[[pixels,2048,1024],'closed']);
 await assert.rejects(redactMetadata({...original,type:'image/svg+xml'}),/прикрепи/i);
 await assert.rejects(redactMetadata({...original,size:6*1024*1024}),/прикрепи/i);
});
function mock({failFirst=false}={}){
 const calls=[];let n=0;
 const client={storage:{from(bucket){assert.equal(bucket,BUCKET);return {upload(...args){calls.push(['upload',...args]);return {error:null};}};}},async rpc(name,payload){
  calls.push([name,payload]);n++;
  return failFirst&&n===1?{error:{},status:500}:{data:'receipt',error:null};
 }};
 const send=createFeedbackSender(client,{encode:async()=>new Blob(['compressed'],{type:'image/jpeg'}),uuid:()=> 'e5c72f14-ab32-4e8f-aad4-01a9c49fb65e'});
 return {send,calls};
}
const base={userId:'owner',category:'improvement',message:' Useful things ',appVersion:'2.0',records:['must-not-send'],earnings:40000};
test('text-only receipt sends exactly the selected feedback fields',async()=>{
 const {send,calls}=mock();
 assert.equal(await send(base),'receipt');
 assert.deepEqual(calls,[['submit_app_feedback',{p_category:'improvement',p_message:'Useful things',p_app_version:'2.0',p_screenshot_path:null}]]);
});
test('private screenshot uses a generated name and retries the same upload path',async()=>{
 const {send,calls}=mock({failFirst:true});
 const file={name:'private-project.png'};
 await assert.rejects(send({...base,file,imageConsent:false}),/скриншот/);
 assert.deepEqual(calls,[]);
 const attachment={...base,file,imageConsent:true};
 await assert.rejects(send(attachment),/не подтвердил/);
 assert.equal(await send(attachment),'receipt');
 assert.deepEqual(calls.map(x=>x[0]),['upload','submit_app_feedback','submit_app_feedback']);
 assert.equal(calls[0][1],'owner/e5c72f14-ab32-4e8f-aad4-01a9c49fb65e.jpg');
 assert.deepEqual(calls[0][3],{upsert:false,contentType:'image/jpeg'});
 assert.deepEqual(calls[1][1],calls[2][1]);
});
test('an uncertain text-only receipt cannot immediately duplicate the same report',async()=>{
 const {send,calls}=mock({failFirst:true});
 await assert.rejects(send(base),/не подтвердил/);
 await assert.rejects(send(base),/Не отправляй/);
 assert.equal(calls.length,1);
});
