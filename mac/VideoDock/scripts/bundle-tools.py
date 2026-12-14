#!/usr/bin/env python3
"""Bundle verified official tools and a minimal FFmpeg built from source."""
from pathlib import Path
import subprocess, shutil, hashlib, json, zipfile
root=Path(__file__).resolve().parents[1]
app=root/'dist'/'拾影.app'
tools=app/'Contents/Resources/Tools'; licenses=app/'Contents/Resources/Licenses'
tools.mkdir(parents=True,exist_ok=True); licenses.mkdir(parents=True,exist_ok=True)
vendor=root/'vendor'
def run(*args): return subprocess.check_output(list(map(str,args)),text=True).strip()
def verify(path, sums, key):
 for line in sums.read_text().splitlines():
  parts=line.split()
  if len(parts)==2 and parts[1].lstrip('*').removeprefix('./')==key:
   assert hashlib.sha256(path.read_bytes()).hexdigest()==parts[0], f'Checksum mismatch: {key}'
   return
 raise RuntimeError(f'Checksum not found: {key}')
verify(vendor/'yt-dlp',vendor/'yt-dlp-SHA256SUMS','yt-dlp_macos')
verify(vendor/'deno.zip',vendor/'deno.sha256sum','deno-aarch64-apple-darwin.zip')
shutil.copy2(vendor/'yt-dlp',tools/'yt-dlp')
with zipfile.ZipFile(vendor/'deno.zip') as z: (tools/'deno').write_bytes(z.read('deno'))
for name in ['ffmpeg','ffprobe']:
 shutil.copy2(vendor/'ffmpeg-portable'/'bin'/name,tools/name)
 assert '/opt/homebrew/' not in run('otool','-L',tools/name)
for name in ['yt-dlp','deno','ffmpeg','ffprobe']: (tools/name).chmod(0o755)
for name in ['COPYING.LGPLv2.1','LICENSE.md']:
 shutil.copy2(vendor/'ffmpeg-src'/name,licenses/('ffmpeg-'+name))
# Corresponding FFmpeg source and exact build script accompany every binary.
shutil.copy2(vendor/'ffmpeg-7.1.1.tar.xz',licenses/'ffmpeg-7.1.1-source.tar.xz')
shutil.copy2(root/'scripts/build-ffmpeg.sh',licenses/'build-ffmpeg.sh')
versions={
 'yt-dlp':run(tools/'yt-dlp','--version'),
 'deno':run(tools/'deno','--version').splitlines()[0],
 'ffmpeg':run(tools/'ffmpeg','-version').splitlines()[0],
 'source_sha256':hashlib.sha256((vendor/'ffmpeg-7.1.1.tar.xz').read_bytes()).hexdigest(),
 'sources':{'yt-dlp':'https://github.com/yt-dlp/yt-dlp','deno':'https://github.com/denoland/deno','ffmpeg':'https://ffmpeg.org/releases/ffmpeg-7.1.1.tar.xz'}}
(licenses/'components.json').write_text(json.dumps(versions,indent=2))
print(json.dumps(versions,indent=2))
print('Bundled tools MB:',sum(x.stat().st_size for x in tools.iterdir())//1048576)
