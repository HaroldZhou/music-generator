/**
 * 母带：高通 → 轻压缩 → M/S 加宽 → 软限幅 → 响度目标。
 *
 * 为什么需要压缩：分轨渲染出来的只是"配器比例"，各声部峰值叠加后动态范围偏大，
 * 弱奏段落听不清、强奏段落顶到限幅器。轻压缩（2:1 左右）把整体拉到同一条"响度基线"，
 * 再交给限幅器处理残余峰值，听感才像成品而不是工程文件。
 *
 * 为什么需要响度目标：流行 −11、交响 −18 LUFS 是两条不同的行业习惯。
 * 之前只有软限幅，结果流行 −11.9、交响 −11.7 —— 交响被压得跟流行一样响，动态全丢了。
 *
 * v1.39：响度口径从"整段 RMS"换成 **EBU R128 / BS.1770-4 的积分 LUFS**。
 * 差别有多大：交响那首整段 RMS 被长弱奏拉得很低，LUFS 却因为门限把弱奏排除而高 7dB 以上——
 * 用 RMS 定目标等于"对着错的尺子量"，而平台（Spotify −14、Apple −16、YouTube −14）
 * 用的就是 LUFS。同时新增**真峰（4× 过采样）**目标：原来样本峰 −0.54dBFS 时
 * 真峰已经 +0.05…+0.79dBTP，转成 MP3/AAC 会削波，交付标准是 ≤ −1 dBTP。
 *
 * 两级保护顺序固定为：响度归一到 LUFS 目标 → 真峰线性修剪到 ≤ truePeakDb。
 * 先响度后真峰，是因为修剪只动整体增益、不会破坏已经调好的动态。
 */

import { integratedLufs, truePeakDb } from './loudness.mjs';
import { biquadCoeffs, applyBiquad } from './dsp.mjs';

/** 一阶高通（去直流/超低频） */
function highpass(ch, sr, fc) {
  const a = Math.exp(-2 * Math.PI * fc / sr);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    const y = a * (prevOut + x - prevIn);
    prevIn = x;
    prevOut = y;
    ch[i] = y;
  }
}

/**
 * 总线 EQ 链。配置形如：
 *   eq: [{ type: 'peak', f: 400, gainDb: -2.5, q: 0.9 }, ...]
 * 不配就完全跳过（向后兼容，其它曲风不受影响）。
 */
function applyEq(L, R, sr, eq) {
  if (!eq || !eq.length) return;
  for (const band of eq) {
    if (!band || !band.gainDb) continue;
    const c = biquadCoeffs(band.type || 'peak', band.f, sr, band.gainDb, band.q);
    applyBiquad(L, c);
    applyBiquad(R, c);
  }
}

/**
 * 立体声联动压缩（feed-forward，峰值检测 + 软拐点）。
 * 立体声联动是硬要求：左右独立压缩会把居中声部推到一边，声像会晃。
 *
 * @param {Float32Array} [gainOut] 可选。传入等长数组时，把**每样本线性增益**写进去
 *   （v1.38：music bus 的 glue 要能逐轨复算——分轨导出必须让 sum(stems) 等于 premaster，
 *   而母线压缩是在求和之后做的。有了这条曲线，就可以对每条分轨套同一个标量增益：
 *   逐轨套完再相加 == 整轨套一次，线性运算可交换）。
 */
export function compress(L, R, sr, cfg, gainOut) {
  const thrDb = cfg.threshold != null ? cfg.threshold : -20;
  const ratio = cfg.ratio != null ? cfg.ratio : 2;
  const kneeDb = cfg.kneeDb != null ? cfg.kneeDb : 6;
  const atk = Math.exp(-1 / (Math.max(0.0005, cfg.attack || 0.012) * sr));
  const rel = Math.exp(-1 / (Math.max(0.01, cfg.release || 0.18) * sr));
  const makeup = cfg.makeup || 0;
  const half = Math.max(0.5, kneeDb / 2);
  const slope = 1 - 1 / ratio;

  let env = 0;
  let maxGr = 0;
  for (let i = 0; i < L.length; i++) {
    const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    // 峰值包络：起音快、释放慢
    env = x > env ? atk * env + (1 - atk) * x : rel * env + (1 - rel) * x;
    const xDb = 20 * Math.log10(Math.max(env, 1e-9));

    // 软拐点：拐点内二次插值，拐点外按斜率压缩，两端斜率连续
    let grDb = 0;
    if (xDb > thrDb + half) grDb = (thrDb - xDb) * slope;
    else if (xDb > thrDb - half) {
      const t = xDb - (thrDb - half);
      grDb = -slope * (t * t) / (4 * half);
    }
    if (grDb < -48) grDb = -48;
    if (-grDb > maxGr) maxGr = -grDb;

    const g = Math.pow(10, (grDb + makeup) / 20);
    if (gainOut) gainOut[i] = g;
    L[i] *= g;
    R[i] *= g;
  }
  return maxGr;
}

