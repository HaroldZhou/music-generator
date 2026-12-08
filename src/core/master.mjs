/**
 * 母带：高通 → 软限幅 → 峰值归一。
 *
 * 分轨渲染时各声部电平是"配器比例"，不是"发行电平"，所以母带必须做两件事：
 *  1. 削掉 30Hz 以下的直流与超低频（采样库的低频隆隆声会白吃动态余量）；
 *  2. 用 tanh 软限幅代替硬 clip，强奏段落的铜管/定音鼓不会削出方波毛刺。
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

export function master(buf, sr, cfg) {
  const [L, R] = buf;
  highpass(L, sr, 28);
  highpass(R, sr, 28);

  // 峰值探测（用 99.99 分位，避免单个采样点决定增益）
  const probe = [];
  const stepN = Math.max(1, Math.floor(L.length / 40000));
  for (let i = 0; i < L.length; i += stepN) probe.push(Math.max(Math.abs(L[i]), Math.abs(R[i])));
  probe.sort((a, b) => a - b);
  const peak = probe[Math.floor(probe.length * 0.999)] || 1;

  // 立体声宽度（M/S）：声部 pan 摆位之外再整体拉宽，
  // 流行乐实测相关度 0.95 会听成"单声道"，1.25 倍 side 能到 0.8 左右。
  const width = cfg.width != null ? cfg.width : 1.0;
  if (width !== 1.0) {
    for (let i = 0; i < L.length; i++) {
      const m = (L[i] + R[i]) * 0.5;
      const s = (L[i] - R[i]) * 0.5 * width;
      L[i] = m + s;
      R[i] = m - s;
    }
  }

  const drive = cfg.drive != null ? cfg.drive : 0.1;
  const ceiling = cfg.ceiling != null ? cfg.ceiling : 0.94;
  const pre = Math.min(4, (ceiling / Math.max(peak, 1e-6)) * (1 + drive));
  const k = 1 + drive * 8;
  const norm = Math.tanh(k);

  for (let i = 0; i < L.length; i++) {
    L[i] = Math.tanh(L[i] * pre * k) / norm * ceiling;
    R[i] = Math.tanh(R[i] * pre * k) / norm * ceiling;
  }

  // 实测峰值与 RMS（报告用；不要拿 ceiling 冒充峰值）
  let sum = 0, outPeak = 0;
  for (let i = 0; i < L.length; i++) {
    sum += L[i] * L[i] + R[i] * R[i];
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > outPeak) outPeak = a;
  }
  const rms = Math.sqrt(sum / (L.length * 2));
  return { peak: outPeak, rms, rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)) };
}
