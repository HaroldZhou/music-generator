/**
 * 旋律生成：动机 + 变形 + 句法。
 *
 * 之前的做法是「一个 5 音动机按 bar 序号循环」，结果是每小节都听到同一句，
 * 既没有发展也没有呼吸——这是"像新手"的另一半根因（另一半是演奏法）。
 *
 * 这里补三件事：
 *  1. 动机变形：模进（上/下二度）、倒影、逆行、扩大、缩减、碎片化；
 *  2. 句法：4 小节一句，句尾留气口，力度走弧线，句末落长音；
 *  3. 声部约束：避免同音反复、强拍落和弦音、音域折叠不越界。
 *
 * 全部确定性：同一个 rng 种子出同一段旋律。
 */
import { degreeToMidi, chordNotes, clamp } from './theory.mjs';

/** 三个性格不同的动机（音级 + 时值，单位=拍） */
export const MOTIFS = {
  lyric: [{ d: 4, b: 1 }, { d: 5, b: 0.5 }, { d: 4, b: 0.5 }, { d: 2, b: 1 }, { d: 0, b: 1 }],
  lift: [{ d: 7, b: 1 }, { d: 9, b: 0.5 }, { d: 8, b: 0.5 }, { d: 7, b: 1 }, { d: 6, b: 1 }],
  answer: [{ d: 5, b: 1 }, { d: 7, b: 1 }, { d: 6, b: 1 }, { d: 4, b: 1 }],
  question: [{ d: 0, b: 0.5 }, { d: 2, b: 0.5 }, { d: 4, b: 1 }, { d: 2, b: 1 }, { d: 4, b: 1 }],
};

/**
 * 动机变形。
 * @param {Array<{d:number,b:number}>} motif
 * @param {'identity'|'up2'|'down2'|'invert'|'retro'|'aug'|'dim'|'frag'} kind
 */
export function transformMotif(motif, kind) {
  const m = motif.map(x => ({ d: x.d, b: x.b }));
  switch (kind) {
    case 'up2': return m.map(x => ({ ...x, d: x.d + 2 }));
    case 'down2': return m.map(x => ({ ...x, d: x.d - 2 }));
    case 'invert': { const axis = m[0].d; return m.map(x => ({ ...x, d: 2 * axis - x.d })); }
    case 'retro': return m.slice().reverse();
    case 'aug': return m.map(x => ({ ...x, b: x.b * 1.5 }));
    case 'dim': return m.map(x => ({ ...x, b: Math.max(0.25, x.b * 0.5) }));
    case 'frag': return m.slice(0, Math.max(3, m.length - 2));
    // 模进（sequence）：只把动机的**后半**移高/移低一级。
    // 为什么需要它：能改变音程形状的变形只有 invert / retro / frag，
    // 而 invert 的镜像会把宽音域动机甩到很远的音区（实测出现 −11 半音的断崖），
    // frag 会缩短动机导致乐句后半空掉。模进只动后半、幅度一级，
    // 既换了音程又不脱离音区——这是真实旋律发展里最常用的手法。
    case 'seqUp': {
      const h = Math.ceil(m.length / 2);
      return m.map((x, i) => (i >= h ? { ...x, d: x.d + 1 } : x));
    }
    case 'seqDown': {
      const h = Math.ceil(m.length / 2);
      return m.map((x, i) => (i >= h ? { ...x, d: x.d - 1 } : x));
    }
    default: return m;
  }
}

/**
 * 每个 4 小节乐句用哪种变形：第一句陈述，第二句模进，第三句倒影/逆行，第四句收束。
 * 副歌整体抬高、变形更活跃；主歌更克制。
 */
