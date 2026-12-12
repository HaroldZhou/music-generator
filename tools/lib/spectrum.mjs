/**
 * 频谱测量小工具：分轨电平和频段占比。
 *
 * 从 stem_report.mjs 抽出来的同一套口径（2048 点 Hann、hop 2048、以下限划分八度带），
 * 抽出来的原因是 stem_report 顶层会直接读 argv 跑 CLI，import 就会执行，
 * 分轨导出需要复用同一套数字，只能另起一个无副作用的模块。
 */

export const BANDS = [20, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const N = 2048;
const HOP = 2048;

export function fft(re, im) {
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

/** @returns {{rms:number,rmsDb:number,peak:number,peakDb:number,bands:number[],air:number}} */
export function measure(channels, sr) {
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
    rms, rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)),
    peak, peakDb: 20 * Math.log10(Math.max(peak, 1e-9)),
    bands: bandPow.map((v) => (v / tot) * 100),
    air: ((bandPow[8] + bandPow[9]) / tot) * 100,
  };
}
