/**
 * 低频落点探测：20–63Hz 这一段里，能量究竟堆在哪个频率。
 *
 * 只知道"20–63Hz 占 37%"没法动手 —— 到底是 45Hz 的 kick 基频、
 * 还是 55Hz 的 sub、还是 30Hz 的合成 sub，处理方式完全不同。
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

const N = 8192;
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

for (const f of process.argv.slice(2)) {
  const a = decodeWav(readFileSync(f));
  const L = a.channels[0], R = a.channels[1] || L;
  const sr = a.sampleRate;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const re = new Float32Array(N), im = new Float32Array(N);
  const acc = new Float64Array(N / 2);
  let frames = 0;
  for (let off = 0; off + N < L.length; off += N) {
    for (let i = 0; i < N; i++) { re[i] = (L[off + i] + R[off + i]) * 0.5 * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  const binHz = sr / N;
  // 20–63Hz 的加权平均频率 + 峰值频率
  let sum = 0, wsum = 0, best = 0, bestK = 0;
  const lines = [];
  for (let k = 1; k < N / 2; k++) {
    const hz = k * binHz;
    if (hz < 18 || hz > 70) continue;
    sum += acc[k]; wsum += acc[k] * hz;
    if (acc[k] > best) { best = acc[k]; bestK = k; }
    if (hz <= 66) lines.push([hz, acc[k]]);
  }
  const tot = acc.reduce((x, y) => x + y, 0) || 1;
  console.log(`\n${f.split(/[\\/]/).pop()}`);
  console.log(`  18–70Hz 能量占全谱 ${((sum / tot) * 100).toFixed(1)}%   ` +
    `加权中心 ${(wsum / sum).toFixed(1)}Hz   峰值 ${(bestK * binHz).toFixed(1)}Hz`);
  // 每 5Hz 一格的粗略分布
  const buckets = new Array(12).fill(0);
  for (const [hz, p] of lines) { const i = Math.min(11, Math.floor((hz - 18) / 4.5)); buckets[i] += p; }
  const bs = buckets.reduce((x, y) => x + y, 0) || 1;
  console.log('  ' + buckets.map((v, i) => `${Math.round(18 + i * 4.5)}Hz:${(v / bs * 100).toFixed(0)}%`).join(' '));
}
