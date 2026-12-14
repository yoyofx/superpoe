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
                    self.assertIn(error, proc.stderr)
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
            run(sys.executable, 'scripts/build_pob_lua_bundle.py')
            run(sys.executable, 'scripts/verify_pob_runtime.py', '--verify-upstream')
            self.assertEqual((app / 'public/superpoe-lua/Test.lua').read_bytes(), b'return 1\n')
            self.assertEqual((app / 'public/pob-lua/dkjson.lua').read_bytes(), b'return {}\n')
            manage('upgrade', 'poecharm', new)
            self.assertEqual(manage('status').count(new), 2)
            lock.write_text(json.dumps({'pob': {'commit': old}}))
            run(sys.executable, 'scripts/build_pob_lua_bundle.py', error='disagrees with gitlink')


if __name__ == '__main__':
    unittest.main()
