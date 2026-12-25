/**
 * 单音发声器：把「一个音符」变成 PCM 写进总线。
 *
 * 两条路径：
 *  - 采样：就近根音重采样（4 点 Hermite，变调 <2 半音时几乎无染色）
 *          + 力度层增益 + 超长音符循环 + 松键释放 + 等功率声像；
 *  - 合成：多振荡器失谐 + 低通包络 + 软削波，只给 pad/lead/synthbass 与采样缺失时兜底。
 *
 * 采样优先是硬规则：真实乐器的起音噪声、弓擦、气声不可能用振荡器补出来，
 * 合成层只在低音体感（bass 的 sub）这类"物理上采样给不了"的地方叠加。
 */
import { INSTRUMENTS, ART } from '../config/instruments.mjs';
import { biquadCoeffs } from './dsp.mjs';

const TWO_PI = Math.PI * 2;
const SQRT2 = Math.SQRT2;

/** PolyBLEP 抗混叠残差：消除锯齿波/方波跳变沿在高频折返的数码毛刺 */
function polyBlep(t, dt) {
  if (dt <= 0 || dt >= 0.5) return 0;
  if (t < dt) { const u = t / dt; return u + u - u * u - 1; }
  if (t > 1 - dt) { const u = (t - 1) / dt; return u * u + u + u + 1; }
  return 0;
}

/** 在指定位置附近找正斜率过零点，降低长音循环接缝的相位跳变 */
function findZeroCrossing(ch, target, radius = 512) {
  const lo = Math.max(1, target - radius);
  const hi = Math.min(ch.length - 2, target + radius);
  let best = target;
  let bestDist = Infinity;
  for (let i = lo; i <= hi; i++) {
    if (ch[i - 1] <= 0 && ch[i] > 0) {
      const d = Math.abs(i - target);
      if (d < bestDist) { bestDist = d; best = i; }
    }
  }
  return best;
}

/** 确定性噪声（用于 FX/808 click；同输入同输出） */
function noiseAt(i) {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/** 等功率声像 */
function panGains(pan) {
  const p = Math.max(-1, Math.min(1, pan));
  const a = (p + 1) * Math.PI * 0.25;
  return [Math.cos(a), Math.sin(a)];
}

/** 4 点 Hermite 插值 */
function hermite(y0, y1, y2, y3, t) {
  const c0 = y1;
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * t + c2) * t + c1) * t + c0;
}

/**
 * 选技法：短音符用断奏采样，长音符用连奏采样。
 * 这是"短音不再拿长音硬砍"的关键——旧版所有音共用一个长采样，
 * 快节奏段落全是拖泥带水的尾巴。
 */
export function chooseArticulation(def, dur, explicit) {
  if (explicit && def.articulations[explicit]) return explicit;
  const arts = def.articulations;
  if (def.kind === 'drumkit') return ART.HIT;
  if (arts[ART.HIT] && !arts[ART.LONG]) return ART.HIT;
  if (arts[ART.SHORT] && dur <= 0.32) return ART.SHORT;
  if (arts[ART.PIZZ] && dur <= 0.22) return ART.PIZZ;
  if (arts[ART.LONG]) return ART.LONG;
  if (arts[ART.SHORT]) return ART.SHORT;
  return Object.keys(arts)[0];
}

/** 在 zone 列表里按音高挑最贴合的区（音域最窄且包含该音，否则最近） */
export function pickZone(zones, midi) {
  if (!zones || !zones.length) return null;
  let best = null;
  let bestScore = Infinity;
  for (const z of zones) {
    const inside = midi >= z.lo && midi <= z.hi;
    const dist = inside ? 0 : Math.min(Math.abs(midi - z.lo), Math.abs(midi - z.hi));
    // 包含该音优先；同为包含时取音域更窄的（更专精的乐器）
    const score = dist * 1000 + (inside ? (z.hi - z.lo) * 0.01 : 500);
    if (score < bestScore) { bestScore = score; best = z; }
  }
  return best;
}

/**
 * 测量一个采样的自然衰减率（dB/秒），用于长音的电平补偿。
 *
 * 电贝斯这类"持续音"采样实际上是**带衰减的 one-shot**：实测 Karoryfer Growlybass
 * 在 6 秒里掉了 30dB。谱面写一个 2.35 秒的全音符，声音就从 -18dB 掉到 -28dB ——
 * 每个长音都"瘪下去"，听感上像一次轻微的顿挫。
 * 补偿量上限由乐器配置的 sustainComp 给出，只补到"听起来不塌"为止，不追求完全平直。
 */
