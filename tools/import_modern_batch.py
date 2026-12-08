# -*- coding: utf-8 -*-
"""Download and convert modern P0/P1 sample sources into 16bit WAV + manifest fragment.
Sources: XSXB (CC0 guzheng/xiao/suona), aliexpress-erhu (CC0), VCSL Pipe Organ (CC0), Boochi44 drum kits (CC0).
"""
import os, re, json, wave, subprocess, time, urllib.parse
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import soundfile as sf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.dl_modern')
os.makedirs(CACHE, exist_ok=True)
TREE = os.path.join(ROOT, '.tmp_check')
MIRROR = 'https://ghproxy.net/https://raw.githubusercontent.com/%s/%s/%s'

NOTE_BASE = {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']

def note_name(path):
    n = os.path.basename(path)
    m = re.search(r'([A-Ga-g])([#bs]?)(-?\d)', n)
    if not m: return None, None
    acc = '#' if m.group(2) in ('#','s') else ('b' if m.group(2)=='b' else '')
    letter = m.group(1).upper()
    name = letter + acc + m.group(3)
    midi = (int(m.group(3))+1)*12 + NOTE_BASE[letter] + (1 if acc=='#' else -1 if acc=='b' else 0)
    return name, midi

def num_name(n):
    midi = int(n)
    return NOTE_NAMES[midi % 12] + str(midi//12 - 1), midi

def read_tree(repo, branch, cache_name):
    p = os.path.join(TREE, cache_name + '.json')
    if not os.path.exists(p):
        out = subprocess.run(['curl','-sfL','--max-time','120','https://api.github.com/repos/%s/git/trees/%s?recursive=1' % (repo, branch)], capture_output=True).stdout
        open(p,'wb').write(out)
    d = json.load(open(p, encoding='utf-8'))
    return [x['path'] for x in d.get('tree',[]) if x.get('type')=='blob']

def download(repo, branch, rel, out):
    if os.path.exists(out) and os.path.getsize(out) > 1000: return True
    url = MIRROR % (repo, branch, urllib.parse.quote(rel))
    part = out + '.part'
    for i in range(3):
        rc = subprocess.run(['curl','-sfL','--max-time','180','-o',part,url]).returncode
        if rc == 0 and os.path.exists(part) and os.path.getsize(part) > 1000:
            os.replace(part, out); return True
        time.sleep(1.2)
    if os.path.exists(part):
        try: os.remove(part)
        except OSError: pass
    print('  [FAIL]', rel); return False

def write_wav16(out, x, sr):
    if x.ndim == 1: x = x.reshape(-1,1)
    if x.shape[1] > 2: x = x[:, :2]
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2')
    with wave.open(out, 'wb') as w:
        w.setnchannels(x.shape[1]); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())

def convert(src, out):
    x, sr = sf.read(src, always_2d=True, dtype='float32')
    write_wav16(out, x, sr)

def process_group(idn, repo, branch, paths, local_dir, mode='note', name_fn=None):
    odir = os.path.join(ROOT, 'samples', local_dir)
    os.makedirs(odir, exist_ok=True)
    print('%-8s %3d files' % (idn, len(paths)))
    rows = []
    def one(rel):
        base = os.path.basename(rel)
        dl = os.path.join(CACHE, idn, base)
        os.makedirs(os.path.dirname(dl), exist_ok=True)
        if not download(repo, branch, rel, dl): return None
        note, midi = (None, None)
        if name_fn: note, midi = name_fn(base)
        elif mode == 'note': note, midi = note_name(base)
        if mode == 'note' and midi is None:
            print('  skip no-note', base); return None
        vm = re.search(r'_v(\d)', base); tier = int(vm.group(1)) if vm else 1
        rm = re.search(r'rr(\d)', base, re.I); rr = int(rm.group(1)) if rm else 1
        outname = ('%s_%s_v%d_rr%d.wav' % (idn, note, tier, rr)) if mode=='note' else base
        outpath = os.path.join(odir, outname)
        if not os.path.exists(outpath):
            try: convert(dl, outpath)
            except Exception as e:
                print('  conv fail', base, e); return None
        return {'f': outname, 'midi': midi, 'tier': tier, 'rr': rr}
    with ThreadPoolExecutor(max_workers=8) as ex:
        rows = [r for r in ex.map(one, paths) if r]
    # normalize velocity tiers
    tiers = sorted({r['tier'] for r in rows})
    tmap = {t: (0.8 if len(tiers)==1 else 0.2 + 0.8*i/(len(tiers)-1)) for i,t in enumerate(tiers)}
    for r in rows: r['vel'] = round(tmap[r['tier']],3); r.pop('tier',None)
    return {idn: {'dir': local_dir, 'mode': mode, 'samples': rows}}

def main():
    fragment = {'generated':'2026-12-07','banks':{}}
    # XSXB
    xs = read_tree('sparklecatta-lang/XSXB-Band-Samples','main','xsxb')
    for idn, pred in [
        ('guzheng', lambda p: p.startswith('samples/guzheng/')),
        ('xiao', lambda p: p.startswith('samples/xiao/') and '_Sus_' in p),
        ('suona', lambda p: p.startswith('samples/suona-oboe/') and 'Oboe_Sus_' in p),
    ]:
        paths = [p for p in xs if pred(p) and p.lower().endswith('.flac')]
        name_fn = (lambda b: num_name(re.search(r'guzheng-(\d+)', b).group(1))) if idn=='guzheng' else None
        fragment['banks'].update(process_group(idn, 'sparklecatta-lang/XSXB-Band-Samples', 'main', paths, 'xsxb/'+idn, 'note', name_fn))
    # erhu
    eh = read_tree('sfzinstruments/aliexpress-erhu','main','erhu')
    paths = [p for p in eh if p.startswith('Samples/st/') and p.lower().endswith('.wav')]
    fragment['banks'].update(process_group('erhu','sfzinstruments/aliexpress-erhu','main',paths,'cc0/erhu','note',None))
    # organ
    vc = read_tree('sgossner/VCSL','master','vcsl')
    paths = [p for p in vc if 'Rode_Man3Open' in p and p.lower().endswith('.wav')]
    fragment['banks'].update(process_group('organ','sgossner/VCSL','master',paths,'vcsl/organ','note',None))
    # trap kit
    bpaths = read_tree('Boochi44/free-drum-samples','main','boochi')
    trap = {
      'tk_kick': ['drum-samples/01-hard-trap/kicks/hard-kick-01.wav','drum-samples/01-hard-trap/kicks/hard-kick-02.wav','drum-samples/01-hard-trap/kicks/hard-kick-03.wav'],
      'tk_snare': ['drum-samples/01-hard-trap/snares/hard-snare-01.wav','drum-samples/01-hard-trap/snares/hard-snare-02.wav','drum-samples/01-hard-trap/snares/hard-snare-03.wav'],
      'tk_clap': ['drum-samples/01-hard-trap/claps/clap-01.wav','drum-samples/01-hard-trap/claps/cl.wav'],
      'tk_hat': ['drum-samples/01-hard-trap/hi-hats/hi-hat-closed-01.wav','drum-samples/01-hard-trap/hi-hats/ch.wav'],
      'tk_openhat': ['drum-samples/01-hard-trap/open-hats/open-hat-01.wav'],
      'tk_rim': ['drum-samples/01-hard-trap/percs/perc-rimshot.wav'],
      'tk_cowbell': ['drum-samples/01-hard-trap/percs/perc-cowbell.wav'],
      'tk_tom': ['drum-samples/01-hard-trap/percs/perc-low-tom.wav'],
      'tk_crash': ['drum-samples/01-hard-trap/fx/fx-cymbal.wav','drum-samples/01-hard-trap/fx/cy5075.wav'],
      'tk_808': ['drum-samples/01-hard-trap/808s/808-bass-sub.wav','drum-samples/01-hard-trap/808s/808-bass-dist.wav','drum-samples/01-hard-trap/808s/808-dist-long.wav'],
    }
    for bank, rels in trap.items():
        odir = os.path.join(ROOT,'samples','boochi','trap',bank); os.makedirs(odir, exist_ok=True)
        rows=[]; rr=0
        for rel in rels:
            if rel not in bpaths:
                print('  missing', rel); continue
            dl = os.path.join(CACHE, 'trap', os.path.basename(rel)); os.makedirs(os.path.dirname(dl),exist_ok=True)
            if not download('Boochi44/free-drum-samples','main',rel,dl): continue
            rr += 1
            outname = '%s_%d.wav' % (bank, rr); outp = os.path.join(odir,outname)
            if not os.path.exists(outp):
                try: convert(dl,outp)
                except Exception as e: print('  conv fail',rel,e); continue
            rows.append({'f':outname,'midi':None,'vel':0.8,'rr':rr})
        fragment['banks'][bank] = {'dir':'boochi/trap/'+bank,'mode':'fixed','samples':rows}
    os.makedirs(os.path.join(ROOT,'samples','modern'), exist_ok=True)
    json.dump(fragment, open(os.path.join(ROOT,'samples','modern','manifest.fragment.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)
    print('banks', {k:len(v['samples']) for k,v in fragment['banks'].items()})

if __name__ == '__main__':
    main()
