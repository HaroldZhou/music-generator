# -*- coding: utf-8 -*-
"""Download missing instrument samples from University of Iowa MIS (post-2012, 24/96 stereo)
and normalize them to 44.1kHz/16bit mono-ish stereo WAV for this engine.

Usage: python tools/import_iowa.py [--only id] [--limit N]
Source: https://theremin.music.uiowa.edu/MIS.html  (site states: free for any project, no restrictions)
"""
import os, re, sys, json, struct, time, subprocess, urllib.request, urllib.parse, wave
from concurrent.futures import ThreadPoolExecutor
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'samples', 'iowa')
BASE = 'https://theremin.music.uiowa.edu/'

# id, page, filter token (None=all), mode, source-group
SPECS = [
    ('bassclarinet', 'MIS-Pitches-2012/MISBbBassClarinet2012.html', None, 'note'),
    ('basstrombone', 'MIS-Pitches-2012/MISBassTrombone2012.html', None, 'note'),
    ('altoflute',    'MIS-Pitches-2012/MISaltoflute2012.html', None, 'note'),
    ('bassflute',    'MIS-Pitches-2012/MISBassFlute2012.html', None, 'note'),
    ('marimba',      'MIS-Pitches-2012/MISMarimba2012.html', 'yarn', 'note'),
    ('vibraphone',   'MIS-Pitches-2012/MISVibraphone2012.html', 'sustain', 'note'),
    ('crotales',     'MIS-Pitches-2012/MISCrotales2012.html', None, 'note'),
    ('gong',         'MIS-Pitches-2012/MISGongsTamTams2012.html', '22tamtam', 'fixed'),
]

def read_ext(b):
    exp = struct.unpack('>H', b[0:2])[0]
    mant = int.from_bytes(b[2:10], 'big')
    sign = -1 if (exp & 0x8000) else 1
    exp &= 0x7fff
    if exp == 0 and mant == 0:
        return 0.0
    return sign * mant * (2.0 ** (exp - 16383 - 63))

def read_aiff(path):
    data = open(path, 'rb').read()
    if data[0:4] != b'FORM' or data[8:12] not in (b'AIFF', b'AIFC'):
        raise ValueError('not AIFF')
    pos, ch, bits, sr, frames, ssnd = 12, None, None, None, None, None
    while pos + 8 <= len(data):
        cid = data[pos:pos+4]; size = struct.unpack('>I', data[pos+4:pos+8])[0]; body = pos + 8
        if cid == b'COMM':
            ch = struct.unpack('>H', data[body:body+2])[0]
            frames = struct.unpack('>I', data[body+2:body+6])[0]
            bits = struct.unpack('>H', data[body+6:body+8])[0]
            sr = read_ext(data[body+8:body+18])
        elif cid == b'SSND':
            off = struct.unpack('>I', data[body:body+4])[0]
            ssnd = body + 8 + off
        pos = body + size + (size & 1)
    if ssnd is None or ch is None:
        raise ValueError('no data')
    n = frames * ch * (bits // 8)
    raw = data[ssnd:ssnd+n]
    if bits == 16:
        x = np.frombuffer(raw, dtype='>i2').astype(np.float32) / 32768.0
    elif bits == 24:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = (b[:, 0] << 16) | (b[:, 1] << 8) | b[:, 2]
        v = np.where(v >= 0x800000, v - 0x1000000, v)
        x = v.astype(np.float32) / 8388608.0
    elif bits == 32:
        x = np.frombuffer(raw, dtype='>i4').astype(np.float32) / 2147483648.0
    else:
        raise ValueError('bits %d' % bits)
    return x.reshape(-1, ch), int(round(sr)), bits

def lowpass_resample(x, sr_in, sr_out):
    if sr_in == sr_out:
        return x
    fc = 0.45 * min(sr_in, sr_out)
    N = 101
    n = np.arange(N) - (N - 1) / 2.0
    h = 2.0 * fc / sr_in * np.sinc(2.0 * fc / sr_in * n)
    h *= np.hamming(N)
    h /= h.sum()
    y = np.apply_along_axis(lambda c: np.convolve(c, h, mode='same'), 0, x)
    n_out = int(round(len(y) * sr_out / sr_in))
    idx = np.linspace(0, len(y) - 1, n_out)
    out = np.empty((n_out, x.shape[1]), dtype=np.float32)
    for c in range(x.shape[1]):
        out[:, c] = np.interp(idx, np.arange(len(y)), y[:, c])
    return out

def trim(x, sr):
    amp = np.max(np.abs(x), axis=1)
    thr = max(1e-4, amp.max() * 0.002)
    idx = np.where(amp > thr)[0]
    if len(idx) == 0:
        return x
    a = max(0, idx[0] - int(sr * 0.01)); b = min(len(x), idx[-1] + int(sr * 0.03))
    return x[a:b]

def write_wav16(path, x, sr):
    pcm = np.clip(x, -1.0, 1.0)
    pcm = (pcm * 32767.0).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(x.shape[1]); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm.tobytes())

