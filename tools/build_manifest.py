# -*- coding: utf-8 -*-
"""扫描 samples/ 生成 manifest.json —— 引擎只认这份清单。

每件乐器在采样库里是一到多个 bank（音区/技法），每个 bank 里每个采样都带：
  midi  根音（fixed 类打击乐为 null）
  vel   力度层归一化位置 0..1（同一 bank 内按层数均分）
  rr    轮播序号（同根音同力度的多次录制）
引擎据此做「就近根音 + 力度插值 + RR 轮播」，这是避免机关枪重复音的来源。
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLES = os.path.join(ROOT, 'samples')

NOTE_RE = re.compile(r'(?:^|_)([A-G])([#b]?)(-?\d)(?:_|$|\.)')
VL_RE = re.compile(r'_(?:vl|v)(\d)(?:_|$)')
DYN_RE = re.compile(r'_(ppp|pp|p|mp|mf|f|ff|fff|soft|mid|hard|loud|quiet)\d*(?:_|$)', re.I)
RR_RE = re.compile(r'(?:rr|RR)(\d)')

BASE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}

# 各采样库对八度的记法不一致，由 tools/calibrate.mjs 实测得出：
#   VSCO-2-CE 全库用 C3=261.6 的记法（比标准低一个八度）；
#   VCSL 的钟琴 / 木琴 / Strumstick 同理；
#   VCSL 钢琴、电钢、竖琴、管钟用标准记法。
# 按规则判定而不是逐条列 bank —— 逐条列漏一个，整件乐器就跑调一个八度。
VSCO_OCTAVE_SHIFT = 12
VCSL_OCTAVE_SHIFT = {'glock': 12, 'xyl': 12, 'strum': 12}


def octave_shift(bank, rel):
    if rel.startswith('vsco/'):
        return VSCO_OCTAVE_SHIFT
    return VCSL_OCTAVE_SHIFT.get(bank, 0)

# 同一 bank 里常混着不同击法（闭镲/开镲/镲心/镲边、单击/滚奏），
# 必须打上变体标签，否则闭镲会被开镲随机替换，鼓组听起来忽长忽短。
VARIANT_RULES = [
    (r'HiHat_Close|HiHat_HitC', 'closed'),
    (r'HiHat_HitO', 'open'),
    (r'HiHat_HitLoose', 'loose'),
    (r'hit_bell|_bell_', 'bell'),
    (r'hit_edge|_edge_', 'edge'),
    (r'hit_stick', 'stick'),
]


def variant_of(name):
    for pat, v in VARIANT_RULES:
        if re.search(pat, name, re.I):
            return v
    return None

BANKS = [
    ('piano', 'vcsl/piano', 'note'),
    ('epiano', 'vcsl/epiano', 'note'),
    ('harp', 'vcsl/harp', 'note'),
    ('strum', 'vcsl/strum', 'note'),
    ('glock', 'vcsl/glock', 'note'),
    ('xyl', 'vcsl/xyl', 'note'),
    ('tubbell', 'vcsl/tubbell', 'note'),
    ('timpani', 'vcsl/timpani', 'fixed'),
    ('snare', 'vcsl/snare', 'fixed'),
    ('tom', 'vcsl/tom', 'fixed'),
    ('kick', 'vcsl/bassdrum', 'fixed'),
    ('hihat', 'vcsl/hihat', 'fixed'),
    ('cymbal', 'vcsl/cymbal', 'fixed'),
    # v1.16（O14）：原来的 crash 用的是 susCymb1 的 plain 单次击打，
    # 实测质心 654Hz、52% 能量在 1k、41% 在 500Hz —— 那是一件**大吊镲/铜锣**，
    # 不是 crash。换成 VCSL Clash Cymbals 1（两片对击，质心 8217、8k 24%、16k 44%）。
    ('crash', 'vcsl/crash', 'fixed'),
    # ride：原来的 ride 借的是 susCymb1 的 bell（质心 4068、衰减 0.97s），
    # 换成 susCymb2 的 bell（质心 5186、4k 37%、8k 31%、衰减 0.18s）——
    # 更短更亮，"叮"的定位感更清楚，才像 ride 的镲帽而不是敲钟。
    ('ride', 'vcsl/ride', 'fixed'),
    ('tamb', 'vcsl/tamb', 'fixed'),
    ('shaker', 'vcsl/shaker', 'fixed'),
    ('claves', 'vcsl/claves', 'fixed'),
    ('tri', 'vcsl/tri', 'fixed'),
    ('vlnSus', 'vsco/Strings/Violin Section/susVib', 'note'),
    ('vlnSpic', 'vsco/Strings/Violin Section/Spic', 'note'),
    ('vlnPizz', 'vsco/Strings/Violin Section/Pizz', 'note'),
    ('vlaSus', 'vsco/Strings/Viola Section/susvib', 'note'),
    ('vlaSpic', 'vsco/Strings/Viola Section/spic', 'note'),
    ('vlaPizz', 'vsco/Strings/Viola Section/pizz', 'note'),
    ('vcSus', 'vsco/Strings/Cello Section/susvib', 'note'),
    ('vcSpic', 'vsco/Strings/Cello Section/spic', 'note'),
    ('vcPizz', 'vsco/Strings/Cello Section/pizzT', 'note'),
    ('cbSus', 'vsco/Strings/Solo Contrabass/SusVib', 'note'),
    ('cbPizz', 'vsco/Strings/Solo Contrabass/Pizz', 'note'),
    ('svlnSus', 'vsco/Strings/Solo Violin/Arco Vib', 'note'),
    ('svlnPizz', 'vsco/Strings/Solo Violin/Pizz', 'note'),
    ('flSus', 'vsco/Woodwinds/Flute/susNV', 'note'),
    ('flVib', 'vsco/Woodwinds/Flute/susvib', 'note'),
    ('flStac', 'vsco/Woodwinds/Flute/stac', 'note'),
    ('obSus', 'vsco/Woodwinds/Oboe/Sus', 'note'),
    ('obStac', 'vsco/Woodwinds/Oboe/Stacc', 'note'),
    ('clSus', 'vsco/Woodwinds/Clarinet/susLong', 'note'),
    ('clStac', 'vsco/Woodwinds/Clarinet/stac', 'note'),
    ('bsnSus', 'vsco/Woodwinds/Bassoon/sus', 'note'),
    ('bsnStac', 'vsco/Woodwinds/Bassoon/stac', 'note'),
    ('piccSus', 'vsco/Woodwinds/Piccolo/Sus', 'note'),
    ('piccStac', 'vsco/Woodwinds/Piccolo/Stac', 'note'),
    ('tptSus', 'vsco/Brass/Trumpet/sus', 'note'),
    ('tptStac', 'vsco/Brass/Trumpet/stac', 'note'),
    ('hnSus', 'vsco/Brass/F Horn/sus', 'note'),
    ('hnStac', 'vsco/Brass/F Horn/stac', 'note'),
    ('tbnSus', 'vsco/Brass/Tenor Trombone/sus', 'note'),
    ('tbnStac', 'vsco/Brass/Tenor Trombone/stac', 'note'),
    ('tubaSus', 'vsco/Brass/Tuba/sus', 'note'),
    ('tubaStac', 'vsco/Brass/Tuba/stac', 'note'),
    # University of Iowa MIS（2014，ff 单层，已转 44.1k/16bit WAV）
    ('bcl', 'iowa/bassclarinet', 'note'),
    ('btbn', 'iowa/basstrombone', 'note'),
    ('afl', 'iowa/altoflute', 'note'),
    ('bfl', 'iowa/bassflute', 'note'),
    ('marimba', 'vcsl/marimba', 'note'),
    ('vibes', 'vcsl/vibraphone', 'note'),
    ('gong', 'vcsl/gong', 'fixed'),
    ('crotales', 'iowa/crotales', 'note'),
    ('egtr', 'karoryfer/egtr', 'note'),
    ('ebass', 'karoryfer/ebass', 'note'),
    # ---- modern additions ----
    ('guzheng', 'xsxb/guzheng', 'note'),
    ('xiao', 'xsxb/xiao', 'note'),
    ('suona', 'xsxb/suona', 'note'),
    ('erhu', 'cc0/erhu', 'note'),
    ('organ', 'vcsl/organ', 'note'),
    ('tk_kick', 'boochi/trap/tk_kick', 'fixed'),
    ('tk_snare', 'boochi/trap/tk_snare', 'fixed'),
    ('tk_clap', 'boochi/trap/tk_clap', 'fixed'),
    ('tk_hat', 'boochi/trap/tk_hat', 'fixed'),
    ('tk_openhat', 'boochi/trap/tk_openhat', 'fixed'),
    ('tk_rim', 'boochi/trap/tk_rim', 'fixed'),
    ('tk_cowbell', 'boochi/trap/tk_cowbell', 'fixed'),
    ('tk_tom', 'boochi/trap/tk_tom', 'fixed'),
    ('tk_crash', 'boochi/trap/tk_crash', 'fixed'),
    ('tk_808', 'boochi/trap/tk_808', 'fixed'),
    ('prepiano', 'cc0/prepiano', 'note'),
    ('wurli', 'cc0/wurli', 'note'),
    ('cp80', 'cc0/cp80', 'note'),
]

DYN_VAL = {'pp': 1, 'p': 2, 'mp': 3, 'mf': 4, 'f': 5, 'ff': 6,
           'quiet': 1, 'soft': 2, 'mid': 3, 'hard': 5, 'loud': 5}


def note_to_midi(letter, acc, octv):
    m = BASE[letter] + (1 if acc == '#' else -1 if acc == 'b' else 0)
    return (int(octv) + 1) * 12 + m


def parse(name, mode):
    stem = name[:-4]
    midi = None
    if mode == 'note':
        mt = NOTE_RE.search('_' + stem + '_')
        if mt:
            midi = note_to_midi(mt.group(1), mt.group(2), mt.group(3))
    # 力度层：优先 vl/v 数字，其次 pp..ff 文字
    tier = None
    m = VL_RE.search('_' + stem + '_')
    if m:
        tier = int(m.group(1))
    else:
        m = DYN_RE.search('_' + stem + '_')
        if m:
            tier = DYN_VAL.get(m.group(1).lower())
    rr = 0
    m = RR_RE.search(stem)
    if m:
        rr = int(m.group(1))
    else:
        # 结尾的 _1 / _01 也当轮播序号（KSHarp_A2_mf1 的 1、glock_loud_C5_01 的 01）
        m = re.search(r'(\d+)$', stem)
        if m and len(m.group(1)) <= 2:
            rr = int(m.group(1))
    return midi, tier, rr


def main():
    manifest = {'generated': '', 'banks': {}}
    report = []
    for bank, rel, mode in BANKS:
        d = os.path.join(SAMPLES, rel.replace('/', os.sep))
        if not os.path.isdir(d):
            print('[MISS]', rel)
            continue
        rows = []
        for f in sorted(os.listdir(d)):
            if not f.lower().endswith('.wav'):
                continue
            # 滚奏采样不能当单次敲击用
            if 'roll' in f.lower() and bank in ('tom', 'snare', 'timpani'):
                continue
            midi, tier, rr = parse(f, mode)
            if midi is not None:
                midi += octave_shift(bank, rel)
            rows.append({'f': f, 'midi': midi, 'tier': tier, 'rr': rr, 'var': variant_of(f)})
        # 力度层归一化：本 bank 内出现的层排序后均分到 (0.2 .. 1.0)
        tiers = sorted({r['tier'] for r in rows if r['tier']})
        tmap = {t: (0.8 if len(tiers) == 1 else 0.2 + 0.8 * i / (len(tiers) - 1)) for i, t in enumerate(tiers)}
        for r in rows:
            r['vel'] = round(tmap.get(r['tier'], 0.6), 3)
            del r['tier']
            if r['var'] is None:
                del r['var']
        manifest['banks'][bank] = {'dir': rel, 'mode': mode, 'samples': rows}
        roots = len({r['midi'] for r in rows if r['midi'] is not None})
        report.append((bank, len(rows), roots, len(tiers)))

    out = os.path.join(ROOT, 'src', 'config', 'manifest.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(',', ':'))
    print('%-10s %5s %6s %5s' % ('bank', 'files', 'roots', 'vel'))
    for b, n, r, v in report:
        print('%-10s %5d %6d %5d' % (b, n, r, v))
    print('\nbanks=%d  files=%d  -> %s' % (len(report), sum(r[1] for r in report), out))


if __name__ == '__main__':
    main()
