/**
 * 现代国风 / Trap 编曲器（D 小调、88 BPM、60 小节）。
 *
 * 这首曲子的原型是 tools/make_china_trap.mjs 里手写的《夜行电车》，提升为一等编曲器后修了三件事：
 *  1. 旋律换成 4 小节一句的动机发展（原来逐小节循环同一句）；
 *  2. 音区重新分配 —— 原来古筝/管风琴/二胡/唢呐全挤在 5-6 八度，单八度超载 24.6%；
 *     现在按"低音铺底 / 中音织体 / 高音色彩"分层；
 *  3. 声像拉开 —— 这首用的 XSXB/BOOCHI 采样几乎全是单声道，声像再挤在中间，
 *     M/S 加宽也救不回来（原来 stereoCorr 0.99，等于单声道）。
 */
import { SCALES, degreeToMidi, chordNotes, chordBass, rng, clamp } from './theory.mjs';
import { MOTIFS, realizePhrase } from './melody.mjs';

const TEMPO = 88;
const KEY = 50;                     // D3
const SCALE = SCALES.minor;
const PROG = {
  V: [{ deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }, { deg: 3, q: 'min7' }, { deg: 4, q: 'dom7' }],
  C: [{ deg: 2, q: 'maj9' }, { deg: 6, q: 'maj', inv: 1 }, { deg: 0, q: 'min7' }, { deg: 5, q: 'maj9' }],
  I: [{ deg: 0, q: 'min9' }, { deg: 5, q: 'maj9' }, { deg: 2, q: 'maj7', inv: 1 }, { deg: 6, q: 'maj', inv: 2 }],
  B: [{ deg: 3, q: 'min7' }, { deg: 4, q: 'dom7' }, { deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }],
  O: [{ deg: 5, q: 'maj7' }, { deg: 6, q: 'maj' }, { deg: 0, q: 'min9' }, { deg: 0, q: 'min9' }],
};
const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'I', role: 'intro', dyn: 0.55 },
  { name: 'verse1', bars: 8, prog: 'V', role: 'verse', dyn: 0.72 },
  { name: 'pre1', bars: 4, prog: 'V', role: 'pre', dyn: 0.82 },
  { name: 'hook1', bars: 8, prog: 'C', role: 'hook', dyn: 1.0 },
  { name: 'break', bars: 4, prog: 'B', role: 'break', dyn: 0.6 },
  { name: 'verse2', bars: 8, prog: 'V', role: 'verse2', dyn: 0.74 },
  { name: 'hook2', bars: 8, prog: 'C', role: 'hook2', dyn: 1.0 },
  { name: 'bridge', bars: 4, prog: 'B', role: 'bridge', dyn: 0.7 },
  { name: 'hook3', bars: 8, prog: 'C', role: 'hook3', dyn: 1.0 },
  { name: 'outro', bars: 4, prog: 'O', role: 'outro', dyn: 0.5 },
];

