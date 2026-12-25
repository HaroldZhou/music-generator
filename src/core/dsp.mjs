/**
 * 共享 DSP 基础模块：RBJ 双二阶滤波器 + 电吉他总线音箱/箱体建模。
 *
 * 把分散在多处的滤波系数推导收拢到同一处，避免不同模块各自实现出现口径偏差；
 * 同时提供总线级电吉他前级过载与 4×12 箱体建模，让强力和弦各弦之间产生
 * 真实的互调失真与 2–4kHz 临场感共振。
 */

const TWO_PI = Math.PI * 2;

/**
 * RBJ Audio EQ Cookbook 通用双二阶系数。
 * @param {'highpass'|'lowpass'|'peak'|'lowshelf'|'highshelf'} type
 * @param {number} fc
 * @param {number} sr
 * @param {number} [gainDb=0]
 * @param {number} [q=0.7071]
 */
export function biquadCoeffs(type, fc, sr, gainDb = 0, q = 0.7071) {
  const w0 = TWO_PI * Math.min(fc, sr * 0.45) / sr;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * q);
  let b0, b1, b2, a0, a1, a2;

  if (type === 'highpass') {
    b0 = (1 + cw) * 0.5;
    b1 = -(1 + cw);
    b2 = (1 + cw) * 0.5;
    a0 = 1 + alpha;
    a1 = -2 * cw;
    a2 = 1 - alpha;
  } else if (type === 'lowpass') {
    b0 = (1 - cw) * 0.5;
    b1 = 1 - cw;
    b2 = (1 - cw) * 0.5;
    a0 = 1 + alpha;
    a1 = -2 * cw;
    a2 = 1 - alpha;
  } else if (type === 'peak') {
    const A = Math.pow(10, gainDb / 40);
    b0 = 1 + alpha * A;
    b1 = -2 * cw;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cw;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const A = Math.pow(10, gainDb / 40);
    const tsa = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) - (A - 1) * cw + tsa);
    b1 = 2 * A * ((A - 1) - (A + 1) * cw);
    b2 = A * ((A + 1) - (A - 1) * cw - tsa);
    a0 = (A + 1) + (A - 1) * cw + tsa;
    a1 = -2 * ((A - 1) + (A + 1) * cw);
    a2 = (A + 1) + (A - 1) * cw - tsa;
  } else {
    const A = Math.pow(10, gainDb / 40);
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

/** 原地应用双二阶滤波器（Direct Form I） */
export function applyBiquad(ch, c) {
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
 * 电吉他总线音箱 + 4×12 箱体模拟（L/R 独立通道与轻微双麦不对称）。
 *
 * 为什么必须放在总线做而不是逐音符做：
 *  1. 强力和弦的根音/五音/八度先叠加再进非对称电子管削波，才能产生真实弦间互调失真（IMD），
 *     而不是三个各自失真的单音拼在一起；
 *  2. 真实 4×12 箱体在 2–4kHz 有扬声器纸盆共振峰并在 5kHz 以上陡降，
 *     比单二阶低通能自然补出摇滚吉他的中高频临场感而不必在总线上把所有声部一起抬亮。
 *
 * @param {Float32Array[]} buf [L, R] 干净 DI 叠加总线（原地处理）
 * @param {Float32Array} driveCurve 每样本过载量（例如主歌 0.16、副歌 0.32）
 * @param {number} sr
 */
export function processGuitarAmpCab(buf, driveCurve, sr) {
  const n = buf[0].length;
  // 对 driveCurve 做 15ms 平滑，段落切档无咔哒
  const smoothDrv = new Float32Array(n);
  const aDrv = Math.exp(-1 / (0.015 * sr));
  let dPrev = driveCurve[0] || 0;
  for (let i = 0; i < n; i++) {
    dPrev = aDrv * dPrev + (1 - aDrv) * driveCurve[i];
    smoothDrv[i] = dPrev;
  }

  // 左右声道略微错开的箱体频响（模拟双轨双麦拾音）
  const cabSpecs = [
    {
      preHp: 145, preMidF: 1050, preMidDb: 4.0,
      boxF: 340, boxDb: -3.0,
      presF: 2150, presDb: 5.8,
      biteF: 3950, biteDb: 4.5,
      lpF: 5900,
    },
    {
      preHp: 160, preMidF: 1180, preMidDb: 4.0,
      boxF: 395, boxDb: -3.0,
      presF: 2380, presDb: 5.2,
      biteF: 3650, biteDb: 4.2,
      lpF: 5400,
    },
  ];

  const bias = 0.14;
  const dcR = Math.exp(-TWO_PI * 24 / sr);

  for (let c = 0; c < 2; c++) {
    const ch = buf[c];
    const sp = cabSpecs[c];

    // 1. 前级塑形：收紧低频防糊 + 中频推入过载
    applyBiquad(ch, biquadCoeffs('highpass', sp.preHp, sr, 0, 0.7071));
    applyBiquad(ch, biquadCoeffs('peak', sp.preMidF, sr, sp.preMidDb, 0.75));

    // 2. 非对称电子管削波（产生偶次+奇次谐波及弦间互调）+ 去直流
    let dcX1 = 0, dcY1 = 0;
    for (let i = 0; i < n; i++) {
      const amt = smoothDrv[i];
      if (amt <= 1e-4) continue;
      const d = 1 + amt * 10.5;
      const off = Math.tanh(bias * d);
      const norm = Math.tanh(d) || 1;
      const y = ((Math.tanh((ch[i] + bias) * d) - off) / norm) * 0.58;
      const dc = y - dcX1 + dcR * dcY1;
      dcX1 = y; dcY1 = dc;
      ch[i] = dc;
    }

    // 3. 4×12 箱体共振 + 24dB/oct 扬声器高频滚降
    applyBiquad(ch, biquadCoeffs('peak', sp.boxF, sr, sp.boxDb, 1.3));
    applyBiquad(ch, biquadCoeffs('peak', sp.presF, sr, sp.presDb, 1.0));
    applyBiquad(ch, biquadCoeffs('peak', sp.biteF, sr, sp.biteDb, 1.2));
    const lp = biquadCoeffs('lowpass', sp.lpF, sr, 0, 0.75);
    applyBiquad(ch, lp);
    applyBiquad(ch, lp);
  }
}
