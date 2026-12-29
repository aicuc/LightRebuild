'use strict';

const v=$('video'),stage=$('stage');
let files=[],index=-1,url,subtitle;
$('pip').hidden=!document.pictureInPictureEnabled;
function clearSub(){
  v.replaceChildren();
  if(subtitle)URL.revokeObjectURL(subtitle);subtitle=null;
}
async function play(){
  try{await v.play()}catch(e){if(e.name==='NotAllowedError')say('请点击播放按钮。')}
}
function choose(i){
  if(i<0||i>=files.length)return;
  v.pause();clearSub();if(url)URL.revokeObjectURL(url);
  index=i;v.src=url=URL.createObjectURL(files[i]);v.hidden=false;$('empty').hidden=true;
  document.activeElement?.blur();
  $('now').textContent=files[i].name;
  Array.from($('list').children).forEach((li,n)=>li.firstChild.setAttribute('aria-current',n===i));
  $('captions').disabled=$('pip').disabled=true;say('正在读取…');play();
}
function show(fileset){
  const valid=Array.from(fileset).filter(f=>f.type.startsWith('video/')||/\.(mp4|mov|m4v|webm|mkv|ogv)$/i.test(f.name));
  if(!valid.length)return say('请选择视频文件');
  files=valid;$('list').replaceChildren();
  files.forEach((f,i)=>{
    const li=document.createElement('li'),b=document.createElement('button');
    b.textContent=String(i+1).padStart(2,'0')+'　'+f.name;b.onclick=()=>choose(i);
    li.append(b);$('list').append(li);
  });choose(0);
}
$('open').onclick=()=>$('files').click();
$('files').onchange=e=>{show(e.target.files);e.target.value=''};
window.ondragover=e=>{e.preventDefault();stage.classList.add('over')};
window.ondragleave=()=>stage.classList.remove('over');
window.ondrop=e=>{e.preventDefault();stage.classList.remove('over');show(e.dataTransfer.files)};
v.onloadedmetadata=()=>{
  $('speed').onchange();$('captions').disabled=$('pip').disabled=false;
  say((index+1)+' / '+files.length+' · '+v.videoWidth+' × '+v.videoHeight);
};
v.onended=()=>choose(index+1);
v.onerror=()=>say('浏览器无法解码该视频，建议尝试 H.264 + AAC 的 MP4 或 WebM。');
$('speed').onchange=()=>{v.playbackRate=+$('speed').value;$('speed').blur()};
$('pip').onclick=async()=>{
  try{if(document.pictureInPictureElement)await document.exitPictureInPicture();else await v.requestPictureInPicture()}
  catch{say('当前窗口不能开启画中画')}
};
$('captions').onclick=()=>pick('.srt,.vtt',async f=>{
  if(f.size>2097152)throw Error('字幕文件上限为 2 MiB');
  let text=(await f.text()).replace(/\r\n?/g,'\n').trim();
  if(!text.startsWith('WEBVTT'))text='WEBVTT\n\n'+text.replace(/(\d\d:\d\d:\d\d),(\d{3})/g,'$1.$2');
  if(!text.includes('-->'))throw Error('没有有效的时间轴');
  clearSub();
  const t=document.createElement('track');t.kind='subtitles';t.label=f.name;t.default=true;
  t.src=subtitle=URL.createObjectURL(new Blob([text],{type:'text/vtt'}));
  t.onload=()=>say(t.track.cues?.length?'字幕已加载 · '+f.name:'没有识别到字幕，请检查时间格式');
  t.onerror=()=>say('请使用 UTF-8 编码的 SRT 或 VTT 字幕');
  v.append(t);t.track.mode='showing';
});
function shiftSrt(text,offset){
  let cue=0,step=0,from=0,out='';
  function fail(reason){throw Error('第 '+cue+' 段：'+reason)}
  function time(value){
    const m=/^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/.exec(value);
    if(!m)fail('时间码格式错误');
    const ms=+m[1]*3600000 + +m[2]*60000 + +m[3]*1000 + +m[4];
    if(!Number.isSafeInteger(ms)||!Number.isSafeInteger(ms+offset))fail('时间超出范围');
    if(ms+offset<0)fail('调整后时间早于零点');
    return ms+offset;
  }
  function stamp(ms){
    const pad=n=>String(Math.floor(n)).padStart(2,'0');
    return pad(ms/3600000)+':'+pad(ms/60000%60)+':'+pad(ms/1000%60)+','+String(ms%1000).padStart(3,'0');
  }
  // 只替换时间行，保留 BOM、原始换行、序号和正文。末尾空匹配也会检查最后一段。
  for(const m of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)){
    const line=m[0].trim();
    if(!line){
      if(step===1)fail('缺少时间码');
      if(step===2)fail('缺少字幕正文');
      step=0;
    }else if(step===0){
      cue++;
      if(!/^\d+$/.test(line))fail('缺少序号');
      step=1;
    }else if(step===1){
      const pair=/^(\S+)([ \t]+-->[ \t]+)(\S+)$/.exec(line);
      if(!pair)fail('时间码格式错误');
      const start=time(pair[1]),end=time(pair[3]);
      if(end<start)fail('结束时间早于开始时间');
      out+=text.slice(from,m.index)+m[0].replace(line,stamp(start)+pair[2]+stamp(end));
      from=m.index+m[0].length;
      step=2;
    }else{
      if(/^\d+:.*-->/.test(line)){cue++;fail('段落间缺少空行')}
      step=3;
    }
  }
  if(!cue)throw Error('字幕文件为空');
  return out+text.slice(from);
}
let srt;
$('shift').onclick=()=>$('srtFile').click();
$('srtFile').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  e.target.value='';
  $('exportSrt').disabled=true;srt=null;$('srtName').textContent='';
  if(f.size>2097152)return say('字幕文件上限为 2 MiB');
  $('shift').disabled=true;
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await f.arrayBuffer())}
  catch{return say('无法读取，请使用 UTF-8 编码的 SRT 字幕')}
  finally{$('shift').disabled=false}
  try{shiftSrt(text,0)}catch(e){return say(e.message)}
  srt={text,name:f.name};$('srtName').textContent=f.name;
  $('exportSrt').disabled=false;$('offset').focus();say('已读取字幕，请设置偏移量');
};
$('exportSrt').onclick=()=>{
  const value=$('offset').value.trim();
  if(!/^[+-]?\d+$/.test(value)||!Number.isSafeInteger(+value))return say('请输入整数毫秒');
  try{
    const text=shiftSrt(srt.text,+value);
    saveText(text,srt.name.replace(/\.srt$/i,'')+'-校时.srt','application/x-subrip');
    say('已生成校正副本，原件未修改');
  }catch(e){say(e.message)}
};
document.onkeydown=e=>{
  if(index<0||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('#sync')||['SELECT','BUTTON','VIDEO'].includes(e.target.tagName))return;
  if(e.code==='Space'){e.preventDefault();if(v.paused)play();else v.pause()}
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();v.currentTime+=e.key==='ArrowLeft'?-5:5}
  if(e.code==='KeyM')v.muted=!v.muted;
  if(e.code==='KeyF'){if(document.fullscreenElement)document.exitFullscreen();else v.requestFullscreen?.()}
};
