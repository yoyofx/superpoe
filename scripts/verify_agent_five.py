"""Freeze PoB evidence without the Agent, its tools, or a model provider."""
import argparse
import copy
import hashlib
import json
import platform
import subprocess
import threading
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'scripts/spec/fixtures/stormweaver.xml'
TREE = ROOT / 'public/data/tree-web-1_0.json'
GOLD = ROOT / 'docs/ai-agent/five-baseline.json'
LUA = ROOT / 'public/pob-lua'
EXTRA = ROOT / 'public/superpoe-lua'
RUNNER = ROOT / 'native/pob-lua-runner.lua'
EXE = ROOT / ('native/bin/win32-x64/luajit.exe' if platform.system() == 'Windows'
              else 'native/bin/darwin-arm64/luajit')
PATHS = {'damage': ['4739','18845','55807','6686','51184'],
         'survival': ['44871','30346','34006','15408']}


def digest(path):
    h = hashlib.sha256()
    for p in sorted(path.rglob('*.lua')) if path.is_dir() else [path]:
        h.update(p.relative_to(ROOT).as_posix().encode() + b'\0')
        data = p.read_bytes()
        h.update(data if p == EXE else data.replace(b'\r\n', b'\n'))
    return h.hexdigest()


def controlled():
    root = ET.parse(FIXTURE).getroot()
    root.find('Build').set('level', '95')
    tree = root.find('Tree')
    tree.clear()
    tree.set('activeSpec', '1')
    ET.SubElement(tree, 'Spec', treeVersion='1_0', classId='6', classInternalId='7',
                  ascendClassId='1', ascendancyInternalId='Sorceress1', masteryEffects='', nodes='')
    return root


def verify_paths():
    tree = json.loads(TREE.read_text(encoding='utf8'))
    nodes = tree['nodes']
    for route in PATHS.values():
        allocated = {str(tree['constants']['classes']['6']['startNodeId'])}
        for key in route:
            node = nodes[key]
            if (key in allocated or node['type'] not in ('Normal','Notable')
                    or not allocated.intersection(node['in'] + node['out'])):
                raise ValueError('Invalid path at ' + key)
            allocated.add(key)