function sampleDecayDbPerSec(data) {
  if (data._decay != null) return data._decay;
  const ch = data.channels[0];
  const len = data.length;
  const sr = data.sampleRate;
  const win = Math.max(64, Math.min(Math.round(sr * 0.05), Math.floor(len / 20)));
  const rmsAt = (o) => {
    let sum = 0, c = 0;
    for (let i = 0; i < win && o + i < len; i++) { sum += ch[o + i] * ch[o + i]; c++; }
    return c ? Math.sqrt(sum / c) : 0;
  };
  const a = rmsAt(Math.floor(len * 0.10));
  const b = rmsAt(Math.floor(len * 0.55));
  const dt = (0.55 - 0.10) * len / sr;
  data._decay = (dt > 0 && a > 1e-6 && b > 1e-6)
    ? (20 * Math.log10(b / a)) / dt
    : 0;
  return data._decay;
}

/**
 * 采样重采样进总线。
 * @param {Float32Array[]} out 目标立体声总线
 * @param {Float32Array[]|null} send 混响发送总线
 */
function renderSample(out, send, sr, total, sample, note, def, zone, gainScale) {
  const { data, ratio, gain } = sample;
  const srcRate = data.sampleRate;
  const step = ratio * (srcRate / sr);
  const startSamp = Math.round(note.start * sr);
  const srcLen = data.length;
  const chL = data.channels[0];
  const chR = data.channels[1] || data.channels[0];

  // 音分微调（通鼓/镲的 tune 靠它区分不同鼓件）
  const stepAdj = note.cents ? step * Math.pow(2, note.cents / 1200) : step;

  // 采样尾部保留自然衰减；松键后再放 release 秒
  const relSamp = Math.round((note.release != null ? note.release : (def.release || 0.2)) * sr);
  // dur<=0 表示"让采样自然衰减"（鼓/镲的 one-shot 行为）：
  // 镲片 1.5s 的尾音不该被 0.3s 的音符时值砍掉。
  const natural = !(note.dur > 0);
  let durSamp = natural
    ? Math.ceil(srcLen / Math.max(stepAdj, 1e-6))
    : Math.max(1, Math.round(note.dur * sr));
  // note.maxLen：one-shot 的"有效长度"上限。
  if (natural && note.maxLen > 0) durSamp = Math.min(durSamp, Math.round(note.maxLen * sr));
  const endSamp = Math.min(total, startSamp + durSamp + (natural ? 0 : relSamp));
  if (startSamp >= total) return;

  // 超长音符：循环采样中段（真实采样器做法），过零点对齐 + 等功率交叉淡化，否则线性播完。
  // 打击乐是 one-shot，绝不循环。
  const needLoop = !natural && durSamp * stepAdj > srcLen * 0.9 && srcLen > 1024;
  const loopS = needLoop ? findZeroCrossing(chL, Math.floor(srcLen * 0.42)) : 0;
  const loopE = needLoop ? findZeroCrossing(chL, Math.floor(srcLen * 0.86)) : srcLen - 1;
  const loopSpan = Math.max(1, loopE - loopS);
  const xfadeSamp = needLoop ? Math.min(Math.round(srcRate * 0.04), Math.floor(loopSpan * 0.25)) : 0;

  const vel = note.vel != null ? note.vel : 0.7;
  const vcurve = def.velCurve || 1;
  const fader = note.gain != null ? note.gain : 1;
  const amp = def.gain * (zone.gain || 1) * gain * Math.pow(vel, vcurve) * gainScale * fader;

  // 长音电平补偿：抵消采样本身的衰减，避免每个长音都"瘪下去"
  const compMax = def.sustainComp || 0;
  let compGain = 1;
  let compStep = 1;
  let compDb = 0;
  let compStepDb = 0;
  if (compMax > 0 && !natural && note.dur > 0.45) {
    const decay = sampleDecayDbPerSec(data);
    const rate = Math.min(compMax, -decay);
    if (rate > 0.3) { compStepDb = rate / sr; compStep = Math.pow(10, compStepDb / 20); }
  }
  // 声像：支持 panAbs 绝对声像（用于双轨电吉他对称摆位），默认则以注册表为中心偏移 ±0.4
  const pan = note.panAbs ? (note.pan || 0) : (def.pan || 0) + (note.pan != null ? note.pan * 0.4 : 0);
  const [gl, gr] = panGains(pan);
  const sendL = 0.5 + 0.5 * gl * SQRT2;
  const sendR = 0.5 + 0.5 * gr * SQRT2;

  // 起音去爆音：极短淡入（采样本身已有 attack，不能再用长包络）
  const fadeIn = note.legato ? Math.max(4, Math.round(sr * 0.002)) : Math.max(8, Math.round(sr * 0.0015));

  let pos = note.attackSkip ? Math.floor(note.attackSkip * srcRate) : 0;
  const vibDepth = note.vibDepth || 0, vibRate = note.vibRate || 5, vibDelay = note.vibDelay || 0;
  const glideFrom = note.glideFrom || 0, glideTime = Math.max(1e-3, note.glideTime || 0.08);

  const n = endSamp - startSamp;
  const relStart = natural ? n : durSamp;   // 松键点（相对本音）；natural 时不释放
  const tailFade = Math.max(64, Math.round(sr * 0.006));
  const fullNatural = Math.ceil(srcLen / Math.max(stepAdj, 1e-6));
  const cutFade = (natural && durSamp < fullNatural) ? Math.max(64, Math.round(sr * 0.015)) : 0;

  const hpf = note.hp ? biquadCoeffs('highpass', note.hp, sr) : null;
  let hx1L = 0, hx2L = 0, hy1L = 0, hy2L = 0;
  let hx1R = 0, hx2R = 0, hy1R = 0, hy2R = 0;
  // 单层采样（如 Iowa 管弦/古筝）在较弱奏时补充轻度力度联动低通，避免"大声录音轻放"同时保留拨弦明亮度
  const velLpFc = (sample.singleLayer && def.kind !== 'drumkit' && !note.lp && vel < 0.75)
    ? (2800 + 14000 * Math.pow(vel, 1.1)) : 0;
  const lpFc = note.lp || velLpFc;
  const lpf = lpFc ? biquadCoeffs('lowpass', lpFc, sr) : null;
  let lx1L = 0, lx2L = 0, ly1L = 0, ly2L = 0;
  let lx1R = 0, lx2R = 0, ly1R = 0, ly2R = 0;

  // 若启用总线音箱（note.ampBus），逐音符不做失真/箱体，交给 renderer 合并弦音后统一过音箱
  const driveAmt = note.ampBus ? 0 : (note.drive || 0);
  const driveD = 1 + driveAmt * 16;
  const driveComp = driveAmt > 0 ? 0.55 : 1;
  const cabLp = (!note.ampBus && note.cab) ? biquadCoeffs('lowpass', note.cab, sr) : null;
  let cx1L = 0, cx2L = 0, cy1L = 0, cy2L = 0;
  let cx1R = 0, cx2R = 0, cy1R = 0, cy2R = 0;

  const readHermite = (arr, p) => {
    const idx = Math.floor(p);
    const f = p - idx;
    const i0 = idx > 0 ? idx - 1 : 0;
    const i1 = idx;
    const i2 = idx + 1 < srcLen ? idx + 1 : srcLen - 1;
    const i3 = idx + 2 < srcLen ? idx + 2 : srcLen - 1;
    return hermite(arr[i0], arr[i1], arr[i2], arr[i3], f);
  };

  for (let k = 0; k < n; k++) {
    const t = k / sr;
    const idx = Math.floor(pos);
    if (idx >= srcLen - 2) break;
    let l = readHermite(chL, pos);
    let r = readHermite(chR, pos);
    if (needLoop && xfadeSamp > 0 && pos >= loopE - xfadeSamp) {
      const alpha = Math.min(1, Math.max(0, (pos - (loopE - xfadeSamp)) / xfadeSamp));
      const altPos = pos - loopSpan;
      if (altPos >= 0 && altPos < srcLen - 2) {
        const wOut = Math.cos(alpha * Math.PI * 0.5);
        const wIn = Math.sin(alpha * Math.PI * 0.5);
        l = l * wOut + readHermite(chL, altPos) * wIn;
        r = r * wOut + readHermite(chR, altPos) * wIn;
      }
    }

    if (hpf) {
      const yl = hpf.b0 * l + hpf.b1 * hx1L + hpf.b2 * hx2L - hpf.a1 * hy1L - hpf.a2 * hy2L;
      hx2L = hx1L; hx1L = l; hy2L = hy1L; hy1L = yl; l = yl;
      const yr = hpf.b0 * r + hpf.b1 * hx1R + hpf.b2 * hx2R - hpf.a1 * hy1R - hpf.a2 * hy2R;
      hx2R = hx1R; hx1R = r; hy2R = hy1R; hy1R = yr; r = yr;
    }
    if (lpf) {
      const yl = lpf.b0 * l + lpf.b1 * lx1L + lpf.b2 * lx2L - lpf.a1 * ly1L - lpf.a2 * ly2L;
      lx2L = lx1L; lx1L = l; ly2L = ly1L; ly1L = yl; l = yl;
      const yr = lpf.b0 * r + lpf.b1 * lx1R + lpf.b2 * lx2R - lpf.a1 * ly1R - lpf.a2 * ly2R;
      lx2R = lx1R; lx1R = r; ly2R = ly1R; ly1R = yr; r = yr;
    }

    if (driveAmt > 0) {
      const d = driveD * (0.45 + 0.75 * vel);
      const nrm = Math.tanh(d) || 1;
      l = (Math.tanh(l * d) / nrm) * driveComp;
      r = (Math.tanh(r * d) / nrm) * driveComp;
    }
    if (cabLp) {
      const yl = cabLp.b0 * l + cabLp.b1 * cx1L + cabLp.b2 * cx2L - cabLp.a1 * cy1L - cabLp.a2 * cy2L;
      cx2L = cx1L; cx1L = l; cy2L = cy1L; cy1L = yl; l = yl;
      const yr = cabLp.b0 * r + cabLp.b1 * cx1R + cabLp.b2 * cx2R - cabLp.a1 * cy1R - cabLp.a2 * cy2R;
      cx2R = cx1R; cx1R = r; cy2R = cy1R; cy1R = yr; r = yr;
    }

    // 包络：起音淡入 + 松键余弦释放
    let env = 1;
    if (k < fadeIn) env = k / fadeIn;
    if (k > relStart) {
      const rt = (k - relStart) / Math.max(1, relSamp);
      if (rt >= 1) break;
      env *= Math.cos(rt * Math.PI * 0.5);
    }
    if (compStep !== 1 && compDb < compMax) {
      compGain *= compStep;
      compDb += compStepDb;
      env *= compGain;
    }
    if (idx > srcLen - tailFade) {
      const left = (srcLen - idx) / stepAdj;
      if (left <= 0) break;
      if (left < tailFade) env *= left / tailFade;
    }
    if (cutFade && n - k < cutFade) env *= (n - k) / cutFade;

    const o = startSamp + k;
    if (o >= total) break;
    const a = amp * env;
    out[0][o] += l * a * gl;
    out[1][o] += r * a * gr;
    if (send && def.send) {
      send[0][o] += l * a * def.send * sendL;
      send[1][o] += r * a * def.send * sendR;
    }

    const vibEnv = vibDepth > 0 ? Math.min(1, Math.max(0, (t - vibDelay) / 0.25)) : 0;
    const cents = glideFrom * Math.exp(-t / glideTime) + vibDepth * vibEnv * Math.sin(TWO_PI * vibRate * t);
    pos += stepAdj * Math.pow(2, cents / 1200);
    if (needLoop && pos >= loopE) pos -= loopSpan;
  }
}

