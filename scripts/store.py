"""Build an offline storefront from local web files and pinned Mac releases."""
import hashlib
import json
from pathlib import Path
import re
import stat
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
LOCK = SRC / 'store-mac.json'
REPO = 'https://github.com/aicuc/LightRebuild'
LIMIT = 100_000_000


def size(n):
    if type(n) is not int or not 0 < n <= LIMIT:
        raise ValueError(f'Invalid size {n!r}: expected 1–{LIMIT} bytes')
    return n


def audit(path):
    """Check both download and extracted sizes, then stream through CRC checks."""
    count = size(path.stat().st_size)
    with zipfile.ZipFile(path) as archive:
        total = size(sum(f.file_size for f in archive.infolist()))
        names = set()
        for f in archive.infolist():
            parts = f.filename.split('/')
            if (not parts[0].endswith('.app') or '..' in parts or '\\' in f.filename
                    or stat.S_ISLNK(f.external_attr >> 16) or f.filename in names):
                raise ValueError('Invalid application archive member')
            names.add(f.filename)
        if not any('.app/Contents/MacOS/' in x and not x.endswith('/') for x in names):
            raise ValueError('Missing app executable')
        if archive.testzip() is not None:
            raise ValueError('Corrupt archive')
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for data in iter(lambda: stream.read(262144), b''):
            digest.update(data)
    return dict(bytes=count, unpacked=total, sha256=digest.hexdigest())


def release_url(tag, filename):
    if not re.fullmatch(r'v\d+\.\d+\.\d+', tag) or not re.fullmatch(r'[A-Za-z0-9]+-arm64\.zip', filename):
        raise ValueError('Unpinned or invalid release')
    return f'{REPO}/releases/download/{tag}/{filename}'


def mac_files(apps):
    return {a['asset']: a['bytes'] for a in apps if a['group'] == 'Mac' and a.get('asset')}


def validate(lock, apps):
    native = mac_files(apps)
    if native.keys() != lock['files'].keys():
        raise ValueError('Mac catalogue and verified packages differ')
    for filename, entry in lock['files'].items():
        release_url(lock['tag'], filename)
        size(entry['unpacked'])
        if size(entry['bytes']) != native[filename] or not re.fullmatch('[a-f0-9]{64}', entry['sha256']):
            raise ValueError('Invalid package metadata: '+filename)


def verify(lock):
    with tempfile.TemporaryDirectory() as tmp:
        for filename, entry in lock['files'].items():
            target = Path(tmp)/filename
            url = release_url(lock['tag'], filename)
            with urllib.request.urlopen(url, timeout=40) as source, target.open('wb') as out:
                for chunk in iter(lambda: source.read(262144), b''):
                    if out.tell()+len(chunk) > entry['bytes']:
                        raise ValueError(f'{filename} exceeds recorded size')
                    out.write(chunk)
            if audit(target) != entry:
                raise ValueError('Release changed: '+filename)
            print('verified', filename)


def storefront(apps, docs):
    lock = json.loads(LOCK.read_text())
    validate(lock, apps)
    details = json.loads((SRC/'store-info.json').read_text())
    entries = []
    for app in apps:
        name = app['id']
        if not re.fullmatch('[A-Za-z0-9]+', name):
            raise ValueError('Invalid application id')
        if app.get('sourceOnly') or app.get('external'):
            continue
        item = dict(app)
        if app.get('online'):
            item['url'] = app['online']
        elif app['group'] == 'Mac':
            item.update(lock['files'][app['asset']])
            item.update(url=release_url(lock['tag'], app['asset']), release=lock['tag'])
        else:
            data = (docs/'apps'/(name+'.html')).read_bytes()
            item.update(bytes=size(len(data)), sha256=hashlib.sha256(data).hexdigest(), url='apps/'+name+'.html')
        label, keywords, note = details[name]
        item.update(label=label, keywords=keywords, note=note)
        entries.append(item)
    if len(entries) != len({a['id'] for a in entries}) or {a['id'] for a in entries} != details.keys():
        raise ValueError('Store listings and app details differ')
    page = (SRC/'store.html').read_text()
    encoded = json.dumps(entries, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    page = page.replace('{{apps}}', encoded).replace('{{limit}}', str(LIMIT))
    (docs/'store').mkdir(exist_ok=True)
    (docs/'index.html').write_text((SRC/'home.html').read_text())
    (docs/'store.html').write_text(page)
    (docs/'store'/'index.html').write_text((SRC/'store-redirect.html').read_text())
    print('store', len(entries), 'apps,', len(page.encode()), 'bytes')


if __name__ == '__main__':
    apps = json.loads((SRC/'catalog.json').read_text())
    if sys.argv[1:] == ['--verify']:
        lock = json.loads(LOCK.read_text())
        validate(lock, apps)
        verify(lock)
    elif len(sys.argv) == 4 and sys.argv[1] == '--record':
        lock = dict(tag=sys.argv[2], files={f: audit(Path(sys.argv[3])/f) for f in mac_files(apps)})
        validate(lock, apps)
        LOCK.write_text(json.dumps(lock, indent=2)+'\n')
    elif len(sys.argv) == 3 and sys.argv[1] == '--audit':
        print(audit(Path(sys.argv[2])))
    else:
        raise SystemExit('Use --audit FILE, --record vX.Y.Z DIRECTORY, or --verify')