export function phrasePlan(phraseIndex, isChorus, r) {
  const verse = [
    ['identity', 'identity'],
    ['up2', 'identity'],
    ['identity', 'frag'],
    ['down2', 'identity'],
  ];
  const chorus = [
    ['identity', 'up2'],
    ['invert', 'identity'],
    ['up2', 'aug'],
    ['identity', 'retro'],
  ];
  const table = isChorus ? chorus : verse;
  const base = table[phraseIndex % table.length].slice();
  // 少量随机替换，避免每首歌都一模一样
  if (r() > 0.72) base[base.length - 1] = ['dim', 'frag', 'down2'][Math.floor(r() * 3) % 3];
  return base;
}

/**
 * 生成一个乐句（默认 4 小节）的旋律音。
 *
 * @param {object} o
 * @param {Array} o.motif 动机
 * @param {number[]} o.scale 音阶（半音偏移数组）
 * @param {number} o.keyMidi 调式主音
 * @param {number} [o.register=12] 音区偏移（半音）
 * @param {number} [o.bars=4]
 * @param {number} o.beat 一拍秒数
 * @param {number} o.startTime 乐句起始秒
 * @param {Array<{root:number,q:string}>} o.chords 每小节的和弦
 * @param {number} [o.velBase=0.55]
 * @param {number} [o.breath=0.5] 句尾留白（拍）
 * @param {Function} o.r rng
 * @param {number} [o.phraseIndex=0]
 * @param {boolean} [o.isChorus=false]
 * @returns {Array<{midi:number,start:number,dur:number,vel:number}>}
 */
