"""Manage the two pinned build inputs without following upstream branches on build."""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / 'pob-runtime.lock.json'
POB = 'upstreams/PathOfBuilding-PoE2'
POECHARM = 'upstreams/PoeCharm2'
MODULES = {'pob': POB, 'poecharm': POECHARM}


def git(*args: str, cwd: Path = ROOT) -> str:
    result = subprocess.run(['git', *args], cwd=cwd, stdout=subprocess.PIPE, encoding='utf-8', errors='replace')
    if result.returncode:
        raise SystemExit(f'git {args[0]} failed in {cwd}')
    return result.stdout.strip()


def gitlink(path: str) -> str:
    # The index also works while an upgrade is staged but not yet committed.
    entry = git('ls-files', '--stage', '--', path).split()
    if len(entry) != 4 or entry[0] != '160000' or entry[2:] != ['0', path]:
        raise SystemExit(f'{path}: missing or conflicted gitlink in the superproject index')
    return entry[1]


def require_clean(path: str) -> None:
    if git('status', '--porcelain', '--untracked-files=normal', cwd=ROOT / path):
        raise SystemExit(f'{path}: dirty checkout; preserve your changes before proceeding')


def check(path: str) -> str:
    pinned = gitlink(path)
    checkout = ROOT / path
    # Git inside an empty submodule directory otherwise resolves to the parent repository.
    if not (checkout / '.git').exists():
        raise SystemExit(f'{path}: not initialized; run npm run upstream:init')
    actual = git('rev-parse', 'HEAD', cwd=checkout)
    if actual != pinned:
        raise SystemExit(f'{path}: HEAD {actual} != gitlink {pinned}; run npm run upstream:init')
    require_clean(path)
    if path == POB and json.loads(LOCK.read_text(encoding='utf-8'))['pob']['commit'] != pinned:
        raise SystemExit(f'{path}: pob-runtime.lock.json disagrees with gitlink {pinned}; check the lock or run upstream:upgrade')
    return pinned


def pob_lock(commit: str) -> str:
    from verify_pob_runtime import source_tree_hash

    root = ROOT / POB
    version = ET.parse(root / 'manifest.xml').find('Version')
    versions = (root / 'src/GameVersions.lua').read_text(encoding='utf-8')
    match = re.search(r'^treeVersionList\s*=\s*\{([^}]*)\}', versions, re.MULTILINE)
    trees = re.findall(r'"(\d+_\d+)"', match[1]) if match else []
    if (version is None or not version.get('number') or not trees
            or not (root / 'src/TreeData' / trees[-1] / 'tree.lua').is_file()):
        raise SystemExit('Cannot determine PoB release or latest tree from the requested revision')
    lock = json.loads(LOCK.read_text(encoding='utf-8'))
    lock['pob'].update(
        commit=commit, version=version.attrib['number'], treeVersion=trees[-1],
        sourceTreeHash=source_tree_hash(root / 'src')[1],
    )
    return json.dumps(lock, ensure_ascii=False, indent=2) + '\n'


def upgrade(path: str, ref: str) -> None:
    checkout = ROOT / path
    if not (checkout / '.git').exists():
        raise SystemExit(f'{path}: run npm run upstream:init first')
    require_clean(path)
    old = git('rev-parse', 'HEAD', cwd=checkout)
    if old != gitlink(path):
        raise SystemExit(f'{path}: unexpected checkout; run npm run upstream:init first')
    if not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_./-]*', ref):
        raise SystemExit('Expected a tag, branch or commit')
    # Reuse immutable local tags/SHAs offline; resolve branches against origin explicitly.
    candidate = ref if re.fullmatch('[0-9a-fA-F]{7,40}', ref) else f'refs/tags/{ref}'
    if subprocess.run(['git', 'rev-parse', '--verify', '--quiet', candidate + '^{commit}'],
                      cwd=checkout, stdout=subprocess.DEVNULL).returncode:
        git('fetch', '--no-tags', 'origin', ref, cwd=checkout)
        candidate = 'FETCH_HEAD'
    commit = git('rev-parse', '--verify', candidate + '^{commit}', cwd=checkout)
    previous_lock = LOCK.read_bytes() if path == POB else None
    if commit != old:
        git('checkout', '--detach', commit, cwd=checkout)
    try:
        require_clean(path)
        if path == POB:
            data = pob_lock(commit)
            if previous_lock != data.encode('utf-8'):
                LOCK.write_text(data, encoding='utf-8', newline='\n')
        git('add', '--', path)
    except (Exception, SystemExit):
        if previous_lock is not None and LOCK.read_bytes() != previous_lock:
            LOCK.write_bytes(previous_lock)
        if commit != old:
            git('checkout', '--detach', old, cwd=checkout)
        raise
    print(f'{path}: staged {commit}.')
    if path == POB:
        print('Run npm run pipeline:lua, then python scripts/build_poe2db_unique_catalog.py.')
        print('Review and commit pob-runtime.lock.json and public/data/poe2db-unique-catalog.json alongside the gitlink.')
    else:
        print('Run npm run pipeline:translations and review the changes before committing.')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('init')
    commands.add_parser('status')
    update = commands.add_parser('upgrade')
    update.add_argument('module', choices=MODULES)
    update.add_argument('ref')
    args = parser.parse_args()
    if args.command == 'upgrade':
        upgrade(MODULES[args.module], args.ref)
        return
    if args.command == 'init':
        for path in MODULES.values():
            gitlink(path)
            if (ROOT / path / '.git').exists():
                require_clean(path)
        git('submodule', 'update', '--init', '--checkout', '--', *MODULES.values())
    for path in MODULES.values():
        print(f'{path}: {check(path)}')


if __name__ == '__main__':
    main()