/** 合成发声：多振荡器 + 低通包络 + 软削波 */
function renderSynth(out, send, sr, total, note, def, gainScale) {
  const p = def.synth;
  const startSamp = Math.round(note.start * sr);
  const durSamp = Math.max(1, Math.round(note.dur * sr));
  const relSamp = Math.round((p.release || def.release || 0.2) * sr);
  const endSamp = Math.min(total, startSamp + durSamp + relSamp);
  if (startSamp >= total) return;

  const vel = note.vel != null ? note.vel : 0.7;
  const fader = note.gain != null ? note.gain : 1;
  const amp = def.gain * Math.pow(vel, def.velCurve || 1) * gainScale * fader;
  const [gl, gr] = panGains(note.pan != null ? note.pan : (def.pan || 0));
  const sendL = 0.5 + 0.5 * gl * SQRT2;
  const sendR = 0.5 + 0.5 * gr * SQRT2;
  const f0 = 440 * Math.pow(2, (note.midi - 69) / 12);

  const hpf = note.hp ? biquadCoeffs('highpass', note.hp, sr) : null;
  let hx1L = 0, hx2L = 0, hy1L = 0, hy2L = 0;
  let hx1R = 0, hx2R = 0, hy1R = 0, hy2R = 0;
  const lpf = note.lp ? biquadCoeffs('lowpass', note.lp, sr) : null;
  let lx1L = 0, lx2L = 0, ly1L = 0, ly2L = 0;
  let lx1R = 0, lx2R = 0, ly1R = 0, ly2R = 0;

  const oscs = p.osc || ['sawtooth'];
  const detunes = p.detune || oscs.map(() => 0);
  const unison = p.unison || 1;
  const spread = p.spread || 0;
  const phases = [];
  const freqs = [];
  // 相位必须由音符本身派生，不能用 Math.random()。
  // 用随机数会让"同一份乐谱 + 同一个 seed"渲出不同的波形：实测两次渲染
  // 逐样本最大差 −14.3dBFS、差异能量 −19.5dB，等于给所有 A/B 对比加了一层
  // 随机噪声底，1–2dB 级别的优化效果根本无法复现。
  const phaseSeed = Math.sin(note.start * 12.9898 + note.midi * 78.233) * 43758.5453;
  const phaseBase = phaseSeed - Math.floor(phaseSeed);
  for (let u = 0; u < unison; u++) {
    for (let o = 0; o < oscs.length; o++) {
      const d = (detunes[o] || 0) + (unison > 1 ? (u - (unison - 1) / 2) * spread : 0);
      freqs.push({ f: f0 * Math.pow(2, d / 1200), type: oscs[o], side: u % 2 });
      // 黄金比步进：同一音符的多个振荡器相位均匀散开，避免同相叠加成脉冲
      phases.push((phaseBase + freqs.length * 0.6180339887498949) % 1);
    }
  }
  const norm = 1 / Math.sqrt(freqs.length);

  // 两级级联低通（12dB/oct），消除 6dB/oct 单极点压不住的混叠残余
  let lpL = 0, lpR = 0, lp2L = 0, lp2R = 0;
  const nyq = sr * 0.45;
  const atk = Math.max(1, Math.round((p.attack || 0.01) * sr));
  const dec = Math.max(1, Math.round((p.decay || 0.2) * sr));
  const sus = p.sustain != null ? p.sustain : 0.7;

  const n = endSamp - startSamp;
  for (let k = 0; k < n; k++) {
    const t = k / sr;
    let env;
    if (k < atk) env = k / atk;
    else if (k < atk + dec) env = 1 - (1 - sus) * ((k - atk) / dec);
    else env = sus;
    if (k > durSamp) {
      const rt = (k - durSamp) / Math.max(1, relSamp);
      if (rt >= 1) break;
      env *= Math.cos(rt * Math.PI * 0.5);
    }
    const cut = Math.min(nyq, (p.cutoff || 2000) * 1.15 * (1 + (p.cutoffEnv || 1) * Math.exp(-t * 6)));

    let sL = 0, sR = 0;
    for (let v = 0; v < freqs.length; v++) {
      const dt = freqs[v].f / sr;
      const ph = phases[v] + freqs[v].f * t;
      const frac = ph - Math.floor(ph);
      let w;
      switch (freqs[v].type) {
        case 'square':
          w = (frac < 0.5 ? 1 : -1) + polyBlep(frac, dt) - polyBlep((frac + 0.5) % 1, dt);
          break;
        case 'triangle':
          w = 4 * Math.abs(frac - 0.5) - 1;
          break;
        case 'sawtooth':
          w = 2 * frac - 1 - polyBlep(frac, dt);
          break;
        default:
          w = Math.sin(TWO_PI * frac);
      }
      const sg = freqs[v].side ? 1 : -1;
      sL += w * (1 - sg * 0.25);
      sR += w * (1 + sg * 0.25);
    }
    sL *= norm; sR *= norm;

    const a = 1 - Math.exp(-TWO_PI * cut / sr);
    lpL += a * (sL - lpL); lp2L += a * (lpL - lp2L);
    lpR += a * (sR - lpR); lp2R += a * (lpR - lp2R);

    let yL = lp2L, yR = lp2R;
    if (hpf) {
      const hl = hpf.b0 * yL + hpf.b1 * hx1L + hpf.b2 * hx2L - hpf.a1 * hy1L - hpf.a2 * hy2L;
      hx2L = hx1L; hx1L = yL; hy2L = hy1L; hy1L = hl; yL = hl;
      const hr = hpf.b0 * yR + hpf.b1 * hx1R + hpf.b2 * hx2R - hpf.a1 * hy1R - hpf.a2 * hy2R;
      hx2R = hx1R; hx1R = yR; hy2R = hy1R; hy1R = hr; yR = hr;
    }
    if (lpf) {
      const hl = lpf.b0 * yL + lpf.b1 * lx1L + lpf.b2 * lx2L - lpf.a1 * ly1L - lpf.a2 * ly2L;
      lx2L = lx1L; lx1L = yL; ly2L = ly1L; ly1L = hl; yL = hl;
      const hr = lpf.b0 * yR + lpf.b1 * lx1R + lpf.b2 * lx2R - lpf.a1 * ly1R - lpf.a2 * ly2R;
      lx2R = lx1R; lx1R = yR; ly2R = ly1R; ly1R = hr; yR = hr;
    }
    if (p.drive) {
      const d = 1 + p.drive * 6;
      yL = Math.tanh(yL * d) / Math.tanh(d);
      yR = Math.tanh(yR * d) / Math.tanh(d);
    }
    const g = amp * env;
    const o = startSamp + k;
    out[0][o] += yL * g * gl;
    out[1][o] += yR * g * gr;
    if (send && def.send) {
      send[0][o] += yL * g * def.send * sendL;
      send[1][o] += yR * g * def.send * sendR;
    }
  }
}

