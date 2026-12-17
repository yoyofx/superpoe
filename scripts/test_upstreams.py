"""Offline integration test: python scripts/test_upstreams.py."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class UpstreamTest(unittest.TestCase):
    def test_pinned_checkout_upgrade_and_rebuild(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            remote = root / 'fixture'
            app = root / 'app'
            remote.mkdir()
            (app / 'scripts').mkdir(parents=True)

            def run(*args, cwd=app, error=None):
                proc = subprocess.run(args, cwd=cwd, capture_output=True, text=True,
                                      env={**os.environ, 'GIT_ALLOW_PROTOCOL': 'file'})
                if error:
                    self.assertNotEqual(proc.returncode, 0)
                    for expected in (error,) if isinstance(error, str) else error:
                        self.assertIn(expected, proc.stderr)
                else:
                    self.assertEqual(proc.returncode, 0, proc.stderr)
                return proc.stdout.strip()

            def manage(*args, **kwargs):
                return run(sys.executable, 'scripts/upstreams.py', *args, **kwargs)

            for repo in (remote, app):
                run('git', 'init', '-q', cwd=repo)
            for script in ('upstreams.py', 'build_pob_lua_bundle.py', 'verify_pob_runtime.py'):
                shutil.copyfile(Path(__file__).with_name(script), app / 'scripts' / script)
            (remote / 'runtime/lua').mkdir(parents=True)
            (remote / 'runtime/lua/dkjson.lua').write_bytes(b'return {}\r\n')
            for version in ('0_5', '1_0'):
                tree = remote / 'src/TreeData' / version
                tree.mkdir(parents=True)
                (tree / 'tree.lua').write_bytes(b'return {}\n')
                (remote / 'src/GameVersions.lua').write_text(f'treeVersionList = {{ "{version}" }}')
                (remote / 'manifest.xml').write_text(f'<PoBVersion><Version number="{version}"/></PoBVersion>')
                run('git', 'add', '.', cwd=remote)
                run('git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org',
                    '-c', 'commit.gpgsign=false', 'commit', '-qm', version, cwd=remote)
                run('git', 'tag', version, cwd=remote)
            old = run('git', 'rev-parse', '0_5', cwd=remote)
            new = run('git', 'rev-parse', '1_0', cwd=remote)
            for path in ('upstreams/PathOfBuilding-PoE2', 'upstreams/PoeCharm2'):
                run('git', 'config', '-f', '.gitmodules', f'submodule.{path}.path', path)
                run('git', 'config', '-f', '.gitmodules', f'submodule.{path}.url', remote.as_posix())
                run('git', 'update-index', '--add', '--cacheinfo', f'160000,{old},{path}')
            lock = app / 'pob-runtime.lock.json'
            lock.write_text(json.dumps({'pob': {'repository': 'fixture', 'commit': old}, 'luajit': {}}))
            manage('status', error='not initialized')
            manage('init')
            self.assertEqual(manage('status').count(old), 2)
            pob = app / 'upstreams/PathOfBuilding-PoE2'
            run('git', 'checkout', '--detach', new, cwd=pob)
            manage('status', error='!= gitlink')
            dirty = pob / 'untracked.lua'
            dirty.write_text('local')
            manage('init', error='dirty checkout')
            manage('upgrade', 'pob', '1_0', error='dirty checkout')
            self.assertEqual(dirty.read_text(), 'local')
            dirty.unlink()
            manage('init')
            manage('upgrade', 'pob', '1_0')
            self.assertIn(new, manage('status'))
            self.assertIn(old, manage('status'))
            pinned = json.loads(lock.read_text())['pob']
            self.assertEqual((pinned['commit'], pinned['treeVersion']), (new, '1_0'))
            (app / 'lua/superpoe').mkdir(parents=True)
            (app / 'lua/superpoe/Test.lua').write_bytes(b'return 1\r\n')
            catalog = app / 'public/data/poe2db-unique-catalog.json'
            catalog.parent.mkdir(parents=True)
            catalog.write_text(json.dumps({'schemaVersion': 1, 'pob': {
                'commit': old, 'sourceTreeHash': '0' * 64, 'version': '0_5',
            }}))
            run(sys.executable, 'scripts/build_pob_lua_bundle.py')
            for options in ((), ('--verify-upstream',), ('--provenance-only',)):
                run(sys.executable, 'scripts/verify_pob_runtime.py', *options,
                    error=('poe2db-unique-catalog.json', 'commit', 'build_poe2db_unique_catalog.py'))
            manifest = app / 'public/pob-lua/manifest.json'
            catalog.write_text(json.dumps({'schemaVersion': 1, 'pob': json.loads(manifest.read_text())['pob']}))
            run(sys.executable, 'scripts/verify_pob_runtime.py')
            run(sys.executable, 'scripts/verify_pob_runtime.py', '--verify-upstream')
            run(sys.executable, 'scripts/verify_pob_runtime.py', '--provenance-only')
            files = (lock, manifest, catalog)
            documents = {path: json.loads(path.read_text()) for path in files}
            fields = (('commit', 'g' * 40, 'c' * 40),
                      ('sourceTreeHash', 'short', 'c' * 64), ('version', '', '0.25.0'))
            for path in files:
                with self.subTest(file=path.name, scenario='missing file'):
                    path.unlink()
                    run(sys.executable, 'scripts/verify_pob_runtime.py', '--provenance-only', error=path.name)
                with self.subTest(file=path.name, scenario='invalid JSON'):
                    path.write_text('{')
                    run(sys.executable, 'scripts/verify_pob_runtime.py', '--provenance-only', error=path.name)
                path.write_text(json.dumps(documents[path]))
                for field, invalid, _ in fields:
                    for value in (None, invalid):
                        with self.subTest(file=path.name, field=field, value=value):
                            pob = dict(documents[path]['pob'])
                            if value is None:
                                del pob[field]
                            else:
                                pob[field] = value
                            path.write_text(json.dumps({**documents[path], 'pob': pob}))
                            run(sys.executable, 'scripts/verify_pob_runtime.py', '--provenance-only',
                                error=(path.name, field))
                    path.write_text(json.dumps(documents[path]))
            for field, _, stale in fields:
                for outdated in ((catalog,), (manifest, catalog)):
                    with self.subTest(field=field, outdated=outdated):
                        for path in outdated:
                            pob = {**documents[path]['pob'], field: stale}
                            path.write_text(json.dumps({**documents[path], 'pob': pob}))
                        run(sys.executable, 'scripts/verify_pob_runtime.py', '--provenance-only',
                            error=(outdated[0].name, field))
                        for path in outdated:
                            path.write_text(json.dumps(documents[path]))
            run(sys.executable, 'scripts/verify_pob_runtime.py', '--provenance-only')
            self.assertEqual((app / 'public/superpoe-lua/Test.lua').read_bytes(), b'return 1\n')
            self.assertEqual((app / 'public/pob-lua/dkjson.lua').read_bytes(), b'return {}\n')
            manage('upgrade', 'poecharm', new)
            self.assertEqual(manage('status').count(new), 2)
            lock.write_text(json.dumps({'pob': {'commit': old}}))
            run(sys.executable, 'scripts/build_pob_lua_bundle.py', error='disagrees with gitlink')


if __name__ == '__main__':
    unittest.main()