def benchmark(proc):
    seq = 0
    if json.loads(proc.stdout.readline())['type'] != 'ready':
        raise RuntimeError('PoB not ready')

    def measure(root, group, mode='COMBAT', boss=None):
        nonlocal seq
        seq += 1
        payload = dict(xml=ET.tostring(root, encoding='unicode'), characterOnly=False,
                       calcMode=mode, skillGroupId=group,
                       configOverrides={} if boss is None else {'enemyIsBoss': boss})
        proc.stdin.write(json.dumps(dict(id=seq, type='calculate', payload=payload)) + '\n')
        proc.stdin.flush()
        reply = json.loads(proc.stdout.readline())
        if reply['id'] != seq or not reply['data']['success']:
            raise RuntimeError(str(reply['data'].get('error', 'bad response'))[:180])
        data = reply['data']['data']
        d = data.get('SkillDetails') or {}
        values = {k:data.get(k,(data.get('PowerStats') or {}).get(k)) for k in ('TotalEHP','SpiritUnreserved','FireResist','ColdResist',
                  'LightningResist','ChaosResist','ManaRegen','PhysicalMaximumHitTaken',
                  'FireMaximumHitTaken','ColdMaximumHitTaken','LightningMaximumHitTaken','ChaosMaximumHitTaken')}
        same = d.get('groupId') == group and d.get('mode') == mode
        if values['TotalEHP'] is None or values['PhysicalMaximumHitTaken'] is None:
            raise ValueError('Missing defense metrics: ' + str(list(data.get('PowerStats',{}))[:24]))
        values.update(dps=d.get('totalDps') if same else None,
                      manaCost=d.get('manaPerSecondCost') if same else None)
        return values

    def evaluate(root, growth):
        groups = root.findall('Skills/SkillSet/Skill')
        scores = []
        for i, skill in enumerate(groups, 1):
            group = 'xml:1:' + str(i)
            try:
                trial = measure(root, group)
            except RuntimeError as error:
                if 'Skill group not found: ' + group not in str(error):
                    raise
                scores.append(dict(group=group,name=skill.find('Gem').get('nameSpec'),
                                   dps=None, unavailable='group_not_loaded'))
                continue
            scores.append(dict(group=group,name=skill.find('Gem').get('nameSpec'),dps=trial['dps']))
        ranks = sorted((s for s in scores if (s['dps'] or 0)>0), key=lambda s:-s['dps'])
        if not ranks:
            raise ValueError('No verified damage group')
        group = ranks[0]['group']
        index = int(group.split(':')[-1])-1
        result = dict(level=root.find('Build').get('level'),tree=root.find('Tree/Spec').get('treeVersion'),
                      selected=group,groups=scores,combat=measure(root, group),
                      unbuffed=measure(root, group, 'UNBUFFED'),
                      effective={key:measure(root,group,'EFFECTIVE',key) for key in ['None','Boss']},
                      removed={},disabled={})
        for name in ('Ring 1','Ring 2'):
            trial = copy.deepcopy(root)
            slot = trial.find(f'Items/ItemSet[@id="1"]/Slot[@name="{name}"]')
            if slot is None or slot.get('itemId')=='0':
                raise ValueError('Missing ring '+name)
            slot.set('itemId','0')
            result['removed'][name] = measure(trial,group)
        for j, gem in enumerate(groups[index].findall('Gem')):
            if j==0 or gem.get('enabled')=='false':
                continue
            trial = copy.deepcopy(root)
            trial.findall('Skills/SkillSet/Skill')[index].findall('Gem')[j].set('enabled','false')
            result['disabled'][gem.get('nameSpec')] = measure(trial,group)
        if growth:
            def allocate(level, route):
                trial = copy.deepcopy(root)
                trial.find('Build').set('level',str(level))
                trial.find('Tree/Spec').set('nodes',','.join(route))
                budget = 5 if level == 95 else level - 95
                return dict(level=level,nodes=route,remaining=budget-len(route),values=measure(trial,group))
            result['levelOnly'] = allocate(100,[])
            result['growth'] = [allocate(95+i,PATHS['damage'][:i]) for i in range(1,6)]
            result['routes'] = {k:allocate(95,v) for k,v in PATHS.items()}
        return result

    return dict(control=evaluate(controlled(),True),original=evaluate(ET.parse(FIXTURE).getroot(),False))


def validate(report):
    for key in ('control','original'):
        row = report[key]
        if len(row['groups']) != 17 or len(row['disabled']) != 5:
            raise ValueError('Review skill group or support coverage')
        for sample in [row['combat'],row['unbuffed'],*row['effective'].values(),
                       *row['removed'].values(),*row['disabled'].values()]:
            missing = [name for name,value in sample.items() if value is None]
            if missing:
                raise ValueError(f'{key} missing: {missing}')
    case = report['control']
    for plan in case['routes'].values():
        if plan['remaining'] < 0 or plan['values']['dps'] < case['combat']['dps']:
            raise ValueError('Fixed route violates budget or damage floor')
    if case['growth'][-1]['nodes'] != case['routes']['damage']['nodes']:
        raise ValueError('Damage path changed between levels')
    if case['growth'][-1]['values']['TotalEHP'] != case['levelOnly']['values']['TotalEHP']:
        raise ValueError('Re-evaluate EHP attribution for this tree')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--candidate', type=Path, help='Write a NEW candidate file for review')
    args = parser.parse_args()
    verify_paths()
    files = {p.relative_to(ROOT).as_posix():digest(p) for p in [FIXTURE,TREE,LUA,EXTRA,RUNNER,EXE]}
    with subprocess.Popen([EXE,RUNNER,LUA,EXTRA], cwd=LUA, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, encoding='utf8') as proc:
        guard = threading.Timer(300,proc.kill)
        guard.start()
        try:
            report = dict(inputs=files,**benchmark(proc))
        finally:
            guard.cancel()
            proc.kill()
    validate(report)
    if args.candidate:
        with args.candidate.open('x',encoding='utf8') as f:
            json.dump(report,f,ensure_ascii=False,indent=2,allow_nan=False)
            f.write('\n')
    elif report != json.loads(GOLD.read_text(encoding='utf8')):
        raise SystemExit('Baseline changed. Generate a separate --candidate and review inputs and values.')
    for k in ['control','original']:
        print(k,report[k]['selected'],report[k]['combat'])


if __name__ == '__main__':
    main()