/**
 * 底鼓 sub 层：固定频率正弦 + 轻微下滑 + 指数衰减。
 *
 * 为什么底鼓要单独加一层：套鼓用的 VCSL Kick 能量 94.6% 集中在 63–125Hz，
 * 20–63Hz 只有 2.4% —— 听感上"有响度没重量"。实测与商业参照曲对比，
 * 低频/中频能量比差 14.7dB，就是这一块空掉了。
 *
 * 为什么是固定频率而不是跟音高走：底鼓没有音高语义，套鼓采样的 midi 号是假的。
 * 55Hz（A1）在 D 大调里是属音、转调到 E 大调后是下属音，两个调都不会打架；
 * 同时落在 20–63Hz 分析带内，补的正是缺的那一段。
 *
 * 为什么带音高下滑：纯正弦起音听感"软"，起音瞬间高 9 个半音再落回基频，
 * 才有真实鼓皮被槌头压下去的那一下"顶"。
 */
function renderSubHit(out, sr, total, startSec, cfg, gainScale) {
  const start = Math.round(startSec * sr);
  if (start >= total) return;
  const freq = cfg.freq || 55;
  const drop = cfg.drop || 0;
  const decay = Math.max(0.02, cfg.decay || 0.2);
  const atk = Math.max(1, Math.round((cfg.atk || 0.004) * sr));
  const len = Math.min(total - start, Math.round(decay * 3 * sr));
  const amp = (cfg.gain != null ? cfg.gain : 0.4) * gainScale;
  const fade = Math.max(32, Math.round(len * 0.18));   // 尾部淡出，避免 -26dB 处硬切
  let phase = 0;
  for (let k = 0; k < len; k++) {
    const t = k / sr;
    const f = freq * Math.pow(2, (drop / 12) * Math.exp(-t / 0.028));
    phase += TWO_PI * f / sr;
    let env = Math.exp(-t / decay);
    if (k < atk) env *= k / atk;
    const fromEnd = len - k;
    if (fromEnd < fade) env *= fromEnd / fade;
    const y = Math.sin(phase) * amp * env;
    out[0][start + k] += y;
    out[1][start + k] += y;
  }
}