export function realizePhrase(o) {
  const {
    motif, scale, keyMidi, register = 12, bars = 4, beat, startTime,
    chords, velBase = 0.55, breath = 0.5, r, phraseIndex = 0, isChorus = false, snap = 4,
    barBeats = 4, hiOffset = 17, beatGroup = null, compound = false,
  } = o;
  // 小节拍数由调用方给（v1.23）。3/4 时 4 小节 = 12 拍，不是 16 拍——
  // 写死 4 会让旋律在 3/4 里"跨小节线"，强拍吸附也吸错位置。
  const totalBeats = bars * barBeats;
  const plan = o.plan || phrasePlan(phraseIndex, isChorus, r);
  // 音域窗口：lo 固定 −7（下 Auxiliary），hi 由调用方给。
  // v1.27（M13）：加了十六分之后动机的音级跨度变大（B 动机写到 d:7），
  // 默认 +17 的窗口让主歌冲到 F#5、跨度 16 半音，副歌第一遍就顶到 E6——
  // 主歌太高、最后一遍副歌就没有"再往上走"的空间了。
  // 人声旋律的舒适区大约 12 个半音，所以 jrock 传 12（主歌到 D5、副歌到 D6），
  // 只有 chorus3 传 14（允许 E6）保留"最后一遍推上去"。
  const lo = keyMidi + register - 7;
  const hi = keyMidi + register + hiOffset;
  const chordOct = Math.round(register / 12);

  // 动机的级数是在七声空间里写的（0..9），五声音阶只有 5 个音，
  // 必须换算到五声级数空间，否则同样的级数会跳出两个八度。
  const N = scale.length;
  const toDeg = N === 7 ? (d) => d : (d) => Math.round((d * N) / 7);
  // 五声时，和弦音要过滤掉偏音——否则"强拍落和弦音"会把 B♭ 之类的偏音拽进旋律，
  // 五声骨架就被破坏了（这正是之前 trap 听起来像日本小调的原因之一）。
  const scalePcs = N === 7 ? null : new Set(scale.map((x) => ((keyMidi + x) % 12 + 12) % 12));
  const pickTones = (root, q, oct) => {
    const tones = chordNotes(root, q, oct);
    if (!scalePcs) return tones;
    const kept = tones.filter((t) => scalePcs.has((((t % 12) + 12) % 12)));
    return kept.length ? kept : tones;
  };

  const out = [];
  let t = 0;
  let prevMidi = null;
  let rep = 0;
  const limit = totalBeats - breath;

  while (t < limit - 1e-6) {
    const kind = plan[rep % plan.length];
    const motifNow = transformMotif(motif, kind);
    for (let k = 0; k < motifNow.length && t < limit - 1e-6; k++) {
      const m = motifNow[k];
      let dur = Math.min(m.b, limit - t);
      if (dur <= 0.06) break;

      let deg = toDeg(m.d);
      let midi = degreeToMidi(keyMidi + register, scale, deg);

      // 同音反复：级进挪开，旋律才不走"念经"
      if (prevMidi != null && midi === prevMidi) {
        deg += r() < 0.5 ? 1 : -1;
        midi = degreeToMidi(keyMidi + register, scale, deg);
      }
      // 音域折叠（按音阶音数折，七声折 7、五声折 5）
      while (midi > hi) { deg -= N; midi = degreeToMidi(keyMidi + register, scale, deg); }
      while (midi < lo) { deg += N; midi = degreeToMidi(keyMidi + register, scale, deg); }

      // 强拍落和弦音（复合拍按大拍 beatGroup 对齐，避免 6/8 被当成 3/4 吸附在弱八分上）
      const inBar = t % barBeats;
      const beatUnit = (compound && beatGroup) ? beatGroup : 1;
      const onBeat = Math.abs((inBar % beatUnit)) < 1e-6 || Math.abs((inBar % beatUnit) - beatUnit) < 1e-6;
      if (onBeat && dur >= 0.75) {
        const barIdx = Math.floor(t / barBeats) % chords.length;
        const c = chords[barIdx];
        if (c) {
          const tones = pickTones(c.root, c.q, chordOct);
          const near = tones.reduce((a, x) => (Math.abs(x - midi) < Math.abs(a - midi) ? x : a), midi);
          if (Math.abs(near - midi) <= snap) midi = near;
        }
      }

      // 句法力度：弧线峰值在 2/3 处，大拍正拍略重
      const pos = t / totalBeats;
      const arch = 0.9 + 0.26 * Math.sin(Math.PI * Math.min(1, pos * 1.02));
      const accGrid = (compound && beatGroup) ? beatGroup : 2;
      const accent = Math.abs((inBar % accGrid)) < 1e-6 ? 1.05 : 0.98;
      const vel = clamp(velBase * arch * accent * (0.96 + 0.08 * r()), 0.06, 0.95);

      out.push({ midi, start: startTime + t * beat, dur: dur * beat * 0.94, vel });
      prevMidi = midi;
      t += dur;
    }
    rep++;
    if (rep > 12) break;
  }

  // 句尾长音收束：最后一个音拉到句末（留一点气息），避免句子被硬切断
  if (out.length) {
    const last = out[out.length - 1];
    const endT = startTime + totalBeats * beat;
    const want = endT - last.start - breath * beat * 0.5;
    if (want > last.dur) last.dur = Math.min(want, last.dur * 2.2);
    last.vel = clamp(last.vel * 0.9, 0.05, 1);
  }
  return out;
}

/**
 * 跳进反向填平（masterclass §1.2）：大跳（≥ 6 半音）后紧接的音若未反向级进，
 * 就近吸附到音阶内反向 1–2 半音处，避免听感上的"断句"。
 */
export function fillLeaps(notes, scale, keyMidi) {
  const pcs = new Set(scale.map((d) => ((keyMidi + d) % 12 + 12) % 12));
  const snapTo = (target, dir) => {
    for (let k = 1; k <= 2; k++) {
      const m = target + dir * k;
      if (pcs.has(((m % 12) + 12) % 12)) return m;
    }
    return target + dir;
  };
  for (let i = 1; i < notes.length - 1; i++) {
    const leap = notes[i].midi - notes[i - 1].midi;
    if (Math.abs(leap) < 6) continue;
    const nx = notes[i + 1].midi - notes[i].midi;
    if (Math.sign(nx) === -Math.sign(leap) && Math.abs(nx) <= 2) continue;
    notes[i + 1].midi = snapTo(notes[i].midi, -Math.sign(leap));
  }
  return notes;
}
