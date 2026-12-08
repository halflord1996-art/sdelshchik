import test from 'node:test';
import assert from 'node:assert/strict';
import {alreadyMemberText,crewView,membershipLabel} from '../web/crew-view.js';
const lead={role:'lead',crews:{id:'a',name:'Первая'}},master={role:'master',crews:{id:'b',name:'Вторая'}};
const actor={id:'signed-in',is_anonymous:false};
test('invite controls only list crews where account is the lead',()=>{
 const mixed=crewView('lead',actor,[lead,master]);
 assert.deepEqual(mixed.leads,[lead]);assert.equal(mixed.invite,true);assert.equal(mixed.join,false);
 assert.equal(crewView('lead',actor,[master]).invite,false);
 assert.equal(crewView('join',actor,[lead]).invite,false);
 assert.equal(crewView('join',actor,[lead]).joinAsLeader,true);
 assert.equal(crewView('join',{is_anonymous:true},[master]).invite,false);
 assert.equal(crewView('join',null,[]).join,true);
});
test('own code explains which role stayed active',()=>{
 assert.equal(membershipLabel([lead,master]),'Первая · руководитель, Вторая · мастер');
 assert.match(alreadyMemberText([lead,master],'a'),/роль: руководитель.*Код не использован/);
 assert.doesNotMatch(alreadyMemberText([lead,master],'b'),/руководитель/);
});
