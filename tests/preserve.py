"""Generate Office fixtures and independently check both saved versions."""
import sys
from pathlib import Path
from zipfile import ZipFile

from docx import Document
from docx.shared import Pt
from openpyxl import Workbook, load_workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Font
from PIL import Image

folder = Path(sys.argv[2])
if sys.argv[1] == 'make':
    image = folder/'picture.png'
    Image.new('RGB', (20, 10), '#26a96c').save(image)
    doc = Document()
    doc.sections[0].header.paragraphs[0].text = '公司标志'
    doc.add_heading('封面', 1)
    run = doc.add_paragraph().add_run('正文')
    run.font.name, run.font.size = 'Arial', Pt(18)
    doc.add_paragraph('强调')
    doc.add_picture(str(image))
    doc.add_table(rows=1, cols=1).cell(0, 0).text = '表格'
    doc.save(folder/'in.docx')

    book = Workbook()
    sheet = book.active
    sheet.append(['采购', '数量', '合计'])
    sheet.append(['纸张', 12, '=IF(B2>10,B2*2,0)'])
    sheet.append(['茶叶', 8, '=$B$3*3'])
    sheet['B2'].font = Font(bold=True)
    sheet['A5'] = '汇总'
    sheet.merge_cells('A5:C5')
    chart = BarChart()
    chart.add_data(Reference(sheet, min_col=2, min_row=1, max_row=3))
    sheet.add_chart(chart, 'F5')
    book.create_sheet('详情').append(['保留'])
    book.save(folder/'in.xlsx')
else:
    for version in ('first', 'second'):
        for ext, allowed in [('docx', {'word/document.xml'}),
                             ('xlsx', {'xl/worksheets/sheet1.xml', 'xl/workbook.xml'})]:
            with ZipFile(folder/f'in.{ext}') as src, ZipFile(folder/f'{version}.{ext}') as out:
                assert src.namelist() == out.namelist() and out.testzip() is None
                assert all(src.read(p) == out.read(p) for p in src.namelist() if p not in allowed)

        doc = Document(folder/f'{version}.docx')
        run = doc.paragraphs[1].runs[0]
        assert run.text == '正文修改' and run.font.name == 'Arial' and run.font.size == Pt(18)
        assert bool(doc.paragraphs[2].runs[0].bold) == (version == 'second')
        assert len(doc.inline_shapes) == 1 and doc.tables[0].cell(0, 0).text == '表格'
        assert doc.sections[0].header.paragraphs[0].text == '公司标志'

        book = load_workbook(folder/f'{version}.xlsx')
        sheet = book.active
        assert sheet['B2'].value == 20 and sheet['B2'].font.bold
        assert sheet['C2'].value == '=IF(B2>10,B2*2,0)' and sheet['C3'].value == '=$B$3*3'
        assert sheet['A3'].value == ('茶叶' if version == 'first' else None)
        assert sheet['D7'].value == (None if version == 'first' else '=B2*10')
        assert len(sheet._charts) == 1 and 'A5:C5' in sheet.merged_cells
        assert book.calculation.fullCalcOnLoad and book.calculation.forceFullCalc
