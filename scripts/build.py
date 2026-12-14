"""Assemble zero-dependency HTML files and the public catalog."""
from pathlib import Path
import json

root = Path(__file__).resolve().parents[1]
src = root / 'src'
docs = root / 'docs'
(docs/'apps').mkdir(exist_ok=True, parents=True)
apps = json.loads((src/'catalog.json').read_text())
for app in apps:
    if app['group'] == 'Mac':
        continue
    name = app['id']
    page = src / ('planner.html' if app.get('planner') else f'{name}.html')
    body, script = page.read_text().split('<!-- script -->')
    if app.get('planner'):
        script = script.replace('{{config}}', (src / f'{name}.js').read_text())
    out = (src/'shell.html').read_text()
    for key, value in dict(title=app['title'], color=app['color'], body=body, script=script).items():
        out = out.replace('{{'+key+'}}',value)
    app['bytes'] = len(out.encode())
    if app['bytes'] > 32768:
        raise ValueError(f'{name} exceeds 32 KiB')
    (docs/'apps'/f'{name}.html').write_text(out)
    print(name, app['bytes'])
if (src/'index.html').exists():
    (docs/'index.html').write_text((src/'index.html').read_text().replace('{{catalog}}',json.dumps(apps,ensure_ascii=False,indent=2)))
