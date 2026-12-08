# -*- coding: utf-8 -*-
"""从 manifest 生成采样库说明文档，保证文档和实际文件永远一致。"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAN = os.path.join(ROOT, 'src', 'config', 'manifest.json')

# bank -> (乐器中文名, 技法, 来源)
META = {
    'piano': ('三角钢琴', '长音', 'VCSL Steinway B'),
    'epiano': ('电钢琴', '长音', 'VCSL TX81Z FM Piano'),
    'harp': ('竖琴', '拨弦', 'VCSL Concert Harp'),
    'strum': ('原声拨弦（Strumstick）', '拨弦', 'VCSL Strumstick'),
    'glock': ('钟琴', '敲击', 'VCSL Glockenspiel'),
    'xyl': ('木琴', '敲击', 'VCSL Xylophone'),
    'tubbell': ('管钟', '敲击', 'VCSL Tubular Bells'),
    'timpani': ('定音鼓', '敲击', 'VCSL Timpani 1'),
    'snare': ('小鼓', '敲击', 'VCSL Snare Drum Modern 1'),
    'tom': ('通鼓', '敲击', 'VCSL Tom 1'),
    'kick': ('大鼓 / 底鼓', '敲击', 'VCSL Bass Drum 1'),
    'hihat': ('踩镲', '敲击', 'VCSL Hi-Hat Cymbal'),
    'cymbal': ('吊镲', '敲击', 'VCSL Suspended Cymbal 1'),
    'tamb': ('铃鼓', '敲击', 'VCSL Tambourine 1'),
    'shaker': ('沙锤', '敲击', 'VCSL Shaker Small'),
    'claves': ('响板', '敲击', 'VCSL Claves'),
    'tri': ('三角铁', '敲击', 'VCSL Triangles'),
    'vlnSus': ('第一/第二小提琴（齐奏）', '连奏', 'VSCO Violin Section'),
    'vlnSpic': ('第一/第二小提琴（齐奏）', '断奏', 'VSCO Violin Section'),
    'vlnPizz': ('第一/第二小提琴（齐奏）', '拨弦', 'VSCO Violin Section'),
    'vlaSus': ('中提琴（齐奏）', '连奏', 'VSCO Viola Section'),
    'vlaSpic': ('中提琴（齐奏）', '断奏', 'VSCO Viola Section'),
    'vlaPizz': ('中提琴（齐奏）', '拨弦', 'VSCO Viola Section'),
    'vcSus': ('大提琴（齐奏）', '连奏', 'VSCO Cello Section'),
    'vcSpic': ('大提琴（齐奏）', '断奏', 'VSCO Cello Section'),
    'vcPizz': ('大提琴（齐奏）', '拨弦', 'VSCO Cello Section'),
    'cbSus': ('低音提琴', '连奏', 'VSCO Solo Contrabass'),
    'cbPizz': ('低音提琴', '拨弦', 'VSCO Solo Contrabass'),
    'svlnSus': ('独奏小提琴', '连奏', 'VSCO Solo Violin'),
    'svlnPizz': ('独奏小提琴', '拨弦', 'VSCO Solo Violin'),
    'flSus': ('长笛', '连奏', 'VSCO Flute'),
    'flVib': ('长笛', '揉音连奏', 'VSCO Flute'),
    'flStac': ('长笛', '断奏', 'VSCO Flute'),
    'obSus': ('双簧管', '连奏', 'VSCO Oboe'),
    'obStac': ('双簧管', '断奏', 'VSCO Oboe'),
    'clSus': ('单簧管', '连奏', 'VSCO Clarinet'),
    'clStac': ('单簧管', '断奏', 'VSCO Clarinet'),
    'bsnSus': ('巴松', '连奏', 'VSCO Bassoon'),
    'bsnStac': ('巴松', '断奏', 'VSCO Bassoon'),
    'piccSus': ('短笛', '连奏', 'VSCO Piccolo'),
    'piccStac': ('短笛', '断奏', 'VSCO Piccolo'),
    'tptSus': ('小号', '连奏', 'VSCO Trumpet'),
    'tptStac': ('小号', '断奏', 'VSCO Trumpet'),
    'hnSus': ('圆号', '连奏', 'VSCO F Horn'),
    'hnStac': ('圆号', '断奏', 'VSCO F Horn'),
    'tbnSus': ('长号', '连奏', 'VSCO Tenor Trombone'),
    'tbnStac': ('长号', '断奏', 'VSCO Tenor Trombone'),
    'tubaSus': ('大号', '连奏', 'VSCO Tuba'),
    'tubaStac': ('大号', '断奏', 'VSCO Tuba'),
    'bcl': ('低音单簧管', '长音', 'Iowa MIS'),
    'btbn': ('低音长号', '长音', 'Iowa MIS'),
    'afl': ('中音长笛', '长音', 'Iowa MIS'),
    'bfl': ('低音长笛', '长音', 'Iowa MIS'),
    'marimba': ('马林巴', '敲击', 'VCSL'),
    'vibes': ('颤音琴', '敲击', 'VCSL'),
    'gong': ('锣 / 大锣', '敲击', 'VCSL'),
    'crotales': ('古钹', '敲击', 'Iowa MIS'),
    'egtr': ('电吉他', '长音', 'Karoryfer ShinyGuitar'),
    'ebass': ('电贝斯', '长音', 'Karoryfer Growlybass'),
}


def main():
    m = json.load(open(MAN, encoding='utf-8'))
    rows = []
    total_files = 0
    for bank, info in m['banks'].items():
        s = info['samples']
        total_files += len(s)
        roots = sorted({x['midi'] for x in s if x['midi'] is not None})
        vels = len({x['vel'] for x in s})
        rrs = len({x['rr'] for x in s})
        name, art, src = META.get(bank, (bank, '-', '-'))
        rng = ('%d–%d' % (roots[0], roots[-1])) if roots else '固定音高'
        rows.append((name, art, src, len(roots), vels, rrs, len(s), rng))

    lines = [
        '# 采样库清单',
        '',
        '> 本文件由 `tools/gen_doc.py` 从 `src/config/manifest.json` 自动生成，与磁盘上的采样一一对应。',
        '',
        '## 总览',
        '',
        '| 项 | 值 |',
        '|---|---|',
        '| bank 数 | %d |' % len(rows),
        '| 采样文件 | %d |' % total_files,
        '| 位深/采样率 | 16bit / 44.1kHz（原始 24bit 已规范化） |',
        '| 授权 | CC0（VCSL / VSCO-2-CE / Karoryfer）+ Iowa MIS 站点无限制 |',
        '',
        '## 覆盖明细',
        '',
        '| 乐器 | 技法 | 来源 | 根音数 | 力度层 | RR | 文件 | MIDI 音域 |',
        '|---|---|---|---|---|---|---|---|',
    ]
    for r in rows:
        lines.append('| %s | %s | %s | %d | %d | %d | %d | %s |' % r)

    lines += [
        '',
        '## 规格说明',
        '',
        '- **多根音**：每 2–3 个半音一个录制根音，播放时只做 ≤1.5 半音变调，避免"拉伸失真"；',
        '- **多力度层**：同一根音有 2–4 个力度录制，按 velocity 选层并折算增益；',
        '- **多 RR**：同一音高同一力度有 1–2 次录制，连续重复音轮流使用；',
        '- **多技法**：弦乐有连奏/断奏/拨弦三套，木管铜管有连奏/断奏两套，编曲按音符时值自动切换；',
        '- **打击乐变体**：闭镲/开镲/镲心/镲边分别标记，不会互相串用。',
        '',
        '## 目录结构',
        '',
        '```',
        'samples/',
        '  vcsl/     钢琴、电钢、竖琴、拨弦、全部打击乐',
        '  vsco/',
        '    Strings/     Violin Section / Viola Section / Cello Section / Solo Contrabass / Solo Violin',
        '    Woodwinds/   Flute / Oboe / Clarinet / Bassoon / Piccolo',
        '    Brass/       Trumpet / F Horn / Tenor Trombone / Tuba',
        '```',
        '',
    ]
    out = os.path.join(ROOT, 'docs', 'sample-library.md')
    open(out, 'w', encoding='utf-8').write('\n'.join(lines))
    print('wrote', out, 'banks=%d files=%d' % (len(rows), total_files))


if __name__ == '__main__':
    main()
