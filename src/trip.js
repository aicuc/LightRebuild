const config={
  title:'出行备选',summary:'可行方案优先',
  limits:[['追加预算（元）',1000000,150],['可用时间（分钟）',10080,120],['场地要求',['不限','仅室内'],'不限']],
  fields:[['目的地','text'],['追加费用（元）',1000000],['耗时（分钟）',10080],['场地',['室内','室外']],['开放情况',['已开放','待核实','已关闭']]],
  demo:[['市立博物馆',35,90,'室内','已开放'],['湖畔栈道',0,75,'室外','待核实'],['山顶缆车',185,130,'室外','已关闭']],
  hint:'开放情况由你填写。先排除不符合条件的地点，再按费用和耗时排序。'
};
function calculate([budget,time,setting],items){
  return items.map(([name,cost,mins,place,state])=>{
    const reasons=[];
    if(state==='已关闭')reasons.push('已关闭');
    if(cost>budget)reasons.push('超出预算');
    if(mins>time)reasons.push('时间不足');
    if(setting==='仅室内'&&place==='室外')reasons.push('非室内');
    const rank=reasons.length?2:state==='待核实'?1:0;
    return {rank,cost,mins,text:name+' · '+['可安排','先确认开放','排除'][rank]+'\n'+cost+' 元 / '+mins+' 分钟 / '+place+(reasons.length?'\n'+reasons.join('、'):'')};
  }).sort((a,b)=>a.rank-b.rank||a.cost-b.cost||a.mins-b.mins).map(item=>item.text);
}
