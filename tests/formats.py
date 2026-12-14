"""Build synthetic Office/PSD samples or verify browser downloads."""
from pathlib import Path
import sys
from docx import Document
from pptx import Presentation
from openpyxl import Workbook, load_workbook
from psd_tools import PSDImage
from psd_tools.constants import Compression
from PIL import Image

d = Path(sys.argv[2])
if sys.argv[1] == 'make':
    doc = Document()
    doc.add_heading('海岸 & 山谷', 1)
    doc.add_paragraph().add_run('蓝色水面').bold = True
    doc.save(d/'in.docx')
    deck = Presentation()
    for name in ['第一站', '第二站']:
        slide = deck.slides.add_slide(deck.slide_layouts[1])
        slide.shapes.title.text = name
        slide.placeholders[1].text = '3 < 5 & 8'
    deck.save(d/'in.pptx')
    book = Workbook()
    book.active.title='预算'
    book.active.append(['项目','数量','单价','小计'])
    book.active.append(['茶叶',3,9,'=B2*C2'])
    book.create_sheet('备注').append(['00123','带 & 的原文'])
    book.save(d/'in.xlsx')
    for mode in [Compression.RAW,Compression.RLE,Compression.ZIP,Compression.ZIP_WITH_PREDICTION]:
        PSDImage.frompil(Image.new('RGB',(80,40),(27,126,219)),compression=mode).save(d/f'in{int(mode)}.psd')
else:
    doc = Document(d/'out.docx')
    assert doc.paragraphs[0].text=='海岸 & 山谷' and doc.paragraphs[0].style.style_id=='Heading1'
    assert doc.paragraphs[1].runs[0].bold and '新增' in doc.paragraphs[-1].text
    deck = Presentation(d/'out.pptx')
    assert len(deck.slides)==2 and deck.slides[1].shapes[0].text=='第二站'
    assert deck.slides[1].shapes[1].text=='3 < 5 & 8\n新增'
    book = load_workbook(d/'out.xlsx')
    assert book.sheetnames==['预算','备注']
    assert book.active['D2'].value=='=B2*C2' and book.active['B2'].value==4
    assert book['备注']['A1'].value=='00123' and book['备注']['B1'].value=='带 & 的原文'
    image = PSDImage.open(d/'out.psd').composite()
    assert image.size==(40,80) and image.getpixel((10,10))[:3]==(27,126,219)
    print('PASS independent DOCX / PPTX / XLSX / PSD decoders')
