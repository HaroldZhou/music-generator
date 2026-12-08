/**
 * 原创流行编曲（约 2:08）：按编曲手册的角色分工/音域分层/进出设计编排。
 * 乐器：piano/epiano/egtr/ebass/guitar/strings/harp/glock/vibes/drums（无合成器）。
 * 用法：node tools/make_pop_arrangement.mjs
 */
import { writeFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { SCALES, degreeToMidi, chordNotes, rng, clamp } from '../src/composer/theory.mjs';

const TEMPO = 92, KEY = 57, SCALE = SCALES.minor;
const beat = 60 / TEMPO, bar = beat * 4;
const PROG_V = [{ deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }, { deg: 2, q: 'maj' }, { deg: 6, q: 'maj' }];
const PROG_C = [{ deg: 5, q: 'maj7' }, { deg: 6, q: 'maj' }, { deg: 0, q: 'min7' }, { deg: 4, q: 'min' }];
const SECTIONS = [
  { name: 'intro', bars: 4, prog: PROG_V, role: 'thin' },
  { name: 'verse1', bars: 8, prog: PROG_V, role: 'verse' },
  { name: 'pre1', bars: 4, prog: PROG_V, role: 'pre' },
  { name: 'chorus1', bars: 8, prog: PROG_C, role: 'chorus' },
  { name: 'inter', bars: 2, prog: PROG_C, role: 'break' },
  { name: 'verse2', bars: 8, prog: PROG_V, role: 'verse2' },
  { name: 'pre2', bars: 4, prog: PROG_V, role: 'pre' },
  { name: 'chorus2', bars: 8, prog: PROG_C, role: 'chorus2' },
  { name: 'outro', bars: 2, prog: PROG_V, role: 'outro' },
];
const notes = [];
const add = (inst, midi, start, dur, vel, pan, extra) => { if (midi >= 0 && midi <= 127) notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {})); };
const r = rng(20261206);
// 两个动机（音级）
const motifA = []; { let d = 4; for (let i = 0; i < 6; i++) { d = clamp(d + (r() < 0.6 ? (r() < 0.5 ? 1 : -1) : (r() < 0.5 ? 2 : -2)), 0, 9); motifA.push({ d, b: r() < 0.3 ? 1.5 : (r() < 0.6 ? 1 : 0.5) }); } }
const motifB = []; { let d = 5; for (let i = 0; i < 8; i++) { d = clamp(d + (r() < 0.55 ? (r() < 0.5 ? 1 : -1) : (r() < 0.5 ? 3 : -2)), 0, 11); motifB.push({ d, b: r() < 0.35 ? 1.5 : (r() < 0.7 ? 1 : 0.5) }); } }

function melody(sec, barIdx, t0, root, q, role) {
  const motif = (role === 'chorus' || role === 'chorus2') ? motifB : motifA;
  let pos = 0, mi = (barIdx * 2) % motif.length;
  while (pos < 4) {
    const m = motif[mi % motif.length]; const d = Math.min(m.b, 4 - pos);
    let midi = degreeToMidi(KEY + 12, SCALE, m.d);
    if (pos === 0 || pos === 2) {
      const tones = chordNotes(root, q, 12);
      midi = tones.reduce((a, c) => Math.abs(c - midi) < Math.abs(a - midi) ? c : a, midi);
    }
    add('piano', midi, t0 + pos * beat, d * beat * 0.92, role === 'chorus2' ? 0.62 : 0.56, 0.04, { art: 'long' });
    if (role === 'chorus2') add('glock', midi + 12, t0 + pos * beat, d * beat * 0.85, 0.16, 0.22);
    pos += d; mi++;
  }
}

