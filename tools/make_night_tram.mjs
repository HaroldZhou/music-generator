/**
 * 新曲《夜行电车》：D 小调、88 BPM、R&B/夜行风格，60 小节。
 * 与旧曲不同：调性/速度/曲式/主奏音色（电钢+中音长笛+马林巴）全部不同。
 * 用法：node tools/make_night_tram.mjs
 */
import { writeFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { SCALES, degreeToMidi, chordNotes, chordBass, rng, clamp } from '../src/composer/theory.mjs';

const TEMPO = 88, KEY = 50, SCALE = SCALES.minor;
const beat = 60 / TEMPO, bar = beat * 4;
const PROG = {
  V: [{ deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }, { deg: 3, q: 'min7' }, { deg: 4, q: 'dom7' }],
  C: [{ deg: 2, q: 'maj9' }, { deg: 6, q: 'maj', inv: 1 }, { deg: 0, q: 'min7' }, { deg: 5, q: 'maj9' }],
  I: [{ deg: 0, q: 'min9' }, { deg: 5, q: 'maj9' }, { deg: 2, q: 'maj7', inv: 1 }, { deg: 6, q: 'maj', inv: 2 }],
  B: [{ deg: 3, q: 'min7' }, { deg: 4, q: 'dom7' }, { deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }],
  O: [{ deg: 5, q: 'maj7' }, { deg: 6, q: 'maj' }, { deg: 0, q: 'min9' }, { deg: 0, q: 'min9' }],
};
const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'I', role: 'intro' },
  { name: 'verse1', bars: 8, prog: 'V', role: 'verse' },
  { name: 'pre1', bars: 4, prog: 'V', role: 'pre' },
  { name: 'hook1', bars: 8, prog: 'C', role: 'hook' },
  { name: 'break', bars: 4, prog: 'B', role: 'break' },
  { name: 'verse2', bars: 8, prog: 'V', role: 'verse2' },
  { name: 'hook2', bars: 8, prog: 'C', role: 'hook2' },
  { name: 'bridge', bars: 4, prog: 'B', role: 'bridge' },
  { name: 'hook3', bars: 8, prog: 'C', role: 'hook3' },
  { name: 'outro', bars: 4, prog: 'O', role: 'outro' },
];
const notes = [];
const add = (inst, midi, start, dur, vel, pan, extra) => { if (midi >= 0 && midi <= 127) notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {})); };
const MOTIF_A = [{ d: 4, b: 1 }, { d: 5, b: 0.5 }, { d: 4, b: 0.5 }, { d: 2, b: 1 }, { d: 0, b: 1 }];
const MOTIF_B = [{ d: 7, b: 1 }, { d: 9, b: 0.5 }, { d: 8, b: 0.5 }, { d: 7, b: 1 }, { d: 6, b: 1 }];
const MOTIF_C = [{ d: 5, b: 1 }, { d: 7, b: 1 }, { d: 6, b: 1 }, { d: 4, b: 1 }];

function lead(sec, barIdx, t0, root, c) {
  const role = sec.role;
  const isHook = role.indexOf('hook') === 0;
  const isBridge = role === 'bridge';
  const motif = isHook ? MOTIF_B : (isBridge ? MOTIF_C : MOTIF_A);
  const base = isHook ? KEY + 24 : KEY + 12;
  const oct = isHook ? 24 : 12;
  const inst = isHook ? 'epiano' : 'afl';
  let pos = 0, mi = (barIdx * 2) % motif.length;
  while (pos < 4) {
    const m = motif[mi % motif.length]; const d = Math.min(m.b, 4 - pos);
    let midi = degreeToMidi(base, SCALE, m.d);
    if (pos === 0 || pos === 2) { const tones = chordNotes(root, c.q, oct, c.inv || 0); midi = tones.reduce((a, x) => Math.abs(x - midi) < Math.abs(a - midi) ? x : a, midi); }
    add(inst, midi, t0 + pos * beat, d * beat * 0.92, isHook ? 0.58 : 0.44, isHook ? 0.06 : -0.1, { art: 'long' });
    pos += d; mi++;
  }
}

