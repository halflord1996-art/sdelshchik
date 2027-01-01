import {personalStatisticsRows,mountStatistics,newStatisticsFilter} from './statistics.js';
import './statistics.css';
const filter=newStatisticsFilter();
window.sdelMountPersonalStatistics=(element,{records,recordAmount,getGoal,setGoal,back,unavailable})=>{
 element.replaceChildren(mountStatistics({scope:'personal',rows:personalStatisticsRows(records,recordAmount),goal:getGoal(),setGoal,filter,back,unavailable}));
};

if(['test-v31','test-v32','production-v31'].includes(document.querySelector('meta[name="sdel-release"]')?.content))document.getElementById('openStatistics').hidden=false;
