# -*- coding: utf-8 -*-
"""Download Karoryfer CC0 electric guitar / electric bass subsets from GitHub via ghproxy.
Usage: python tools/import_karoryfer_remote.py [--only egtr|ebass]
"""
import os, sys, json, subprocess, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import import_vcsl_remote as V

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPECS = {
 'egtr': ('karoryfer.shinyguitar', lambda p: '/electric/' in p and '_vl' in p and '_rr1_' in p),
 'ebass': ('karoryfer.growlybass', lambda p: p.startswith('sustain/') and 'rr1' in p),
}
def main():
    only = sys.argv[sys.argv.index('--only')+1] if '--only' in sys.argv else None
    for idn, (repo, filt) in SPECS.items():
        if only and idn != only: continue
        tree = json.loads(subprocess.run(['curl','-sfL','--max-time','90','https://api.github.com/repos/sfzinstruments/%s/git/trees/master?recursive=1' % repo], capture_output=True).stdout.decode('utf-8'))
        files = [x['path'] for x in tree['tree'] if x['type']=='blob' and x['path'].lower().endswith('.wav') and filt(x['path'])]
        odir = os.path.join(ROOT, 'samples', 'karoryfer', idn); os.makedirs(odir, exist_ok=True)
        print('%-6s %s %3d files' % (idn, repo, len(files)))
        def work(p):
            fn = os.path.basename(p); out = os.path.join(odir, fn)
            if os.path.exists(out) and os.path.getsize(out) > 10000: return fn
            url = 'https://ghproxy.net/https://raw.githubusercontent.com/sfzinstruments/%s/master/%s' % (repo, p.replace(' ', '%20'))
            part = out + '.part'
            for a in range(3):
                rc = subprocess.run(['curl','-sfL','--max-time','180','-o',part,url]).returncode
                if rc == 0 and os.path.exists(part) and os.path.getsize(part) > 10000:
                    try:
                        x, sr = V.read_wav(part); V.write_wav16(out, x, sr); os.remove(part); return fn
                    except Exception as e:
                        print('  conv fail', fn, e); os.remove(part); return None
                time.sleep(2)
            print('  [FAIL]', fn); return None
        with ThreadPoolExecutor(max_workers=4) as ex:
            got = [f for f in ex.map(work, files) if f]
        print('  done', len(got))
if __name__ == '__main__':
    main()
