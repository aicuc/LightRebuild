async function importDocx(file){
  const read=await unpack(file),doc=await read('word/document.xml');
  const body=first(doc,'body');ensure(body);
  const nodes=document.createDocumentFragment();
  const paragraphs=tags(body,'p');
  ensure(paragraphs.length<15000&&tags(body,'r').length<100000,'文稿段落或文本片段过多');
  for(const p of paragraphs){
    const style=attr(first(p,'pStyle'),'val')||'';
    const el=document.createElement(/^(title|heading1|标题1)$/i.test(style)?'h1':/^(heading2|标题2|subtitle)$/i.test(style)?'h2':'div');
    if(first(p,'numPr'))el.append('• ');
    for(const run of tags(p,'r')){
      let parent=el;
      for(const key of ['b','i','u']){
        const prop=first(first(run,'rPr'),key);
        if(prop&&!['0','false','none','off'].includes(attr(prop,'val'))){
          const wrapper=document.createElement(key);parent.append(wrapper);parent=wrapper;
        }
      }
      for(const child of run.children){
        if(child.localName==='t')parent.append(child.textContent);
        if(child.localName==='tab')parent.append('\t');
        if(['br','cr'].includes(child.localName))parent.append(document.createElement('br'));
      }
    }
    if(!el.textContent)el.append(document.createElement('br'));
    nodes.append(el);
  }
  ensure(nodes.textContent.trim()||!first(body,'drawing'),'此文件没有可编辑文字，无法导入纯图片文档');
  paper.replaceChildren(nodes);dirty=false;stats();
}
$('docx').onclick=()=>{
  let data='',runs='',style='';
  function finish(force=false){
    if(force||runs)data+='<w:p>'+(style?`<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`:'')+runs+'</w:p>';
    runs='';style='';
  }
  function textRun(text,props){
    const lines=text.split('\n');
    lines.forEach((t,i)=>{
      if(i)finish(true);
      if(t)runs+=`<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
    });
  }
  function walk(node,props=''){
    if(node.nodeType===3){textRun(node.data,props);return}
    const tag=node.nodeName;
    if(tag==='BR'){runs+='<w:r><w:br/></w:r>';return}
    const block=/^(H[1-6]|DIV|P|LI)$/.test(tag);
    if(block){finish();if(/^H/.test(tag))style=tag==='H1'?'Heading1':'Heading2'}
    if(tag==='LI')textRun('• ',props);
    if(['B','STRONG'].includes(tag))props+='<w:b/>';
    if(['I','EM'].includes(tag))props+='<w:i/>';
    if(tag==='U')props+='<w:u w:val="single"/>';
    for(const child of node.childNodes)walk(child,props);
    if(block)finish(true);
  }
  walk(paper);finish();
  const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  officeFile('文稿.docx','wordprocessingml.document','word/document.xml',{
    'word/document.xml':`<w:document xmlns:w="${w}"><w:body>${data||'<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
    'word/_rels/document.xml.rels':relations([['styles','styles.xml']]),
    'word/styles.xml':`<w:styles xmlns:w="${w}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1,2].map(i=>`<w:style w:type="paragraph" w:styleId="Heading${i}"><w:name w:val="heading ${i}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${i-1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${i===1?40:30}"/></w:rPr></w:style>`).join('')}</w:styles>`
  },{'word/document.xml':'wordprocessingml.document.main','word/styles.xml':'wordprocessingml.styles'});
  dirty=false;
};
