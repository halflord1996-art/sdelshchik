import {defineConfig,loadEnv} from 'vite';
import {fileURLToPath} from 'node:url';
import {releaseConfig,captchaBuildEnv,PRODUCTION_SITE,TEST_V3_SITE,TEST_V31_SITE} from './release-config.js';

const page=name=>fileURLToPath(new URL(name,import.meta.url));
const root=page('.');
export default defineConfig(({mode})=>{
 const env={...loadEnv(mode,root,'VITE_'),...process.env};
 if(mode==='live' && !['production','production-v3','production-v31'].includes(env.VITE_SDELSHCHIK_PROFILE?.trim())){
  throw new Error('Production deployment requires VITE_SDELSHCHIK_PROFILE=production or production-v3 and a separate Supabase project.');
 }
 const profile=env.VITE_SDELSHCHIK_PROFILE?.trim()||'test';
 const deploy=['production','production-v3','production-v31'].includes(profile)
  ? {VITE_PRODUCTION_SUPABASE_URL:env.VITE_PRODUCTION_SUPABASE_URL,VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:env.VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY}
  : {VITE_SUPABASE_URL:env.VITE_SUPABASE_URL,VITE_SUPABASE_PUBLISHABLE_KEY:env.VITE_SUPABASE_PUBLISHABLE_KEY};
 const version=profile==='production-v31'?'3.1':'3.0';
 const selected={VITE_SDELSHCHIK_PROFILE:profile,...captchaBuildEnv(env,profile),...deploy};
 const canonical=profile==='test-v31'?TEST_V31_SITE:profile==='test-v3'?TEST_V3_SITE:PRODUCTION_SITE;
 releaseConfig(selected,canonical+'team.html');
 return {base:'./',define:{__SDEL_RUNTIME_CONFIG__:JSON.stringify(selected)},
  plugins:[{name:'release-title',transformIndexHtml(html){if(['test-v3','test-v31'].includes(profile))return html
   .replace(/<title>[^<]*<\/title>/,'<title>Сдельщик '+(profile==='test-v31'?'3.1':'3.0')+' · Тест</title><meta name="sdel-release" content="'+profile+'">')
   .replace('<h1>Сдельщик 2.0</h1>','<h1>Сдельщик '+(profile==='test-v31'?'3.1':'3.0')+'</h1>')
   .replace('⚒ Сдельщик</h1>','⚒ Сдельщик '+(profile==='test-v31'?'3.1':'3.0')+' · Тест</h1>')
   .replaceAll('Вступить по коду</a>','Вступить по приглашению</a>');
   if(['production-v3','production-v31'].includes(profile))return html
   .replace(/<title>([^<]*)<\/title>/,(_match,title)=>'<title>'+title.replace(' · Тест','').replace('Сдельщик 2.0','Сдельщик '+version)+'</title><meta name="sdel-release" content="'+profile+'">')
   .replace('<h1>Сдельщик 2.0</h1>','<h1>Сдельщик '+version+'</h1>')
   .replace('⚒ Сдельщик</h1>','⚒ Сдельщик '+version+'</h1>')
   .replace('Сдельщик 3.0 · Тест</p>','Сдельщик '+version+'</p>')
   .replaceAll('Вступить по коду</a>','Вступить по приглашению</a>');
   return profile==='production'?html.replace('<title>Сдельщик · Тест</title>','<title>Сдельщик</title>'):html;}}],
  build:{rolldownOptions:{input:{index:page('./index.html'),team:page('./team.html'),...(['test-v31','production-v31'].includes(profile)?{personalVault:page('./personal-vault.js')}:{}),...(['test-v3','test-v31','production-v3','production-v31'].includes(profile)?{feedback:page('./feedback.html'),former:page('./former.html')}:{})}}}};
});
