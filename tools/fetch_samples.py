# -*- coding: utf-8 -*-
"""按乐器清单从 VSCO-2-CE（CC0）拉取真实乐器采样。

只取编制里真正会用到的技法层，避免把 3GB 全库拖下来。
每件乐器保留：长音（sus/susvib/susNV）+ 短音（stac/spic/pizz），
每个技法内部已自带多音区（每 1-2 个半音一个根音）与多力度层（v1/v2...）。

用法：python tools/fetch_samples.py [--dry]
"""
import json
import os
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'samples', 'vsco')
TREE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'vsco_tree.json')
BASE = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/'
# 直连 raw 在国内经常被掐到超时，走 ghproxy 镜像；失败再回退直连
MIRRORS = [
    'https://gh-proxy.com/https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/',
    'https://ghproxy.net/https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/',
    'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/',
]

# (仓库内乐器目录, 要取的技法子目录)
WANT = [
    ('Strings/Violin Section', ['susVib', 'Spic', 'Pizz']),
    ('Strings/Viola Section', ['susvib', 'spic', 'pizz']),
    ('Strings/Cello Section', ['susvib', 'spic', 'pizzT']),
    ('Strings/Solo Contrabass', ['SusVib', 'Pizz']),
    ('Strings/Solo Violin', ['Arco Vib', 'Pizz']),
    ('Woodwinds/Flute', ['susNV', 'stac', 'susvib']),
    ('Woodwinds/Oboe', ['Sus', 'Stacc']),
    ('Woodwinds/Clarinet', ['susLong', 'stac']),
    ('Woodwinds/Bassoon', ['sus', 'stac']),
    ('Woodwinds/Piccolo', ['Sus', 'Stac']),
    ('Brass/Trumpet', ['sus', 'stac']),
    ('Brass/F Horn', ['sus', 'stac']),
    ('Brass/Tenor Trombone', ['sus', 'stac']),
    ('Brass/Tuba', ['sus', 'stac']),
]


def plan(part=None):
    tree = json.load(open(TREE, encoding='utf-8'))['tree']
    blobs = [x for x in tree if x['type'] == 'blob' and x['path'].lower().endswith('.wav')]
    jobs = []
    for inst, techs in WANT:
        if part and not inst.startswith(part):
            continue
        for t in techs:
            prefix = inst + '/' + t + '/'
            hit = [x for x in blobs if x['path'].startswith(prefix)]
            if not hit:
                print('  [MISS] %s' % prefix)
                continue
            for x in hit:
                jobs.append((x['path'], x['size']))
            print('  %-42s %3d files %7.1f MB' % (prefix, len(hit), sum(h['size'] for h in hit) / 1048576))
    return jobs


def fetch(job):
    path, size = job
    # 落地路径：samples/vsco/<Strings|Woodwinds|Brass>/<乐器>/<技法>/<文件>
    dest = os.path.join(OUT, path.replace('/', os.sep))
    if os.path.exists(dest) and abs(os.path.getsize(dest) - size) <= 1024:
        return ('skip', path)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    q = urllib.parse.quote(path)
    tmp = dest + '.part'
    for base in MIRRORS:
        for attempt in range(2):
            try:
                req = urllib.request.Request(base + q, headers={'User-Agent': 'Mozilla/5.0'})
                with urllib.request.urlopen(req, timeout=60) as r, open(tmp, 'wb') as f:
                    while True:
                        chunk = r.read(1 << 16)
                        if not chunk:
                            break
                        f.write(chunk)
                if abs(os.path.getsize(tmp) - size) > 1024:
                    raise IOError('size mismatch %d vs %d' % (os.path.getsize(tmp), size))
                os.replace(tmp, dest)
                return ('ok', path)
            except Exception:  # noqa: BLE001
                if os.path.exists(tmp):
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
    return ('fail', path)


def main():
    dry = '--dry' in sys.argv
    part = None
    if '--part' in sys.argv:
        part = sys.argv[sys.argv.index('--part') + 1]
    jobs = plan(part)
    total = sum(j[1] for j in jobs)
    print('\nTOTAL %d files, %.1f MB' % (len(jobs), total / 1048576))
    if dry:
        return
    os.makedirs(OUT, exist_ok=True)
    ok = skip = fail = 0
    with ThreadPoolExecutor(max_workers=24) as ex:
        for i, (st, p) in enumerate(ex.map(fetch, jobs), 1):
            if st == 'ok':
                ok += 1
            elif st == 'skip':
                skip += 1
            else:
                fail += 1
                print('FAIL', p)
            if i % 50 == 0:
                print('  progress %d/%d (ok=%d skip=%d fail=%d)' % (i, len(jobs), ok, skip, fail))
    print('\nDONE ok=%d skip=%d fail=%d' % (ok, skip, fail))


if __name__ == '__main__':
    main()
