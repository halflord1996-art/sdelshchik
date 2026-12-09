import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];

// Exercise the same local transaction and compatibility code as the page,
// without a browser dependency. Interactive scenarios live in browser QA.
function fixture(path = '/test-v2/', seed = {}) {
  const values = new Map(Object.entries(seed));
  const elements = new Map();
  const element = () => ({
    value: '', dataset: {}, focus() {}, hidden: false, textContent: '', innerHTML: '', classList: {toggle() {}},
    replaceChildren() {}, append() {}, addEventListener() {}, scrollIntoView() {},
    querySelectorAll: () => [], setAttribute() {},
  });
  const doc = {
    getElementById(id) {if (!elements.has(id)) elements.set(id, element());return elements.get(id)},
    createElement: element,
    querySelector: element,
    querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    document: doc, location: {pathname:path},
    window: {scrollTo() {}},
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem(key, value) {if (ctx.failSaving && key === localKey) throw new Error('test quota');values.set(key, value)},
    },
    alert() {}, confirm: () => true,
  });
  const localKey = path.includes('test-v2') ? 'sdelshchik-test-v2-personal' : 'sdelshchik-preview-v2';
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
