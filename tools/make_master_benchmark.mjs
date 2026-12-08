/**
 * Master-style arrangement benchmark（原创旋律；结构/配器按《晴天》公开解析的 ABABCB 模板）
 * G 大调，68.5 BPM；A 段吉他分解→B 段弦乐底色→逐段加鼓/贝斯/电吉他→C 段吉他 solo→尾段收。
 * 用法：node tools/make_master_benchmark.mjs
 */
import { writeFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { SCALES, degreeToMidi, chordNotes, rng, clamp } from '../src/composer/theory.mjs';

const TEMPO = 68.5, KEY = 55, SCALE = SCALES.major;
const beat = 60 / TEMPO, bar = beat * 4;
const PROG_A = [{ deg: 0, q: 'maj' }, { deg: 4, q: 'maj' }, { deg: 5, q: 'min' }, { deg: 3, q: 'maj' }];
const PROG_B = [{ deg: 3, q: 'maj' }, { deg: 0, q: 'maj' }, { deg: 4, q: 'maj' }, { deg: 5, q: 'min' }];
const PROG_C = [{ deg: 5, q: 'min' }, { deg: 3, q: 'maj' }, { deg: 0, q: 'maj' }, { deg: 4, q: 'maj' }];
const SECTIONS = [
  { name: 'intro', bars: 4, prog: PROG_A, set: 'intro' },
  { name: 'A1', bars: 8, prog: PROG_A, set: 'a1' },
  { name: 'B1', bars: 8, prog: PROG_B, set: 'b1' },
  { name: 'A2', bars: 8, prog: PROG_A, set: 'a2' },
  { name: 'B2', bars: 8, prog: PROG_B, set: 'b2' },
  { name: 'C', bars: 8, prog: PROG_C, set: 'solo' },
  { name: 'B3', bars: 8, prog: PROG_B, set: 'b3' },
  { name: 'outro', bars: 4, prog: PROG_A, set: 'outro' },
];
const notes = [];
console.log('stage: begin');
const add = (inst, midi, start, dur, vel, pan, extra) => { if (midi >= 0 && midi <= 127) notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {})); };
const MOTIF_A = [{ d: 4, b: 1 }, { d: 5, b: 0.5 }, { d: 4, b: 0.5 }, { d: 2, b: 1 }, { d: 0, b: 1 }];
const MOTIF_B = [{ d: 7, b: 1 }, { d: 9, b: 0.5 }, { d: 8, b: 0.5 }, { d: 7, b: 1 }, { d: 6, b: 1 }];
const MOTIF_C = [{ d: 7, b: 0.5 }, { d: 9, b: 0.5 }, { d: 11, b: 0.5 }, { d: 12, b: 0.5 }, { d: 11, b: 0.5 }, { d: 9, b: 0.5 }, { d: 7, b: 0.5 }, { d: 6, b: 0.5 }];

function melodyLine(set, barIdx, t0, root, q) {
  const isB = set === 'b1' || set === 'b2' || set === 'b3';
  const base = isB ? KEY + 24 : KEY + 12;
  const motif = isB ? MOTIF_B : MOTIF_A;
  const oct = isB ? 24 : 12;
  let pos = 0, mi = (barIdx * 2) % motif.length;
  while (pos < 4) {
    const m = motif[mi % motif.length]; const d = Math.min(m.b, 4 - pos);
    let midi = degreeToMidi(base, SCALE, m.d);
    if (pos === 0 || pos === 2) {
      const tones = chordNotes(root, q, oct);
      midi = tones.reduce((a, c) => Math.abs(c - midi) < Math.abs(a - midi) ? c : a, midi);
    }
    const strong = pos === 0 || pos === 2;
    add('piano', midi, t0 + pos * beat, d * beat * (strong ? 0.95 : 0.85), strong ? 0.58 : 0.52, 0.04, { art: 'long' });
    if (isB) add('glock', midi + 12, t0 + pos * beat, d * beat * 0.85, 0.14, 0.24);
    pos += d; mi++;
  }
}

