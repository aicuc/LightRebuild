'use strict';

const video=$('video'),start=$('start'),end=$('end'),timeline=$('timeline');
let url,file,stopAt=Infinity;
function clock(){
  timeline.value=video.currentTime;
  $('clock').textContent=video.currentTime.toFixed(2)+' / '+video.duration.toFixed(2)+' s';
  if(video.currentTime>=stopAt)finish();
}
function finish(){stopAt=Infinity;video.pause();$('play').textContent='播放'}
$('open').onclick=()=>pick('.mp4',f=>{
  if(f.size>2**31)throw Error('视频超过 2 GiB');
  finish();if(url)URL.revokeObjectURL(url);
  $('export').disabled=true;$('editor').hidden=true;$('empty').hidden=false;
  file=f;video.src=url=URL.createObjectURL(f);say('正在读取视频…');
});
video.onerror=()=>{finish();say('无法解码，请尝试其他 MP4 文件')};
video.onloadedmetadata=()=>{
  if(!Number.isFinite(video.duration)||video.duration<=0)return say('无法读取时长');
  $('editor').hidden=false;$('empty').hidden=true;
  start.value=0;timeline.max=start.max=end.max=video.duration;
  end.value=video.duration.toFixed(2);clock();
  $('export').disabled=false;say('拖动进度条后标记起点和终点，或直接输入秒数。');
};
video.ontimeupdate=clock;video.onended=finish;
timeline.oninput=()=>{finish();video.currentTime=+timeline.value;clock()};
$('markIn').onclick=()=>start.value=video.currentTime.toFixed(2);
$('markOut').onclick=()=>end.value=video.currentTime.toFixed(2);
$('play').onclick=async()=>{
  if(!video.paused)return finish();
  await video.play();$('play').textContent='暂停';
};
async function run(save){
  finish();
  const a=+start.value,b=Math.min(+end.value,video.duration);
  if(!start.value||!end.value||a<0||+end.value>video.duration+.01||b-a<.1)return say('请在视频时长内选择至少 0.1 秒的片段');
  if(!save){video.currentTime=a;stopAt=b;await video.play();$('play').textContent='暂停';return}
  $('export').disabled=$('open').disabled=true;
  try{
    const blob=await trim(file,a,b,$('mute').checked);
    download(blob,'片段.mp4');say('已生成 '+(b-a).toFixed(2)+' 秒选段 · '+(blob.size/1048576).toFixed(2)+' MiB');
  }catch(e){say('无法截取。'+(e instanceof RangeError?'文件结构不支持。':e.message))}
  finally{$('export').disabled=$('open').disabled=false}
}
$('preview').onclick=()=>run(false);$('export').onclick=()=>run(true);

