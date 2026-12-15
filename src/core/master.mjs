/**
 * 母带：高通 → 轻压缩 → M/S 加宽 → 软限幅 → 响度目标。
 *
 * 为什么需要压缩：分轨渲染出来的只是"配器比例"，各声部峰值叠加后动态范围偏大，
 * 弱奏段落听不清、强奏段落顶到限幅器。轻压缩（2:1 左右）把整体拉到同一条"响度基线"，
 * 再交给限幅器处理残余峰值，听感才像成品而不是工程文件。
 *
 * 为什么需要响度目标：流行 −14 dBFS(RMS)、交响 −18 dBFS 是两条不同的行业习惯。
 * 之前只有软限幅，结果流行 −11.9、交响 −11.7 —— 交响被压得跟流行一样响，动态全丢了。
 *
 * 注意：这里的"响度"用整段 RMS 近似，不是 EBU R128 的 LUFS。
 * 验收脚本也用 RMS，两者口径一致，不会出现"报告说达标、听起来不对"。
 */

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
 * RBJ Audio EQ Cookbook 通用双二阶（biquad）。
 *
 * 为什么总线需要 EQ：整条链原来只有 28Hz 一阶高通 + 逐音符低切，没有任何 peaking/shelf。
 * 也就是说"底鼓的顶、军鼓的箱音、吉他的鼻音、主奏的临场感"这些真实混音里 80% 的工作
 * 一个都没做——全靠"选采样 + 摆位 + 低切"回避冲突，不是主动塑形。
 * 实测 jrock 250Hz 7.6%（参照 4.6%）、500Hz 7.9%（4.8%）、1kHz 2.1%（3.6%）：
 * 中低频堆住、中频凹，合起来就是"糊且不立体"。
 *
 * 为什么自己写而不是装库：voice.mjs 已经有同一套 RBJ 公式的 hp/lp，
 * 这里补齐 peak/lowshelf/highshelf 三个 type 即可复用同样的系数推导，零依赖。
 *
 * @param {'peak'|'lowshelf'|'highshelf'} type
 * @param {number} fc 中心/转折频率
 * @param {number} sr 采样率
 * @param {number} gainDb 增益（peak 用 Q 控带宽，shelf 用 S=1）
 * @param {number} q Q 值，peak 才有意义
 */
function biquadCoeffs(type, fc, sr, gainDb, q = 0.7071) {
  const A = Math.pow(10, gainDb / 40);
  const w0 = 2 * Math.PI * Math.min(fc, sr * 0.45) / sr;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * q);
  let b0, b1, b2, a0, a1, a2;

  if (type === 'peak') {
    b0 = 1 + alpha * A;
    b1 = -2 * cw;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cw;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const tsa = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) - (A - 1) * cw + tsa);
    b1 = 2 * A * ((A - 1) - (A + 1) * cw);
    b2 = A * ((A + 1) - (A - 1) * cw - tsa);
    a0 = (A + 1) + (A - 1) * cw + tsa;
    a1 = -2 * ((A - 1) + (A + 1) * cw);
    a2 = (A + 1) + (A - 1) * cw - tsa;
  } else {
    const tsa = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cw + tsa);
    b1 = -2 * A * ((A - 1) + (A + 1) * cw);
    b2 = A * ((A + 1) + (A - 1) * cw - tsa);
    a0 = (A + 1) - (A - 1) * cw + tsa;
    a1 = 2 * ((A - 1) - (A + 1) * cw);
    a2 = (A + 1) - (A - 1) * cw - tsa;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** 原地应用一个 biquad（Direct Form I，左右声道各自独立的延迟线） */
function applyBiquad(ch, c) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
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
 * 滑动窗口最小值（单调队列，O(n)）。
 * 用于前视限幅：在峰值到达前就准备好增益，避免瞬态被削出咔哒。
 */
function slidingMin(arr, win) {
  const n = arr.length;
  const out = new Float32Array(n);
  const dq = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (tail > head && arr[dq[tail - 1]] >= arr[i]) tail--;
    dq[tail++] = i;
    const lo = i + win - 1;
    while (dq[head] > lo) head++;
    out[i] = arr[dq[head]];
  }
  return out;
}

