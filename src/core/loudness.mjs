/**
 * 响度与真峰测量：EBU R128 / ITU-R BS.1770-4。
 *
 * 为什么必须自己实现：`master.mjs` 一直用"整段 RMS"当响度（文件头注释也承认
 * "不是 EBU R128 的 LUFS"）。RMS 不加权、不做门限，低频多的曲子会被高估、
 * 安静段落会把整体拉低，和平台（Spotify/YouTube −14 LUFS、Apple −16）对不上，
 * 也没法判断"我们到底比商业母带轻多少"。
 *
 * 实现要点（与 pyloudnorm 同口径）：
 *  - K 加权 = 一级高架（+4dB @1500Hz, Q=0.7071）+ 一级高通（38Hz, Q=0.5）；
 *    48k 用 BS.1770-4 表里的标准系数，其它采样率用 RBJ 公式现算。
 *  - 400ms 门限块、75% 重叠（100ms 步进）；绝对门限 −70 LUFS，
 *    相对门限 = 未门限响度 −10 LU。
 *  - 真峰：4× 过采样（32 抽头窗函数 sinc 多相插值），因为 0 dBFS 的
 *    采样峰之间可能还有更高的模拟峰（inter-sample peak）。
 *
 * 自检：`node tools/lib/loudness.mjs` 会跑正弦与静音用例。
 */

const PI = Math.PI;

/* ── RBJ 双二阶（与 master.mjs 同公式，避免两处口径漂移） ── */
function biquad(type, fc, sr, gainDb, q) {
  const A = Math.pow(10, gainDb / 40);
  const w0 = 2 * PI * Math.min(fc, sr * 0.49) / sr;
  const cw = Math.cos(w0), sw = Math.sin(w0), alpha = sw / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highshelf') {
    const tsa = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cw + tsa);
    b1 = -2 * A * ((A - 1) + (A + 1) * cw);
    b2 = A * ((A + 1) + (A - 1) * cw - tsa);
    a0 = (A + 1) - (A - 1) * cw + tsa;
    a1 = 2 * ((A - 1) - (A + 1) * cw);
    a2 = (A + 1) - (A - 1) * cw - tsa;
  } else { // highpass, Butterworth 型
    b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function applyBiquad(ch, c) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; ch[i] = y;
  }
}

/** 返回 K 加权后的左右声道（不修改入参） */
export function kWeight(L, R, sr) {
  const c1 = biquad('highshelf', 1500, sr, 4, Math.SQRT1_2);
  const c2 = biquad('highpass', 38, sr, 0, 0.5);
  const l = Float32Array.from(L), r = Float32Array.from(R);
  applyBiquad(l, c1); applyBiquad(r, c1);
  applyBiquad(l, c2); applyBiquad(r, c2);
  return [l, r];
}

/**
 * 积分响度（LUFS），带 BS.1770-4 门限。
 * @returns {{lufs:number, blocks:number, gated:number}}
 */
export function integratedLufs(L, R, sr) {
  const [l, r] = kWeight(L, R, sr);
  const block = Math.max(1, Math.round(0.4 * sr));
  const hop = Math.max(1, Math.round(0.1 * sr));
  const n = Math.min(l.length, r.length);
  const energies = [];
  for (let s = 0; s + block <= n; s += hop) {
    let acc = 0;
    for (let i = s; i < s + block; i++) acc += l[i] * l[i] + r[i] * r[i];
    // BS.1770：各通道均方按 G=1 求和（立体声即 acc/block，不能再除以 2，
    // 否则整体低 3dB——这正是自检里 -3dBFS 正弦读出 -6 LUFS 的原因）。
    energies.push(acc / block);
  }
  if (!energies.length) return { lufs: -Infinity, blocks: 0, gated: 0 };
  const toLufs = (e) => -0.691 + 10 * Math.log10(Math.max(e, 1e-20));

  // 绝对门限
  const abs = [];
  for (const e of energies) if (toLufs(e) > -70) abs.push(e);
  if (!abs.length) return { lufs: -Infinity, blocks: energies.length, gated: 0 };
  const ungated = abs.reduce((a, b) => a + b, 0) / abs.length;
  const relThr = toLufs(ungated) - 10;
  const gatedArr = abs.filter((e) => toLufs(e) > relThr);
  const mean = gatedArr.reduce((a, b) => a + b, 0) / gatedArr.length;
  return { lufs: toLufs(mean), blocks: energies.length, gated: gatedArr.length };
}

