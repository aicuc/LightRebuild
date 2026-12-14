"""Bundle the exact site and license for offline use. No external assets."""
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / 'dist'
out.mkdir(exist_ok=True)
docs = root / 'docs'
with zipfile.ZipFile(out/'LightRebuild-Web.zip', 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for path in [docs/'index.html', docs/'projects.html', docs/'store'/'index.html', docs/'flight.svg', docs/'mark.svg', *sorted((docs/'apps').glob('*.html'))]:
        archive.write(path, 'LightRebuild/'+path.relative_to(docs).as_posix())
    archive.write(root/'LICENSE', 'LightRebuild/LICENSE')
