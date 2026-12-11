/** 量镲片采样的频谱形状：判断"高频层"到底有没有可用的素材 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';
const FILES = process.argv.slice(2);
const BANDS = [125, 250, 500, 1000, 2000, 4000, 8000, 16000];
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr; } } } }
console.log('文件'.padEnd(42) + '时长s' + '   ' + BANDS.map(b => String(b >= 1000 ? (b / 1000) + 'k' : b).padStart(7)).join('') + '   质心Hz  衰减到-20dB');
for (const f of FILES) {
  const a = decodeWav(readFileSync(f));
  const sr = a.sampleRate, L = a.channels[0], R = a.channels[1] || L;
  const N = 4096, win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  // 只取起音后 100ms（镲片的"亮"在起音段）
  const off = Math.min(Math.floor(0.01 * sr), Math.max(0, L.length - N));
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = (L[off + i] + R[off + i]) * 0.5 * win[i];
  fft(re, im);
  const bp = new Array(BANDS.length + 1).fill(0); let num = 0, den = 0;
  for (let k = 1; k < N / 2; k++) { const p = re[k] * re[k] + im[k] * im[k], hz = k * sr / N;
    num += hz * p; den += p; let idx = 0; for (let b = 0; b < BANDS.length; b++) if (hz >= BANDS[b]) idx = b + 1; bp[idx] += p; }
  const tot = bp.reduce((x, y) => x + y, 0) || 1;
  // 衰减时间：包络掉到峰值 -20dB 的时刻
  let peak = 0; const env = [];
  const hop = Math.round(0.005 * sr);
  for (let s = 0; s + hop < L.length; s += hop) { let acc = 0;
    for (let i = s; i < s + hop; i++) acc += L[i] * L[i] + R[i] * R[i];
    const v = Math.sqrt(acc / (hop * 2)); env.push(v); if (v > peak) peak = v; }
  let dec = -1; for (let i = 0; i < env.length; i++) if (env[i] > peak * 0.1) dec = i * 0.005;
  console.log(f.split(/[\\/]/).slice(-2).join('/').padEnd(42) +
    (a.length / sr).toFixed(2).padStart(6) + ' ' +
    bp.map(v => ((v / tot) * 100).toFixed(1).padStart(7)).join('') +
    (num / den).toFixed(0).padStart(9) + (dec >= 0 ? dec.toFixed(2) + 's' : ' >' + (env.length * 0.005).toFixed(1) + 's').padStart(12));
}
