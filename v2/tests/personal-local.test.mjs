import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];

// Exercise the same local transaction and compatibility code as the page,
// without a browser dependency. Interactive scenarios live in browser QA.
function fixture(path = '/test-v2/', seed = {}, failBackup = false) {
  const values = new Map(Object.entries(seed));
  const elements = new Map();
  const element = () => ({
    value: '', dataset: {}, focus() {}, hidden: false, textContent: '', innerHTML: '', classList: {toggle() {}},
    replaceChildren() {}, append() {}, cloneNode() {return element()}, addEventListener() {}, scrollIntoView() {},
    querySelectorAll: () => [], setAttribute() {},
  });
  const doc = {
    getElementById(id) {if (!elements.has(id)) elements.set(id, element());return elements.get(id)},
    createElement: element,
    querySelector: element,
    querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    document: doc, location: {pathname:path}, structuredClone,
    window: {scrollTo() {}},
    localStorage: {
      getItem: key => values.get(key) ?? null,
      get length() {return values.size},
      key: i => [...values.keys()][i] ?? null,
      setItem(key, value) {if ((ctx.failSaving && key === localKey)||(failBackup && key.endsWith('-release-v2-backup-v1'))) throw new Error('test quota');values.set(key, value)},
    },
    alert() {}, confirm: () => true,
  });
  const localKey = path.includes('test-v3') ? 'sdelshchik-test-v3-personal' : path.includes('test-v2') ? 'sdelshchik-test-v2-personal' : 'sdelshchik-preview-v2';
  vm.runInContext(script, ctx);
  return {values,key:localKey,ctx,run: input => vm.runInContext(input, ctx),saved:() => JSON.parse(values.get(localKey))};
}
const row = {n:'Дверь',p:800,q:4,c:1,u:'шт.'};

test('personal share is independent from physical quantity, and unknown rate is excluded',() => {
  const f=fixture();
  for(const [workers,expected] of [[1,3200],[2,1600],[3,3200/3],[4,800]]){
    assert.equal(f.run(`sum([${JSON.stringify({...row,c:workers})}])`),expected);
  }
  assert.equal(f.run(`sum([${JSON.stringify(row)},${JSON.stringify({...row,p:null,q:6})}])`),3200);
});

test('one local batch save, editing an unknown price keeps the ID and audit revision',()=>{
  const f=fixture();
  f.run(`openJob('Монтаж дверей');$('firstName').value='Влад';openJob('Монтаж дверей');
    rows=[${JSON.stringify(row)},${JSON.stringify({...row,n:'Другая работа',p:null})}];
    $('site').value='Клевер';$('comment').value='Этаж 2';save();`);
  let [saved]=f.saved().records;
  assert.equal(saved.rows.length,2);
  assert.equal(saved.site,'Клевер');
  assert.equal(saved.comment,'Этаж 2');
  const id=saved.id;
  f.run(`edit(${id});rows[1].p=400;save();save();`);
  [saved]=f.saved().records;
  assert.equal(f.saved().records.length,1);
  assert.equal(saved.id,id);
  assert.equal(saved.rows[1].p,400);
  assert.equal(saved.revisions[0].rows[1].p,null);
});

test('storage failure keeps the draft and cannot leak an unsaved record into home or history',()=>{
  const f=fixture();
  f.run(`$('firstName').value='Влад';openJob('Монтаж дверей');rows=[${JSON.stringify(row)}];`);
  f.ctx.failSaving=true;
  f.run('save()');
  assert.equal(f.run('rows.length'),1);
  assert.equal(f.run('data.records.length'),0);
  assert.equal(f.saved().records.length,0);
  f.ctx.failSaving=false;
  f.run('save()');
  assert.equal(f.saved().records.length,1);
});

test('testing path does not read or overwrite legacy journal, while the old key is still supported',()=>{
  const key='sdelshchik-preview-v2';
  const original=JSON.stringify({rates:[['Дверь',800,'двер']],records:[{date:'2026-12-01',id:10,rows:[row],speech:'Старый комментарий'}],payments:[]});
  const f=fixture('/test-v2/',{[key]:original});
  assert.equal(f.run('data.records.length'),0);
  f.run(`$('firstName').value='Влад';openJob('Монтаж дверей');rows=[${JSON.stringify(row)}];save();`);
  assert.equal(f.values.get(key),original);
  const old=fixture('/',{[key]:original});
  old.run('edit(10)');
  assert.equal(old.run("$('comment').value"),'Старый комментарий');
  assert.equal(old.values.get(key+'-pre-v2'),original);
});

