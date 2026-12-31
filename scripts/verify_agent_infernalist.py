"""Offline Q1/Q5 reference trials for the published level 95 Infernalist."""
import argparse
import base64
import hashlib
import json
import subprocess
import threading
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path

from verify_agent_five import EXE, RUNNER, LUA, EXTRA, TREE, GOLD, digest

SOURCE = 'https://pobb.in/OfGhc6YfAgd6'
XML_HASH = '50b76fa5db480e5dbb774c4fa01cd40a317b26aed742989046e0470a391a870a'
TARGET = GOLD.with_name('five-infernalist.json')
ROUTES = {
    'cold': ['56649', '41972', '2254', '48030', '62436'],
    'shield': ['2254', '48030', '62436', '517', '9642'],
}


def run(proc, xml):
    root = ET.fromstring(xml)
    spec = root.find('Tree/Spec')
    tree = json.loads(TREE.read_text(encoding='utf8'))['nodes']
    allocated = set(spec.get('nodes').split(','))
    common = allocated.difference(*[set(spec.find(k).get('nodes').split(','))
                                     for k in ('WeaponSet1', 'WeaponSet2')])
    if allocated - tree.keys() or len(allocated) != 166:
        raise ValueError('Tree index mismatch')
    if json.loads(proc.stdout.readline())['type'] != 'ready':
        raise RuntimeError('PoB unavailable')
    seq = 0

    def test(level, path):
        nonlocal seq
        seq += 1
        known = common.copy()
        for node in path:
            meta = tree[node]
            if (node in allocated or node in known or meta['type'] not in ('Normal','Notable')
                    or not known.intersection(meta['in'] + meta['out'])):
                raise ValueError('Invalid path at ' + node)
            known.add(node)
        trial = ET.fromstring(xml)
        trial.find('Build').set('level',str(level))
        trial.find('Tree/Spec').set('nodes',','.join([spec.get('nodes'),*path]))
        payload = dict(xml=ET.tostring(trial,encoding='unicode'), characterOnly=False,
                       calcMode='COMBAT', skillGroupId='xml:1:9', configOverrides={})
        proc.stdin.write(json.dumps(dict(id=seq,type='calculate',payload=payload))+'\n')
        proc.stdin.flush()
        response = json.loads(proc.stdout.readline())
        if response['id'] != seq or not response['data']['success']:
            raise ValueError('Calculation failed')
        data = response['data']['data']
        details = data['SkillDetails']
        if details['groupId'] != 'xml:1:9' or details['mode'] != 'COMBAT' or not details['totalDps']:
            raise ValueError('Invalid skill basis')
        return dict(level=level,nodes=path,dps=details['totalDps'],ehp=data['PowerStats']['TotalEHP'],
                    spirit=data['SpiritUnreserved'])

    return dict(source=SOURCE,xml_hash=XML_HASH,tree_hash=digest(TREE),skill='Comet',
                base=test(95,[]),levelOnly=test(100,[]),
                nodes={k:tree[k]['name'] for k in sorted(set(sum(ROUTES.values(),[])))},
                growth=[test(95+i,ROUTES['cold'][:i]) for i in range(1,6)],
                routes={k:test(95,v) for k,v in ROUTES.items()})


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('code',type=Path)
    parser.add_argument('--candidate',type=Path)
    args = parser.parse_args()
    xml = zlib.decompress(base64.urlsafe_b64decode(args.code.read_bytes().strip()+b'==='))
    if hashlib.sha256(xml).hexdigest() != XML_HASH:
        raise ValueError('Unexpected build revision')
    with subprocess.Popen([EXE,RUNNER,LUA,EXTRA],cwd=LUA,stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,text=True,encoding='utf8') as proc:
        timer = threading.Timer(180,proc.kill)
        timer.start()
        try:
            result = run(proc,xml)
        finally:
            timer.cancel()
            proc.kill()
    print(result['base'], result['routes'])
    if args.candidate:
        with args.candidate.open('x',encoding='utf8') as f:
            json.dump(result,f,indent=2,allow_nan=False)
            f.write('\n')
    elif result != json.loads(TARGET.read_text(encoding='utf8')):
        raise SystemExit('Infernalist reference changed')
