// Read the composite, not the editable layer records. PSD v1, planar image data.
async function readPsd(file){
  if(file.size>128*1048576)throw Error('PSD 上限为 128 MiB');
  const buffer=await file.arrayBuffer(),data=new Uint8Array(buffer),view=new DataView(buffer);
  const u16=p=>view.getUint16(p),u32=p=>view.getUint32(p);
  function verify(ok,msg='PSD 损坏或缺少合成图'){if(!ok)throw Error(msg)}
  verify(u32(0)===0x38425053&&u16(4)===1,'仅支持 PSD，不支持 PSB');
  const channels=u16(12),h=u32(14),w=u32(18),depth=u16(22),mode=u16(24);
  verify((mode===1||mode===3)&&(depth===8||depth===16)&&channels>=mode&&channels<=56,'仅支持 8 / 16 位 RGB 或灰度 PSD');
  verify(w&&h&&w*h<=16000000&&Math.max(w,h)<=16384,'最多 1600 万像素');
  let p=26;
  for(let i=0;i<3;i++){p+=4+u32(p);verify(p+2<=data.length)}
  const compression=u16(p);p+=2;
  const stride=depth/8,rowBytes=w*stride,rgba=new ImageData(w,h),pixels=rgba.data;
  const sizes=p;
  if(compression===1)p+=2*h*channels;
  let plane=data;
  if(compression===2||compression===3){
    const length=channels*h*rowBytes;verify(length<=128*1048576,'PSD 解压后过大');
    plane=new Uint8Array(length);let n=0;
    const stream=file.slice(p).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    try{
      while(true){
        const {done,value}=await stream.read();if(done)break;
        verify(n+value.length<=length);plane.set(value,n);n+=value.length;
      }
    }finally{await stream.cancel()}
    verify(n===length);p=0;
  }
  verify(compression<=3,'不支持此 PSD 压缩方式');
  const row=new Uint8Array(rowBytes),words=new DataView(row.buffer);
  for(let c=0;c<mode;c++)for(let y=0;y<h;y++){
    if(compression===1){
      const stop=p+u16(sizes+(c*h+y)*2);verify(stop<=data.length);
      let out=0;
      while(p<stop){
        const b=data[p++];
        if(b===128)continue;
        const n=b<128?b+1:257-b;verify(out+n<=rowBytes);
        if(b<128){verify(p+n<=stop);row.set(data.subarray(p,p+n),out);p+=n}
        else{verify(p<stop);row.fill(data[p++],out,out+n)}
        out+=n;
      }
      verify(out===rowBytes);
    }else{
      verify(p+rowBytes<=plane.length);row.set(plane.subarray(p,p+rowBytes));p+=rowBytes;
      if(compression===3)for(let x=1;x<w;x++){
        if(stride===1)row[x]+=row[x-1];
        else words.setUint16(x*2,words.getUint16(x*2)+words.getUint16(x*2-2));
      }
    }
    for(let x=0;x<w;x++){
      const index=(y*w+x)*4,value=row[x*stride];
      pixels[index+c]=value;pixels[index+3]=255;
      if(mode===1)pixels[index+1]=pixels[index+2]=value;
    }
  }
  return createImageBitmap(rgba);
}
function savePsd(ctx,w,h){
  const header=new DataView(new ArrayBuffer(40));
  header.setUint32(0,0x38425053);header.setUint16(4,1);header.setUint16(12,3);
  header.setUint32(14,h);header.setUint32(18,w);header.setUint16(22,8);header.setUint16(24,3);
  const bytes=new Uint8Array(w*h*3);
  for(let y=0;y<h;y+=128){
    const band=ctx.getImageData(0,y,w,Math.min(128,h-y)).data;
    for(let c=0;c<3;c++){
      let dest=c*w*h+y*w;
      for(let i=c;i<band.length;i+=4)bytes[dest++]=band[i];
    }
  }
  download(new Blob([header.buffer,bytes],{type:'image/vnd.adobe.photoshop'}),'轻图.psd');
  say('已导出 '+w+' × '+h+' 的 8 位 RGB 平面 PSD，透明区域填白。');
}
