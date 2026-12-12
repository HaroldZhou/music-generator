// 烬灯原创 BGM composer：自写和声进行/旋律动机/配器/力度，仅复用采样与渲染引擎
import fs from 'node:fs';
import { SampleLibrary } from './src/core/sample-library.mjs';
import { renderScore } from './src/core/renderer.mjs';
import { encodeWav16 } from './src/core/wav.mjs';
import { SCALES, degreeToMidi, chordNotes } from './src/composer/theory.mjs';

const lib = new SampleLibrary();
const OUT = 'F:/E_backup/add_game/temp/bgm_src';

function buildSong(cfg) {
  const { tempo, keyMidi, scale, progression, theme } = cfg;
  const sc = SCALES[scale];
  const beat = 60 / tempo, bar = beat * 4;
  const sections = cfg.sections;
  const notes = [];
  const add = (inst, midi, start, dur, vel, art) => {
    if (midi < 0 || midi > 127 || dur <= 0) return;
    notes.push({ inst, midi: Math.round(midi), start, dur, vel, art });
  };

  const grid = [];
  let bi = 0;
  for (const sec of sections) {
    for (let b = 0; b < sec.bars; b++) {
      const c = progression[bi % progression.length];
      grid.push({ sec, b, barIdx: bi, t0: bi * bar, deg: c.deg, q: c.q, root: degreeToMidi(keyMidi, sc, c.deg) });
      bi++;
    }
  }

  // 伴奏层
  for (const g of grid) {
    const chord = chordNotes(g.root + 12, g.q, 0);
    const thin = !!g.sec.thin;
    add('vc', g.root, g.t0, bar * 0.98, thin ? 0.45 : 0.6, 'long');
    add('cb', g.root - 12, g.t0, bar * 0.98, thin ? 0.4 : 0.5, 'long');
    add('vla', chord[1], g.t0, bar * 0.5, thin ? 0.3 : 0.38, 'long');
    add('vla', chord[2], g.t0 + 2 * beat, bar * 0.42, thin ? 0.26 : 0.34, 'long');
    if (!thin) add('vln2', chord[2] + 12, g.t0, bar * 0.7, 0.32, 'long');
    if (g.sec.pad) add('pad', g.root + 12, g.t0, bar, 0.16, 'long');
    if (g.b % 2 === 0) { let t = g.root; while (t > 57) t -= 12; while (t < 38) t += 12; add('timp', t, g.t0, beat * 0.9, g.sec.brass ? 0.72 : 0.5, 'hit'); }
    if (g.b % 4 === 0) add('tubbell', chord[0] + 24, g.t0, bar * 0.95, 0.15, 'long');
    if (g.sec.bells && g.b % 2 === 1) add('vibes', chord[2] + 24, g.t0 + 2 * beat, beat * 1.2, 0.14, 'hit');
    if (g.sec.harp) { for (let k = 0; k < 8; k++) add('harp', chord[k % chord.length] + 12, g.t0 + k * beat * 0.5, beat * 0.4, 0.16, 'long'); }
    if (g.sec.brass) {
      add('hn', chord[1], g.t0 + beat, beat * 0.9, 0.44, 'long');
      add('hn', chord[2], g.t0 + 3 * beat, beat * 0.9, 0.4, 'long');
      add('tbn', g.root + 12, g.t0, bar * 0.95, 0.44, 'long');
      add('tuba', g.root - 12, g.t0, bar * 0.95, 0.44, 'long');
    }
    if (g.b === 0 && g.sec.gong) add('gong', 43, g.t0, 1.8, 0.4, 'hit');
    if (g.b === 0 && g.sec.brass) add('cym', 60, g.t0, 1.2, 0.46, 'hit');
    if (g.sec.choir) add('strings', chord[0] + 12, g.t0, bar * 0.95, 0.18, 'long');
  }

  // 旋律：4 小节一句，motif 陈述 + 变形
  const motif = theme.motif;
  const lead = theme.lead || 'svln';
  const octBase = theme.oct || 0;
  const variants = theme.variants || ['id'];
  let p = 0;
  for (; p * 4 < grid.length; p++) {
    const slice = grid.slice(p * 4, p * 4 + 4);
    if (!slice.length) break;
    const v = variants[p % variants.length];
    const phrase = [];
    const pushMot = (list, tf) => { for (const nn of list) { let d = nn.d; if (tf === 'up2') d += 2; else if (tf === 'down2') d -= 2; else if (tf === 'up3') d += 3; else if (tf === 'down3') d -= 3; phrase.push({ deg: d, beats: nn.b }); } };
    if (v === 'seq') { pushMot(motif, 'up2'); pushMot(motif, 'up3'); }
    else if (v === 'seqdown') { pushMot(motif, 'down2'); pushMot(motif, 'down3'); }
    else if (v === 'retro') { pushMot([...motif].reverse(), 'id'); pushMot(motif, 'id'); }
    else { pushMot(motif, 'id'); pushMot(motif, p >= (theme.climaxPhrase ?? 99) ? 'up2' : 'id'); }

    const targetBeats = slice.length * 4;
    let t = slice[0].t0, acc = 0, i = 0;
    while (acc < targetBeats - 1e-6) {
      const nn = phrase[i % phrase.length];
      const b = Math.min(nn.beats, targetBeats - acc);
      const midi = degreeToMidi(keyMidi + octBase, sc, nn.deg);
      add(lead, midi, t, b * beat * 0.98, theme.vel || 0.5, 'long');
      if (theme.lead2) add(theme.lead2, midi + (theme.lead2oct || 0), t, b * beat * 0.98, 0.32, 'long');
      t += b * beat; acc += b; i++;
    }
  }

  // 力度弧线（按段落）
  let acc2 = 0; const ranges = [];
  for (const st of sections) { ranges.push({ start: acc2, bars: st.bars, dyn: st.dyn || [0.5, 0.6] }); acc2 += st.bars; }
  for (const n of notes) {
    const barI = Math.floor(n.start / bar + 1e-6);
    const sr = ranges.find((r) => barI >= r.start && barI < r.start + r.bars) || ranges[0];
    const local = (barI - sr.start) / Math.max(1, sr.bars - 1);
    const base = sr.dyn[0] + (sr.dyn[1] - sr.dyn[0]) * local;
    n.vel = Math.max(0.05, Math.min(1, n.vel * (base / 0.6)));
  }

  const totalBars = grid.length;
  let sb = 0; const secMeta = sections.map((s) => { const m = { name: s.name, bars: s.bars, startBar: sb }; sb += s.bars; return m; });
  return { name: cfg.name, mix: 'orch', tempo, keyMidi, scale, bars: totalBars, duration: totalBars * bar + 3.5, phrasing: { rubato: 0.08 }, sections: secMeta, harmony: grid.map((g) => ({ bar: g.barIdx, deg: g.deg, q: g.q })), notes };
}