/**
 * 反向斜坡前视 + 正向平滑释放：
 * 先从后往前按最大斜率 1/la 构造前视包络，保证在峰值点严格 <= gain[i]，
 * 同时消除矩形 slidingMin 在进入前视窗第一采样点的 1 样本阶跃跌落毛刺。
 */
function applyLimiterEnvelope(L, R, gain, la, rel) {
  const n = gain.length;
  const slew = 1 / Math.max(1, la);
  let gBack = 1;
  for (let i = n - 1; i >= 0; i--) {
    gBack = Math.min(gain[i], gBack + slew);
    gain[i] = gBack;
  }
  let g = 1;
  for (let i = 0; i < n; i++) {
    const t = gain[i];
    g = t < g ? t : rel * g + (1 - rel) * t;
    L[i] *= g;
    R[i] *= g;
  }
}

/**
 * 前视峰值限幅：阈值以下完全线性，只削超过 ceiling 的峰。
 */
function limitStereo(L, R, sr, ceiling, cfg = {}) {
  const n = L.length;
  const la = Math.max(1, Math.round((cfg.lookahead != null ? cfg.lookahead : 0.002) * sr));
  const rel = Math.exp(-1 / (Math.max(0.01, cfg.release || 0.12) * sr));

  const gain = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    gain[i] = x > ceiling ? ceiling / x : 1;
  }
  applyLimiterEnvelope(L, R, gain, la, rel);
}

/**
 * 真峰限幅（v1.39）：在过采样域判峰、在原采样率上施加平滑前视减益。
 */
function limitTruePeak(L, R, sr, ceilDb, cfg = {}) {
  const n = L.length;
  const c = Math.pow(10, ceilDb / 20);
  const la = Math.max(1, Math.round((cfg.lookahead != null ? cfg.lookahead : 0.003) * sr));
  const rel = Math.exp(-1 / (Math.max(0.01, cfg.release || 0.04) * sr));
  for (let it = 0; it < 3; it++) {
    const gain = new Float32Array(n).fill(1);
    let worst = 0;
    for (let i = 1; i < n - 2; i++) {
      const l0 = L[i - 1], l1 = L[i], l2 = L[i + 1], l3 = L[i + 2];
      const r0 = R[i - 1], r1 = R[i], r2 = R[i + 1], r3 = R[i + 2];
      const cl1 = 0.5 * (l2 - l0), cl2 = l0 - 2.5 * l1 + 2 * l2 - 0.5 * l3, cl3 = 0.5 * (l3 - l0) + 1.5 * (l1 - l2);
      const cr1 = 0.5 * (r2 - r0), cr2 = r0 - 2.5 * r1 + 2 * r2 - 0.5 * r3, cr3 = 0.5 * (r3 - r0) + 1.5 * (r1 - r2);
      let m = Math.max(Math.abs(l1), Math.abs(r1));
      for (let k = 1; k <= 3; k++) {
        const t = k / 4;
        const yl = ((cl3 * t + cl2) * t + cl1) * t + l1;
        const yr = ((cr3 * t + cr2) * t + cr1) * t + r1;
        const a = Math.max(Math.abs(yl), Math.abs(yr));
        if (a > m) m = a;
      }
      if (m > worst) worst = m;
      if (m > c) gain[i] = c / m;
    }
    if (worst <= c * 1.002) break;
    applyLimiterEnvelope(L, R, gain, la, rel);
  }
}

/**
 * 并联饱和：母线"密度/胶水感"的来源。
 *
 * 为什么是并联而不是整段 tanh：v1.7 试过对整段波形做 tanh，等于给全曲加了一层软压缩，
 * Crest 从 16 直接掉到 12，动态全没了。并联的意思是——干路保持线性，
 * 只把过载支路按 15–25% 混回去：谐波填在峰与峰之间，听感变"实"，
 * 峰值由干路决定，所以 Crest 不会被吃掉。
 *
 * 为什么需要它：MIX 里四个曲风都配了 drive（0.06–0.15），但 master() 从来没读过，
 * 这个参数从 v1.7 起就是装饰。补上之后，`drive` 才真正对应"这台母带机的过载量"。
 *
 * 归一化用 tanh(k) 而不是 k：支路峰值对齐到 1，混合时不会被支路拖低整体电平。
 * 代价是低电平段被抬得更多（tanh(k)/k ≈ 2.4 倍小信号增益），
 * 这正是母线饱和的听感来源——弱奏变实，但 Crest 会轻微下降，所以 mix 要克制。
 */
function saturate(L, R, drive) {
  const amt = drive || 0;
  if (amt <= 0) return;
  // 系数是量出来的，不是拍的：
  // 第一版用 k=1+amt*10、mix=amt*1.5，jrock 的 Crest 从 14.2 掉到 13.0（−1.2dB）——
  // 小信号增益被抬到 2.4 倍，等于给全曲加了一层 4–5dB 的向上压缩，把 v1.11 好不容易
  // 修回来的峰均比又吃掉了。现在压到 k=1+amt*6、mix=amt*0.8（drive 0.14 → 1.84 / 0.11），
  // 小信号增益 1.9 倍、混合后约 +0.9dB，属于"听得出密度、量不出 Crest"的区间。
  const k = 1 + amt * 6;
  const mix = Math.min(0.3, amt * 0.8);
  const norm = Math.tanh(k) || 1;
  const dry = 1 - mix;
  for (let i = 0; i < L.length; i++) {
    L[i] = L[i] * dry + (Math.tanh(L[i] * k) / norm) * mix;
    R[i] = R[i] * dry + (Math.tanh(R[i] * k) / norm) * mix;
  }
}

