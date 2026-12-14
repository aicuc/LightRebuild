// Run with node tests/mp4.cjs. Files are synthesized locally for this test.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),vm=require('node:vm'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const code=fs.readFileSync('src/cut.html','utf8');
const trim=vm.runInNewContext(code.slice(code.indexOf('const view='))+'\ntrim',{Blob,TextEncoder});
test('MP4 samples, sync frames, edit lists, audio and mute',async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'light-cut-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const input=path.join(tmp,'input.mp4'),out=path.join(tmp,'clip.mp4');
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=160x90:duration=12:rate=25','-f','lavfi','-i','sine=frequency=660:duration=12','-c:v','libx264','-g','50','-movflags','+faststart','-c:a','aac',input]);
  const source=new Blob([fs.readFileSync(input)]);
  for(const [a,b,mute] of [[0,1,false],[3.2,5.6,true],[8.12,12,false]]){
    const clip=await trim(source,a,b,mute);
    assert(clip.size<source.size);
    fs.writeFileSync(out,new Uint8Array(await clip.arrayBuffer()));
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-count_frames','-of','json',out]));
    const v=streams.find(t=>t.codec_type==='video');
    assert.equal(v.codec_name,'h264');
    assert.equal(+v.nb_read_frames,Math.round((b-a)*25));
    assert.equal(streams.some(t=>t.codec_type==='audio'),!mute);
    for(const s of streams)assert(Math.abs(+s.duration-(b-a))<.02);
    execFileSync('ffmpeg',['-v','error','-xerror','-i',out,'-f','null','-']);
  }
});
test('reject empty and truncated media',async()=>{
  await assert.rejects(trim(new Blob([]),0,1,false));
  await assert.rejects(trim(new Blob([Uint8Array.of(0,0,0,90,109,111,111,118)]),0,1,false));
});
