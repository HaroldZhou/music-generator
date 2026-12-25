/**
 * 混响：Freeverb 结构的立体声实现（8 梳状 + 4 全通 / 声道）。
 *
 * 为什么不用简单卷积：采样库没有 IR，而程序化生成的噪声 IR 高频会发"沙"；
 * Freeverb 的阻尼梳状天然带高频衰减，室内乐/流行都能用，且计算量线性。
 * 交响用更长的 room、更小的 damping（大厅感），流行用短 room、大 damping（近场感）。
 */

const COMB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS = [556, 441, 341, 225];
const STEREO_SPREAD = 23;

class Comb {
  constructor(size, modRateHz = 0, modDepthSamp = 0, sr = 44100) {
    // 额外留出调制偏移余量，避免读指针越界
    const pad = Math.ceil(modDepthSamp) + 2;
    this.buf = new Float32Array(size + pad);
    this.base = size;
    this.idx = 0;
    this.store = 0;
    this.modDepth = modDepthSamp;
    // 正弦步进递推（零 Math.sin 调用）
    const w = 2 * Math.PI * modRateHz / sr;
    this.c = 2 * Math.cos(w);
    this.s0 = 0;
    this.s1 = Math.sin(w);
  }
  process(x, feedback, damp) {
    const len = this.buf.length;
    let y;
    if (this.modDepth > 0) {
      const sNext = this.c * this.s1 - this.s0;
      this.s0 = this.s1;
      this.s1 = sNext;
      const off = this.base + this.modDepth * sNext;
      const i0 = Math.floor(off);
      const frac = off - i0;
      let p0 = this.idx - i0;
      if (p0 < 0) p0 += len;
      let p1 = p0 - 1;
      if (p1 < 0) p1 += len;
      y = this.buf[p0] * (1 - frac) + this.buf[p1] * frac;
    } else {
      let p = this.idx - this.base;
      if (p < 0) p += len;
      y = this.buf[p];
    }
    this.store = y * (1 - damp) + this.store * damp;
    this.buf[this.idx] = x + this.store * feedback;
    if (++this.idx >= len) this.idx = 0;
    return y;
  }
}

class Allpass {
  constructor(size) {
    this.buf = new Float32Array(size);
    this.idx = 0;
  }
  process(x) {
    const bufout = this.buf[this.idx];
    const y = -x + bufout;
    this.buf[this.idx] = x + bufout * 0.5;
    if (++this.idx >= this.buf.length) this.idx = 0;
    return y;
  }
}

/**
 * 湿声高通（RBJ 二阶，Butterworth Q）。
 *
 * 为什么湿声要单独低切：混响总线是全频段送进去的，而 Freeverb 的低频尾音特别长
 * （梳状滤波器的低频反馈衰得慢）。不切的话，底鼓/贝斯在 60–120Hz 的混响尾巴会叠在一起，
 * 低频变成一团没有音头的"轰"，同时把声部前后关系糊掉。
 * 真实混音里混响发送几乎都带 200–400Hz 高通，就是这个原因。
 *
 * 注意只切**湿声**，干声一点不动——所以这不是"整体变薄"，是"低频不再有尾巴"。
 */
function highpassWet(ch, sr, fc) {
  const w0 = 2 * Math.PI * Math.min(fc, sr * 0.45) / sr;
  const cw = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * 0.7071);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) * 0.5 / a0;
  const b1 = -(1 + cw) / a0;
  const b2 = (1 + cw) * 0.5 / a0;
  const a1 = -2 * cw / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
    ch[i] = y;
  }
}

/**
 * @param {Float32Array[]} send 立体声发送总线（原地处理，返回湿声）
 * @param {number} sr
 * @param {{seconds:number, decay:number, mix:number, width:number, preDelay?:number, wetHp?:number}} cfg
 */
