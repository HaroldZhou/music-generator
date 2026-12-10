/**
 * 音量自动化：用一条随时间连续变化的增益曲线，代替"每进一段就把所有音符速度乘一个台阶"。
 *
 * 为什么不能用速度做段落强弱
 * ─────────────────────────
 * 力度（velocity）在采样器里改的是**音色**：轻弹抽到的是柔和的低力度层，
 * 重弹抽到的是明亮的高力度层。用它当总音量推子，会有三个副作用：
 *   1. 段落交界处是**一步跳**，不是渐变——实测段落间落差 9–12dB 全在 0.1 秒内完成，
 *      听起来就是"啪"地换了个档；
 *   2. 音色跟着一起跳，副歌一进来所有乐器同时变亮，这就是"高音部分切换过于突兀"；
 *   3. 鼓也被乘进去了。真鼓手不会在主歌轻 34%，那是混音推子的活。
 *
 * 所以分工：**速度负责音色，增益曲线负责响度**（这是 DAW 里 automation 与
 * velocity 的标准分工）。段落强弱做成 S 曲线过渡，上升给足时间（前奏进副歌
 * 通常 1.5–2 小节渐强），下降可以快（副歌收进间奏是"收"，不需要拖）。
 *
 * 目标值是"相对副歌的 dB"，实际增益由**测量**得出
 * ────────────────────────────────────────────
 * 直接写死一个增益值是不成立的：段落响度不只由推子决定，还由配器密度决定
 * （主歌少两件乐器就天然低 6dB）。所以这里先量出每段当前的实际响度，
 * 再算 `修正 = 目标 − 实测`，把它做成曲线。编曲改了以后曲线会自动跟着变，
 * 不需要重新手调——这就是母带里的 gain riding。
 */