let cursor = 0; const stats = [];
for (const sec of SECTIONS) {
  const startNotes = notes.length;
  for (let b = 0; b < sec.bars; b++) {
    const barIdx = cursor + b, t0 = barIdx * bar;
    const c = sec.prog[barIdx % sec.prog.length];
    const root = degreeToMidi(KEY, SCALE, c.deg);
    const chord = chordNotes(root, c.q, 0);
    const s = sec.set;
    // 木吉他：除 solo 段外全程分解（A 段是唯一主角）
    if (s !== 'solo' || b % 2 === 0) {
      const seq = [0, 1, 2, 1, 2, 0, 1, 2];
      for (let k = 0; k < 8; k++) add('guitar', chord[seq[k] % 3] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.25, s === 'intro' || s === 'a1' ? 0.44 : 0.3, -0.18);
    }
    // 钢琴旋律：intro 只点、A/B 主旋律、solo 让位
    if (s === 'a1' || s === 'a2' || s === 'b1' || s === 'b2' || s === 'b3') melodyLine(s, barIdx, t0, root, c.q);
    if (s === 'intro') add('piano', chord[0] + 12, t0 + 2 * beat, beat * 1.4, 0.28, 0.04);
    // 弦乐：B 段起进入作为底色
    if (s === 'b1' || s === 'b2' || s === 'b3' || s === 'solo' || s === 'outro') {
      const v = s === 'b1' ? 0.28 : 0.36;
      for (const m of chord) add('strings', m + 12, t0, bar * 0.96, v, 0.16, { art: 'long' });
    }
    // 贝斯：B 段起
    if (s === 'b1' || s === 'a2' || s === 'b2' || s === 'b3' || s === 'solo') {
      add('bass', root - 24, t0, bar * 0.94, 0.7, 0, { art: 'long', sub: false });
      if (s === 'b2' || s === 'b3' || s === 'solo') { add('bass', root - 24, t0 + 2 * beat, beat * 0.45, 0.5, 0, { art: 'short', sub: false }); add('bass', root - 17, t0 + 3 * beat, beat * 0.45, 0.48, 0, { art: 'short', sub: false }); }
    }
    // 电钢：第二遍 A 起
    if (s === 'a2' || s === 'b2' || s === 'b3') for (const m of chord) add('epiano', m, t0, bar * 0.95, 0.24, 0.02);
    // 电吉他：B2/B3 强力和弦 stab；solo 段 solo 线
    if (s === 'b2' || s === 'b3') { for (const bt of [0, 1.5, 2.5]) { add('egtr', root - 12, t0 + bt * beat, beat * 0.4, 0.38, -0.3, { art: 'short' }); add('egtr', root - 5, t0 + bt * beat, beat * 0.4, 0.32, -0.3, { art: 'short' }); } }
    if (s === 'solo') {
      let pos = 0, mi = (barIdx * 2) % MOTIF_C.length;
      while (pos < 4) { const m = MOTIF_C[mi % MOTIF_C.length]; const d = Math.min(m.b, 4 - pos); let midi = degreeToMidi(KEY + 12, SCALE, m.d); if (pos % 1 === 0) { const tones = chordNotes(root, c.q, 12); midi = tones.reduce((a, x) => Math.abs(x - midi) < Math.abs(a - midi) ? x : a, midi); } add('egtr', midi, t0 + pos * beat, d * beat * 0.9, 0.55, -0.24, { art: 'long' }); pos += d; mi++; }
    }
    // 鼓：A2/B2/C/B3 起；B1 只用轻 hat
    if (s === 'b1') { for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, 0.2, 0.2, { piece: 'hat' }); }
    if (s === 'a2' || s === 'b2' || s === 'b3' || s === 'solo') {
      add('drums', 36, t0, 0.12, 0.8, 0, { piece: 'kick' }); add('drums', 36, t0 + 2 * beat, 0.12, 0.7, 0, { piece: 'kick' });
      add('drums', 38, t0 + beat, 0.1, 0.62, 0.04, { piece: 'snare' }); add('drums', 38, t0 + 3 * beat, 0.1, 0.66, 0.04, { piece: 'snare' });
      for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, 0.24, 0.2, { piece: 'hat' });
      if (b === 0 && (s === 'b2' || s === 'b3')) add('drums', 49, t0, 0.45, 0.42, -0.3, { piece: 'crash' });
    }
    // 竖琴：intro/A1 点缀
    if (s === 'intro' || s === 'a1') { for (let k = 0; k < 4; k++) add('harp', chord[[1, 2, 1, 0][k]] + 24, t0 + k * beat, beat * 0.9, 0.2, 0.26); }
    // 收尾：outro 减鼓减贝斯，只留吉他与弦乐
  }
  stats.push({ name: sec.name, bars: sec.bars, startBar: cursor, notes: notes.length - startNotes });
  cursor += sec.bars;
}
const duration = cursor * bar + 3;
const score = { mix: 'modern', duration, sampleRate: 44100, notes };
const lib = new SampleLibrary();
const audio = renderScore(score, { library: lib });
writeFileSync('out/master_benchmark_v2.wav', encodeWav16(audio));
writeFileSync('out/master_benchmark_v2.score.json', JSON.stringify({ name: 'master_benchmark', tempo: TEMPO, barSec: bar, mix: 'modern', sections: stats, notes }));
console.log(JSON.stringify({ bars: cursor, notes: notes.length, duration: +duration.toFixed(1), sections: stats, instruments: audio.stats.instruments, peak: +audio.stats.peak.toFixed(3), rms: +audio.stats.rmsDb.toFixed(1) }));