let cursor = 0; const sections = [];
for (const sec of SECTIONS) {
  const startBar = cursor, startNotes = notes.length;
  for (let b = 0; b < sec.bars; b++) {
    const barIdx = cursor + b, t0 = barIdx * bar;
    const prog = PROG[sec.prog]; const c = prog[barIdx % prog.length];
    const root = degreeToMidi(KEY, SCALE, c.deg);
    const chord = chordNotes(root, c.q, 0, c.inv || 0);
    const bass = chordBass(root, c.q, 0, c.inv || 0) - 12;
    const role = sec.role;
    const hook = role.indexOf('hook') === 0;
    const verse = role === 'verse' || role === 'verse2';
    // 电钢：intro/verse 琶音；hook/pre 柱式
    if (role === 'intro' || role === 'outro') {
      const seq = [0, 1, 2, 1, 0, 2, 1, 2];
      for (let k = 0; k < 8; k++) add('epiano', chord[seq[k] % chord.length] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.3, 0.32, 0.04);
    } else if (verse) {
      const seq = [0, 1, 2, 3, 2, 1];
      for (let k = 0; k < 8; k++) add('epiano', chord[seq[k % seq.length] % chord.length] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 0.8, 0.34, 0.04);
    } else if (role === 'break') {
      for (let k = 0; k < 4; k++) add('epiano', chord[k % chord.length], t0 + k * beat, beat * 0.9, 0.24, 0.04);
    } else {
      for (const m of chord) add('epiano', m, t0, bar * 0.95, 0.4, 0.04);
    }
    // 电吉他：verse 切分；hook 强力和弦
    if (verse) { for (let k = 0; k < 4; k++) add('egtr', chord[[0,1,2,1][k]] + 12, t0 + (k + 0.5) * beat, beat * 0.45, 0.3, -0.3, { art: 'short' }); }
    if (hook) { for (const bt of [0, 1.5, 2.5]) { add('egtr', root - 12, t0 + (bt + 0.05) * beat, beat * 0.4, 0.44, -0.34, { art: 'short' }); add('egtr', root - 5, t0 + (bt + 0.05) * beat, beat * 0.4, 0.38, -0.34, { art: 'short' }); } }
    // 电贝斯
    if (verse || role === 'pre' || hook || role === 'bridge') {
      add('ebass', bass, t0, bar * 0.94, 0.74, 0, { art: 'long' });
      if (hook) { add('ebass', bass, t0 + 1.5 * beat, beat * 0.4, 0.5, 0, { art: 'short' }); add('ebass', bass + 7, t0 + 2.5 * beat, beat * 0.4, 0.52, 0, { art: 'short' }); add('ebass', bass + 12, t0 + 3.5 * beat, beat * 0.4, 0.48, 0, { art: 'short' }); }
    }
    // 弦乐
    if (role === 'pre' || hook || role === 'bridge' || role === 'verse2' || role === 'outro') { const st = hook ? t0 + 0.04 * beat : t0; for (const m of chord) add('strings', m + 12, st, bar * 0.97, hook ? 0.38 : 0.28, 0.18, { art: 'long' }); }
    // 马林巴：hook 琶音
    if (hook) { const seq = [0,1,2,3,2,1]; for (let k = 0; k < 8; k++) add('marimba', chord[seq[k % seq.length] % chord.length] + 12, t0 + 0.08 * beat + k * beat * 0.5, beat * 0.35, 0.22, 0.14, { art: 'long' }); }
    // 竖琴/颤音琴
    if (role === 'intro' || role === 'break' || role === 'outro') { for (let k = 0; k < 4; k++) add('harp', chord[[1,2,1,0][k]] + 12, t0 + k * beat, beat * 0.9, 0.2, 0.24); }
    if (role === 'break' && b % 2 === 1) add('vibes', chord[2] + 24, t0, beat * 1.2, 0.2, 0.26, { art: 'hit' });
    // 钟琴
    if ((role === 'hook2' || role === 'hook3') && b % 2 === 0) add('glock', chord[2] + 24, t0, beat * 1.2, 0.16, 0.24);
    // 中音长笛对位：bridge
    if (role === 'bridge') { for (let k = 0; k < 4; k++) add('afl', chord[[3,2,1,0][k]] + 12, t0 + (k + 0.5) * beat, beat * 0.6, 0.28, -0.12, { art: 'long' }); }
    // 鼓
    if (verse) {
      add('drums', 36, t0, 0.12, 0.56, 0, { piece: 'kick' }); add('drums', 36, t0 + 2 * beat, 0.12, 0.5, 0, { piece: 'kick' });
      for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, 0.2, 0.18, { piece: 'hat' });
    }
    if (role === 'pre' || hook) {
      add('drums', 36, t0, 0.12, 0.82, 0, { piece: 'kick' }); add('drums', 36, t0 + 2 * beat, 0.12, 0.78, 0, { piece: 'kick' });
      add('drums', 38, t0 + beat, 0.1, 0.68, 0.04, { piece: 'snare' }); add('drums', 38, t0 + 3 * beat, 0.1, 0.7, 0.04, { piece: 'snare' });
      for (let k = 0; k < 8; k++) add('drums', 42, t0 + k * beat * 0.5, 0.05, k % 2 ? 0.18 : 0.26, 0.18, { piece: 'hat' });
      if (hook && b === 0) add('drums', 49, t0, 0.45, 0.42, -0.3, { piece: 'crash' });
    }
    if (role === 'bridge') { add('drums', 36, t0, 0.2, 0.6, 0, { piece: 'kick' }); add('drums', 38, t0 + 2 * beat, 0.2, 0.55, 0.04, { piece: 'snare' }); }
    if (role === 'break' && b >= 2) { for (let k = 0; k < 4; k++) add('drums', 47, t0 + k * beat, 0.08, 0.3 + k * 0.06, 0.22, { piece: 'tomHigh' }); }
    if (hook) for (let k = 0; k < 4; k++) add('perc', 60, t0 + (k + 0.5) * beat, 0.08, 0.16, 0.3, { art: 'hit' });
    // 旋律
    if (verse || role === 'pre' || role === 'bridge' || hook) lead(sec, barIdx, t0, root, c);
    if (role === 'hook3') { for (let k = 0; k < 8; k += 2) add('glock', chord[2] + 24, t0 + k * beat * 0.5, beat * 0.8, 0.12, 0.24); }
    // 过门
    if (b === sec.bars - 1 && (role === 'pre' || hook)) for (let k = 0; k < 3; k++) add('drums', 47, t0 + (3 + k * 0.33) * beat, 0.08, 0.4 + k * 0.08, 0.22, { piece: 'tomHigh' });
    if (role === 'bridge' && b === 0) add('gong', 48, t0, bar * 0.9, 0.42, 0.2, { art: 'hit' });
  }
  sections.push({ name: sec.name, bars: sec.bars, startBar, notes: notes.length - startNotes });
  cursor += sec.bars;
}
const duration = cursor * bar + 3;
const score = { name: 'night_tram', mix: 'modern', tempo: TEMPO, keyMidi: KEY, scale: 'minor', bars: cursor, duration, sections, notes };
const lib = new SampleLibrary();
const audio = renderScore(score, { library: lib });
writeFileSync('out/night_tram.wav', encodeWav16(audio));
writeFileSync('out/night_tram.score.json', JSON.stringify({ name: 'night_tram', tempo: TEMPO, barSec: bar, mix: 'modern', sections, notes }));
console.log(JSON.stringify({ bars: cursor, notes: notes.length, duration: +duration.toFixed(1), sections, instruments: audio.stats.instruments, peak: +audio.stats.peak.toFixed(3), rms: +audio.stats.rmsDb.toFixed(1) }));
