/**
 * 流行编曲器 v3：动机发展的旋律 + 角色分工的配器 + 演奏法交给 phrasing 引擎。
 *
 * v2 的问题：旋律是「5 音动机按小节序号循环」，每小节都在重复同一句，
 * 没有模进、没有句尾气口，听感就是"一直在念经"。v3 把旋律交给 melody.mjs：
 * 4 小节一句，句间做模进/倒影/逆行，句尾留白，强拍落和弦音。
 *
 * 段落：Intro–Verse–Pre–Chorus–Inter–Verse2–Chorus2–Outro（46 小节）。
 */
import { SCALES, degreeToMidi, chordNotes, rng, clamp } from './theory.mjs';
import { MOTIFS, realizePhrase } from './melody.mjs';

const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'A', role: 'intro' },
  { name: 'verse1', bars: 8, prog: 'A', role: 'verse' },
  { name: 'pre1', bars: 4, prog: 'A', role: 'pre' },
  { name: 'chorus1', bars: 8, prog: 'B', role: 'chorus' },
  { name: 'inter', bars: 2, prog: 'B', role: 'inter' },
  { name: 'verse2', bars: 8, prog: 'A', role: 'verse2' },
  { name: 'chorus2', bars: 8, prog: 'B', role: 'chorus2' },
  { name: 'outro', bars: 4, prog: 'A', role: 'outro' },
];
const PROG = {
  A: [{ deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }, { deg: 2, q: 'maj' }, { deg: 6, q: 'maj' }],
  B: [{ deg: 5, q: 'maj7' }, { deg: 6, q: 'maj' }, { deg: 0, q: 'min7' }, { deg: 4, q: 'min' }],
};