test('archive import keeps an existing entry and avoids duplicating a conflicting copy on re-import',()=>{
  const f=fixture();
  const result=f.run(`const here=[{id:7,date:'2026-12-01'}], there=[{id:7,date:'2026-12-02'}];
    const once=mergeArchiveRows(here,there);
    const twice=mergeArchiveRows(once.merged,there);
    JSON.stringify([once.added,once.conflicts,once.merged.length,once.merged[0].date,twice.added])`);
  assert.deepEqual(JSON.parse(result),[1,1,2,'2026-12-01',0]);
});

const previewKey='sdelshchik-preview-v2';
const backupKey=previewKey+'-release-v2-backup-v1';
const doorDraftKey=previewKey+'-draft-'+encodeURIComponent('Монтаж дверей');
const testKey='sdelshchik-test-v2-personal';
const legacySample={
  rates:[['Дверь','800','двер']],records:[
    {date:'2026-12-01',rows:[{...row,p:'800'}],speech:'Старый комментарий'},
    {date:'2026-12-02',id:'8',rows:[{...row,p:null}],site:'Клевер'},
    {date:'2026-12-03',id:8,rows:[{...row,c:2}],site:'Клевер'},
  ],
  payments:[{date:'2026-12-04',amount:500}],
};
test('/preview/ takes a raw snapshot without modifying original journal/drafts and conserves legacy totals',()=>{
  const journal=JSON.stringify(legacySample);
  const draft=JSON.stringify({job:'Монтаж дверей',date:'2026-12-05',rows:[{...row,p:'800'}],speech:'Старый черновик'});
  const other=previewKey+'-draft-'+encodeURIComponent('Электромонтаж');
  const f=fixture('/preview/index.html',{[previewKey]:journal,[doorDraftKey]:draft,[other]:'raw draft',[testKey]:'testing only'});
  assert.equal(f.run('storageBlocked'),false);
  assert.equal(f.values.get(previewKey),journal);
  assert.equal(f.values.get(doorDraftKey),draft);
  assert.equal(f.values.get(testKey),'testing only');
  assert.deepEqual(JSON.parse(f.values.get(backupKey)),{version:1,source:previewKey,journal,drafts:{[doorDraftKey]:draft,[other]:'raw draft'}});
  assert.equal(f.run('jobRates()[0][1]'),800);
  assert.equal(f.run('data.records.reduce((total,x)=>total+sum(x.rows),0)'),4800);
  assert.equal(f.run('data.payments[0].amount'),500);
  assert.equal(f.run('new Set(data.records.map(r=>r.id)).size'),3);
  assert.equal(f.run("$('comment').value"),'Старый черновик');
  assert.equal(f.run('rows[0].p'),800);
  f.run("$('comment').value='Новая запись';saveDraft();save();");
  assert.equal(f.saved().records.length,4);
  assert.equal(f.saved().records[0].speech,'Старый комментарий');
  assert.equal(f.saved().records.at(-1).speech,'Новая запись');
  assert.equal(f.saved().records.at(-1).comment,'Новая запись');
  assert.equal(JSON.parse(f.values.get(backupKey)).journal,journal);
});
test('draft edit of a unique string legacy identifier retains ownership of the original record',()=>{
  const journal=JSON.stringify({...legacySample,records:legacySample.records.slice(0,2)});
  const draft=JSON.stringify({job:'Монтаж дверей',editing:'8',date:'2026-12-02',site:'Клевер',rows:[{...row,p:'300'}],speech:'Исправление'});
  const f=fixture('/preview/',{[previewKey]:journal,[doorDraftKey]:draft});
  assert.equal(f.run('editing'),8);
  f.run('save()');
  assert.equal(f.saved().records.length,2);
  assert.equal(f.saved().records.at(-1).id,8);
  assert.equal(f.saved().records.at(-1).speech,'Исправление');
  assert.equal(f.saved().records.at(-1).rows[0].p,300);
});
test('unknown journal format, failed backup, and ambiguous edit draft cannot overwrite originals',()=>{
  const invalid=JSON.stringify({...legacySample,rates:[['Дверь','неизвестно','двер']]});
  const bad=fixture('/preview/',{[previewKey]:invalid});
  assert.equal(bad.run('storageBlocked'),true);
  assert.equal(JSON.parse(bad.values.get(backupKey)).journal,invalid);
  assert.equal(bad.values.get(previewKey),invalid);
  const journal=JSON.stringify(legacySample);
  const quota=fixture('/preview/',{[previewKey]:journal},true);
  assert.equal(quota.run('storageBlocked'),true);
  assert.equal(quota.run('migrationSnapshot.journal'),journal);
  assert.equal(quota.values.get(previewKey),journal);
  const draft=JSON.stringify({job:'Монтаж дверей',editing:'8',date:'2026-12-02',rows:[row]});
  const amb=fixture('/preview/',{[previewKey]:journal,[doorDraftKey]:draft});
  assert.equal(amb.run('protectedDrafts.has(activeJob)'),true);
  amb.run('saveDraft();save()');
  assert.equal(amb.values.get(doorDraftKey),draft);
  assert.equal(amb.values.get(previewKey),journal);
});
test('a concurrent preview journal update cannot be overwritten by a stale tab',()=>{
  const f=fixture('/preview/',{[previewKey]:JSON.stringify(legacySample)});
  const updated=JSON.stringify({...legacySample,payments:[{date:'2026-12-04',amount:501}]});
  f.values.set(previewKey,updated);
  f.run(`rows=[${JSON.stringify(row)}];save();`);
  assert.equal(f.values.get(previewKey),updated);
  assert.equal(f.run('data.records.length'),3);
  assert.equal(f.run('rows.length'),1);
});