let cursor = 0; const sectionStats = [];
for (const sec of SECTIONS) {
  const startNotes = notes.length;
  for (let b = 0; b < sec.bars; b++) {
    const barIdx = cursor + b, t0 = barIdx * bar;
    const c = sec.prog[barIdx % sec.prog.length];
    const root = degreeToMidi(KEY, SCALE, c.deg);
    const chord = chordNotes(root, c.q, 0);
    const role = sec.role;
    const chorus = role === 'chorus' || role === 'chorus2';
    const verse = role === 'verse' || role === 'verse2';
    // 钢琴：intro/inter/outro 琶音；verse 分解；chorus 柱式
    if (role === 'thin' || role === 'break' || role === 'outro') {
      const seq = [0, 1, 2, 1, 0, 2, 1, 2];
      for (let k = 0; k < 8; k++) add('piano', chord[seq[k] % 3] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.3, 0.36, -0.12);
      for (let k = 0; k < 4; k++) add('harp', chord[[0, 1, 2, 1][k]] + 12, t0 + k * beat, beat * 0.9, 0.26, 0.18);
      if (role === 'thin') add('piano', chord[0], t0, bar * 0.95, 0.32, -0.12);
    } else if (verse) {
      const seq = [0, 1, 2, 1];
      for (let k = 0; k < 4; k++) add('piano', chord[seq[k]], t0 + k * beat, beat * 0.9, 0.4, -0.12);
      for (let k = 0; k < 4; k++) add('harp', chord[[2, 1, 0, 1][k]] - 12, t0 + (k + 0.5) * beat, beat * 0.45, 0.22, 0.2);
    } else if (role === 'pre') {
      for (const m of chord) add('piano', m, t0, bar * 0.94, 0.44, -0.12);
      for (let k = 0; k < 4; k++) add('piano', chord[[0, 1, 2, 1][k]], t0 + k * beat, beat * 0.85, 0.3, -0.12);
    } else {
      for (const m of chord) add('piano', m, t0, bar * 0.94, 0.5, -0.12);
      if (b % 2 === 1) for (const m of chord) add('piano', m, t0 + 2 * beat, bar * 0.4, 0.42, -0.12);
    }
    // 电钢：verse/pre 中频垫；chorus 弱柱式
    if (verse || role === 'pre') for (const m of chord) add('epiano', m, t0, bar * 0.96, 0.26, 0.04);
    if (role === 'chorus' && b % 2 === 0) add('glock', chord[2] + 24, t0, beat * 1.2, 0.18, 0.24);
    // 木吉他：verse 切分
    if (verse) { const gt = [chord[2], chord[1], chord[0] + 12]; for (let k = 0; k < 4; k++) add('guitar', gt[k % 3] + 12, t0 + (k + 0.5) * beat, beat * 0.5, 0.34, -0.28, { art: 'short' }); }
    // 电吉他：chorus 强力和弦 stab；verse2 琶音
    if (chorus) {
      for (const bt of [0, 1.5, 2.5]) {
        add('egtr', root - 12, t0 + (bt + 0.06) * beat, beat * 0.42, 0.5, -0.34, { art: 'short' });
        add('egtr', root - 5, t0 + (bt + 0.06) * beat, beat * 0.42, 0.44, -0.34, { art: 'short' });
      }
    }
    if (role === 'verse2') { for (let k = 0; k < 4; k++) add('egtr', [chord[0], chord[1], chord[2], chord[1]][k], t0 + k * beat, beat * 0.7, 0.32, -0.3, { art: 'short' }); }
    // 贝斯：长音为主，副歌八分律动
    if (role !== 'thin' && role !== 'break') {
      const br = root - 24;
      add('ebass', br, t0, bar * 0.94, 0.74, 0, { art: 'long' });
      if (chorus) { add('ebass', br, t0 + 1.5 * beat, beat * 0.4, 0.5, 0, { art: 'short' }); add('ebass', br + 7, t0 + 2.5 * beat, beat * 0.4, 0.55, 0, { art: 'short' }); add('ebass', br + 12, t0 + 3.5 * beat, beat * 0.4, 0.5, 0, { art: 'short' }); }
    }
    // 弦乐：pre/chorus/verse2/outro 长音
    if (role === 'pre' || chorus || role === 'verse2' || role === 'outro') {
      const lvl = chorus ? 0.4 : 0.3;
      const oct = 12;
      const st = chorus ? t0 + 0.04 * beat : t0;
      for (const m of chord) add('strings', m + oct, st, bar * 0.97, lvl, 0.18, { art: 'long' });
    }
    // 鼓：verse 轻，pre/chorus 满
    if (role === 'verse' || role === 'verse2' || role === 'pre' || chorus) {
      const full = chorus || role === 'pre';
      add('drums', 36, t0, 0.12, full ? 0.86 : 0.6, 0, { piece: 'kick' });
      add('drums', 36, t0 + 2 * beat, 0.12, full ? 0.8 : 0.5, 0, { piece: 'kick' });
      if (full) { add('drums', 38, t0 + beat, 0.1, 0.7, 0.04, { piece: 'snare' }); add('drums', 38, t0 + 3 * beat, 0.1, 0.72, 0.04, { piece: 'snare' }); }
      if (!role.startsWith('verse') || b % 2 === 0) for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, full ? 0.28 : 0.2, 0.18, { piece: 'hat' });
      if (chorus && b === 0) add('drums', 49, t0, 0.45, 0.5, -0.3, { piece: 'crash' });
    }
    // 旋律
    if (role === 'pre' || chorus || role === 'verse2') melody(sec, barIdx, t0, root, c.q, role);
    // 古钹/颤音琴色彩：chorus2 高音点
    if (role === 'chorus2' && b % 2 === 0) add('vibes', chord[2] + 24, t0, beat * 1.2, 0.22, 0.24);
    // 过门
    if (b === sec.bars - 1 && (role === 'pre' || chorus)) for (let k = 0; k < 3; k++) add('drums', 47, t0 + (3 + k * 0.33) * beat, 0.08, 0.45 + k * 0.08, 0.22, { piece: 'tomHigh' });
  }
  sectionStats.push({ name: sec.name, bars: sec.bars, startBar: cursor, notes: notes.length - startNotes });
  cursor += sec.bars;
}
const duration = cursor * bar + 2.5;
const score = { mix: 'modern', duration, sampleRate: 44100, notes };
const lib = new SampleLibrary();
const audio = renderScore(score, { library: lib });
writeFileSync('out/pop_arrangement.wav', encodeWav16(audio));
writeFileSync('out/pop_arrangement.score.json', JSON.stringify({ name: 'pop_arrangement', tempo: TEMPO, barSec: bar, mix: 'modern', sections: sectionStats, notes }));
console.log('bars=' + cursor + ' notes=' + notes.length + ' duration=' + duration.toFixed(1) + 's');
console.log('sections=' + JSON.stringify(sectionStats));
console.log('instruments=' + audio.stats.instruments.join(','));
console.log('peak=' + audio.stats.peak.toFixed(3) + ' rms=' + audio.stats.rmsDb.toFixed(1) + 'dB');
