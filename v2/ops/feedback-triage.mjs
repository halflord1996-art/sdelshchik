/** Advisory triage only. Input: scoped feedback rows; output: counts and IDs, no raw text. */
const categories = new Set(['bug','improvement','profession','review']);
const priority = {critical:0,high:1,normal:2};
const rules = [
  ['privacy', 'critical', /(?:чуж(?:ие|ой|ая|ого|ую)\s+(?:запис|заработ|данн|расцен)|утечк|видны\s+(?:все\s+)?(?:чужие|личные)|data leak|other user.s data)/iu],
  ['data-loss', 'critical', /(?:пропал\p{L}*|удалил\p{L}*|потерял\p{L}*)\s+(?:все?\s+)?(?:запис|истори|работ|данн)|data loss|lost (?:all )?records/iu],
  ['auth', 'high', /(?:не (?:могу войти|входит|приходит письмо)|не работает вход|неверн\p{L}* код|регистраци\p{L}*|sign[ -]?in|login)/iu],
  ['save', 'high', /(?:ошибк\p{L}* сохран|не сохраня|дублиру|не синхрониз|cannot save|duplicate|sync fail)/iu],
  ['outage', 'high', /(?:не (?:открыва|загружа)|белый экран|ошибка\s+50[0234]|blank screen|http 50[0234])/iu],
  ['amount', 'high', /(?:неправил\p{L}* (?:сумм|расч|заработ)|неверн\p{L}* (?:сумм|расч)|wrong total)/iu],
  ['layout', 'normal', /(?:кнопк|интерфейс|экран|вёрстк|layout|button)/iu],
];
const normal = value => String(value??'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/https?:\/\/[^\s]+/gu,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const tokens = s => new Set(s.split(' ').filter(x=>x.length>2));
function similarity(a,b){
  const aa=tokens(a),bb=tokens(b),common=[...aa].filter(x=>bb.has(x)).length;
  return common>=3?common/new Set([...aa,...bb]).size:0;
}
function classify(r){
  const txt=String(r.message??'');
  const match=rules.find(([name,p,pattern])=>(r.category==='bug'||name==='privacy'||name==='data-loss')&&pattern.test(txt));
  return match?{kind:match[0],priority:match[1]}:{kind:r.category==='bug'?'other-bug':r.category,priority:'normal'};
}
export function triageFeedback(rows,{alreadyAlerted=[]}={}){
  const seen=new Set(),alerted=new Set(alreadyAlerted),groups=[];
  const counts={bug:0,improvement:0,profession:0,review:0};
  for(const row of rows){
    if(!row?.id||seen.has(row.id)||!categories.has(row.category))continue;
    seen.add(row.id);
    counts[row.category]++;
    const {kind,priority:p}=classify(row);
    const signature=normal(row.message),version=String(row.app_version??'');
    const group=groups.find(g=>g.kind===kind&&g.category===row.category&&
      (g.signature===signature||similarity(g.signature,signature)>=0.65));
    if(group){
      group.ids.push(row.id); group.versions.add(version);
      if(priority[p]<priority[group.priority])group.priority=p;
    }else{
      groups.push({signature,kind,category:row.category,priority:p,ids:[row.id],versions:new Set([version])});
    }
  }
  groups.sort((a,b)=>priority[a.priority]-priority[b.priority]||b.ids.length-a.ids.length);
  return {
    total:seen.size,counts,
    groups:groups.map(({signature,versions,...g})=>({...g,versions:[...versions],count:g.ids.length})),
    critical:groups.filter(g=>g.priority==='critical'&&!g.ids.some(id=>alerted.has(id)))
      .map(g=>({kind:g.kind,reportIds:g.ids,count:g.ids.length})),
  };
}