export function composeTrap(opt = {}) {
  const tempo = opt.tempo || TEMPO;
  const seed = opt.seed || 3;
  const r = rng(seed);
  const beat = 60 / tempo, bar = beat * 4;
  const notes = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (midi < 0 || midi > 127) return;
    notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    for (let b = 0; b < sec.bars; b++) {
      const barIdx = cursor + b;
      const c = PROG[sec.prog][barIdx % PROG[sec.prog].length];
      grid.push({ sec, b, barIdx, t0: barIdx * bar, c, root: degreeToMidi(KEY, SCALE, c.deg) });
    }
    cursor += sec.bars;
  }

  // ── 旋律：主歌箫、副歌古筝（弹拨与吹管的句法不同，交给 phrasing 分族处理） ──
  let phraseNo = 0;
  for (const sec of SECTIONS) {
    if (!['verse', 'pre', 'hook', 'verse2', 'hook2', 'bridge', 'hook3'].includes(sec.role)) continue;
    const isHook = sec.role.startsWith('hook');
    const secGrid = grid.filter(g => g.sec === sec);
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const line = realizePhrase({
        motif: isHook ? MOTIFS.lift : MOTIFS.lyric,
        scale: SCALE, keyMidi: KEY,
        register: isHook ? 24 : 12,
        bars: slice.length, beat,
        startTime: slice[0].t0,
        chords: slice.map(g => ({ root: g.root, q: g.c.q })),
        velBase: isHook ? 0.6 : 0.46,
        breath: isHook ? 0.5 : 0.75,
        r, phraseIndex: phraseNo, isChorus: isHook,
      });
      const inst = isHook ? 'guzheng' : 'xiao';
      for (const n of line) add(inst, n.midi, n.start, n.dur, n.vel, isHook ? -0.55 : -0.3, { art: 'long' });
      phraseNo++;
    }
  }

  // ── 伴奏与节奏 ──
  for (const g of grid) {
    const { sec, b, t0, root, c } = g;
    const role = sec.role;
    const hook = role.startsWith('hook');
    const verse = role === 'verse' || role === 'verse2';
    const chord = chordNotes(root, c.q, 0, c.inv || 0);
    const bass = chordBass(root, c.q, 0, c.inv || 0) - 12;

    // 古筝织体：中音区（octave 4-5），intro/verse 分解，hook 柱式
    if (role === 'intro' || role === 'outro') {
      const seq = [0, 1, 2, 1, 0, 2, 1, 2];
      for (let k = 0; k < 8; k++) add('guzheng', chord[seq[k] % chord.length] + 12 + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.3, 0.3, -0.5);
    } else if (verse) {
      const seq = [0, 1, 2, 3, 2, 1];
      for (let k = 0; k < 8; k++) add('guzheng', chord[seq[k % seq.length] % chord.length] + 12 + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 0.8, 0.32, -0.5);
    } else if (role === 'break') {
      for (let k = 0; k < 4; k++) add('guzheng', chord[k % chord.length] + 12, t0 + k * beat, beat * 0.9, 0.22, -0.5);
    } else {
      for (const m of chord) add('guzheng', m + 12, t0, bar * 0.95, 0.36, -0.5);
    }

    // 管风琴：低音铺底（octave 3-4），不要和古筝抢中音
    if (role === 'pre' || hook || role === 'bridge' || role === 'verse2' || role === 'outro') {
      const st = hook ? t0 + 0.04 * beat : t0;
      for (const m of chord) add('organ', m, st, bar * 0.97, hook ? 0.3 : 0.24, 0.75, { art: 'long' });
    }

    // 二胡：高音色彩（octave 6），hook 里做琶音
    if (hook) {
      const seq = [0, 1, 2, 3, 2, 1];
      for (let k = 0; k < 8; k++) add('erhu', chord[seq[k % seq.length] % chord.length] + 24, t0 + 0.08 * beat + k * beat * 0.5, beat * 0.35, 0.2, 0.95, { art: 'long' });
    }

    // 唢呐：低音区强力和弦 stab（octave 2-3），负责"炸"
    if (verse) {
      for (let k = 0; k < 4; k++) add('suona', chord[[0, 1, 2, 1][k]], t0 + (k + 0.5) * beat, beat * 0.45, 0.28, 0.85, { art: 'short' });
    }
    if (hook) {
      for (const bt of [0, 1.5, 2.5]) {
        add('suona', root, t0 + (bt + 0.05) * beat, beat * 0.4, 0.42, 0.85, { art: 'short' });
        add('suona', root + 7, t0 + (bt + 0.05) * beat, beat * 0.4, 0.36, 0.85, { art: 'short' });
      }
    }

    // 低音：电贝斯 + 808（hook 双低音，808 只补 sub）
    if (verse || role === 'pre' || hook || role === 'bridge') {
      add('ebass', bass, t0, bar * 0.94, 0.7, 0, { art: 'long' });
      if (hook) add('eight08', bass, t0, bar * 0.9, 0.38, 0, { art: 'long' });
      if (hook) {
        add('ebass', bass, t0 + 1.5 * beat, beat * 0.4, 0.48, 0, { art: 'short' });
        add('ebass', bass + 7, t0 + 2.5 * beat, beat * 0.4, 0.5, 0, { art: 'short' });
        add('ebass', bass + 12, t0 + 3.5 * beat, beat * 0.4, 0.46, 0, { art: 'short' });
      }
    }

    // 竖琴 / 电钢：色彩
    if (role === 'intro' || role === 'break' || role === 'outro') {
      for (let k = 0; k < 4; k++) add('harp', chord[[1, 2, 1, 0][k]] + 12, t0 + k * beat, beat * 0.9, 0.18, 0.6);
    }
    if (role === 'break' && b % 2 === 1) add('cp80', chord[2] + 24, t0, beat * 1.2, 0.18, 0.65, { art: 'hit' });
    if (hook && b % 2 === 0) add('glock', chord[2] + 36, t0, beat * 1.2, 0.13, 0.8);
    if (role === 'hook3') for (let k = 0; k < 8; k += 2) add('glock', chord[2] + 36, t0 + k * beat * 0.5, beat * 0.8, 0.1, 0.8);

    // 鼓
    if (verse) {
      add('trapkit', 36, t0, 0.12, 0.54, 0, { piece: 'kick' });
      add('trapkit', 36, t0 + 2 * beat, 0.12, 0.48, 0, { piece: 'kick' });
      for (let k = 0; k < 8; k += 2) add('trapkit', 42, t0 + k * beat * 0.5, 0.05, 0.18, 0.24, { piece: 'hat' });
    }
    if (role === 'pre' || hook) {
      add('trapkit', 36, t0, 0.12, 0.8, 0, { piece: 'kick' });
      add('trapkit', 36, t0 + 2 * beat, 0.12, 0.76, 0, { piece: 'kick' });
      add('trapkit', 38, t0 + beat, 0.1, 0.66, 0.04, { piece: 'snare' });
      add('trapkit', 38, t0 + 3 * beat, 0.1, 0.68, 0.04, { piece: 'snare' });
      for (let k = 0; k < 8; k++) add('trapkit', 42, t0 + k * beat * 0.5, 0.05, k % 2 ? 0.16 : 0.24, 0.24, { piece: 'hat' });
      if (hook && b === 0) add('trapkit', 49, t0, 0.45, 0.4, -0.34, { piece: 'crash' });
    }
    if (role === 'bridge') {
      add('trapkit', 36, t0, 0.2, 0.58, 0, { piece: 'kick' });
      add('trapkit', 38, t0 + 2 * beat, 0.2, 0.52, 0.04, { piece: 'snare' });
      if (b === 0) add('impact', 48, t0, bar * 0.9, 0.4, 0.2, { art: 'hit' });
    }
    if (role === 'break' && b >= 2) {
      for (let k = 0; k < 4; k++) add('trapkit', 47, t0 + k * beat, 0.08, 0.28 + k * 0.06, 0.26, { piece: 'tomHigh' });
    }
    if (hook) for (let k = 0; k < 4; k++) add('perc', 60, t0 + (k + 0.5) * beat, 0.08, 0.14, 0.7, { art: 'hit' });
    if (b === sec.bars - 1 && (role === 'pre' || hook)) {
      for (let k = 0; k < 3; k++) add('trapkit', 47, t0 + (3 + k * 0.33) * beat, 0.08, 0.38 + k * 0.08, 0.26, { piece: 'tomHigh' });
    }
  }

  // 段落力度：hook 拉满，break/outro 收下来，动态才有对比
  for (const n of notes) {
    const barIdx = Math.floor(n.start / bar + 1e-6);
    const g = grid[barIdx];
    const dyn = g ? g.sec.dyn : 0.7;
    n.vel = clamp(n.vel * dyn, 0.03, 1);
  }

  return {
    name: 'trap', mix: 'wide', tempo, keyMidi: KEY, scale: 'minor',
    bars: cursor, duration: cursor * bar + 3,
    sections: SECTIONS.map((s, i) => ({ name: s.name, bars: s.bars, startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0) })),
    notes,
  };
}
