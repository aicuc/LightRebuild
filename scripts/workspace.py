"""Build the six-tool PWA and a self-contained Chrome toolbar extension."""
import hashlib
import json
import shutil
import zipfile

from editors import build_editors


def build_workspace(src, docs):
    source = src/'workspace'
    output = docs/'workspace'
    output.mkdir(parents=True, exist_ok=True)
    files = ['index.html', 'style.css', 'app.js', 'save.js', 'manifest.webmanifest']
    for pattern in ('*.svg', 'icon-*.png'):
        files.extend(path.name for path in sorted(source.glob(pattern)))
    for name in files:
        shutil.copyfile(source/name, output/name)
    files.extend(build_editors(src, output))

    # Include asset names, contents and worker logic in the cache version.
    worker = (source/'sw.js').read_text().replace('/* assets */ []', json.dumps(files))
    revision = hashlib.sha256(worker.encode())
    for name in files:
        revision.update(hashlib.sha256((output/name).read_bytes()).digest())
    (output/'sw.js').write_text(worker.replace('{{revision}}', revision.hexdigest()[:20]))
    build_extension(src.parent, output, files)


def build_extension(root, workspace, files):
    # Only ship generated resources, never arbitrary files from dist/ or docs/.
    web_only = {'manifest.webmanifest', 'icon-192.png', 'icon-512.png'}
    bundle = {name: (workspace/name).read_bytes() for name in files if name not in web_only}
    bundle['index.html'] = bundle['index.html'].replace(
        b'<link rel="manifest" href="manifest.webmanifest">', b'')
    for name in ('manifest.json', 'background.js'):
        bundle[name] = (root/'extension'/name).read_bytes()
    bundle['LICENSE'] = (root/'LICENSE').read_bytes()

    target = root/'dist'/'LightRebuild-Chrome'
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(target.with_suffix('.zip'), 'w') as archive:
        for name, data in sorted(bundle.items()):
            path = target/name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            archive.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED)
