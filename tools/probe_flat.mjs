/**
 * 分段平坦度：把"高频是金属感还是沙沙声"这件事量到具体频段。
 *
 * 为什么要分段：compare_reference 的平坦度是**全带**几何均值/算术均值，
 * 一个低频占 70% 能量的混音，全带平坦度被低频的谐波结构主导，
 * 看不出 8k 以上到底是噪声还是谐波——而 O14 的结论就卡在这一步。
 *
 * 口径：2048 点 Hann、hop 2048（与 compare_reference 一致），
 * 每个频段内算 exp(mean(log P)) / mean(P)。纯谐波 → 远小于 1；白噪声 → 接近 0.5–1。
 *
 * 用法：
 *   node tools/probe_flat.mjs out/jrock.wav out/refs/Emotions-Run-High.wav
 *   node tools/probe_flat.mjs samples/vcsl/hihat/HiHat_Close_rr1_Mid.wav
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

const N = 2048, HOP = 2048;
const BANDS = [[500, 1000], [1000, 2000], [2000, 4000], [4000, 8000], [8000, 16000], [16000, 20000]];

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

const pad = (s, w) => String(s).padEnd(w);

console.log(pad('文件', 34) + BANDS.map(([lo, hi]) =>
  pad((lo / 1000) + '-' + (hi / 1000) + 'k', 10)).join('') + '  最弱带占比');

for (const f of process.argv.slice(2)) {
  const a = decodeWav(readFileSync(f));
  const sr = a.sampleRate, L = a.channels[0], R = a.channels[1] || L;
  const n = L.length;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const re = new Float64Array(N), im = new Float64Array(N);
  const binHz = sr / N;
  // 每个频段累计 log/lin（跨帧平均后再取比值，避免单帧静音把几何均值拉到 0）
  const acc = BANDS.map(() => ({ log: 0, lin: 0, n: 0, pow: 0 }));
  let frames = 0;
  for (let off = 0; off + N < n; off += HOP) {
    for (let i = 0; i < N; i++) { re[i] = (L[off + i] + R[off + i]) * 0.5 * win[i]; im[i] = 0; }
    fft(re, im);
    let framePow = 0;
    for (let b = 0; b < BANDS.length; b++) {
      const k0 = Math.max(1, Math.round(BANDS[b][0] / binHz));
      const k1 = Math.min(N / 2 - 1, Math.round(BANDS[b][1] / binHz));
      let lg = 0, ln = 0, c = 0;
      for (let k = k0; k <= k1; k++) {
        const p = re[k] * re[k] + im[k] * im[k] + 1e-20;
        lg += Math.log(p); ln += p; c++;
        framePow += p;
      }
      if (c > 0) { acc[b].log += lg / c; acc[b].lin += ln / c; acc[b].n++; acc[b].pow += ln; }
    }
    if (framePow > 1e-10) frames++;
  }
  const flat = acc.map((x) => (x.n && x.lin > 0 ? Math.exp(x.log / x.n) / (x.lin / x.n) : 0));
  const totPow = acc.reduce((s, x) => s + x.pow, 0) || 1;
  const pct = acc.map((x) => (x.pow / totPow) * 100);
  // 最弱带：500–16k 里能量占比最低的那一段（高频"断崖"通常在这里）
  const inner = pct.slice(0, 5);
  const weakest = inner.indexOf(Math.min(...inner));
  console.log(pad(f.split(/[\\/]/).slice(-1)[0], 34) +
    flat.map((v) => pad(v < 0.001 ? v.toExponential(1) : v.toFixed(4), 10)).join('') +
    '  ' + (BANDS[weakest][0] / 1000) + 'k ' + pct[weakest].toFixed(1) + '%');
}