/** 短时响度：K 加权（38Hz 高通 + 1.5kHz 高架 +4dB），400ms 窗，100ms 步长 */
function kWeight(x, sr) {
  // 38Hz 二阶高通
  const hp = (() => {
    const w = 2 * Math.PI * 38 / sr, cw = Math.cos(w), sw = Math.sin(w);
    const alpha = sw / (2 * 0.5), a0 = 1 + alpha;
    return {
      b0: (1 + cw) / 2 / a0, b1: -(1 + cw) / a0, b2: (1 + cw) / 2 / a0,
      a1: -2 * cw / a0, a2: (1 - alpha) / a0,
    };
  })();
  // 1.5kHz 高架 +4dB（Q=0.7071）
  const sh = (() => {
    const A = Math.pow(10, 4 / 40);
    const w = 2 * Math.PI * 1500 / sr, cw = Math.cos(w), sw = Math.sin(w);
    const alpha = sw / (2 * 0.7071), sa = 2 * Math.sqrt(A) * alpha;
    const a0 = (A + 1) + (A - 1) * cw + sa;
    return {
      b0: A * ((A + 1) + (A - 1) * cw + sa) / a0,
      b1: -2 * A * ((A - 1) + (A + 1) * cw) / a0,
      b2: A * ((A + 1) + (A - 1) * cw - sa) / a0,
      a1: 2 * ((A - 1) - (A + 1) * cw) / a0,
      a2: ((A + 1) + (A - 1) * cw - sa) / a0,
    };
  })();
  const run = (input, c) => {
    const y = new Float32Array(input.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) {
      const v = c.b0 * input[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = input[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  };
  return run(run(x, hp), sh);
}

const dbOf = (v) => 20 * Math.log10(Math.max(v, 1e-9));

/**
 * 量每个段落的平均短时响度。
 * @returns {number[]} 与 sections 同序的 dB 值
 */
export function measureSections(channels, sr, sections, barSec) {
  const L = channels[0], R = channels[1] || channels[0];
  const kL = kWeight(L, sr), kR = kWeight(R, sr);
  const WIN = Math.round(0.4 * sr), HOP = Math.round(0.1 * sr);

  // 先算整首的短时响度序列，再按段落切
  const times = [], vals = [];
  for (let s = 0; s + WIN < L.length; s += HOP) {
    let acc = 0;
    for (let i = s; i < s + WIN; i++) acc += kL[i] * kL[i] + kR[i] * kR[i];
    times.push((s + WIN / 2) / sr);
    vals.push(dbOf(Math.sqrt(acc / (WIN * 2))));
  }

  return sections.map((sec) => {
    const t0 = sec.startBar * barSec;
    const t1 = t0 + sec.bars * barSec;
    // 掐掉段首段尾各 15%，避开过渡处的混响尾巴和起音
    const pad = (t1 - t0) * 0.15;
    let sum = 0, n = 0;
    for (let i = 0; i < times.length; i++) {
      if (times[i] >= t0 + pad && times[i] < t1 - pad) { sum += vals[i]; n++; }
    }
    return n ? sum / n : (vals[0] ?? -60);
  });
}

/** smoothstep：0→1 之间 S 形过渡，两端导数为 0，不会有折角 */
const smooth = (u) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};

/**
 * 由"每段目标"和"每段实测"生成增益曲线的控制点。
 *
 * 形状：段内保持 → 段尾留出 ramp 长度做 S 形过渡 → 进入下一段。
 * 上升（要推起来）给 riseBars，下降（要收）给 fallBars，两者可以不同。
 *
 * @param {{startBar:number, bars:number, name:string}[]} sections
 * @param {number[]} measuredDb 与 sections 同序
 * @param {Record<string, number>} targets 段名 → 相对副歌的 dB
 * @param {{barSec:number, riseBars:number, fallBars:number, chorusDb:number}} o
 * @returns {{t:number, db:number}[]}
 */
export function buildGainPoints(sections, measuredDb, targets, o) {
  const { barSec, riseBars, fallBars } = o;
  const chorusDb = o.chorusDb ?? 0;
  // 目标响度 = 副歌基准 + 相对值；修正量 = 目标 − 实测
  const corr = sections.map((s, i) => {
    const rel = targets[s.name] != null ? targets[s.name] : chorusDb;
    return (chorusDb + rel) - measuredDb[i];
  });

  const pts = [];
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const t0 = sec.startBar * barSec;
    const t1 = t0 + sec.bars * barSec;
    const next = sections[i + 1];
    if (!next) { pts.push({ t: t0, db: corr[i] }); break; }

    const rising = corr[i + 1] > corr[i];
    const rampSec = Math.min((rising ? riseBars : fallBars) * barSec, (t1 - t0) * 0.9);
    const rampStart = t1 - rampSec;

    pts.push({ t: t0, db: corr[i] });
    pts.push({ t: rampStart, db: corr[i] });
    // 过渡终点落在下一段起点上，由下一轮的 t0 点接住（值相同，不会重复）
  }
  // 末段保持到结尾
  const last = sections[sections.length - 1];
  if (last) {
    const end = (last.startBar + last.bars) * barSec;
    pts.push({ t: end, db: corr[corr.length - 1] });
  }
  return pts;
}

/**
 * 把增益曲线应用到总线（原地修改）。
 * 两控制点之间用 smoothstep 插值；值相同的一段就是保持。
 *
 * fade：首尾淡入淡出。不用 40ms 的硬淡入（那是防爆音的），
 * 而是音乐意义上的收尾——尾奏最后一个和弦要"放掉"，不能一刀切在 −20dB 处。
 */
export function applyGainCurve(channels, sr, points, fade = null) {
  if (!points || points.length < 2) return;
  const L = channels[0], R = channels[1] || channels[0];
  const n = L.length;
  const dur = n / sr;
  const inSec = fade?.inSec ?? 0.02;
  const outSec = fade?.outSec ?? 0;
  const fadeStart = fade?.outAt != null ? fade.outAt : dur - outSec;

  let seg = 0;
  const total = points.length;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // 推进到覆盖当前时刻的区间
    while (seg < total - 2 && t >= points[seg + 1].t) seg++;
    const a = points[seg], b = points[seg + 1] || a;
    const span = b.t - a.t;
    const u = span > 1e-9 ? smooth((t - a.t) / span) : 1;
    let g = Math.pow(10, (a.db + (b.db - a.db) * u) / 20);

    if (inSec > 0 && t < inSec) g *= smooth(t / inSec);
    if (outSec > 0 && t > fadeStart) g *= smooth(Math.max(0, (dur - t) / outSec));

    L[i] *= g;
    R[i] *= g;
  }
}
