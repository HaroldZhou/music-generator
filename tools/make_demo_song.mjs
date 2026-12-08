/**
 * 纯采样混音版：移除所有非采样合成器声部（pad/lead 及贝斯 sub 合成层），
 * 旋律改由钢琴（+终段钟琴加倍）承担，弦乐/电钢/竖琴补中频与织体。
 * 用法：node tools/make_demo_song.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { SCALES, degreeToMidi, chordNotes, rng, clamp } from '../src/composer/theory.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const TEMPO = 78;
const KEY = 57;
const SCALE = SCALES.minor;
const beat = 60 / TEMPO;
const bar = beat * 4;
const PROG = [{ deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }, { deg: 2, q: 'maj' }, { deg: 6, q: 'maj' }];
const SECTIONS = [
  { name: 'intro', bars: 4, intensity: 0.15 },
  { name: 'verse1', bars: 8, intensity: 0.4 },
  { name: 'pre1', bars: 4, intensity: 0.6 },
  { name: 'chorus1', bars: 8, intensity: 0.9 },
  { name: 'inter', bars: 2, intensity: 0.3 },
  { name: 'verse2', bars: 8, intensity: 0.45 },
  { name: 'pre2', bars: 4, intensity: 0.65 },
  { name: 'chorus2', bars: 8, intensity: 0.95 },
  { name: 'bridge', bars: 6, intensity: 0.75 },
  { name: 'chorus3', bars: 8, intensity: 1.0 },
  { name: 'outro', bars: 4, intensity: 0.3 },
];
const notes = [];
function add(inst, midi, start, dur, vel, pan, extra) {
  if (midi < 0 || midi > 127) return;
  notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel: vel == null ? 0.6 : vel, pan: pan || 0 }, extra || {}));
}
const r = rng(20001107);
const motif = [];
let d0 = 4;
for (let i = 0; i < 8; i++) {
  d0 = clamp(d0 + (r() < 0.6 ? (r() < 0.5 ? 1 : -1) : (r() < 0.5 ? 2 : -2)), 0, 9);
  motif.push({ deg: d0, beats: r() < 0.3 ? 1.5 : (r() < 0.6 ? 1 : 0.5) });
}
let cursor = 0;
for (const sec of SECTIONS) {
  for (let b = 0; b < sec.bars; b++) {
    const barIdx = cursor + b;
    const t0 = barIdx * bar;
    const c = PROG[barIdx % PROG.length];
    const root = degreeToMidi(KEY, SCALE, c.deg);
    const chord = chordNotes(root, c.q, 0);
    const I = sec.intensity;
    const isChorus = sec.name.indexOf('chorus') === 0;
    const isIntro = sec.name === 'intro';
    const isVerse = sec.name.indexOf('verse') === 0;
    const isBridge = sec.name === 'bridge';
    // 贝斯：纯采样 cbPizz，关闭正弦 sub 合成层
    if (!isIntro) {
      add('bass', root - 24, t0, bar * 0.95, 0.78, 0, { art: 'long', sub: false });
      if (I >= 0.7) add('bass', root - 17, t0 + 2 * beat, beat * 0.9, 0.55, 0, { art: 'short', sub: false });
    }
    // 钢琴：和声织体（采样）
    if (isIntro) {
      const seq = [0, 1, 2, 1, 0, 2, 1, 2];
      for (let k = 0; k < 8; k++) add('piano', chord[seq[k] % 3] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.4, 0.40, -0.12);
    } else if (isVerse) {
      const seq = [0, 1, 2, 1];
      for (let k = 0; k < 4; k++) add('piano', chord[seq[k]], t0 + k * beat, beat * 0.9, 0.44, -0.12);
    } else {
      for (const m of chord) add('piano', m, t0, bar * 0.94, 0.48, -0.12);
      if (I >= 0.8) for (const m of chord) add('piano', m, t0 + 2 * beat, bar * 0.4, 0.38, -0.12);
    }
    // 电钢：中频垫（采样）
    if (sec.name === 'verse2' || isBridge) for (const m of chord) add('epiano', m + 12, t0, bar * 0.96, 0.33, 0.04);
    if ((isChorus || sec.name.indexOf('pre') === 0) && I >= 0.55) for (const m of chord) add('epiano', m, t0, bar * 0.97, 0.25, 0.02);
    // 竖琴：流动织体（采样）
    if (isIntro) {
      const hseq = [0, 1, 2, 1];
      for (let k = 0; k < 8; k++) add('harp', chord[hseq[k % 4]] + 12, t0 + k * beat * 0.5, beat * 1.1, 0.30, 0.16);
    }
    if (isVerse) add('harp', chord[2] + 12, t0 + 2.5 * beat, beat * 0.8, 0.30, 0.16);
    // 原声吉他
    if (isVerse) {
      const gt = [chord[2], chord[1], chord[0] + 12];
      for (let k = 0; k < 4; k++) add('guitar', gt[k % 3] + 12, t0 + (k + 0.5) * beat, beat * 0.5, 0.40, -0.26, { art: 'short' });
    }
    // 弦乐铺底（采样），并略微加厚
    if (I >= 0.6) for (const m of chord) add('strings', m + 12, t0, bar * 0.97, 0.42, 0.18, { art: 'long' });
    // 鼓组（采样）
    if (I >= 0.5 && !isIntro) {
      add('drums', 36, t0, 0.12, 0.88, 0, { piece: 'kick' });
      add('drums', 36, t0 + 2 * beat, 0.12, 0.84, 0, { piece: 'kick' });
      add('drums', 38, t0 + beat, 0.1, 0.74, 0.04, { piece: 'snare' });
      add('drums', 38, t0 + 3 * beat, 0.1, 0.77, 0.04, { piece: 'snare' });
      for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, 0.30, 0.18, { piece: 'hat' });
      if (I >= 0.85 && b === 0) add('drums', 49, t0, 0.5, 0.6, -0.3, { piece: 'crash' });
    }
    if (isIntro) {
      for (let k = 0; k < 4; k++) add('drums', 42, t0 + k * beat, 0.04, 0.20, 0.3, { piece: 'hat' });
      if (b % 2 === 0) add('drums', 36, t0, 0.1, 0.26, 0, { piece: 'kick' });
    }
    if (isChorus) for (let k = 0; k < 4; k++) add('drums', 60, t0 + (k + 0.5) * beat, 0.08, 0.28, 0.3, { piece: 'perc' });
    // 旋律：改由钢琴（采样）承担，终段钟琴加倍
    if (isChorus || sec.name.indexOf('pre') === 0 || isBridge) {
      let pos = 0; let mi = (barIdx * 2) % motif.length;
      while (pos < 4) {
        const m = motif[mi % motif.length];
        const dd = Math.min(m.beats, 4 - pos);
        let deg = m.deg;
        if (pos === 0 || pos === 2) { const tgt = [0, 2, 4]; deg = tgt.reduce((a, x) => Math.abs(x - deg) < Math.abs(a - deg) ? x : a, deg); }
        const midi = degreeToMidi(KEY + 24, SCALE, deg);
        add('piano', midi, t0 + pos * beat, dd * beat * 0.92, 0.58, -0.02, { art: 'long' });
        if (sec.name === 'chorus3') add('glock', midi + 12, t0 + pos * beat, dd * beat * 0.9, 0.18, 0.22);
        pos += dd; mi++;
      }
    }
    if (b === sec.bars - 1 && I >= 0.6) {
      for (let k = 0; k < 3; k++) add('drums', 47, t0 + (3 + k * 0.33) * beat, 0.08, 0.5 + k * 0.08, 0.22, { piece: 'tomHigh' });
    }
  }
  cursor += sec.bars;
}
const duration = cursor * bar + 3;
const score = { name: 'reverse-clock-sample-only', mix: 'modern', tempo: TEMPO, keyMidi: KEY, scale: 'minor', bars: cursor, duration, notes };
const instCount = {};
for (const n of notes) instCount[n.inst] = (instCount[n.inst] || 0) + 1;
console.log('instCount=' + JSON.stringify(instCount));
console.log('synthPresent=' + JSON.stringify(Object.keys(instCount).filter(k => k === 'pad' || k === 'lead' || k === 'synthbass')));
console.log('bassAllNoSub=' + notes.filter(n => n.inst === 'bass').every(n => n.sub === false));
console.log('sections=' + SECTIONS.length + ' bars=' + cursor + ' notes=' + notes.length + ' duration=' + duration.toFixed(1) + 's');
mkdirSync(OUT, { recursive: true });
const lib = new SampleLibrary();
const t = Date.now();
const audio = renderScore(score, { library: lib });
const wav = encodeWav16(audio);
const file = join(OUT, 'reverse_clock_sample_only.wav');
writeFileSync(file, wav);
const s = audio.stats;
console.log('render ' + ((Date.now() - t) / 1000).toFixed(1) + 's -> ' + file);
console.log('peak ' + s.peak.toFixed(3) + ' rms ' + s.rmsDb.toFixed(1) + 'dB notes ' + s.notes + ' instruments ' + s.instruments.join(','));
