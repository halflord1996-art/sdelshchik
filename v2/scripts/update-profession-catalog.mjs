// Keep the legacy inline journal and its direct HTML harness usable without a bundler.
// Run node scripts/update-profession-catalog.mjs after changing the shared catalog.
import {readFileSync,writeFileSync} from 'node:fs';
import {newPersonalRates,personalTemplates,regionalStarterExamples,professionCatalog} from '../web/profession-catalog.js';
const file=new URL('../web/index.html',import.meta.url), src=readFileSync(file,'utf8');
const replacements=[['door rates','const initial='+JSON.stringify(newPersonalRates('doors'))+';'],['personal templates','templates='+JSON.stringify(personalTemplates())+';'],['regional starters','const starterExamples='+JSON.stringify(regionalStarterExamples.map(x=>({...x,title:professionCatalog[x.profession].title})))+';']];
let next=src;
for(const [marker,body] of replacements){
 const start=`/* BEGIN GENERATED: ${marker} */`, end=`/* END GENERATED: ${marker} */`;
 const begin=next.indexOf(start), finish=next.indexOf(end);
 if(begin<0||finish<begin||next.lastIndexOf(start)!==begin||next.lastIndexOf(end)!==finish)throw Error('Missing/duplicate generated marker: '+marker);
 next=next.slice(0,begin+start.length)+body+next.slice(finish);
}
if(process.argv.includes('--check')){
 if(next!==src)throw Error('Profession catalog drift: run node scripts/update-profession-catalog.mjs');
}else if(next!==src){writeFileSync(file,next);}
