/**
 * 放置游戏用 BGM：3 首无缝循环曲 × 3 层（L0 铺底 / L1 节奏 / L2 旋律）。
 * 游戏里按城区/规模逐层叠加：先 L0，再 +L1，再 +L2；所有层长度完全相同，可同步循环。
 *
 * 用法：node tools/make_idle_bgm.mjs [yard|harbor|mall]      （不带参数 = 全部三首）
 * 输出：out/idle/<曲名>_L0.wav / _L1.wav / _L2.wav（16bit 立体声）与 out/idle/manifest.json
 *
 * 无缝循环的做法：每层渲染 = 循环长度 + 混响尾巴，把尾巴"折回"开头相加，再截成循环长度。
 * 三层用同一个增益（按整曲混合电平定），所以叠加时电平关系正确。
 * 调性原则：低密度、少用 1–2kHz 堆叠的乐器（马林巴只用低音区、音量很轻），避免"刺、像玩具"。
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { SCALES, degreeToMidi, chordNotes } from '../src/composer/theory.mjs';

const TAIL = 6;               // 混响尾巴秒数（折回开头）
const TARGET_RMS_DB = -20;    // 整曲（三层全开）目标 RMS，BGM 要比音效轻
const PEAK_CEIL = 0.89;

const TRACKS = {
  // 路边摊 / 老城区 / 电子城：明亮、轻快
  yard: {
    title: '晨光回收站', tempo: 96, key: 60, scale: 'major', bars: 32, seed: 11,
    prog: [0, 5, 3, 4, 2, 5, 1, 4],
    qual: { 0: 'maj7', 1: 'min7', 2: 'min7', 3: 'maj7', 4: 'dom7', 5: 'min7' },
    pent: [0, 1, 2, 4, 5, 7, 8, 9, 11, 12], lead: 'vibes', leadVel: 0.40, sparkle: 'glock',
    swing: 0.10, kick: true, harp: true, leadBase: 60,
  },
  // 港口 / 工业区：低沉一点、更稳
  harbor: {
    title: '潮汐与钢铁', tempo: 88, key: 50, scale: 'dorian', bars: 32, seed: 23,
    prog: [0, 3, 0, 6, 4, 3, 0, 6],
    qual: { 0: 'min7', 3: 'dom7', 4: 'min7', 6: 'maj7' },
    pent: [0, 2, 3, 4, 6, 7, 9, 10, 11, 13], lead: 'afl', leadVel: 0.46, sparkle: 'vibes',
    swing: 0.12, kick: true, harp: true, leadBase: 62,
  },
  // 旧商场：安静、怀旧，像八音盒
  mall: {
    title: '午后旧商场', tempo: 84, key: 65, scale: 'major', bars: 32, seed: 37,
    prog: [0, 5, 3, 4, 0, 2, 3, 4],
    qual: { 0: 'maj9', 2: 'min7', 3: 'maj9', 4: 'dom7', 5: 'min9' },
    pent: [0, 1, 2, 4, 5, 7, 8, 9, 11, 12], lead: 'glock', leadVel: 0.34, sparkle: 'harp',
    swing: 0.06, kick: false, harp: true, leadBase: 72,
  },
};

// 8 拍（2 小节）一个乐句的节奏模板；负数 = 休止
const TEMPLATES = [
  [1.5, 0.5, 1, 1, 2, 2],
  [1, 1, 2, 1, 1, 2],
  [0.5, 0.5, 1, 2, 1.5, 0.5, 2],
  [-1, 1, 1, 1, 2, 2],
];

function lcg(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const fold = (m, lo, hi) => { while (m < lo) m += 12; while (m > hi) m -= 12; return m; };

function compose(cfg) {
  const SC = SCALES[cfg.scale];
  const beat = 60 / cfg.tempo, bar = beat * 4;
  const rnd = lcg(cfg.seed);
  const notes = [[], [], []];
  const add = (layer, inst, midi, start, dur, vel, pan, extra) => {
    if (midi < 0 || midi > 127 || dur <= 0) return;
    notes[layer].push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };
  const chordAt = (b) => {
    const deg = cfg.prog[b % cfg.prog.length];
    const root = degreeToMidi(cfg.key, SC, deg);
    const q = cfg.qual[deg] || 'min7';
    const tones = chordNotes(root, q, 0, 0).map(m => fold(m, 55, 76)).sort((a, b2) => a - b2);
    return { deg, root, q, tones, bass: 36 + (((root % 12) + 12) % 12), pcs: new Set(tones.map(m => m % 12)) };
  };
  const sw = cfg.swing * beat;

  for (let b = 0; b < cfg.bars; b++) {
    const t0 = b * bar; const c = chordAt(b);
    // ---- L0 铺底：电钢琴长和弦 + 电贝斯 ----
    for (const m of c.tones) add(0, 'epiano', m, t0, bar * 0.96, 0.27, 0.04, { art: 'long' });
    add(0, 'ebass', c.bass, t0, beat * 1.7, 0.52, 0, { art: 'long' });
    add(0, 'ebass', c.bass + 7, t0 + 2 * beat, beat * 1.2, 0.40, 0, { art: 'long' });
    if (b % 2 === 1) add(0, 'ebass', c.bass + 12, t0 + 3.5 * beat, beat * 0.4, 0.30, 0, { art: 'short' });

    // ---- L1 节奏：软鼓 + 竖琴分解和弦 + 轻打击乐 ----
    if (cfg.kick) {
      add(1, 'drums', 36, t0, 0.12, 0.40, 0, { piece: 'kick' });
      add(1, 'drums', 36, t0 + 2 * beat, 0.12, 0.34, 0, { piece: 'kick' });
      if (b % 2 === 1) add(1, 'drums', 36, t0 + 2.5 * beat, 0.1, 0.24, 0, { piece: 'kick' });
    }
    add(1, 'drums', 38, t0 + beat, 0.08, 0.15, 0.04, { piece: 'snare' });
    add(1, 'drums', 38, t0 + 3 * beat, 0.08, 0.17, 0.04, { piece: 'snare' });
    for (let k = 0; k < 8; k++) {
      const off = (k % 2 === 1) ? sw : 0;
      add(1, 'drums', 42, t0 + k * beat * 0.5 + off, 0.05, k % 2 ? 0.14 : 0.09, 0.18, { piece: 'hat' });
    }
    if (cfg.harp) {
      const seq = [0, 1, 2, 3, 2, 1, 2, 1];
      for (let k = 0; k < 8; k++) {
        const off = (k % 2 === 1) ? sw : 0;
        add(1, 'harp', c.tones[seq[k] % c.tones.length] + 12, t0 + k * beat * 0.5 + off, beat * 0.9, 0.17, 0.22);
      }
    }
    if (b % 4 === 3) add(1, 'perc', 60, t0 + 3.5 * beat, 0.08, 0.12, 0.3, { art: 'hit' });
  }

  // ---- L2 旋律：2 小节一句，奇数句回答偶数句的节奏 ----
  const P = cfg.pent;
  const pitch = (i) => degreeToMidi(cfg.leadBase, SC, P[Math.max(0, Math.min(P.length - 1, i))]);
  const snapIdx = (i, pcs) => {            // 把音级序号吸附到最近的和弦音
    let best = i, bd = 99;
    for (let j = 0; j < P.length; j++) {
      if (!pcs.has(pitch(j) % 12)) continue;
      const d = Math.abs(j - i); if (d < bd) { bd = d; best = j; }
    }
    return best;
  };
  let idx = 4, prevTpl = 0;
  const phrases = cfg.bars / 2;
  for (let p = 0; p < phrases; p++) {
    const b0 = p * 2; const tpl = (p % 2 === 0) ? Math.floor(rnd() * TEMPLATES.length) : prevTpl;
    prevTpl = tpl;
    const rhythm = TEMPLATES[tpl]; let pos = 0; let first = true;
    const steps = [-2, -1, -1, 0, 1, 1, 2];
    rhythm.forEach((d, n) => {
      const len = Math.abs(d);
      if (d < 0) { pos += len; return; }
      const bi = b0 + (pos >= 4 ? 1 : 0); const c = chordAt(bi);
      const last = n === rhythm.length - 1;
      idx = Math.max(1, Math.min(P.length - 2, idx + steps[Math.floor(rnd() * steps.length)]));
      if (first || last || len >= 2) idx = snapIdx(idx, c.pcs);
      first = false;
      const vel = cfg.leadVel * (len >= 2 ? 0.92 : 1);
      add(2, cfg.lead, pitch(idx), (b0 * 4 + pos) * beat, Math.min(len * beat * 0.95, 4 * beat), vel, -0.06, { art: cfg.lead === 'afl' ? 'long' : 'hit' });
      pos += len;
    });
    // 乐句尾的高音点缀（隔一句一次）
    if (p % 2 === 1 && cfg.sparkle) {
      const c = chordAt(b0 + 1);
      add(2, cfg.sparkle, c.tones[2] + 24, (b0 * 4 + 7) * beat, beat * 1.2, 0.14, 0.26, { art: 'hit' });
    }
  }
  return { notes, beat, bar, loopSec: cfg.bars * bar };
}

function render(lib, cfg, layerNotes, loopSec, name) {
  const dur = loopSec + TAIL;
  const bars = cfg.bars;
  const score = {
    name, mix: 'modern', tempo: cfg.tempo, keyMidi: cfg.key, scale: cfg.scale, bars, duration: dur,
    sections: [{ name: 'loop', bars, startBar: 0, notes: layerNotes.length }], notes: layerNotes,
  };
  const a = renderScore(score, { library: lib, skipMaster: true });
  const sr = a.sampleRate; const loopN = Math.round(loopSec * sr);
  const L = a.channels[0], R = a.channels[1];
  // 把混响尾巴折回开头，实现无缝循环
  for (let i = 0; loopN + i < L.length; i++) { L[i] += L[loopN + i]; R[i] += R[loopN + i]; }
  return { sr, L: L.slice(0, loopN), R: R.slice(0, loopN) };
}

const want = process.argv[2];
const names = want ? [want] : Object.keys(TRACKS);
const lib = new SampleLibrary();
mkdirSync('out/idle', { recursive: true });
const manifest = [];
for (const key of names) {
  const cfg = TRACKS[key]; if (!cfg) throw new Error('未知曲目：' + key);
  const { notes, loopSec } = compose(cfg);
  const layers = notes.map((ln, i) => render(lib, cfg, ln, loopSec, `${key}_L${i}`));
  const sr = layers[0].sr; const n = layers[0].L.length;
  // 每层先单独校准到各自的目标响度（采样本身响度差很大：鼓远比电钢琴、颤音琴响），
  // 再把三层全开的整体调到 TARGET_RMS_DB，三层共用这一个整体增益，叠加时关系不变。
  const LAYER_DB = [-25, -30, -24];   // L0 铺底 / L1 节奏 / L2 旋律（单层 RMS，dBFS）
  const rmsOf = (ly) => { let s2 = 0; for (let i = 0; i < n; i++) s2 += ly.L[i] * ly.L[i] + ly.R[i] * ly.R[i]; return Math.sqrt(s2 / (2 * n)); };
  const trims = layers.map((ly, i) => Math.pow(10, LAYER_DB[i] / 20) / Math.max(rmsOf(ly), 1e-9));
  layers.forEach((ly, i) => { for (let k = 0; k < n; k++) { ly.L[k] *= trims[i]; ly.R[k] *= trims[i]; } });
  let sum2 = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const l = layers[0].L[i] + layers[1].L[i] + layers[2].L[i];
    const r = layers[0].R[i] + layers[1].R[i] + layers[2].R[i];
    sum2 += l * l + r * r; const m = Math.max(Math.abs(l), Math.abs(r)); if (m > peak) peak = m;
  }
  const rms = Math.sqrt(sum2 / (2 * n));
  let g = Math.pow(10, TARGET_RMS_DB / 20) / Math.max(rms, 1e-9);
  const peakLimited = peak * g > PEAK_CEIL; if (peakLimited) g = PEAK_CEIL / peak;
  const info = { track: key, title: cfg.title, bpm: cfg.tempo, bars: cfg.bars, loopSec: +loopSec.toFixed(3), gain: +g.toFixed(4), layerTrims: trims.map(t => +t.toFixed(3)), peakLimited, layers: [] };
  mkdirSync('out/idle/game', { recursive: true });
  layers.forEach((ly, i) => {
    for (let k = 0; k < n; k++) { ly.L[k] *= g; ly.R[k] *= g; }
    const seam = Math.max(Math.abs(ly.L[n - 1] - ly.L[0]), Math.abs(ly.R[n - 1] - ly.R[0]));
    const audio = { sampleRate: sr, channels: [ly.L, ly.R], length: n };
    const file = `out/idle/${key}_L${i}.wav`;
    writeFileSync(file, encodeWav16(audio));
    // 游戏用：单声道、22.05kHz（相邻两点平均 = 简单低通 + 抽样），体积约为原来的 1/4；
    // 长度恰为原来的一半，循环仍然无缝。
    const m = n >> 1; const mono = new Float32Array(m);
    for (let k = 0; k < m; k++) mono[k] = 0.25 * (ly.L[2 * k] + ly.L[2 * k + 1] + ly.R[2 * k] + ly.R[2 * k + 1]);
    writeFileSync(`out/idle/game/${key}_L${i}.wav`, encodeWav16({ sampleRate: sr >> 1, channels: [mono], length: m }));
    let pk = 0, s3 = 0; for (let k = 0; k < n; k++) { pk = Math.max(pk, Math.abs(ly.L[k]), Math.abs(ly.R[k])); s3 += ly.L[k] * ly.L[k] + ly.R[k] * ly.R[k]; }
    info.layers.push({ file, notes: notes[i].length, peak: +pk.toFixed(3), rmsDb: +(10 * Math.log10(s3 / (2 * n))).toFixed(1), seamDiff: +seam.toFixed(5) });
  });
  info.mixPeak = +(peak * g).toFixed(3); info.mixRmsDb = +(20 * Math.log10(rms * g)).toFixed(1);
  manifest.push(info); console.log(JSON.stringify(info));
}
writeFileSync('out/idle/manifest.json', JSON.stringify(manifest, null, 2));
console.log('done');
