const config={
  title:'考前练习',summary:'练习清单',
  limits:[['今天能练多久（分钟）',1440,90,5]],
  fields:[['题型','text'],['正确率（%）',100],['重要性（1 到 5）',5,1]],
  demo:[['阅读理解',75,5],['完形填空',60,3],['词汇',85,2]],
  hint:'每轮 5 分钟。错题比例越高、题型越重要，分配的时间越多。已全对的题型跳过。'
};
function calculate([minutes],items){
  const topics=items.map(([title,score,weight])=>({title,need:(100-score)*weight,time:0})).sort((a,b)=>b.need-a.need);
  const selected=topics.filter(x=>x.need);
  let left=minutes;
  while(left>=5&&selected.length){
    const target=selected.find(x=>!x.time)||selected.reduce((a,b)=>a.need/(a.time+5)>=b.need/(b.time+5)?a:b);
    target.time+=5;left-=5;
  }
  return [...topics.map(x=>x.title+' · '+(x.time?x.time+' 分钟':x.need?'下次安排':'已全对')),'已安排 '+(minutes-left)+' 分钟，剩余 '+left+' 分钟'];
}