/** 低音 sub 叠加层：正弦跟音高，只补基频体感 */
function renderSubLayer(out, sr, total, note, def, gainScale) {
  const cfg = def.layer;
  if (!cfg || cfg.type !== 'sub') return;
  // M19（v1.26）：三层扩展，都是为了让"低频连续"而不是"低频更响"。
  //
  // octave：八度下移。原来 f0 严格等于 note.midi，所以 sub 只是"同一个音加厚"，
  //   而贝斯本来就在 40–90Hz，加厚之后还是 40–90Hz——20–40Hz 依然只有底鼓的瞬态。
  //   octave:-1 才真正补上"贝斯下面那一层"。
  // minMidi：下移之后低于这个音高的音不加 sub。贝斯最低音 E1(28)=41Hz，
  //   再下移一个八度是 20.5Hz，人耳几乎听不到、却会吃掉 3dB 以上的动态余量。
  // tail：延音尾巴（秒）。八分音符的贝斯每个音只有 157ms，sub 跟着断，
  //   听感仍是"一下一下"；给 0.1–0.15s 的尾巴让相邻音的低频接上。
  if (cfg.minMidi != null && note.midi < cfg.minMidi) return;
  const oct = cfg.octave || 0;
  const tail = Math.max(0, cfg.tail || 0);
  const startSamp = Math.round(note.start * sr);
  const durSamp = Math.round((note.dur + tail) * sr);
  const end = Math.min(total, startSamp + durSamp);
  if (startSamp >= total) return;
  const f0 = 440 * Math.pow(2, ((note.midi + oct * 12) - 69) / 12);
  const amp = cfg.gain * def.gain * gainScale * (note.vel != null ? note.vel : 0.7);
  const atk = Math.max(1, Math.round(0.008 * sr));
  const rel = Math.max(1, Math.round((tail > 0 ? 0.09 : 0.06) * sr));
  for (let k = startSamp; k < end; k++) {
    const i = k - startSamp;
    let env = 1;
    if (i < atk) env = i / atk;
    if (k > end - rel) env *= Math.max(0, (end - k) / rel);
    const y = Math.sin(TWO_PI * f0 * (i / sr)) * amp * env;
    out[0][k] += y;
    out[1][k] += y;
  }
}