test('empty custom direction preserves records and offers choosing a real catalog',()=>{
  const journal=JSON.stringify({rates:[['Дверь',800,'двер']],jobs:{'1':[]},activeJob:'1',records:[{id:1,date:'2026-12-01',job:'1',rows:[row]}],payments:[],catalogVersion:4});
  const f=fixture('/test-v3/',{'sdelshchik-test-v3-personal':journal});
  f.run('quickView()');
  assert.equal(f.run("$('emptyCatalog').hidden"),false);
  f.run("openJob('Монтаж дверей')");
  assert.equal(f.run("jobRates()[0][1]"),800);
  assert.equal(f.saved().records.length,1);
  assert.deepEqual(f.saved().jobs['1'],[]);
});
test('invalid draft is archived byte-for-byte before a new draft opens',()=>{
  const key='sdelshchik-test-v3-personal',job='Монтаж дверей',draftKey=key+'-draft-'+encodeURIComponent(job);
  const journal=JSON.stringify({rates:[['Дверь',800,'двер']],records:[],payments:[]});
  const bad='{"broken":true}';
  const f=fixture('/test-v3/',{[key]:journal,[draftKey]:bad});
  assert.equal(f.run('protectedDrafts.has(activeJob)'),true);
  assert.equal(f.run("$('draftRecovery').hidden"),false);
  f.run('startNewDraft()');
  assert.equal(f.run('protectedDrafts.has(activeJob)'),false);
  const archive=[...f.values.entries()].find(([k])=>k.includes('-protected-draft-archive-'));
  assert.equal(JSON.parse(archive[1]).raw,bad);
  f.run(`rows=[${JSON.stringify(row)}];save()`);
  assert.equal(f.saved().records.length,1);
  assert.equal(f.saved().records[0].rows[0].p,800);
});
test('a draft changed after opening is not overwritten by recovery',()=>{
  const key='sdelshchik-test-v3-personal',draftKey=key+'-draft-'+encodeURIComponent('Монтаж дверей');
  const f=fixture('/test-v3/',{[key]:JSON.stringify({rates:[['Дверь',800,'двер']],records:[],payments:[]}),[draftKey]:'broken'});
  f.values.set(draftKey,'changed after load');
  f.run('startNewDraft()');
  assert.equal(f.values.get(draftKey),'changed after load');
  assert.equal(f.run('protectedDrafts.has(activeJob)'),true);
});
test('staging numeric legacy draft is recovered, never an orphaned edit',()=>{
  const key='sdelshchik-test-v3-personal',draftKey=key+'-draft-'+encodeURIComponent('Монтаж дверей');
  const journal=JSON.stringify({rates:[['Дверь',800,'двер']],records:[],payments:[]});
  const draft={job:'Монтаж дверей',rows:[{...row,p:'800',q:'4',c:'1'}]};
  const f=fixture('/test-v3/',{[key]:journal,[draftKey]:JSON.stringify(draft)});
  assert.equal(f.run('rows[0].p'),800);
  const orphan=fixture('/test-v3/',{[key]:journal,[draftKey]:JSON.stringify({...draft,editing:'999'})});
  assert.equal(orphan.run('protectedDrafts.has(activeJob)'),true);
});