export function processReverb(send, sr, cfg) {
  const scale = sr / 44100;
  const room = Math.min(0.96, 0.62 + cfg.seconds * 0.07);   // 由目标尾长推 room
  const damp = Math.max(0.05, Math.min(0.85, 0.5 - cfg.decay * 0.1));
  const fb = room;
  const wet = [new Float32Array(send[0].length), new Float32Array(send[1].length)];

  // 预延迟：干声与第一次反射之间的间隔。
  // 没有它，混响和直达声同时到达，听觉上"贴脸"——所有声部挤在同一个前后位置上。
  // 8–28ms 是流行/摇滚的常用区间（再长会听成"回声"，再短等于没有）。
  // 这个参数在 MIX 里配了很久，但一直没实现，属于"配置写了不生效"。
  const preSamp = Math.max(0, Math.round((cfg.preDelay || 0) * sr));
  let input = send;
  if (preSamp > 0 && preSamp < send[0].length) {
    input = [new Float32Array(send[0].length), new Float32Array(send[1].length)];
    for (let ch = 0; ch < 2; ch++) {
      input[ch].set(send[ch].subarray(0, send[ch].length - preSamp), preSamp);
    }
  }

  for (let ch = 0; ch < 2; ch++) {
    // 奇数号梳状加极轻微调制（±3.5 样本 @ 0.65–1.05Hz），打散固定延迟线的金属共鸣
    const combs = COMB.map((d, ci) => new Comb(
      Math.floor((d + ch * STEREO_SPREAD) * scale),
      ci % 2 === 1 ? (0.65 + ci * 0.08 + ch * 0.13) : 0,
      ci % 2 === 1 ? 3.5 * scale : 0,
      sr,
    ));
    const aps = ALLPASS.map(d => new Allpass(Math.floor((d + ch * STEREO_SPREAD) * scale)));
    const src = input[ch];
    const dst = wet[ch];
    for (let i = 0; i < src.length; i++) {
      const x = src[i] * 0.015;
      let y = 0;
      for (const c of combs) y += c.process(x, fb, damp);
      for (const a of aps) y = a.process(y);
      dst[i] = y;
    }
  }
  // 立体声早期反射（7–38ms 素数抽头 + 交叉声像），给声部提供真实的前后纵深
  // 注意 Freeverb 梳状输入乘了 0.015，ER 幅度按同一量级（~0.035）混合，避免在 drumRoom(wetGain=9) 里过响
  const erMix = cfg.erMix != null ? cfg.erMix : 0.035;
  if (erMix > 0) {
    const erTaps = [
      [0.0071, 0.36, 0.12], [0.0113, 0.10, 0.34], [0.0179, 0.28, -0.14],
      [0.0237, -0.12, 0.26], [0.0311, 0.20, 0.08], [0.0383, 0.07, 0.18],
    ].map(([sec, gL, gR]) => [Math.max(1, Math.round(sec * sr)), gL, gR]);
    const inL = send[0], inR = send[1];
    let erLpL = 0, erLpR = 0;
    const erA = 1 - Math.exp(-2 * Math.PI * 5200 / sr);
    for (let i = 0; i < wet[0].length; i++) {
      let eL = 0, eR = 0;
      for (let t = 0; t < erTaps.length; t++) {
        const idx = i - erTaps[t][0];
        if (idx >= 0) {
          eL += inL[idx] * erTaps[t][1] + inR[idx] * erTaps[t][2] * 0.4;
          eR += inR[idx] * erTaps[t][2] + inL[idx] * erTaps[t][1] * 0.4;
        }
      }
      erLpL += erA * (eL - erLpL);
      erLpR += erA * (eR - erLpR);
      wet[0][i] += erLpL * erMix;
      wet[1][i] += erLpR * erMix;
    }
  }
  // 湿声做一点去相关，让宽度更自然
  const w = cfg.width != null ? cfg.width : 0.9;
  for (let i = 0; i < wet[0].length; i++) {
    const l = wet[0][i], r = wet[1][i];
    wet[0][i] = l * w + r * (1 - w) * 0.5;
    wet[1][i] = r * w + l * (1 - w) * 0.5;
  }
  // 湿声低切：只切尾巴，不动干声
  if (cfg.wetHp) {
    highpassWet(wet[0], sr, cfg.wetHp);
    highpassWet(wet[1], sr, cfg.wetHp);
  }
  // 湿声电平归一化。
  //
  // Freeverb 的输入被乘了 0.015（`const x = src[i] * 0.015`），输出没有补偿，
  // 实测湿声比干声低 **12.4dB**（4kHz 脉冲串输入）。所以主混响的 `mix 0.12`
  // 实际等于"湿声比干声低 26dB"——它不是"12% 湿度"，是"几乎听不见"。
  // 这个偏差一直存在，但主混响是整体空间感、听不出对错，所以没暴露；
  // 鼓组房间声要填 267ms 的空隙，必须真正可闻，才把这个量补上。
  //
  // 默认 1.0 = 保持历史行为（主混响的参数都是在这个电平下标定的，不能动）；
  // 需要"湿声真的按 mix 生效"的地方（drumRoom）显式配 wetGain ≈ 4。
  const norm = cfg.wetGain != null ? cfg.wetGain : 1;
  if (norm !== 1) {
    for (let ch = 0; ch < 2; ch++) {
      const w = wet[ch];
      for (let i = 0; i < w.length; i++) w[i] *= norm;
    }
  }
  return wet;
}