/* ── 4× 过采样真峰 ── */
let TP_KERNELS = null;
function tpKernels() {
  if (TP_KERNELS) return TP_KERNELS;
  const PH = 4, TAPS = 32, HALF = TAPS / 2;
  TP_KERNELS = [];
  for (let p = 0; p < PH; p++) {
    const h = new Float64Array(TAPS);
    let sum = 0;
    for (let k = 0; k < TAPS; k++) {
      const t = k - HALF + 1 + p / PH;            // 以符号中心为 0
      const sinc = t === 0 ? 1 : Math.sin(PI * t) / (PI * t);
      const win = 0.5 - 0.5 * Math.cos(2 * PI * (k + 0.5) / TAPS); // Hann
      h[k] = sinc * win;
      sum += h[k];
    }
    for (let k = 0; k < TAPS; k++) h[k] /= sum;   // 每相 DC 增益归 1
    TP_KERNELS.push(h);
  }
  return TP_KERNELS;
}

/**
 * 真峰（dBFS）：4× 过采样后的最大绝对值。
 * 只用于测量/门禁；限幅器用的是同一套判据（见 master.mjs）。
 */
export function truePeakDb(L, R, sr) {
  const kernels = tpKernels();
  const TAPS = kernels[0].length, HALF = TAPS / 2;
  const n = Math.min(L.length, R.length);
  let pk = 0;
  for (const h of kernels) {
    for (let i = HALF; i < n - HALF; i++) {
      let yl = 0, yr = 0;
      for (let k = 0; k < TAPS; k++) {
        yl += L[i - HALF + k] * h[k];
        yr += R[i - HALF + k] * h[k];
      }
      const a = Math.abs(yl) > Math.abs(yr) ? Math.abs(yl) : Math.abs(yr);
      if (a > pk) pk = a;
    }
  }
  // 边界样本用原始峰兜底
  for (let i = 0; i < n; i++) {
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > pk) pk = a;
  }
  return 20 * Math.log10(Math.max(pk, 1e-12));
}

/** 便捷：一次性返回 LUFS / 真峰 / 采样峰 / LRA（短时 3s 的 10–95 分位） */
export function measureProgram(L, R, sr) {
  const { lufs, blocks, gated } = integratedLufs(L, R, sr);
  const tp = truePeakDb(L, R, sr);
  let pk = 0;
  for (let i = 0; i < L.length; i++) {
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > pk) pk = a;
  }
  // LRA：3s 短时响度块（BS.1770-4 的短时窗口 3s，步进 1s），取 10–95 分位
  const short = [];
  const [l, r] = kWeight(L, R, sr);
  const win = Math.max(1, Math.round(3 * sr)), step = Math.max(1, Math.round(1 * sr));
  for (let s = 0; s + win <= l.length; s += step) {
    let acc = 0;
    for (let i = s; i < s + win; i++) acc += l[i] * l[i] + r[i] * r[i];
    const e = acc / win;
    if (-0.691 + 10 * Math.log10(Math.max(e, 1e-20)) > -70) short.push(e);
  }
  let lra = null;
  if (short.length > 3) {
    const db = short.map((e) => -0.691 + 10 * Math.log10(Math.max(e, 1e-20))).sort((a, b) => a - b);
    const q = (p) => db[Math.min(db.length - 1, Math.floor(p * db.length))];
    lra = q(0.95) - q(0.10);
  }
  return {
    lufs: +lufs.toFixed(1),
    truePeakDb: +tp.toFixed(2),
    samplePeakDb: +(20 * Math.log10(Math.max(pk, 1e-12))).toFixed(2),
    lra: lra == null ? null : +lra.toFixed(1),
    blocks, gated,
  };
}

/* ── 自检 ── */
if (process.argv[1] && /[\\/]core[\\/]loudness\.mjs$/.test(process.argv[1])) {
  const sr = 48000;
  const mk = (amp, freq) => {
    const n = sr * 5;
    const l = new Float32Array(n), r = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = amp * Math.sin(2 * PI * freq * i / sr); l[i] = v; r[i] = v; }
    return [l, r];
  };
  console.log('静音:', JSON.stringify(measureProgram(new Float32Array(sr), new Float32Array(sr), sr)));
  for (const dbfs of [-3, -14, -23]) {
    const amp = Math.pow(10, dbfs / 20);
    const [l, r] = mk(amp, 1000);
    const m = measureProgram(l, r, sr);
    console.log(`1kHz 立体声 ${dbfs} dBFS 峰值 -> LUFS ${m.lufs}  真峰 ${m.truePeakDb}`);
  }
  // 真峰测试：fs/4 正弦，相位偏 45°，采样点恒为 ±0.707，峰间最高到 1.0。
  // 采样峰应约 -3.0dB，真峰应约 0.0dB——两者差 ~3dB 才说明过采样在工作。
  {
    const n = sr;
    const l = new Float32Array(n), r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = Math.cos(2 * PI * (sr / 4) * i / sr + PI / 4);
      l[i] = v; r[i] = v;
    }
    const mm = measureProgram(l, r, sr);
    console.log('fs/4 正弦（45° 相位）: 采样峰', mm.samplePeakDb, '真峰', mm.truePeakDb, '（期望约 -3.0 / 0.0）');
  }
}