const songs = [
  {
    name: 'vigil', tempo: 50, keyMidi: 50, scale: 'minor',
    progression: [{ deg: 0, q: 'min' }, { deg: 5, q: 'maj' }, { deg: 3, q: 'min' }, { deg: 4, q: 'maj' }],
    sections: [
      { name: 'A', bars: 8, thin: true, dyn: [0.35, 0.46] },
      { name: 'B', bars: 8, thin: false, bells: true, harp: true, dyn: [0.5, 0.66] },
      { name: 'C', bars: 8, thin: false, bells: true, harp: true, gong: true, dyn: [0.68, 0.9] },
    ],
    theme: { motif: [{ d: 7, b: 3 }, { d: 4, b: 1 }, { d: 2, b: 2 }, { d: 4, b: 2 }], lead: 'svln', vel: 0.5, variants: ['id', 'retro', 'id', 'seq'], climaxPhrase: 4 },
  },
  {
    name: 'ashtide', tempo: 78, keyMidi: 50, scale: 'harmonicMinor',
    progression: [{ deg: 0, q: 'min' }, { deg: 6, q: 'maj' }, { deg: 5, q: 'maj' }, { deg: 4, q: 'maj' }],
    sections: [
      { name: 'A', bars: 8, thin: true, bells: true, dyn: [0.4, 0.55] },
      { name: 'B', bars: 8, thin: false, brass: true, dyn: [0.62, 0.82] },
      { name: 'C', bars: 8, thin: false, brass: true, gong: true, pad: true, dyn: [0.82, 1.0] },
    ],
    theme: { motif: [{ d: 4, b: 1 }, { d: 4, b: 0.5 }, { d: 5, b: 0.5 }, { d: 4, b: 1 }, { d: 3, b: 1 }, { d: 2, b: 2 }, { d: 4, b: 2 }], lead: 'xiao', vel: 0.52, variants: ['id', 'seqdown', 'id', 'seq'] },
  },
  {
    name: 'embercity', tempo: 64, keyMidi: 50, scale: 'minor',
    progression: [{ deg: 0, q: 'min' }, { deg: 5, q: 'maj' }, { deg: 2, q: 'maj' }, { deg: 6, q: 'maj' }],
    sections: [
      { name: 'A', bars: 8, thin: true, bells: true, dyn: [0.45, 0.6] },
      { name: 'B', bars: 8, thin: false, bells: true, harp: true, brass: true, dyn: [0.66, 0.84] },
      { name: 'C', bars: 8, thin: false, bells: true, harp: true, brass: true, gong: true, choir: true, pad: true, dyn: [0.86, 1.0] },
    ],
    theme: { motif: [{ d: 0, b: 1 }, { d: 2, b: 1 }, { d: 4, b: 1 }, { d: 7, b: 1 }, { d: 6, b: 2 }, { d: 4, b: 2 }], lead: 'vln1', lead2: 'fl', lead2oct: 0, oct: 12, vel: 0.52, variants: ['id', 'up2', 'retro', 'seq'], climaxPhrase: 3 },
  },
];

for (const s of songs) {
  const score = buildSong(s);
  const t = Date.now();
  const audio = renderScore(score, { library: lib });
  const wav = encodeWav16(audio);
  const file = OUT + '/' + s.name + '.wav';
  fs.writeFileSync(file, wav);
  console.log(s.name, 'notes', score.notes.length, 'dur', score.duration.toFixed(1) + 's', 'peak', audio.stats.peak.toFixed(2), 'rms', audio.stats.rmsDb.toFixed(1) + 'dB', 'render', (Date.now() - t) + 'ms');
}
console.log('DONE');