/** 808 低音：正弦 + 音高下滑 + click + 饱和 */
function render808(out, send, sr, total, note, def, gainScale) {
  const p = def.synth || {};
  const start = Math.round(note.start * sr);
  const dur = Math.max(0.05, note.dur || 0.4);
  const rel = p.release != null ? p.release : (def.release || 0.25);
  const end = Math.min(total, start + Math.round((dur + rel) * sr));
  if (start >= total) return;
  const vel = note.vel != null ? note.vel : 0.8;
  const amp = def.gain * Math.pow(vel, def.velCurve || 1) * gainScale;
  const [gl, gr] = panGains(note.pan != null ? note.pan : (def.pan || 0));
  const f0 = 440 * Math.pow(2, (note.midi - 69) / 12);
  const drop = p.pitchDrop != null ? p.pitchDrop : 24;
  const pt = Math.max(1e-3, p.pitchTime || 0.06);
  const drive = 1 + (p.drive || 0.4) * 3;
  const norm = Math.tanh(drive);
  let phase = 0;
  for (let k = 0; k < end - start; k++) {
    const t = k / sr;
    const f = f0 * Math.pow(2, (drop / 12) * Math.exp(-t / pt));
    phase += TWO_PI * f / sr;
    let y = Math.sin(phase);
    const click = noiseAt(k * 1.7) * Math.exp(-t * 160) * (p.click != null ? p.click : 0.25);
    y = Math.tanh((y + click) * drive) / norm;
    let env = 1;
    if (t < 0.004) env = t / 0.004;
    if (t > dur) { const rt = (t - dur) / Math.max(1e-3, rel); if (rt >= 1) break; env *= Math.cos(rt * Math.PI * 0.5); }
    const o = start + k, a = amp * env;
    out[0][o] += y * a * gl; out[1][o] += y * a * gr;
    if (send && def.send) { send[0][o] += y * a * def.send; send[1][o] += y * a * def.send; }
  }
}

