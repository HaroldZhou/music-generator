# -*- coding: utf-8 -*-
"""Split University of Iowa pre-2012 mf chromatic-scale zips into individual note WAVs,
adding a second velocity layer (mf) alongside the 2014 ff layer already in samples/iowa/<id>/.
Usage: python tools/import_iowa_legacy.py
"""
import os, sys, re, zipfile, struct, subprocess, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import import_iowa as m

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'samples', 'iowa')
BASE = 'https://theremin.music.uiowa.edu/'
SPECS = [
    ('bassclarinet', 'MISbassclarinet.html', 'BassClarinet.mf.zip'),
    ('basstrombone', 'MISbasstrombone.html', 'BassTrombone.mf.zip'),
    ('altoflute', 'MISaltoflute.html', 'AltoFlute.mf.zip'),
    ('bassflute', 'MISbassflute.html', 'BassFlute.mf.zip'),
]
NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
BASE_PC = {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
def midi_of(n):
    mm = re.match(r'^([A-G])([#b]?)(-?\d+)$', n)
    b = BASE_PC[mm.group(1)] + (1 if mm.group(2)=='#' else -1 if mm.group(2)=='b' else 0)
    return (int(mm.group(3))+1)*12 + b
def name_of(m):
    return NAMES[m % 12] + str(m // 12 - 1)

def find_zip(page, zipname):
    html = subprocess.run(['curl','-sfL','--max-time','40', BASE+page], capture_output=True).stdout.decode('utf-8','ignore')
    m2 = re.search(r'href="([^"]*'+re.escape(zipname)+r')"', html)
    if not m2: return None
    return urllib_join(BASE+page, m2.group(1))

def urllib_join(base, rel):
    import urllib.parse
    url = urllib.parse.urljoin(base, rel)
    return url.replace(' ', '%20')

def split_notes(x, sr):
    mono = np.abs(x).mean(axis=1)
    w = max(1, int(sr*0.01)); n = len(mono)//w
    env = np.array([mono[i*w:(i+1)*w].mean() for i in range(n)])
    thr = max(1e-5, env.max()*0.05)
    on = env > thr
    regs = []; i = 0
    while i < n:
        if on[i]:
            j = i
            while j < n and on[j]: j += 1
            while j < n:
                k = j
                while k < n and not on[k]: k += 1
                if k < n and (k-j) < 15:
                    j = k
                    while j < n and on[j]: j += 1
                else:
                    break
            if (j-i)*0.01 > 0.2: regs.append((i, j))
            i = j
        else:
            i += 1
    return regs

def main():
    for idn, page, zipname in SPECS:
        url = find_zip(page, zipname)
        if not url:
            print(idn, 'no zip link'); continue
        d = os.path.join(OUT, idn); os.makedirs(d, exist_ok=True)
        zpath = os.path.join(d, zipname)
        if not (os.path.exists(zpath) and os.path.getsize(zpath) > 100000):
            rc = subprocess.run(['curl','-sfL','--max-time','300','-o',zpath,url]).returncode
            if rc != 0:
                print(idn, 'download fail'); continue
        z = zipfile.ZipFile(zpath)
        made = 0; seen = set()
        for fn in z.namelist():
            if not fn.lower().endswith(('.aiff','.aif')): continue
            stem = fn.rsplit('.',1)[0]
            mm = re.search(r'\.([A-G][#b]?-?\d)([A-G][#b]?-?\d)$', stem)
            if not mm: continue
            start = midi_of(mm.group(1)); end = midi_of(mm.group(2)); exp = end-start+1
            data = z.read(fn); tmp = os.path.join(d, '_tmp.aiff'); open(tmp,'wb').write(data)
            x, sr, bits = m.read_aiff(tmp); os.remove(tmp)
            regs = split_notes(x, sr)
            if len(regs) != exp:
                print('  %s: expected %d regions, got %d (skip)' % (fn, exp, len(regs)))
                continue
            for idx, (a, b) in enumerate(regs):
                midi = start + idx
                outname = '%s_%s_mf.wav' % (idn, name_of(midi))
                if midi in seen or os.path.exists(os.path.join(d, outname)): continue
                s0 = max(0, a*int(sr*0.01) - int(sr*0.01)); s1 = min(len(x), b*int(sr*0.01) + int(sr*0.05))
                seg = x[s0:s1]
                m.write_wav16(os.path.join(d, outname), seg, sr)
                seen.add(midi); made += 1
        print('%-12s mf notes +%d' % (idn, made))
        try: os.remove(zpath)
        except OSError: pass

if __name__ == '__main__':
    main()
