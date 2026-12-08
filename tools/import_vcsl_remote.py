# -*- coding: utf-8 -*-
"""Download selected VCSL instruments (CC0) from GitHub via ghproxy and convert to 16bit WAV.
Usage: python tools/import_vcsl_remote.py --only marimba
"""
import os, sys, json, struct, subprocess, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = 'sgossner/VCSL'
TREE_URL = 'https://api.github.com/repos/%s/git/trees/master?recursive=1' % REPO
MIRROR = 'https://gh-proxy.com/https://raw.githubusercontent.com/%s/master/' % REPO
SPECS = [
    ('marimba', 'Idiophones/Struck Idiophones/Marimba/', 'Marimba_hit_Outrigger_', 'note'),
    ('vibraphone', 'Idiophones/Struck Idiophones/Vibraphone/Hard Mallets/', 'Vibes_hard_', 'note'),
    ('gong', 'Idiophones/Struck Idiophones/Gong 1/', 'gong_', 'fixed'),
]

def read_wav(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'RIFF' and d[8:12] == b'WAVE'
    pos, fmt, ch, sr, bits, data, datasz = 12, None, None, None, None, None, None
    while pos + 8 <= len(d):
        cid = d[pos:pos+4]; sz = struct.unpack('<I', d[pos+4:pos+8])[0]; body = pos+8
        if cid == b'fmt ':
            fmt = struct.unpack('<H', d[body:body+2])[0]
            ch = struct.unpack('<H', d[body+2:body+4])[0]
            sr = struct.unpack('<I', d[body+4:body+8])[0]
            bits = struct.unpack('<H', d[body+14:body+16])[0]
        elif cid == b'data':
            data = body; datasz = sz; break
        pos = body + sz + (sz & 1)
    raw = d[data:data+datasz]
    if fmt == 3 and bits == 32:
        x = np.frombuffer(raw, dtype='<f4').astype(np.float32)
    elif bits == 16:
        x = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
    elif bits == 24:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:,0] | (b[:,1] << 8) | (b[:,2] << 16)
        v = np.where(v >= 0x800000, v - 0x1000000, v)
        x = v.astype(np.float32) / 8388608.0
    elif bits == 32:
        x = np.frombuffer(raw, dtype='<i4').astype(np.float32) / 2147483648.0
    else:
        raise ValueError('bits %d fmt %d' % (bits, fmt))
    return x.reshape(-1, ch), sr

def write_wav16(path, x, sr):
    pcm = (np.clip(x, -1, 1) * 32767.0).astype('<i2')
    import wave
    with wave.open(path, 'wb') as w:
        w.setnchannels(x.shape[1]); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())

def main():
    only = sys.argv[sys.argv.index('--only')+1] if '--only' in sys.argv else None
    tree = json.loads(subprocess.run(['curl','-sfL','--max-time','90',TREE_URL], capture_output=True).stdout.decode('utf-8'))
    blobs = [x['path'] for x in tree['tree'] if x['type'] == 'blob' and x['path'].lower().endswith('.wav')]
    for idn, pref, filt, mode in SPECS:
        if only and idn != only: continue
        files = [p for p in blobs if p.startswith(pref) and os.path.basename(p).startswith(filt)]
        files = [p for p in files if not os.path.basename(p).startswith('gong_2') and 'scrape' not in p]
        odir = os.path.join(ROOT, 'samples', 'vcsl', idn)
        os.makedirs(odir, exist_ok=True)
        print('%-10s %3d files' % (idn, len(files)))
        def work(p):
            fn = os.path.basename(p)
            out = os.path.join(odir, fn)
            if os.path.exists(out) and os.path.getsize(out) > 10000: return fn
            url = MIRROR + p.replace(' ', '%20')
            part = out + '.part'
            for a in range(3):
                rc = subprocess.run(['curl','-sfL','--max-time','120','-o',part,url]).returncode
                if rc == 0 and os.path.exists(part) and os.path.getsize(part) > 10000:
                    try:
                        x, sr = read_wav(part); write_wav16(out, x, sr); os.remove(part); return fn
                    except Exception as e:
                        print('  conv fail', fn, e); os.remove(part); return None
                time.sleep(2)
            print('  [FAIL]', fn); return None
        with ThreadPoolExecutor(max_workers=4) as ex:
            got = [f for f in ex.map(work, files) if f]
        print('  done', len(got))
if __name__ == '__main__':
    main()