/** FX：riser / impact / braam */
function renderFx(out, send, sr, total, note, def, gainScale) {
  const cfg = def.fx || {};
  const start = Math.round(note.start * sr);
  const dur = Math.max(0.1, note.dur || 1);
  const end = Math.min(total, start + Math.round(dur * sr));
  if (start >= total) return;
  const vel = note.vel != null ? note.vel : 0.8;
  const amp = def.gain * Math.pow(vel, def.velCurve || 1) * gainScale;
  const [gl, gr] = panGains(note.pan != null ? note.pan : (def.pan || 0));
  let lp = 0, phase = 0;
  for (let k = 0; k < end - start; k++) {
    const t = k / sr, u = Math.min(1, t / dur);
    let env = Math.min(1, u / 0.08) * (u > 0.92 ? (1 - u) / 0.08 : 1);
    let x = 0;
    if (cfg.type === 'riser') {
      const cut = (cfg.low || 200) * Math.pow(2, (cfg.oct || 7) * u);
      const a = 1 - Math.exp(-TWO_PI * Math.min(sr * 0.45, cut) / sr);
      lp += a * (noiseAt(k * 1.3) - lp);
      x = lp * (0.25 + u);
    } else if (cfg.type === 'impact') {
      const f = (cfg.f0 || 70) * Math.exp(-u * 3);
      phase += TWO_PI * f / sr;
      x = Math.sin(phase) * Math.exp(-u * 5) + noiseAt(k * 1.9) * Math.exp(-u * 30) * 0.4;
    } else if (cfg.type === 'braam') {
      const f0 = cfg.f0 || 55;
      phase += TWO_PI * f0 / sr;
      const s = 2 * ((phase / TWO_PI) % 1) - 1;
      const s2 = 2 * ((phase * 2 / TWO_PI) % 1) - 1;
      const s3 = 2 * ((phase * 3 / TWO_PI) % 1) - 1;
      const raw = (s + s2 * 0.5 + s3 * 0.33) / 1.8;
      const cut = (cfg.cutoff || 500) * (1 + 2 * Math.exp(-u * 4));
      const a = 1 - Math.exp(-TWO_PI * cut / sr);
      lp += a * (raw - lp);
      x = Math.tanh(lp * 2.2) / Math.tanh(2.2);
    }
    const o = start + k, a2 = amp * env;
    out[0][o] += x * a2 * gl; out[1][o] += x * a2 * gr;
    if (send && def.send) { send[0][o] += x * a2 * def.send; send[1][o] += x * a2 * def.send; }
  }
}

