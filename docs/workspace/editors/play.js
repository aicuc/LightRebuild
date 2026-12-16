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
document.onkeydown=e=>{
  if(index<0||e.ctrlKey||e.metaKey||e.altKey||['SELECT','BUTTON','VIDEO'].includes(e.target.tagName))return;
  if(e.code==='Space'){e.preventDefault();if(v.paused)play();else v.pause()}
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();v.currentTime+=e.key==='ArrowLeft'?-5:5}
  if(e.code==='KeyM')v.muted=!v.muted;
  if(e.code==='KeyF'){if(document.fullscreenElement)document.exitFullscreen();else v.requestFullscreen?.()}
};
