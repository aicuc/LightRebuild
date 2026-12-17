async function importPptx(file){
  if(typeof openPresentation==='function')return openPresentation(file);
  const read=await unpack(file),presentation=await read('ppt/presentation.xml');
  const refs=await targets(read,'ppt','presentation.xml'),pages=[];
  const list=tags(presentation,'sldId');
  ensure(list.length&&list.length<=200,'支持 1 至 200 页 PPTX');
  for(const id of list){
    const key=Array.from(id.attributes).find(a=>a.localName==='id'&&a.namespaceURI)?.value;
    const doc=await read(refs.get(key));
    const lines=tags(doc,'p').map(p=>tags(p,'t').map(t=>t.textContent).join('')).filter(t=>t.trim());
    pages.push(lines.map(s=>s.trim()==='---'?'— — —':s).join('\n'));
  }
  ensure(pages.some(Boolean),'没有可编辑的幻灯片文本');
  input.value=pages.join('\n---\n');index=0;render();dirty=false;
}
$('pptx').onclick=()=>{
  const pages=[...deck.children];
  if(pages.length>200)return say('一次最多导出 200 页');
  const [bg,fg,mark]=['bg','fg','mark'].map(k=>deck.style.getPropertyValue('--'+k).trim().slice(1));
  function shape(id,text,top,height,size,color){
    const ps=text.split('\n').map(line=>`<a:p><a:r><a:rPr lang="zh-CN" sz="${size}" b="${id===2?1:0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${esc(line)}</a:t></a:r></a:p>`).join('');
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="800000" y="${top}"/><a:ext cx="10500000" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps}</p:txBody></p:sp>`;
  }
  const content=pages.map(slide=>({shapes:shape(2,slide.querySelector('h1').textContent,850000,1800000,4000,mark)+shape(3,slide.querySelector('div').textContent,2700000,3200000,2300,fg)}));
  packPptx(content,12192000,6858000,[bg,fg,mark],{}, {},'演示.pptx');dirty=false;
};

// Shared by the outline editor and the workspace's local PPT converter.
function packPptx(pages,width,height,[bg,fg,mark],files,types,name){
  const ns=`xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${officeNS}"`;
  function part(path,type,xml){files['ppt/'+path]=xml;types['ppt/'+path]='presentationml.'+type}
  const tree=shapes=>`<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>`;
  const ids=pages.map((_,i)=>`<p:sldId id="${256+i}" r:id="rId${i+2}"/>`).join('');
  part('presentation.xml','presentation.main',`<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="${width}" cy="${height}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  files['ppt/_rels/presentation.xml.rels']=relations([['slideMaster','slideMasters/slideMaster1.xml'],...pages.map((_,i)=>['slide','slides/slide'+(i+1)+'.xml'])]);
  const cmap='bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
  part('slideMasters/slideMaster1.xml','slideMaster',`<p:sldMaster ${ns}><p:cSld>${tree('')}</p:cSld><p:clrMap ${cmap}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels']=relations([['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]);
  part('slideLayouts/slideLayout1.xml','slideLayout',`<p:sldLayout ${ns} type="blank" preserve="1"><p:cSld name="Blank">${tree('')}</p:cSld></p:sldLayout>`);
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels']=relations([['slideMaster','../slideMasters/slideMaster1.xml']]);
  const colors=['dk1','lt1','dk2','lt2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink'].map((k,i)=>`<a:${k}><a:srgbClr val="${[fg,bg,'202020','EEEEEE'][i]||mark}"/></a:${k}>`).join('');
  const fonts=['majorFont','minorFont'].map(k=>`<a:${k}><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:${k}>`).join('');
  const fill='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  files['ppt/theme/theme1.xml']=`<a:theme ${ns} name="Light"><a:themeElements><a:clrScheme name="Light">${colors}</a:clrScheme><a:fontScheme name="Light">${fonts}</a:fontScheme><a:fmtScheme name="Light"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${('<a:ln w="12700">'+fill+'</a:ln>').repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  types['ppt/theme/theme1.xml']='theme';
  pages.forEach(({shapes,background,images=[]},i)=>{
    const paint=background||`<a:solidFill><a:srgbClr val="${bg}"/></a:solidFill>`;
    part('slides/slide'+(i+1)+'.xml','slide',`<p:sld ${ns}><p:cSld><p:bg><p:bgPr>${paint}</p:bgPr></p:bg>${tree(shapes)}</p:cSld></p:sld>`);
    files['ppt/slides/_rels/slide'+(i+1)+'.xml.rels']=relations([['slideLayout','../slideLayouts/slideLayout1.xml'],...images]);
  });
  return officeFile(name,'presentationml.presentation','ppt/presentation.xml',files,types);
}
