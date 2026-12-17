// PowerPoint 97–2003. Resolve the live presentation through the edit chain
// (MS-PPT 2.1.2), then translate its slide tree into the editable PPTX subset.
// Never scan for text in old revisions, notes, VBA, or embedded OLE objects.
async function importLegacyPpt(file) {
  const stream = await readCompoundFile(file), mapping = [];
  const converted = convertLegacyPpt(stream,mapping);
  await openPresentation(converted.blob);
  session.buildLegacy = exported => saveLegacyPpt(file,stream,mapping,exported);
  document.querySelector('.layout-mode').textContent = 'PPT 兼容模式';
  document.querySelector('main > .format').textContent =
    (converted.simplified ? '部分内容已简化。' : '') +
    '普通文本框可直接保存到 PPT。复杂修改请另存为 PPTX，转换后备注、动画和宏可能丢失。';
}

function convertLegacyPpt(stream,mapping) {
  const invalid = 'PPT 文件损坏或格式不受支持，请用 PowerPoint 97–2003 格式或 PPTX。';
  const check = (ok, message = invalid) => ensure(ok, message);
  function view(bytes) {
    check(bytes);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  }
  const u16 = (v,i) => v.getUint16(i,true), u32 = (v,i) => v.getUint32(i,true);
  const i16 = (v,i) => v.getInt16(i,true), i32 = (v,i) => v.getInt32(i,true);
  let records = 0, characters = 0, rendered = 0, fragments = 0, shapes = 0, simplified = false;
  const dense = 'PPT 的文字或对象过多，请拆分后再打开。';
  function record(v, at, type) {
    check(++records <= 250000, dense);
    check(at >= 0 && at+8 <= v.byteLength);
    const length = u32(v,at+4);
    check(at+8+length <= v.byteLength && (!type || u16(v,at+2) === type));
    const data = new DataView(v.buffer,v.byteOffset+at+8,length);
    data.type = u16(v,at+2);
    data.instance = u16(v,at) >>> 4;
    if (mapping) data.parent = v;
    return data;
  }
  function children(v) {
    const result = [];
    for (let pos = 0; pos < (v?.byteLength || 0);) {
      const item = record(v,pos);
      result.push(item);
      pos += item.byteLength+8;
    }
    return result;
  }
  const get = (items,type) => items.find(item=>item.type === type);
  const doc = view(stream('PowerPoint Document'));
  const current = record(view(stream('Current User')),0,4086);
  check(current.byteLength >= 12);
  check(u32(current,4) === 0xe391c05f, '暂不支持加密的 PPT，请先解密。');
  const offsets = new Map();
  let pos = u32(current,8), root, edits = 0, entries = 0;
  while (pos) {
    const edit = record(doc,pos,4085);
    check(edit.byteLength >= 28 && ++edits <= 4096);
    check(edit.byteLength < 32 || !u32(edit,28), '暂不支持加密的 PPT，请先解密。');
    root ??= u32(edit,16);
    const dir = record(doc,u32(edit,12));
    check(dir.type === 6002 || dir.type === 6001);
    for (let i = 0; i < dir.byteLength;) {
      check(i+4 <= dir.byteLength);
      const descriptor = u32(dir,i), count = descriptor >>> 20, first = descriptor & 0xfffff;
      i += 4;
      check(count && i+count*4 <= dir.byteLength && (entries+=count) <= 250000);
      for (let n = 0; n < count; n++, i+=4) {
        if (!offsets.has(first+n)) offsets.set(first+n,u32(dir,i));
      }
    }
    if (dir.type === 6001) break;
    const previous = u32(edit,8);
    check(previous < pos);
    pos = previous;
  }
  const documentParts = children(record(doc,offsets.get(root),1000));
  const dimensions = get(documentParts,1001);
  check(dimensions?.byteLength >= 8);
  // A master unit is 1/576 inch. DrawingML dimensions use 914400 EMUs/inch.
  const emu = value => Math.round(value * 1587.5);
  const width = emu(u32(dimensions,0)), height = emu(u32(dimensions,4));
  check([width,height].every(n=>n>=457200 && n<=53340000), 'PPT 页面尺寸超出支持范围。');
  const list = documentParts.find(item=>item.type === 4080 && item.instance === 0);
  const slides = [];
  const utf16 = new TextDecoder('utf-16le');
  function readText(item, block) {
    if (item.type === 3999) {
      check(item.byteLength >= 4);
      block.push({kind:u32(item,0), value:''});
      return;
    }
    const text = block.at(-1);
    if (!text) return;
    if (item.type === 4001) text.style = item;
    if (item.type !== 4000 && item.type !== 4008) return;
    if (mapping) text.atom = text.atom === undefined ? item : null;
    check((characters+=item.byteLength) <= 4*1024*1024, dense);
    const data = new Uint8Array(item.buffer,item.byteOffset,item.byteLength);
    if (item.type === 4000) {
      check(data.length%2 === 0);
      text.value += utf16.decode(data);
    }
    else {
      // MS-PPT TextBytesAtom stores each Unicode code unit's low byte.
      for (let i = 0; i < data.length; i+=8192) text.value += String.fromCharCode(...data.subarray(i,i+8192));
    }
  }
  for (const item of children(list)) {
    if (item.type === 1011) {
      check(item.byteLength >= 4);
      slides.push({ref:u32(item,0), outline:[]});
    } else if (slides.length) readText(item,slides.at(-1).outline);
  }
  check(slides.length && slides.length <= 200, '支持 1 至 200 页 PPT。');

  // Resolve only the blips referenced by live shapes. A BSE can hold the
  // picture inline or point into Pictures. Preserve the original PNG/JPEG.
  const dgg = get(children(get(documentParts,1035)),0xf000);
  const store = children(get(children(dgg),0xf001));
  const files = {}, types = {}, media = new Map();
  let pictures, mediaBytes = 0;
  function image(index) {
    if (media.has(index)) return media.get(index);
    const bse = store[index-1];
    if (bse?.type !== 0xf007 || bse.byteLength < 36) return;
    const inline = 36+bse.getUint8(33);
    let blip;
    if (inline+8 <= bse.byteLength) blip = record(bse,inline);
    else {
      pictures ??= stream('Pictures');
      if (!pictures || u32(bse,28)+8 > pictures.length) return;
      blip = record(view(pictures),u32(bse,28));
    }
    const start = blip.instance & 1 ? 33 : 17;
    if (blip.byteLength < start+8 || blip.byteLength > 24*1024*1024) return;
    const data = new Uint8Array(blip.buffer,blip.byteOffset+start,blip.byteLength-start);
    const png = blip.type === 0xf01e && u32(blip,start) === 0x474e5089;
    if (!png && !(blip.type === 0xf01d && u16(blip,start) === 0xd8ff)) return;
    check((mediaBytes+=data.length) <= 48*1024*1024, 'PPT 图片过大，请压缩图片后再打开。');
    const name = 'media/image'+index+(png ? '.png' : '.jpg');
    files['ppt/'+name] = data;
    types['ppt/'+name] = png ? 'image/png' : 'image/jpeg';
    media.set(index,name);
    return name;
  }

  // Paragraph exceptions precede all character runs in StyleTextPropAtom.
  // Unknown optional styling must not prevent text recovery.
  function styles(text) {
    const data = text.style, paragraphs = [], runs = [];
    if (!data) return {paragraphs,runs};
    let offset = 0, understood = true;
    const word = () => {offset+=2; return u16(data,offset-2)};
    const dword = () => {offset+=4; return u32(data,offset-4)};
    try {
      for (let end = 0; end <= text.value.length;) {
        const count = dword();
        if (!count) throw new RangeError();
        end += count;
        word(); // indent level
        const mask = dword(), bullet = mask & 15 ? word() & 1 : false;
        if (mask & ~0x3ffdff) understood = false;
        if (mask & 128) word();
        if (mask & 16) word();
        if (mask & 64) word();
        if (mask & 32) dword();
        const align = mask & 0x800 ? word() : undefined;
        for (const bit of [0x1000,0x2000,0x4000,0x100,0x400,0x8000]) if (mask & bit) word();
        if (mask & 0x100000) {
          const tabs = word();
          offset += tabs*4;
        }
        if (mask & 0x10000) word();
        if (mask & 0xe0000) word();
        if (mask & 0x200000) word();
        check(paragraphs.length<40000,dense);
        paragraphs.push({end,align,bullet});
      }
      for (let end = 0; end <= text.value.length && offset < data.byteLength;) {
        const at = offset, count = dword();
        if (!count) throw new RangeError();
        end += count;
        const mask = dword(), flags = mask & 0x3fff ? word() : undefined;
        if (mask & ~0xef3fff) understood = false;
        for (const bit of [0x10000,0x200000,0x400000,0x800000]) if (mask & bit) word();
        const size = mask & 0x20000 ? word() : 0;
        const color = mask & 0x40000 ? dword() : undefined;
        if (mask & 0x80000) word();
        check(runs.length<40000,dense);
        runs.push({end,flags,size,color,at});
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      simplified = true;
      understood = false;
    }
    return {paragraphs,runs,complete:understood && offset === data.byteLength};
  }

  const rgb = value => [0,8,16].map(shift=>((value>>>shift)&255).toString(16).padStart(2,'0')).join('');
  const solid = hex => '<a:solidFill><a:srgbClr val="'+hex+'"/></a:solidFill>';
  function renderPage({ref,outline}) {
    const boxes = [];
    if (mapping) mapping.push(boxes);
    const slide = children(record(doc,offsets.get(ref),1006));
    const colors = slide.find(item=>item.type===2032 && item.instance===1);
    const scheme = (index,fallback) => index<8 && colors?.byteLength>=32 ? rgb(u32(colors,index*4)) : fallback;
    const paint = value => value & 0x08000000 ? scheme(value&255,'000000') : rgb(value);
    const images = [], objects = [];
    let background = solid(scheme(0,'ffffff'));
    function blip(index,tag) {
      const name = image(index);
      if (!name) {simplified = true; return '';}
      images.push(['image','../'+name]);
      return `<${tag}><a:blip r:embed="rId${images.length+1}"/><a:stretch><a:fillRect/></a:stretch></${tag}>`;
    }
    function textBody(text,props) {
      // A malformed file may point thousands of shapes at the same outline.
      check((rendered+=text.value.length)<=2*1024*1024,dense);
      const {paragraphs,runs,complete} = styles(text);
      const parts = [];
      if (mapping) boxes.push({text,parts,paragraphs,runs,complete});
      const title = text.kind===0 || text.kind===6;
      let p = 0, r = 0, start = 0;
      const lines = text.value.split(/[\r\n\v]/,40001);
      check((fragments+=lines.length)<=40000,dense);
      const body = lines.map(line=>{
        while (paragraphs[p]?.end <= start) p++;
        const para = paragraphs[p];
        const align = ['l','ctr','r','just'][para?.align] || (title?'ctr':'l');
        const lineStart = start, end = start+line.length;
        let content = '';
        do {
          check(++fragments<=60000,dense);
          while (runs[r]?.end <= start) r++;
          const run = runs[r], stop = Math.min(end,run?.end ?? end);
          const value = line.slice(start-lineStart,stop-lineStart);
          if (mapping) parts.push(value);
          const flags = run?.flags ?? (title ? 1 : 0);
          const size = run?.size>0 && run.size<=400 ? run.size : title ? 32 : 18;
          const color = run?.color, index = color>>>24;
          const ink = color===undefined || index===255 ? scheme(1,'202020') :
            index<8 ? scheme(index,'202020') : rgb(color);
          content += `<a:r><a:rPr lang="zh-CN" sz="${size*100}" b="${flags&1}" i="${(flags>>>1)&1}" u="${flags&4?'sng':'none'}">${solid(ink)}</a:rPr><a:t>${esc(value)}</a:t></a:r>`;
          start = stop;
        } while (start<end);
        start++;
        return `<a:p><a:pPr algn="${align}">${para?.bullet?'<a:buChar char="•"/>':'<a:buNone/>'}</a:pPr>${content}</a:p>`;
      }).join('');
      const anchor = ['t','ctr','b'][(props.get(135)||0)%3];
      const insets = ['l','t','r','b'].map((side,i)=>{
        const n = props.get(129+i);
        return n<=10000000 ? ` ${side}Ins="${n}"` : '';
      }).join('');
      return `<p:txBody><a:bodyPr anchor="${anchor}"${insets}><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody>`;
    }

    function bounds(v) {
      if (!v || v.byteLength<8) return;
      if (v.byteLength>=16) return [0,4,8,12].map(i=>i32(v,i));
      // PPT's short anchor orders the first pair as top, left.
      return [2,0,4,6].map(i=>i16(v,i));
    }
    function group(container,transform,depth) {
      check(depth<20,'PPT 组合层级过多。');
      for (const item of children(container)) {
        if (item.type === 0xf003) {group(item,transform,depth+1); continue;}
        if (item.type !== 0xf004) continue;
        const parts = children(item), sp = get(parts,0xf00a);
        if (!sp || sp.byteLength<8) continue;
        check(++shapes<=15000,dense);
        const flags = u32(sp,4), props = new Map();
        const options = get(parts,0xf00b);
        if (options) {
          check(options.instance*6 <= options.byteLength);
          for (let i = 0; i < options.instance*6; i+=6) props.set(u16(options,i)&0x3fff,u32(options,i+2));
        }
        if ((flags & 8) || (props.get(959) & 2)) continue;
        const rect = bounds(get(parts,0xf010) || get(parts,0xf00f))?.map((v,i)=>transform[i%2](v));
        if (flags & 1) {
          const local = bounds(get(parts,0xf009));
          if (rect && local) transform = [0,1].map(i=>{
            const scale = (rect[i+2]-rect[i])/(local[i+2]-local[i] || 1);
            return v => rect[i]+(v-local[i])*scale;
          });
          continue;
        }
        const fill = props.has(385) && (!(props.get(447)&0x100000) || props.get(447)&16)
          ? solid(paint(props.get(385))) : '';
        const picture = props.get(260) || props.get(390);
        if (flags & 0x400) {
          background = (picture && blip(picture,'a:blipFill')) || fill || background;
          continue;
        }
        const block = [];
        for (const child of children(get(parts,0xf00d))) {
          if (child.type===3998 && child.byteLength>=4) {
            const entry = outline[u32(child,0)];
            if (entry) block.push({...entry});
          } else readText(child,block);
        }
        const text = block.find(t=>t.value);
        if (!rect && !text) continue;
        const stroke = (props.get(511) & 8) && props.has(448) ?
          `<a:ln w="${Math.min(props.get(459)||12700,2000000)}">${solid(paint(props.get(448)))}</a:ln>` : '';
        if (text || picture || fill || stroke) objects.push({rect,text,picture,props,fill,stroke,kind:sp.instance});
      }
    }
    const drawing = get(children(get(slide,1036)),0xf002);
    group(drawing,[v=>v,v=>v],0);
    if (!objects.some(o=>o.text)) {
      for (const text of outline) if (text.value) objects.push({text,props:new Map()});
    }
    // If anchors are missing, retain this page's own text as separate boxes.
    const unplaced = objects.filter(o=>!o.rect);
    if (unplaced.length) {
      simplified = true;
      const h = height*.9/unplaced.length;
      unplaced.forEach((o,i)=>o.rect=[width*.05,height*.05+h*i,width*.95,height*.05+h*(i+1)].map(n=>n/1587.5));
    }
    check(objects.length<2500,dense);
    const content = objects.map(({rect,text,picture,props,fill,stroke,kind},i)=>{
      const [x,y,right,bottom] = rect.map(emu), w = Math.max(1,right-x), h = Math.max(1,bottom-y);
      check([x,y,w,h].every(n=>Math.abs(n)<1e9));
      const rotate = Math.round((props.get(4)|0)*60000/65536);
      const loc = `<a:xfrm rot="${rotate}"><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
      const geom = `<a:prstGeom prst="${({2:'roundRect',3:'ellipse',5:'triangle'})[kind]||'rect'}"><a:avLst/></a:prstGeom>`;
      const id = `<p:cNvPr id="${i+2}" name="Object ${i+2}"/>`;
      if (picture && !text) {
        const image = blip(picture,'p:blipFill');
        if (image) return `<p:pic><p:nvPicPr>${id}<p:cNvPicPr/><p:nvPr/></p:nvPicPr>${image}<p:spPr>${loc}${geom}</p:spPr></p:pic>`;
      }
      const paint = (picture && text && blip(picture,'a:blipFill')) || fill || '<a:noFill/>';
      return `<p:sp><p:nvSpPr>${id}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${loc}${geom}${paint}${stroke||''}</p:spPr>${text ? textBody(text,props) : ''}</p:sp>`;
    }).join('');
    return {shapes:content,background,images};
  }
  const pages = slides.map(renderPage);
  check(pages.some(p=>p.shapes || p.images.length), 'PPT 中没有可读取的文字、图片或基本图形，请另存为 PPTX 后再打开。');
  const blob = packPptx(pages,width,height,['FFFFFF','202020','3763AF'],files,types);
  return {blob,simplified};
}