/**
 * 前视峰值限幅：阈值以下完全线性，只削超过 ceiling 的峰。
 *
 * 这一点很关键。原来用 tanh 对整段信号做波形整形，等于给全曲加了一层软压缩，
 * 弱奏被抬起来、强奏被压下去，crest 直接从 16dB 掉到 12dB —— 动态就没了。
 * 真限幅器只动峰值，不动其余部分，crest 才能保住。
 */
function limitStereo(L, R, sr, ceiling, cfg = {}) {
  const n = L.length;
  const la = Math.max(1, Math.round((cfg.lookahead != null ? cfg.lookahead : 0.002) * sr));
  const rel = Math.exp(-1 / (Math.max(0.01, cfg.release || 0.12) * sr));

  // 1. 逐点所需增益
  const gain = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    gain[i] = x > ceiling ? ceiling / x : 1;
  }
  // 2. 前视窗口最小值：保证峰值到来之前增益已经降到位
  const look = slidingMin(gain, la);

  // 3. 增益平滑（下降瞬时、回升缓慢）
  // look[i] 已经包含 [i, i+la) 的前视最小值，所以增益直接作用在 i 上即可，
  // 不能再额外延迟 la 个样本 —— 那样会让峰值点拿到"峰值之后"的增益，反而漏限。
  let g = 1;
  for (let i = 0; i < n; i++) {
    const t = look[i];
    g = t < g ? t : rel * g + (1 - rel) * t;
    L[i] *= g;
    R[i] *= g;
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

  // 4. 前视限幅：先把整体抬到峰值刚好触到 ceiling，再削掉越界的峰
  const ceiling = cfg.ceiling != null ? cfg.ceiling : 0.94;
  const headroomGain = Math.min(8, ceiling / Math.max(peak, 1e-6));
  if (headroomGain > 1.0001) {
    for (let i = 0; i < L.length; i++) { L[i] *= headroomGain; R[i] *= headroomGain; }
  }
  limitStereo(L, R, sr, ceiling, cfg.limiter || {});

  // 5. 响度目标：按整段 RMS 归一到 targetLufs。
  //
  // 原来这里用"可用余量 roomDb"卡增益，但峰值在限幅后正好贴在 ceiling 上，
  // roomDb 恒为 0 —— targetLufs 永远走不到，配置项等于装饰。
  // 正确做法是先把增益推上去，再让限幅器吸收多出来的峰（真实母带链就是这样），
  // 但只允许最多推 3dB：推太多等于用限幅器当压缩器，Crest 会塌。
  let sum = 0, outPeak = 0;
  for (let i = 0; i < L.length; i++) {
    sum += L[i] * L[i] + R[i] * R[i];
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > outPeak) outPeak = a;
  }
  let rms = Math.sqrt(sum / Math.max(1, L.length * 2));
  let rmsDb = 20 * Math.log10(Math.max(rms, 1e-9));
  let loudGainDb = 0;

  if (cfg.targetLufs != null && rmsDb > -60) {
    let gainDb = cfg.targetLufs - rmsDb;
    gainDb = Math.max(-12, Math.min(3, gainDb));
    loudGainDb = gainDb;
    if (Math.abs(gainDb) > 0.05) {
      const g = Math.pow(10, gainDb / 20);
      for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
      limitStereo(L, R, sr, ceiling, cfg.limiter || {});
      sum = 0; outPeak = 0;
      for (let i = 0; i < L.length; i++) {
        sum += L[i] * L[i] + R[i] * R[i];
        const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
        if (a > outPeak) outPeak = a;
      }
      rms = Math.sqrt(sum / Math.max(1, L.length * 2));
      rmsDb = 20 * Math.log10(Math.max(rms, 1e-9));
    }
  }

  // 兜底：任何情况下都不许超过 ceiling
  if (outPeak > ceiling) {
    const g = ceiling / outPeak;
    for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
    outPeak = ceiling;
    rms *= g;
    rmsDb = 20 * Math.log10(Math.max(rms, 1e-9));
  }

  return {
    peak: outPeak,
    rms,
    rmsDb,
    gainReductionDb: +maxGr.toFixed(1),
    loudnessGainDb: +loudGainDb.toFixed(1),
    target: cfg.targetLufs != null ? cfg.targetLufs : null,
  };
}