/**
 * 渲染一个音符。
 * @param {{sr:number, total:number, lib:any}} ctx
 * @param {{inst:string, midi:number, start:number, dur:number, vel?:number, pan?:number,
 *          art?:string, cents?:number, piece?:string}} note
 */
export function renderNote(ctx, note) {
  const def = INSTRUMENTS[note.inst];
  if (!def) return;
  const { sr, total, lib } = ctx;

  if (def.kind === 'drumkit') {
    const piece = def.pieces[note.piece || 'kick'];
    if (!piece) return;
    const hit = lib.pickHit(piece.bank, note.vel != null ? note.vel : 0.85,
      piece.variant || null, def.calib === true);
    if (!hit) return;
    const sub = {
      ...def,
      gain: piece.gain,
      pan: piece.pan,
      send: piece.send,
      release: 0.06,
      velCurve: def.velCurve,
    };
    const panned = {
      ...note, pan: piece.pan, dur: 0, cents: (piece.tune || 0) * 100,
      maxLen: piece.maxLen || 0,
    };
    renderSample(ctx.out, ctx.send, sr, total, hit, panned, sub, { gain: 1 }, 1);
    if (piece.sub && note.sub !== false) {
      renderSubHit(ctx.out, sr, total, note.start, piece.sub, note.gain != null ? note.gain : 1);
    }
    return;
  }

  if (def.kind === 'synth') {
    renderSynth(ctx.out, ctx.send, sr, total, note, def, 1);
    return;
  }
  if (def.kind === 'synth808') {
    render808(ctx.out, ctx.send, sr, total, note, def, 1);
    return;
  }
  if (def.kind === 'fx') {
    renderFx(ctx.out, ctx.send, sr, total, note, def, 1);
    return;
  }

  const art = chooseArticulation(def, note.dur, note.art);
  const zone = pickZone(def.articulations[art], note.midi);
  if (!zone) return;
  // zone.transpose：用别的乐器采样顶替时整体移调（低音提琴借大提琴低八度）
  const pickMidi = note.midi + (zone.transpose || 0);
  // def.calib：把该 bank 的录音电平拉到统一参考峰值（PERC_REF_PEAK）。
  // 采样库的录音电平跨度 23dB（egtr/ebass 0dB、piano −0.2、glock −23.4、cbPizz −18.3），
  // 不校准的话 pieces/gain 里写的"0.4"在不同乐器上根本不是同一个响度。
  const sample = lib.pick(zone.bank, pickMidi, note.vel != null ? note.vel : 0.7, null, def.calib === true);
  if (sample) {
    renderSample(ctx.out, ctx.send, sr, total, sample, note, def, zone, 1);
  } else {
    // 采样缺失：用正弦+谐波兜底，至少不会静音。
    // v1.38：同时记一笔，让"整库缺失"从静默降级变成一条可查的数字
    //（由 index.mjs 汇总打印，>0 时告警；tools/check_samples.mjs 在渲染前先查文件）。
    ctx.lib.noteFallbacks = (ctx.lib.noteFallbacks || 0) + 1;
    renderSynth(ctx.out, ctx.send, sr, total, note, {
      ...def,
      kind: 'synth',
      synth: { osc: ['sine', 'triangle'], detune: [0, 3], attack: 0.02, decay: 0.3,
        sustain: 0.7, release: def.release || 0.3, cutoff: 2200, cutoffEnv: 1.2 },
    }, 1);
  }
  if (def.layer && note.sub !== false) renderSubLayer(ctx.out, sr, total, note, def, 1);
}
