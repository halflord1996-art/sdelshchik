import {personalStatisticsRows,mountStatistics,newStatisticsFilter} from './statistics.js';
import './statistics.css';
const filter=newStatisticsFilter();
window.sdelMountPersonalStatistics=(element,{records,recordAmount,getGoal,setGoal,back,unavailable})=>{
 element.replaceChildren(mountStatistics({scope:'personal',rows:personalStatisticsRows(records,recordAmount),goal:getGoal(),setGoal,filter,back,unavailable}));
};

if(document.querySelector('meta[name="sdel-release"]')?.content==='test-v31')document.getElementById('openStatistics').hidden=false;
