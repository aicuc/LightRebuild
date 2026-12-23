"""Offline storefront checks, including independent compressed and unpacked limits."""
from pathlib import Path
from unittest.mock import patch
import hashlib
import json
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts'))
import store


class StoreTests(unittest.TestCase):
    def test_decimal_limit(self):
        self.assertEqual(store.size(100_000_000), 100_000_000)
        for n in [100_000_001, 0, -1, None, True, '15', 9.1]:
            with self.assertRaises(ValueError):
                store.size(n)

    def test_zip_limit(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp)/'sample.zip'
            with zipfile.ZipFile(file, 'w', zipfile.ZIP_DEFLATED) as z:
                z.writestr('T.app/Contents/MacOS/T', b'A'*800)
                z.writestr('T.app/Contents/Resources/R', b'A'*350)
            self.assertLess(file.stat().st_size, 1000)
            with patch.object(store, 'LIMIT', 1000), self.assertRaises(ValueError):
                store.audit(file)
            with patch.object(store, 'LIMIT', 1150):
                self.assertEqual(store.audit(file)['unpacked'], 1150)
            with patch.object(store, 'LIMIT', file.stat().st_size-1), self.assertRaises(ValueError):
                store.audit(file)

    def test_lock(self):
        lock = json.loads(store.LOCK.read_text())
        apps = json.loads((store.SRC/'catalog.json').read_text())
        store.validate(lock, apps)
        with self.assertRaises(ValueError):
            store.validate(dict(lock, tag='latest'), apps)
        first = next(iter(lock['files'].values()))
        first['unpacked'] = store.LIMIT+1
        with self.assertRaises(ValueError):
            store.validate(lock, apps)

    def test_generated_store(self):
        page = (ROOT/'docs/store.html').read_text()
        items, _ = json.JSONDecoder().raw_decode(page.split('const apps=', 1)[1])
        catalog = json.loads((store.SRC/'catalog.json').read_text())
        online = json.loads((store.SRC/'online-apps.json').read_text())
        self.assertEqual({a['id']:a['url'] for a in items if a.get('online')},
                         {a['id']:a['online'] for a in online})
        items = [a for a in items if not a.get('online')]
        self.assertEqual({a['id'] for a in items},
                         {a['id'] for a in catalog if not a.get('sourceOnly') and not a.get('external')})
        for app in items:
            store.size(app['bytes'])
            if app['group'] == 'Mac':
                self.assertEqual(store.release_url(app['release'], app['asset']), app['url'])
                store.size(app['unpacked'])
            else:
                data = (ROOT/'docs'/app['url']).read_bytes()
                self.assertEqual(len(data), app['bytes'])
                self.assertEqual(hashlib.sha256(data).hexdigest(), app['sha256'])


if __name__ == '__main__':
    unittest.main()
