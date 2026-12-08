import test from 'node:test';
import assert from 'node:assert/strict';
import {directions} from '../web/directions.js';
import {entryPriceKey,lookupRate,parseRate,rateKey,priceText} from '../web/ledger.js';
test('four ordinary doors use the legacy price unless the master changes it',()=>{
 const kind='Установка дверей',key=rateKey('doors',kind);
 assert.equal(lookupRate({},'doors',kind),80000);
 const edited=parseRate('850');
 assert.equal(edited,85000);
 assert.equal(lookupRate({[key]:edited},'doors',kind)*4,340000);
 assert.equal(lookupRate({[key]:0},'doors',kind),0);
 assert.equal(lookupRate({},'electric','Установка розеток'),null);
});
test('unknown, decimal and invalid prices are distinct',()=>{
 assert.equal(parseRate(''),null);
 assert.equal(parseRate('800,50'),80050);
 assert.ok(Number.isNaN(parseRate('-2')));
 assert.ok(Number.isNaN(parseRate('12.123')));
 assert.match(priceText(340000),/3\s*400/);
});
test('private keys fit existing constraints and entry snapshots are separate',()=>{
 const keys=Object.entries(directions).flatMap(([id,d])=>d.kinds.map(k=>rateKey(id,k)));
 assert.equal(new Set(keys).size,keys.length);
 assert.ok(keys.every(k=>k.length<=120));
 assert.notEqual(entryPriceKey('x'),rateKey('doors','x'));
});