export function composePop(opt = {}) {
  const keyMidi = opt.keyMidi != null ? opt.keyMidi : 57;
  const scaleName = opt.scale || 'minor';
  const scale = SCALES[scaleName];
  const tempo = opt.tempo || 96;
  const seed = opt.seed || 7;
  const r = rng(seed);
  const beat = 60 / tempo, bar = beat * 4;
  const notes = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (midi >= 0 && midi <= 127) notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  // 先铺满每小节的和弦信息，配器与旋律共用
  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    for (let b = 0; b < sec.bars; b++) {
      const barIdx = cursor + b;
      const c = PROG[sec.prog][barIdx % PROG[sec.prog].length];
      grid.push({
        sec, b, barIdx, t0: barIdx * bar,
        root: degreeToMidi(keyMidi, scale, c.deg),
        q: c.q,
      });
    }
    cursor += sec.bars;
  }

  // ── 旋律：4 小节一句，跨段落累积乐句序号，让变形逐句推进 ──
  let phraseNo = 0;
  const singSections = new Set(['pre', 'chorus', 'chorus2', 'verse2']);
  for (const sec of SECTIONS) {
    if (!singSections.has(sec.role)) continue;
    const isChorus = sec.role === 'chorus' || sec.role === 'chorus2';
    const secGrid = grid.filter(g => g.sec === sec);
    const motif = isChorus ? MOTIFS.lift : MOTIFS.lyric;
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const chords = slice.map(g => ({ root: g.root, q: g.q }));
      const line = realizePhrase({
        motif, scale, keyMidi,
        register: isChorus ? 24 : 12,
        bars: slice.length,
        beat,
        startTime: slice[0].t0,
        chords,
        velBase: isChorus ? 0.62 : 0.52,
        breath: 0.5,
        r,
        phraseIndex: phraseNo,
        isChorus,
      });
      for (const n of line) add('piano', n.midi, n.start, n.dur, n.vel, -0.06, { art: 'long' });
      // 副歌后半句加钟琴点描，把旋律轮廓再描一遍（高八度，轻）
      if (isChorus && p % 2 === 1) {
        for (const n of line) add('glock', n.midi + 12, n.start, n.dur * 0.8, n.vel * 0.24, 0.34);
      }
      phraseNo++;
    }
    // 第二遍副歌加对位声部：换动机、换音区、换乐器
    if (sec.role === 'chorus2') {
      for (let p = 0; p * 4 < sec.bars; p++) {
        const slice = secGrid.slice(p * 4, p * 4 + 4);
        if (!slice.length) break;
        const line = realizePhrase({
          motif: MOTIFS.answer, scale, keyMidi, register: 12,
          bars: slice.length, beat, startTime: slice[0].t0,
          chords: slice.map(g => ({ root: g.root, q: g.q })),
          velBase: 0.36, breath: 1.0, r,
          phraseIndex: phraseNo + 1, isChorus: false,
          plan: ['invert', 'identity'],
        });
        for (const n of line) add('afl', n.midi, n.start, n.dur, n.vel, -0.2, { art: 'long' });
        phraseNo++;
      }
    }
  }

  // ── 伴奏与节奏层 ──
  for (const g of grid) {
    const { sec, b, t0, root, q } = g;
    const chord = chordNotes(root, q);
    const role = sec.role;
    const chorus = role === 'chorus' || role === 'chorus2';
    const verse = role === 'verse' || role === 'verse2';

    // 钢琴：和声织体
    if (role === 'intro' || role === 'inter' || role === 'outro') {
      const seq = [0, 1, 2, 1, 0, 2, 1, 2];
      for (let k = 0; k < 8; k++) add('piano', chord[seq[k] % 3] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.3, 0.34, -0.22);
    } else if (verse) {
      const seq = [0, 1, 2, 1];
      for (let k = 0; k < 4; k++) add('piano', chord[seq[k]], t0 + k * beat, beat * 0.9, 0.4, -0.22);
    } else {
      for (const m of chord) add('piano', m, t0, bar * 0.94, 0.46, -0.22);
      if (chorus && b % 2 === 1) for (const m of chord) add('piano', m, t0 + 2 * beat, bar * 0.4, 0.38, -0.22);
    }

    // 竖琴：intro/verse/inter/outro 分解和弦
    if (role === 'intro' || role === 'inter' || role === 'outro') {
      for (let k = 0; k < 4; k++) add('harp', chord[[0, 1, 2, 1][k]] + 12, t0 + k * beat, beat * 0.9, 0.22, 0.34);
    }
    if (verse) for (let k = 0; k < 4; k++) add('harp', chord[[2, 1, 0, 1][k]] - 12, t0 + (k + 0.5) * beat, beat * 0.45, 0.18, 0.34);

    // 木吉他：verse 切分
    if (verse) for (let k = 0; k < 4; k++) add('guitar', chord[[0, 1, 2, 1][k]] + 12, t0 + (k + 0.5) * beat, beat * 0.5, 0.32, -0.42, { art: 'short' });

    // 电钢：verse/pre 中频垫
    if (role === 'verse' || role === 'pre') for (const m of chord) add('epiano', m, t0, bar * 0.96, 0.22, 0.06);

    // 弦乐：pre/chorus/verse2/outro 长音铺底
    if (role === 'pre' || chorus || role === 'verse2' || role === 'outro') {
      const st = chorus ? t0 + 0.04 * beat : t0;
      for (const m of chord) add('strings', m + 12, st, bar * 0.97, chorus ? 0.38 : 0.28, 0.3, { art: 'long' });
    }

    // 电吉他：副歌强力和弦 stab
    if (chorus) {
      for (const bt of [0, 1.5, 2.5]) {
        add('egtr', root - 12, t0 + (bt + 0.06) * beat, beat * 0.4, 0.48, -0.5, { art: 'short' });
        add('egtr', root - 5, t0 + (bt + 0.06) * beat, beat * 0.4, 0.42, -0.5, { art: 'short' });
      }
    }

    // 低音：verse 用弓弦拨奏，pre/副歌用电贝斯
    if (verse) add('bass', root - 24, t0, bar * 0.94, 0.72, 0, { art: 'long', sub: false });
    if (role === 'pre' || chorus) {
      add('ebass', root - 24, t0, bar * 0.94, 0.74, 0, { art: 'long' });
      if (chorus) {
        add('ebass', root - 24, t0 + 1.5 * beat, beat * 0.4, 0.48, 0, { art: 'short' });
        add('ebass', root - 17, t0 + 2.5 * beat, beat * 0.4, 0.53, 0, { art: 'short' });
        add('ebass', root - 12, t0 + 3.5 * beat, beat * 0.4, 0.48, 0, { art: 'short' });
      }
    }

    // 鼓
    if (verse || role === 'pre' || chorus) {
      const full = chorus || role === 'pre';
      add('drums', 36, t0, 0.12, full ? 0.85 : 0.58, 0, { piece: 'kick' });
      add('drums', 36, t0 + 2 * beat, 0.12, full ? 0.8 : 0.5, 0, { piece: 'kick' });
      if (full) {
        add('drums', 38, t0 + beat, 0.1, 0.7, 0.04, { piece: 'snare' });
        add('drums', 38, t0 + 3 * beat, 0.1, 0.72, 0.04, { piece: 'snare' });
      }
      for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, full ? 0.26 : 0.18, 0.28, { piece: 'hat' });
      if (chorus && b === 0) add('drums', 49, t0, 0.45, 0.48, -0.34, { piece: 'crash' });
    }

    // 色彩层
    if (chorus) {
      const arp = [0, 1, 2, 3, 2, 1];
      for (let k = 0; k < arp.length; k++) add('marimba', chord[arp[k] % chord.length] + 12, t0 + k * beat * 0.5, beat * 0.35, 0.22, 0.26);
      if (b % 2 === 1) add('glock', chord[2] + 24, t0, beat * 1.2, 0.14, 0.4);
      for (let k = 0; k < 4; k++) add('perc', 60, t0 + (k + 0.5) * beat, 0.08, 0.16, 0.44, { art: 'hit' });
    }
    if (role === 'chorus2' && b % 2 === 0) add('vibes', chord[2] + 24, t0, beat * 1.2, 0.16, 0.42);

    // 低音单簧管：inter 独奏
    if (role === 'inter') for (let k = 0; k < 4; k++) add('bcl', chord[[0, 2, 1, 0][k]], t0 + k * beat, beat * 0.9, 0.34, -0.34, { art: 'long' });

    // 过门
    if (b === sec.bars - 1 && (role === 'pre' || chorus)) {
      for (let k = 0; k < 3; k++) add('drums', 47, t0 + (3 + k * 0.33) * beat, 0.08, 0.42 + k * 0.08, 0.3, { piece: 'tomHigh' });
    }
  }

  return {
    name: 'pop', mix: 'pop', tempo, keyMidi, scale: scaleName,
    bars: cursor, duration: cursor * bar + 2.5,
    sections: SECTIONS.map((s, i) => ({ name: s.name, bars: s.bars, startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0) })),
    notes,
  };
}
