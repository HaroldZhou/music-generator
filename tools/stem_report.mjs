/**
 * 分轨诊断：把一首曲子的每个声部单独渲一遍，量它的电平与频段占比。
 *
 * 为什么需要：混音问题最难的地方是"听得出不对，但不知道是哪一件"。
 * 整首的频谱只能告诉你"低频多了"，不能告诉你"是贝斯多还是底鼓多"。
 * 分轨之后每一件都有独立的 RMS 与八度带分布，谁空、谁挤一目了然。
 *
 * 口径：
 *  - 走 renderScore 的 raw 模式（不加混响、不过母带），这样各轨电平直接可比；
 *  - 静音比 = 该轨 RMS 相对全轨总和的贡献；
 *  - 8k+ 单独列，因为这是"空气感"的唯一来源。
 *
 * 用法：
 *   node tools/stem_report.mjs out/jrock.score.json
 *   node tools/stem_report.mjs out/jrock.score.json --top 12
 */
import { readFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';

const BANDS = [20, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

const N = 2048, HOP = 2048;

/** 量一条总线的 RMS / 频段占比 / 8k+ */
function measure(channels, sr) {
  const L = channels[0], R = channels[1] || channels[0];
  const n = L.length;
  let sum = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    sum += L[i] * L[i] + R[i] * R[i];
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > peak) peak = a;
  }
  const rms = Math.sqrt(sum / Math.max(1, n * 2));

  const bandPow = new Array(BANDS.length).fill(0);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const re = new Float32Array(N), im = new Float32Array(N);
  const binHz = sr / N;
  for (let off = 0; off + N < n; off += HOP) {
    for (let i = 0; i < N; i++) {
      re[i] = (L[off + i] + R[off + i]) * 0.5 * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const hz = k * binHz;
      for (let b = BANDS.length - 1; b >= 0; b--) if (hz >= BANDS[b]) { bandPow[b] += p; break; }
    }
  }
  const tot = bandPow.reduce((a, b) => a + b, 0) || 1;
  return {
    rms, rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)), peak,
    bands: bandPow.map((v) => (v / tot) * 100),
    air: ((bandPow[8] + bandPow[9]) / tot) * 100,
  };
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const ti = args.indexOf('--top');
const top = ti >= 0 ? parseInt(args[ti + 1], 10) : 99;

const score = JSON.parse(readFileSync(file, 'utf8'));
// 落盘的 score.json 里没有 duration（index.mjs 只写了 tempo/barSec），
// 不补的话 renderScore 会拿 undefined 去乘采样率，得到长度 0 的空缓冲。
if (!(score.duration > 0)) {
  const lastEnd = score.notes.reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0);
  score.duration = lastEnd + 2.5;
}
const lib = new SampleLibrary();

// 分组：普通乐器一件一轨；套鼓按 piece 再拆开（底鼓/军鼓/踩镲是三个完全不同的东西）
const keyOf = (n) => (n.piece ? n.inst + ':' + n.piece : n.inst);
const keys = [...new Set(score.notes.map(keyOf))];
const rows = [];
let total = null;

for (const k of keys) {
  const solo = { ...score, notes: score.notes.filter((n) => keyOf(n) === k) };
  const a = renderScore(solo, { library: lib, raw: true });
  const m = measure(a.channels, a.sampleRate);
  rows.push({ inst: k, notes: solo.notes.length, ...m });
}

// 全轨（不加混响母带）作为分母
{
  const a = renderScore({ ...score }, { library: lib, raw: true });
  total = measure(a.channels, a.sampleRate);
}

const sumRms = Math.sqrt(rows.reduce((a, r) => a + r.rms * r.rms, 0));
rows.sort((a, b) => b.rms - a.rms);

const pad = (s, w) => String(s).padEnd(w);
const num = (v, w = 6, d = 1) => String(v.toFixed(d)).padStart(w);

console.log(`\n${score.name || file}   ${rows.length} 件   ${(total.rmsDb).toFixed(1)} dBFS(raw)   ` +
  `各轨 RMS 平方和 ${(20 * Math.log10(Math.max(sumRms, 1e-9))).toFixed(1)} dBFS`);
console.log('（同一时刻多轨相加，平方和会高于总 RMS，属正常）\n');

console.log(pad('声部', 14) + pad('音数', 6) + pad('RMS dB', 8) + pad('占比 %', 8) +
  BANDS.map((b) => pad(b, 6)).join('') + pad('8k+', 7));
console.log('-'.repeat(14 + 6 + 8 + 8 + BANDS.length * 6 + 7));
for (const r of rows.slice(0, top)) {
  const share = (r.rms * r.rms / (sumRms * sumRms)) * 100;
  console.log(pad(r.inst, 14) + pad(r.notes, 6) + num(r.rmsDb, 8) + num(share, 8) +
    r.bands.map((v) => num(v, 6)).join('') + num(r.air, 7, 2));
}
console.log('-'.repeat(14 + 6 + 8 + 8 + BANDS.length * 6 + 7));
console.log(pad('合计', 14) + pad('', 6) + num(total.rmsDb, 8) + num(100, 8) +
  total.bands.map((v) => num(v, 6)).join('') + num(total.air, 7, 2));

// 谁贡献了 8k 以上
const airRows = rows.filter((r) => r.air > 0.01).sort((a, b) => (b.rms * b.air) - (a.rms * a.air));
console.log('\n8k 以上能量的贡献来源（rms² × air%）');
for (const r of airRows.slice(0, 6)) {
  console.log(`  ${pad(r.inst, 14)} air=${r.air.toFixed(2)}%  rms=${r.rmsDb.toFixed(1)}dB  ` +
    `贡献指数 ${((r.rms * r.rms * r.air) / Math.max(1e-12, airRows.reduce((a, x) => a + x.rms * x.rms * x.air, 0)) * 100).toFixed(0)}%`);
}
