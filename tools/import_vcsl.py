# -*- coding: utf-8 -*-
"""把本地 VCSL（CC0）里新编制需要的乐器搬进本项目，并做体积规范化。

VCSL 原库是 24bit/44.1k 未裁剪的长采样（钢琴单音 31 秒），
全量拷进来光钢琴就 735MB。这里做三件事：
  1. 只取编制真正需要的乐器与技法；
  2. 按乐器特性裁剪尾长（钢琴 10s / 拨弦 6s / 打击 2.5s），末尾余弦淡出；
  3. 24bit → 16bit（回放信噪比仍 >96dB，体积减 1/3）。
目标：音色不变，体积从 ~1.2GB 降到 ~250MB。
"""
import json
import os
import struct
import wave

import numpy as np

SRC = r'E:/RuneSurvivor/vendor-samples/vcsl-full/VCSL-master'
DST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'samples', 'vcsl')

# (源目录, 目标子目录, 最长保留秒数, 是否递归, 文件名过滤)
PLAN = [
    ('Chordophones/Zithers/Grand Piano, Steinway B/Sus', 'piano', 10.0, True, None),
    ('Electrophones/TX81Z/FM Piano', 'epiano', 8.0, True, None),
    ('Chordophones/Composite Chordophones/Concert Harp', 'harp', 6.0, True, None),
    ('Chordophones/Composite Chordophones/Strumstick/Finger', 'strum', 4.0, True, None),
    ('Membranophones/Struck Membranophones/Timpani 1/Hit', 'timpani', 8.0, True, None),
    ('Membranophones/Struck Membranophones/Snare Drum, Modern 1', 'snare', 2.5, True, None),
    ('Membranophones/Struck Membranophones/Tom 1/Stick', 'tom', 2.5, True, None),
    ('Membranophones/Struck Membranophones/Bass Drum 1', 'bassdrum', 3.0, True, None),
    ('Idiophones/Struck Idiophones/Hi-Hat Cymbal', 'hihat', 2.0, True, None),
    ('Idiophones/Struck Idiophones/Suspended Cymbal 1', 'cymbal', 6.0, False, lambda n: '_hit' in n),
    # v1.16（O14）：crash 原来借的是 Suspended Cymbal 1 的 plain 击打（质心 654Hz，
    # 实为铜锣），改用 Clash Cymbals 1（两片对击，质心 8217）；ride 用 Suspended Cymbal 2 的 bell。
    # 裁到 3.5s / 3.0s：配 instruments.mjs 里 crash 的 maxLen 3.0，留 0.5s 余量。
    ('Idiophones/Struck Idiophones/Clash Cymbals 1', 'crash', 3.5, False, lambda n: '_short' not in n),
    ('Idiophones/Struck Idiophones/Suspended Cymbal 2', 'ride', 3.0, False, lambda n: 'hit_bell' in n),
    ('Idiophones/Struck Idiophones/Glockenspiel', 'glock', 4.0, True, None),
    ('Idiophones/Struck Idiophones/Xylophone/Hard Mallets', 'xyl', 3.0, True, None),
    ('Idiophones/Struck Idiophones/Tubular Bells 1', 'tubbell', 8.0, True, None),
    ('Idiophones/Struck Idiophones/Tambourine 1', 'tamb', 2.0, True, None),
    ('Idiophones/Struck Idiophones/Shaker, Small', 'shaker', 1.5, True, None),
    ('Idiophones/Struck Idiophones/Claves', 'claves', 1.5, True, None),
    ('Idiophones/Struck Idiophones/Triangles', 'tri', 3.0, False, lambda n: n.startswith('Triangle1_')),
]


def read_wav(path):
    with wave.open(path, 'rb') as w:
        ch, sr, sw, n = w.getnchannels(), w.getframerate(), w.getsampwidth(), w.getnframes()
        raw = w.readframes(n)
    if sw == 2:
        x = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768
    elif sw == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        v = np.where(v & 0x800000, v - 0x1000000, v)
        x = v.astype(np.float32) / 8388608
    elif sw == 4:
        x = np.frombuffer(raw, dtype='<i4').astype(np.float32) / 2147483648
    else:
        raise ValueError('unsupported width %d' % sw)
    return x.reshape(-1, ch), sr


def write_wav16(path, x, sr):
    x = np.clip(x, -1, 1)
    pcm = (x * 32767).astype('<i2').tobytes()
    ch = x.shape[1]
    with open(path, 'wb') as f:
        f.write(b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ')
        f.write(struct.pack('<IHHIIHH', 16, 1, ch, sr, sr * ch * 2, ch * 2, 16))
        f.write(b'data' + struct.pack('<I', len(pcm)) + pcm)


def trim(x, sr, max_sec):
    n = min(len(x), int(sr * max_sec))
    y = x[:n].copy()
    fade = min(int(sr * 0.35), n // 4)
    if fade > 1:
        y[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)[:, None] ** 2
    return y


def main():
    total_in = total_out = 0
    rows = []
    for src, dst, max_sec, recurse, filt in PLAN:
        sdir = os.path.join(SRC, src)
        if not os.path.isdir(sdir):
            print('[MISS]', src)
            continue
        odir = os.path.join(DST, dst)
        os.makedirs(odir, exist_ok=True)
        files = []
        if recurse:
            for r, _, fs in os.walk(sdir):
                files += [os.path.join(r, f) for f in fs if f.lower().endswith('.wav')]
        else:
            files = [os.path.join(sdir, f) for f in os.listdir(sdir) if f.lower().endswith('.wav')]
        files = [f for f in files if filt is None or filt(os.path.basename(f))]
        for f in sorted(files):
            x, sr = read_wav(f)
            total_in += os.path.getsize(f)
            y = trim(x, sr, max_sec)
            out = os.path.join(odir, os.path.basename(f))
            write_wav16(out, y, sr)
            total_out += os.path.getsize(out)
        rows.append({'dir': dst, 'files': len(files), 'mb': round(total_out / 1048576, 1)})
        print('  %-10s %4d files' % (dst, len(files)))
    print('\nIN %.0f MB -> OUT %.0f MB (%.0f%%)'
          % (total_in / 1048576, total_out / 1048576, 100 * total_out / max(total_in, 1)))
    json.dump(rows, open(os.path.join(DST, 'import-report.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
