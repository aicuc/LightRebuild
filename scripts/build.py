"""Assemble zero-dependency HTML files and the public catalog."""
from pathlib import Path
import json
from store import storefront
from workspace import build_workspace

root = Path(__file__).resolve().parents[1]
src = root / 'src'
docs = root / 'docs'
(docs/'apps').mkdir(exist_ok=True, parents=True)
apps = json.loads((src/'catalog.json').read_text())
# Hosted apps have no downloadable artifact or offline size budget.
online = json.loads((src/'online-apps.json').read_text())
for app in online:
    if not app['online'].startswith('https://'):
        raise ValueError('Online apps require HTTPS')
apps.extend(online)
icons = json.loads((src/'icons.json').read_text())
for app in apps:
    app['icon'] = icons[app['id']]
    if app['group'] == 'Mac' or app.get('online'):
        continue
    name = app['id']
    page = src / ('planner.html' if app.get('planner') else f'{name}.html')
    body, script = page.read_text().split('<!-- script -->')
    if app.get('planner'):
        script = script.replace('{{config}}', (src / f'{name}.js').read_text())
    fmt = {'write':'docx', 'grid':'xlsx', 'slides':'pptx', 'pixel':'psd'}.get(name)
    if fmt:
        shared = (src/'office.js').read_text() if fmt != 'psd' else ''
        script += '\n' + shared + '\n' + (src/f'{fmt}.js').read_text()
    out = (src/'shell.html').read_text()
    if name in ('play','meet'):
        out = out.replace('本机处理 · 关闭前请导出', '本地播放 · 不上传视频' if name=='play' else '按需授权 · 结束后释放设备')
    for key, value in dict(title=app['title'], color=app['color'], body=body, script=script).items():
        out = out.replace('{{'+key+'}}',value)
    app['bytes'] = len(out.encode())
    if app['bytes'] > 32768:
        raise ValueError(f'{name} exceeds 32 KiB')
    (docs/'apps'/f'{name}.html').write_text(out)
    print(name, app['bytes'])
(docs/'projects.html').write_text((src/'projects.html').read_text().replace(
    '{{catalog}}', json.dumps(apps, ensure_ascii=False, indent=2)))

storefront(apps, docs)
build_workspace(src, docs)
