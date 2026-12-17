"""Generate genuine Excel/PowerPoint 97 fixtures and check edited OOXML copies."""
from datetime import date
import os
from pathlib import Path
import subprocess
import sys

from openpyxl import Workbook, load_workbook
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt

dest = Path(sys.argv[2])
if sys.argv[1] == 'make':
    book = Workbook()
    sheet = book.active
    sheet.title = '采购'
    sheet.append(['品名', '数量', '单价', '总计'])
    sheet.append(['铅笔', 5, 2.5, '=B2*C2'])
    sheet.append(['橡皮', 2, 1.25, '=B3*C3'])
    sheet.append(['合计', None, None, '=SUM(D2:D3)'])
    book.create_sheet('清单').append(['复核', True, -87.25, date(2026, 1, 2)])
    book.save(dest/'sample.xlsx')
    slides = Presentation()
    slides.slide_width = Inches(13.3333)
    slides.slide_height = Inches(7.5)
    for title, body in [('旧版演示测试', '第一张幻灯片 · 轻重构'), ('第二页标题', '自动识别与编辑'), ('放映结束', '谢谢观看')]:
        slide = slides.slides.add_slide(slides.slide_layouts[6])
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = RGBColor(235, 243, 254)
        for text, top, size in [(title, 1.5, 40), (body, 3.8, 27)]:
            box = slide.shapes.add_textbox(Inches(1.1), Inches(top), Inches(9), Inches(1.4))
            run = box.text_frame.paragraphs[0].add_run()
            run.text = text
            run.font.size = Pt(size)
            run.font.bold = size == 40
            run.font.color.rgb = RGBColor(16, 64, 122)
        slide.shapes.add_picture('src/workspace/icon-128.png', Inches(10.25), Inches(1.5), width=Inches(1.7))
        slide.notes_slide.notes_text_frame.text = '仅备注不展示'
    slides.save(dest/'sample.pptx')
    (dest/'sample.txt').write_text('原始文档内容')
    for name, fmt in [('sample.txt', 'doc:MS Word 97'), ('sample.xlsx', 'xls:MS Excel 97'), ('sample.pptx', 'ppt:MS PowerPoint 97')]:
        subprocess.run([os.environ.get('SOFFICE', 'soffice'), '-env:UserInstallation=' + (dest/'profile').as_uri(),
                        '--headless', '--convert-to', fmt, '--outdir', dest, dest/name], check=True, timeout=90)
        assert (dest/('sample.' + fmt.split(':')[0])).read_bytes().startswith(bytes.fromhex('d0cf11e0a1b11ae1'))
elif sys.argv[1] == 'check-write':
    for fmt, name in [('txt:Text', 'edited.doc'), ('xlsx', 'edited.xls')]:
        subprocess.run([os.environ.get('SOFFICE', 'soffice'), '-env:UserInstallation=' + (dest/'profile').as_uri(),
                        '--headless', '--convert-to', fmt, '--outdir', dest, dest/name], check=True, timeout=90)
    assert (dest/'edited.txt').read_text(encoding='utf-8-sig').strip() == '中文正文修改后再次保存'
    book = load_workbook(dest/'edited.xlsx')
    assert book.sheetnames == ['采购', '清单']
    assert book.active['A2'].value == '铅笔新名称' and book.active['B2'].value == 20
    assert book.active['D2'].value == '=B2*C2' and book.active['D4'].value == '=SUM(D2:D3)'
    assert book['清单']['C1'].value == -87.25
    assert load_workbook(dest/'edited.xlsx', data_only=True).active['D4'].value == 52.5
    print('PASS DOC text and XLS values, formulas, totals and second sheet')
elif sys.argv[1] == 'check-ppt':
    subprocess.run([os.environ.get('SOFFICE', 'soffice'), '-env:UserInstallation=' + (dest/'profile').as_uri(),
                    '--headless', '--convert-to', 'pptx', '--outdir', dest, dest/'edited.ppt'], check=True, timeout=90)
    slides = Presentation(dest/'edited.pptx')
    assert len(slides.slides) == 3
    assert slides.slides[2].shapes[1].text == '谢谢观看测试姓名'
    assert slides.slides[0].shapes[0].text == '旧版演示测试'
    for slide in slides.slides:
        assert any(s.shape_type == 13 and s.image.size == (128, 128) for s in slide.shapes)
        assert '仅备注不展示' in slide.notes_slide.notes_text_frame.text
    print('PASS binary PPT save, independent text, image and notes checks')
else:
    book = load_workbook(dest/'out.xlsx')
    assert book.sheetnames == ['采购', '清单']
    assert book.active['B2'].value == 6 and book.active['D2'].value == '=B2*C2'
    assert book.active['D4'].value == '=SUM(D2:D3)' and book['清单']['C1'].value == -87.25
    slides = Presentation(dest/'out.pptx')
    assert len(slides.slides) == 3
    assert slides.slides[1].shapes[0].text == '改过的第二页'
    for slide in slides.slides:
        assert any(s.shape_type == 13 and s.image.size == (128, 128) for s in slide.shapes)
        assert all('仅备注不展示' not in getattr(s, 'text', '') for s in slide.shapes)
    print('PASS independent XLSX and PPTX decoders')
