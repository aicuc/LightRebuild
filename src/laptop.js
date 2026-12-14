const config={
  title:'电脑比价',summary:'按实际净支出排序',
  limits:[['可先付金额（元）',1000000,5000],['最多等待（天）',3650,7]],
  fields:[['方案','text'],['先付（元）',1000000],['预计回收（元）',1000000],['等待（天）',3650]],
  demo:[['维修旧电脑',780,0,4],['购买二手',3600,1100,2],['换新机',5600,1300,1]],
  hint:'净支出 = 先付金额 − 预计回收金额。超预算或等不及的方案会放在后面。'
};
function calculate([budget,days],items){
  return items.map(([name,price,credit,delay])=>{
    const reason=[];
    if(price>budget)reason.push('先付款超预算');
    if(delay>days)reason.push('等待过长');
    const net=Math.round(price*100)-Math.round(credit*100);
    return {net,delay,blocked:!!reason.length,text:name+' · '+(net/100).toFixed(2)+' 元\n先付 '+price+' 元 / '+delay+' 天\n'+(reason.join('、')||'符合条件')};
  }).sort((a,b)=>a.blocked-b.blocked||a.net-b.net||a.delay-b.delay).map(item=>item.text);
}