// Read only the movie index. Keep media bytes as slices of the original file.
const view=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const get=(bytes,pos)=>view(bytes).getUint32(pos);
function put(bytes,pos,n){check(n>=0&&n<=0xffffffff);view(bytes).setUint32(pos,n)}
function check(ok,msg='请使用常规 H.264 / AAC MP4。'){if(!ok)throw Error(msg)}
const typeAt=(data,pos)=>String.fromCharCode(...data.subarray(pos,pos+4));
function words(...numbers){
  const buf=new Uint8Array(4*numbers.length);
  numbers.forEach((v,i)=>put(buf,i*4,v));return buf;
}
function box(type,...parts){
  const out=new Uint8Array(8+parts.reduce((n,p)=>n+p.length,0));
  put(out,0,out.length);out.set(new TextEncoder().encode(type),4);
  let offset=8;for(const part of parts){out.set(part,offset);offset+=part.length}
  return out;
}
function children(parent,type){
  const list=[];
  for(let i=8;i<parent.length;){
    const size=get(parent,i);check(size>=8&&i+size<=parent.length);
    if(typeAt(parent,i+4)===type){check(list.length<64);list.push(parent.subarray(i,i+size))}
    i+=size;
  }
  return list;
}
function one(parent,type){const found=children(parent,type);check(found.length===1);return found[0]}
function table(name,values,columns=1,flags=0){
  const data=new Uint8Array(values.length*4);
  values.forEach((v,i)=>put(data,4*i,v));
  return box(name,words(flags,values.length/columns),data);
}
function expand(atom,count){
  const data=new Uint32Array(count);let pos=0;
  const n=get(atom,12);check(n<=count);
  for(let i=0;i<n;i++){
    const end=pos+get(atom,16+i*8);check(end<=count);
    data.fill(get(atom,20+i*8),pos,end);pos=end;
  }
  check(pos===count);return data;
}
function runs(name,items,flags=0){
  const pairs=[];
  for(const v of items){
    if(pairs.length&&pairs[pairs.length-1]===v)pairs[pairs.length-2]++;
    else pairs.push(1,v);
  }
  return table(name,pairs,2,flags);
}
async function trim(file,a,b,mute){
  let moov,mdat,boxes=0;
  for(let pos=0;pos<file.size;){
    check(++boxes<=1024);
    const header=new Uint8Array(await file.slice(pos,pos+16).arrayBuffer());
    let size=get(header,0)||file.size-pos,skip=8;
    if(size===1){check(!get(header,8));size=get(header,12);skip=16}
    check(size>=skip&&pos+size<=file.size);
    const kind=typeAt(header,4);
    if(kind==='moov'){
      check(!moov&&skip===8&&size<=16*1048576,'索引过大或格式不支持。');
      moov=new Uint8Array(await file.slice(pos,pos+size).arrayBuffer());
    }
    if(kind==='mdat'){check(!mdat,'暂不支持多段媒体。');mdat=[pos+skip,pos+size]}
    check(kind!=='moof','暂不支持分片 MP4。');
    pos+=size;
  }
  check(moov&&mdat&&!children(moov,'mvex').length);
  const mvhd=one(moov,'mvhd');check(!mvhd[8]);
  const scale=get(mvhd,20),duration=Math.round((b-a)*scale);
  check(scale&&duration);put(mvhd,24,duration);
  const ftyp=box('ftyp',new TextEncoder().encode('isom'),words(512),new TextEncoder().encode('isomiso2avc1mp41'));
  const media=[],tracks=[],seen=new Set();
  let bytes=0;
  for(const track of children(moov,'trak')){
    const mdia=one(track,'mdia'),hdlr=one(mdia,'hdlr'),kind=typeAt(hdlr,16);
    const visual=kind==='vide';
    if(!visual&&(kind!=='soun'||mute))continue;
    check(!seen.has(kind),'暂不支持多个同类轨道。');seen.add(kind);
    const tkhd=one(track,'tkhd'),mdhd=one(mdia,'mdhd'),minf=one(mdia,'minf'),stbl=one(minf,'stbl');
    check(!tkhd[8]&&!mdhd[8]);
    const stsd=one(stbl,'stsd'),sz=one(stbl,'stsz'),sc=one(stbl,'stsc');
    check(get(stsd,12)===1&&typeAt(stsd,20)===(visual?'avc1':'mp4a'));
    const clock=get(mdhd,20),count=get(sz,16),fixed=get(sz,12);
    check(clock&&count&&count<=250000,'轨道超过 25 万个样本或时间基无效。');
    let trimStart=0;
    const edits=children(track,'edts')[0];
    if(edits){
      const el=one(edits,'elst');
      check(el[8]===0&&get(el,12)===1&&get(el,20)<0x80000000&&get(el,24)===65536,'暂不支持复杂编辑列表。');
      trimStart=get(el,20);
    }
    const from=Math.round(a*clock)+trimStart,to=Math.round(b*clock)+trimStart;
    const dt=expand(one(stbl,'stts'),count),ct=children(stbl,'ctts')[0],sync=children(stbl,'stss')[0];
    const delta=ct?expand(ct,count):new Uint32Array(count);
    const keys=new Set();
    if(sync){
      const n=get(sync,12);check(n<=count);
      for(let i=0;i<n;i++)keys.add(get(sync,16+4*i)-1);
    }
    // Keep the preceding sync sample for decoding. The edit list sets playback boundaries.
    let first=0,last=0,dts=0,origin=0;
    for(let i=0;i<count;i++){
      const pts=dts+(ct?.[8]===1?delta[i]|0:delta[i]);
      if(pts<=from&&(!sync||keys.has(i))){first=i;origin=dts}
      if(pts<to)last=i+1;
      dts+=dt[i];
    }
    check(last>first&&from>=origin);
    const sizes=new Uint32Array(count);
    for(let i=0;i<count;i++)sizes[i]=fixed||get(sz,20+4*i);
    const co=children(stbl,'stco')[0]||one(stbl,'co64'),wide=typeAt(co,4)==='co64';
    const chunks=get(co,12),entries=get(sc,12);
    check(chunks<=count&&entries&&entries<=chunks&&get(sc,16)===1);
    let sample=0,entry=0;
    const offsets=[],mapping=[];
    for(let c=0;c<chunks&&sample<last;c++){
      if(entry+1<entries&&get(sc,28+entry*12)===c+1)entry++;
      const n=get(sc,20+entry*12);
      check(n>0&&sample+n<=count&&get(sc,24+entry*12)===1);
      if(wide)check(!get(co,16+c*8));
      let pos=get(co,wide?20+c*8:16+c*4),length=0,taken=0;
      for(let j=sample;j<Math.min(sample+n,last);j++){
        if(j<first)pos+=sizes[j];
        else{length+=sizes[j];taken++}
      }
      sample+=n;
      if(!taken)continue;
      check(pos>=mdat[0]&&pos+length<=mdat[1]&&bytes+length<=file.size);
      offsets.push(ftyp.length+8+bytes);
      if(mapping[mapping.length-2]!==taken)mapping.push(offsets.length,taken,1);
      media.push(file.slice(pos,pos+length));bytes+=length;
    }
    check(sample>=last);
    const times=dt.subarray(first,last);
    put(mdhd,24,times.reduce((s,t)=>s+t,0));put(tkhd,28,duration);
    const st=[stsd,runs('stts',times)];
    if(ct)st.push(runs('ctts',delta.subarray(first,last),get(ct,8)));
    if(sync)st.push(table('stss',[...keys].filter(k=>k>=first&&k<last).map(k=>k-first+1)));
    const sizeData=new Uint8Array(4*(last-first));
    for(let i=first;i<last;i++)put(sizeData,4*(i-first),sizes[i]);
    st.push(table('stsc',mapping,3),box('stsz',words(0,0,last-first),sizeData),table('stco',offsets));
    const dinf=box('dinf',box('dref',words(0,1),box('url ',words(1))));
    const info=box('minf',one(minf,visual?'vmhd':'smhd'),dinf,box('stbl',...st));
    const edts=box('edts',box('elst',words(0,1,duration,from-origin,65536)));
    tracks.push(box('trak',tkhd,edts,box('mdia',mdhd,hdlr,info)));
  }
  check(seen.has('vide'));
  return new Blob([ftyp,words(bytes+8,0x6d646174),...media,box('moov',mvhd,...tracks)],{type:'video/mp4'});
}