export function master(buf, sr, cfg = {}) {
  const [L, R] = buf;
  highpass(L, sr, 28);
  highpass(R, sr, 28);

  // 0. 总线 EQ（塑形）。放在压缩之前是混音惯例：压缩器该看到"最终想留下的频谱"，
  // 否则被削掉的中低频会在压缩器里白白触发增益衰减。
  // 只有配了 eq 的曲风才走这一步，其它曲风行为与 v1.13 完全一致。
  applyEq(L, R, sr, cfg.eq);

  // 1. 轻压缩（配置里没有 compress 就跳过，保持向后兼容）
  let maxGr = 0;
  if (cfg.compress) maxGr = compress(L, R, sr, cfg.compress);

  // 2. 并联饱和（在压缩之后：压缩器不该去响应饱和产生的谐波）
  saturate(L, R, cfg.drive);

  // 2. 峰值探测（用 99.9 分位，避免单个采样点决定增益）
  const probe = [];
  const stepN = Math.max(1, Math.floor(L.length / 40000));
  for (let i = 0; i < L.length; i += stepN) probe.push(Math.max(Math.abs(L[i]), Math.abs(R[i])));
  probe.sort((a, b) => a - b);
  const peak = probe[Math.floor(probe.length * 0.999)] || 1;

  // 3. 立体声宽度（M/S）：声部 pan 摆位之外再整体拉宽
  const width = cfg.width != null ? cfg.width : 1.0;
  if (width !== 1.0) {
    for (let i = 0; i < L.length; i++) {
      const m = (L[i] + R[i]) * 0.5;
      const s = (L[i] - R[i]) * 0.5 * width;
      L[i] = m + s;
      R[i] = m - s;
    }
  }

  // 4. 前视限幅 + 真峰预限幅：先确保真峰达标，再由 LUFS 迭代把响度补回目标
  const ceiling = cfg.ceiling != null ? cfg.ceiling : 0.94;
  const tpTarget = cfg.truePeakDb != null ? cfg.truePeakDb : -1.0;
  const headroomGain = Math.min(8, ceiling / Math.max(peak, 1e-6));
  if (headroomGain > 1.0001) {
    for (let i = 0; i < L.length; i++) { L[i] *= headroomGain; R[i] *= headroomGain; }
  }
  limitStereo(L, R, sr, ceiling, cfg.limiter || {});
  if (cfg.targetLufs != null) limitTruePeak(L, R, sr, tpTarget, cfg.limiter || {});

  // 5. 响度目标：按**积分 LUFS**（EBU R128）归一到 targetLufs。
  let loudGainDb = 0;
  if (cfg.targetLufs != null) {
    for (let pass = 0; pass < 8; pass++) {
      const cur = integratedLufs(L, R, sr).lufs;
      if (!isFinite(cur) || cur <= -60) break;
      let d = cfg.targetLufs - cur;
      if (Math.abs(d) < 0.2) break;
      d = Math.max(-1.5, Math.min(1.5, d));
      loudGainDb += d;
      const g = Math.pow(10, d / 20);
      for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
      limitStereo(L, R, sr, ceiling, cfg.limiter || {});
      limitTruePeak(L, R, sr, tpTarget, cfg.limiter || {});
    }
  }

  // 6. 真峰限幅（v1.39）：先在过采样域局部压峰，剩下的极端情况再做整体回撤。
  limitTruePeak(L, R, sr, tpTarget, cfg.limiter || {});
  let tp = truePeakDb(L, R, sr);
  if (tp > tpTarget + 0.15) {           // 兜底：Hermite 估得偏低时用整体增益补
    const g = Math.pow(10, (tpTarget - tp) / 20);
    for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
    tp = truePeakDb(L, R, sr);
  }

  // 汇总
  let sum = 0, outPeak = 0;
  for (let i = 0; i < L.length; i++) {
    sum += L[i] * L[i] + R[i] * R[i];
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > outPeak) outPeak = a;
  }
  const rms = Math.sqrt(sum / Math.max(1, L.length * 2));
  const rmsDb = 20 * Math.log10(Math.max(rms, 1e-9));
  const lufs = integratedLufs(L, R, sr).lufs;

  return {
    peak: outPeak,
    rms,
    rmsDb,
    lufs: +lufs.toFixed(1),
    truePeakDb: +tp.toFixed(2),
    gainReductionDb: +maxGr.toFixed(1),
    loudnessGainDb: +loudGainDb.toFixed(1),
    target: cfg.targetLufs != null ? cfg.targetLufs : null,
    targetTruePeakDb: tpTarget,
  };
}
