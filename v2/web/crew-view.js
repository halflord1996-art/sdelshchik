export const roleLabel=Object.freeze({lead:'руководитель',master:'мастер',assistant:'помощник'});
export function crewView(view,actor,memberships){
 const leads=memberships.filter(x=>x.role==='lead'&&x.crews?.id);
 const manager=!!actor&&!actor.is_anonymous&&view!=='join';
 return {leads,manager,invite:manager&&leads.length>0,join:view!=='lead'&&(!actor?.is_anonymous||!memberships.length),
  joinAsLeader:view==='join'&&!!actor&&!actor.is_anonymous&&leads.length>0};
}
export function membershipLabel(rows){
 return rows.map(x=>x.crews.name+' · '+(roleLabel[x.role]??'участник')).join(', ');
}
export function alreadyMemberText(rows,crewId){
 const match=rows.find(x=>x.crews.id===crewId);
 return match?'Этот аккаунт уже в бригаде «'+match.crews.name+'». Твоя роль: '+(roleLabel[match.role]??'участник')+'. Код не использован.'
 : 'Этот аккаунт уже в этой бригаде. Роль не изменилась, код не использован.';
}
