"""Bundle only the public site and license. Optionally refresh static downloads."""
import argparse
import json
from pathlib import Path
import re
import shutil
import zipfile

parser = argparse.ArgumentParser()
mode = parser.add_mutually_exclusive_group()
mode.add_argument('--pages', action='store_true', help='copy built packages to the GitHub Pages site')
mode.add_argument('--verify-pages', action='store_true', help='compare downloads with the local build')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
out = root / 'dist'
out.mkdir(exist_ok=True)
docs = root / 'docs'
apps = json.loads((root/'src/catalog.json').read_text())
worker = (docs/'workspace/sw.js').read_text()
assets = json.loads(re.search(r'const files = (.+);', worker)[1])
files = ['index.html', 'store.html', 'projects.html', 'store/index.html', 'flight.svg', 'mark.svg']
files.extend(f"apps/{app['id']}.html" for app in apps if app['group'] != 'Mac')
files.extend(f'workspace/{name}' for name in ['sw.js', *assets])
with zipfile.ZipFile(out/'LightRebuild-Web.zip', 'w') as archive:
    for name in sorted([*files, 'LICENSE']):
        path = (root if name == 'LICENSE' else docs) / name
        archive.writestr(zipfile.ZipInfo('LightRebuild/' + name), path.read_bytes(),
                         compress_type=zipfile.ZIP_DEFLATED)

for package in ('LightRebuild-Web.zip', 'LightRebuild-Chrome.zip'):
    download = docs/'downloads'/package
    if args.pages:
        download.parent.mkdir(exist_ok=True)
        shutil.copyfile(out/package, download)
    if args.verify_pages:
        # Different zlib versions can produce different compressed streams.
        with zipfile.ZipFile(download) as live, zipfile.ZipFile(out/package) as built:
            if live.namelist() != built.namelist() or any(
                    live.read(path) != built.read(path) for path in built.namelist()):
                raise ValueError(f'Outdated {package}. Run python3 scripts/package-web.py --pages')