def note_to_midi(name):
    m = re.match(r'^([A-G])([#b]?)(-?\d+)$', name)
    if not m: return None
    base = {'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}[m.group(1)]
    acc = 1 if m.group(2)=='#' else (-1 if m.group(2)=='b' else 0)
    return (int(m.group(3)) + 1) * 12 + base + acc

def plan(idn, page, token):
    html = subprocess.run(['curl', '-sfL', '--max-time', '40', BASE + page], capture_output=True).stdout.decode('utf-8', 'ignore')
    hrefs = re.findall(r'href="(\.\./sound files/MIS Pitches - 2014/[^"]+\.aif+)"', html)
    out = []
    for h in hrefs:
        fn = urllib.parse.unquote(h.split('/')[-1])
        if token and token not in fn:
            continue
        out.append((h, fn))
    return out

def main():
    only = None; limit = None
    if '--only' in sys.argv: only = sys.argv[sys.argv.index('--only')+1]
    if '--limit' in sys.argv: limit = int(sys.argv[sys.argv.index('--limit')+1])
    os.makedirs(OUT, exist_ok=True)
    fragpath = os.path.join(OUT, 'manifest.fragment.json')
    if os.path.exists(fragpath):
        fragment = json.load(open(fragpath, encoding='utf-8'))
    else:
        fragment = {'generated': '2026-12-06', 'source': 'IOWA-MIS', 'banks': {}}
    summary = []
    for idn, page, token, mode in SPECS:
        if only and idn != only:
            continue
        items = plan(idn, page, token)
        if limit: items = items[:limit]
        d = os.path.join(OUT, idn); os.makedirs(d, exist_ok=True)
        print('%-12s %3d files' % (idn, len(items)))
        def work(it):
            import subprocess
            h, fn = it
            url = urllib.parse.urljoin(BASE + page, (h).replace(' ', '%20'))
            tmp = os.path.join(d, fn)
            if os.path.exists(tmp) and os.path.getsize(tmp) > 10000:
                return fn
            part = tmp + '.part'
            for attempt in range(3):
                rc = subprocess.run(['curl', '-sfL', '--max-time', '90', '--retry', '2', '-o', part, url]).returncode
                if rc == 0 and os.path.exists(part) and os.path.getsize(part) > 10000:
                    os.replace(part, tmp)
                    return fn
                time.sleep(2)
            if os.path.exists(part):
                try: os.remove(part)
                except OSError: pass
            print('  [FAIL]', fn)
            return None
        with ThreadPoolExecutor(max_workers=4) as ex:
            files = [f for f in ex.map(work, items) if f]
            files = list(files) if isinstance(files, list) else list(files)
        rows = []
        for fn in files:
            dyn_m = re.search(r'\.(pp|mf|ff)\.', fn)
            dyn = dyn_m.group(1) if dyn_m else 'ff'
            nm = re.search(r'([A-G][#b]?-?\d)', fn)
            note = nm.group(1) if nm else 'hit'
            outname = ('%s_%s_%s.wav' % (idn, note, dyn))
            midi = note_to_midi(note) if mode == 'note' else None
            vel = {'pp': 0.25, 'mf': 0.6, 'ff': 0.9}.get(dyn, 0.8)
            outp = os.path.join(d, outname)
            if not os.path.exists(outp):
                x, sr, bits = read_aiff(os.path.join(d, fn))
                x = trim(x, sr)
                x = lowpass_resample(x, sr, 44100)
                write_wav16(outp, x, 44100)
            rows.append({'f': outname, 'midi': midi, 'vel': vel, 'rr': 1})
        fragment['banks'][idn] = {'dir': 'iowa/' + idn, 'mode': mode, 'samples': rows}
        summary.append((idn, len(rows)))
    with open(fragpath, 'w', encoding='utf-8') as f:
        json.dump(fragment, f, ensure_ascii=False, indent=1)
    print('done:', summary)

if __name__ == '__main__':
    main()
