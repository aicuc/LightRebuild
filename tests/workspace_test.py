"""Check the offline asset list and the two installable packages without networking."""
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts'))
from workspace import build_workspace


class WorkspaceTests(unittest.TestCase):
    def test_registered_formats(self):
        site = ROOT/'docs/workspace'
        manifest = json.loads((site/'manifest.webmanifest').read_text())
        self.assertEqual(manifest['scope'], './')
        self.assertEqual(manifest['start_url'], './index.html')
        # A single launch delivers the whole selection, including mixed types.
        # Later launches must not navigate away from unsaved edits.
        self.assertEqual(manifest['launch_handler']['client_mode'], 'focus-existing')
        handler, = manifest['file_handlers']
        self.assertEqual(handler['action'], manifest['start_url'])
        self.assertEqual(handler['launch_type'], 'single-client')
        self.assertEqual({ext for group in handler['accept'].values() for ext in group},
                         {'.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.tsv',
                          '.png', '.jpg', '.jpeg', '.webp', '.psd',
                          '.mp4', '.m4v', '.webm', '.mov', '.mkv', '.ogv', '.srt', '.vtt'})
        for icon in manifest['icons']:
            self.assertTrue((site/icon['src']).is_file())

    def test_cache_and_extension(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for folder in ('src/workspace', 'docs/apps', 'extension'):
                shutil.copytree(ROOT/folder, root/folder)
            for file in ('src/shell.html', 'LICENSE'):
                shutil.copyfile(ROOT/file, root/file)
            src = root/'src'
            site = root/'docs/workspace'
            build_workspace(src, root/'docs')
            worker = (site/'sw.js').read_text()
            cached = json.loads(re.search(r'const files = (.+);', worker)[1])
            self.assertEqual(set(cached), {p.relative_to(site).as_posix()
                for p in site.rglob('*') if p.is_file() and p.name != 'sw.js'})
            package = root/'dist/LightRebuild-Chrome.zip'
            with zipfile.ZipFile(package) as z:
                manifest = json.loads(z.read('manifest.json'))
                self.assertEqual(manifest['manifest_version'], 3)
                for permission in ('permissions', 'host_permissions', 'content_scripts'):
                    self.assertFalse(manifest.get(permission))
                self.assertIn(manifest['background']['service_worker'], z.namelist())
                for path in manifest['icons'].values():
                    self.assertIn(path, z.namelist())
                self.assertNotIn(b'manifest.webmanifest', z.read('index.html'))
                self.assertNotIn('sw.js', z.namelist())
                self.assertEqual(z.read('LICENSE'), (ROOT/'LICENSE').read_bytes())
                for path in cached:
                    if path not in ('index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'):
                        self.assertEqual(z.read(path), (site/path).read_bytes())
                for path in z.namelist():
                    self.assertEqual(z.read(path), (package.with_suffix('')/path).read_bytes())

            # Leftovers do not enter the next release. A changed editor invalidates the cache.
            original = package.read_bytes()
            (site/'editors/unused.js').write_text('')
            build_workspace(src, root/'docs')
            self.assertEqual(package.read_bytes(), original)
            self.assertEqual((site/'sw.js').read_text(), worker)
            with (src/'workspace/editor.js').open('a') as stream:
                stream.write('\n// test revision')
            build_workspace(src, root/'docs')
            self.assertNotEqual((site/'sw.js').read_text(), worker)


if __name__ == '__main__':
    unittest.main()
