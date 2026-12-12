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
  constructor(size) {
    this.buf = new Float32Array(size);
    this.idx = 0;
    this.store = 0;
  }
  process(x, feedback, damp) {
    const y = this.buf[this.idx];
    this.store = y * (1 - damp) + this.store * damp;
    this.buf[this.idx] = x + this.store * feedback;
    if (++this.idx >= this.buf.length) this.idx = 0;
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
 * @param {Float32Array[]} send 立体声发送总线（原地处理，返回湿声）
 * @param {number} sr
 * @param {{seconds:number, decay:number, mix:number, width:number}} cfg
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
    const combs = COMB.map(d => new Comb(Math.floor((d + ch * STEREO_SPREAD) * scale)));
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
  // 湿声做一点去相关，让宽度更自然
  const w = cfg.width != null ? cfg.width : 0.9;
  for (let i = 0; i < wet[0].length; i++) {
    const l = wet[0][i], r = wet[1][i];
    wet[0][i] = l * w + r * (1 - w) * 0.5;
    wet[1][i] = r * w + l * (1 - w) * 0.5;
  }
  return wet;
}
