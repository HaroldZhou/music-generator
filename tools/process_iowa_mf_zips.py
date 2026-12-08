# -*- coding: utf-8 -*-
import os, sys, re, zipfile, subprocess
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import import_iowa as m
import import_iowa_legacy as L

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'samples', 'iowa')
SPECS = {
 'bassclarinet': ('MISbassclarinet.html','BassClarinet.mf.zip'),
 'basstrombone': ('MISbasstrombone.html','BassTrombone.mf.zip'),
 'altoflute': ('MISaltoflute.html','AltoFlute.mf.zip'),
 'bassflute': ('MISbassflute.html','BassFlute.mf.zip'),
}
def run(idn):
    page, zipname = SPECS[idn]
    d = os.path.join(OUT, idn); os.makedirs(d, exist_ok=True)
    zpath = os.path.join(d, zipname)
    if not (os.path.exists(zpath) and os.path.getsize(zpath) > 100000):
        url = L.find_zip(page, zipname)
        if not url: print(idn,'no link'); return
        subprocess.run(['curl','-sfL','--max-time','240','-o',zpath,url])
    try:
        z = zipfile.ZipFile(zpath)
    except Exception as e:
        print(idn,'bad zip',e); return
    made = 0; seen=set()
    for fn in z.namelist():
        if not fn.lower().endswith(('.aiff','.aif')): continue
        stem = fn.rsplit('.',1)[0]
        mm = re.search(r'\.([A-G][#b]?-?\d)([A-G][#b]?-?\d)$', stem)
        if not mm: continue
        start = L.midi_of(mm.group(1)); end = L.midi_of(mm.group(2)); exp = end-start+1
        try:
            data = z.read(fn); tmp = os.path.join(d,'_tmp.aiff'); open(tmp,'wb').write(data)
            x, sr, bits = m.read_aiff(tmp); os.remove(tmp)
        except Exception as e:
            print('  read fail',fn,e); continue
        regs = L.split_notes(x, sr)
        if len(regs) != exp:
            print('  %s expected %d got %d' % (fn, exp, len(regs))); continue
        for idx,(a,b) in enumerate(regs):
            midi = start+idx
            outname = '%s_%s_mf.wav' % (idn, L.name_of(midi))
            if midi in seen or os.path.exists(os.path.join(d,outname)): continue
            s0=max(0, a*int(sr*0.01)-int(sr*0.01)); s1=min(len(x), b*int(sr*0.01)+int(sr*0.05))
            m.write_wav16(os.path.join(d,outname), x[s0:s1], sr); seen.add(midi); made+=1
    print(idn,'mf +',made)
if __name__=='__main__':
    for idn in (sys.argv[1:] or SPECS.keys()): run(idn)
