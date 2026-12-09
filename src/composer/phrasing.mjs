/**
 * 演奏法引擎：把"每个音都重新起音"的机械谱，变成有句法、有呼吸、有弓法/气息的演奏。
 *
 * 之前的箫之所以像新手，根因不是采样，而是逐音触发：句内没有连奏、没有气口、没有力度弧线。
 * 那套参数原本是手写在《夜行电车》一份谱里的（tools/apply_xiao_phrasing.mjs），
 * 这里把它抽成按乐器族自动执行的规则，所有编曲器与渲染入口共用。
 *
 * 六件事，全部由 note 字段驱动，voice.mjs 已经支持，不需要改发声器：
 *  1. 乐句切分：按休止长度与段落边界断句；
 *  2. 连奏：句内音间隙 < legatoGap 时不重新起音（legato + attackSkip + 短 release）；
 *  3. 句法力度：弱起 → 2/3 处峰值 → 句尾渐弱；
 *  4. 延迟颤音：长音才颤，颤音晚 0.2s 进；
 *  5. 滑音：超过 3 度的跳进从偏低/偏高滑到位；
 *  6. 人性化：毫秒级时值抖动、力度抖动、和弦滚奏、鼓的 swing。
 *
 * 规则是确定性的（按乐器 id 哈希种子），同一份谱渲两次完全一致。
 */
import { rng, clamp } from './theory.mjs';
import { INSTRUMENTS } from '../config/instruments.mjs';

/** 乐器族 → 演奏规则。数值来自 docs/instrument-performance-norms.md 的六维标准。 */
export const FAMILY = {
  wind: ['fl', 'ob', 'cl', 'bsn', 'picc', 'bcl', 'afl', 'bfl', 'xiao', 'suona'],
  brass: ['hn', 'tpt', 'tbn', 'tuba', 'btbn', 'brass'],
  bowed: ['vln1', 'vln2', 'vla', 'vc', 'cb', 'svln', 'strings', 'erhu'],
  plucked: ['harp', 'guitar', 'egtr', 'guzheng', 'marimba', 'vibes', 'glock', 'xyl', 'tubbell', 'crotales'],
  keys: ['piano', 'prepiano', 'epiano', 'wurli', 'cp80', 'organ'],
  bass: ['bass', 'ebass', 'synthbass', 'eight08'],
  drums: ['drums', 'trapkit', 'perc', 'timp', 'bd', 'snare', 'cym', 'tri'],
  fx: ['riser', 'impact', 'braam'],
  synth: ['pad', 'lead', 'super'],
};

const FAMILY_OF = (() => {
  const map = new Map();
  for (const [fam, ids] of Object.entries(FAMILY)) for (const id of ids) map.set(id, fam);
  return map;
})();

/**
 * 规则表。gap=断句阈值(秒)；legatoGap=连奏判定；vib=[音分, 速率Hz, 延迟秒]；
 * glide=跳进滑音深度(音分)；velRange=句内力度弧线幅度。
 */
const RULES = {
  wind: { gap: 0.42, legatoGap: 0.06, attackSkip: 0.020, relIn: 0.020, relOut: 0.30, vib: [16, 5.0, 0.22], glide: 45, velRange: 0.24 },
  brass: { gap: 0.50, legatoGap: 0.05, attackSkip: 0.016, relIn: 0.020, relOut: 0.24, vib: [9, 5.4, 0.30], glide: 30, velRange: 0.18 },
  bowed: { gap: 0.50, legatoGap: 0.07, attackSkip: 0.030, relIn: 0.015, relOut: 0.34, vib: [11, 5.2, 0.26], glide: 40, velRange: 0.22 },
  bass: { gap: 0.80, legatoGap: 0.05, attackSkip: 0.012, relIn: 0.050, relOut: 0.10, vib: null, glide: 22, velRange: 0.10 },
  plucked: { gap: 0.60, legatoGap: 0, attackSkip: 0, relIn: 0, relOut: 0, vib: null, glide: 0, velRange: 0.14 },
  keys: { gap: 0.60, legatoGap: 0, attackSkip: 0, relIn: 0, relOut: 0, vib: null, glide: 0, velRange: 0.14 },
  synth: { gap: 0.80, legatoGap: 0.05, attackSkip: 0, relIn: 0.03, relOut: 0.20, vib: null, glide: 0, velRange: 0.10 },
  fx: { gap: 99, legatoGap: 0, attackSkip: 0, relIn: 0, relOut: 0, vib: null, glide: 0, velRange: 0 },
  drums: { gap: 0, legatoGap: 0, attackSkip: 0, relIn: 0, relOut: 0, vib: null, glide: 0, velRange: 0 },
};

export function familyOf(inst) {
  const f = FAMILY_OF.get(inst);
  if (f) return f;
  const def = INSTRUMENTS[inst];
  if (!def) return 'plucked';
  if (def.kind === 'drumkit') return 'drums';
  if (def.kind === 'synth' || def.kind === 'synth808') return 'synth';
  if (def.kind === 'fx') return 'fx';
  return 'plucked';
}

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** 单声部：吹管/铜管/弓弦/贝斯 —— 连奏、句法、颤音、滑音 */
function phraseSustained(list, fam, beat, seed) {
  const R = RULES[fam];
  const r = rng(hashSeed(fam + list[0].inst) ^ seed);
  list.sort((a, b) => a.start - b.start);

  // 断句
  const phrases = [[]];
  for (const n of list) {
    const cur = phrases[phrases.length - 1];
    const prev = cur[cur.length - 1];
    if (prev && n.start - (prev.start + prev.dur) > R.gap) phrases.push([]);
    phrases[phrases.length - 1].push(n);
  }

  let touched = 0;
  for (const ph of phrases) {
    const len = ph.length;
    if (!len) continue;
    const mono = len > 1;
    ph.forEach((n, i) => {
      n.phrased = true;
      touched++;
      const prev = i > 0 ? ph[i - 1] : null;
      const isFirst = i === 0, isLast = i === len - 1;
      const gap = prev ? n.start - (prev.start + prev.dur) : Infinity;

      // 1. 连奏：句内紧邻的音不重新起音
      if (mono && prev && gap <= R.legatoGap && gap > -0.6) {
        n.legato = true;
        n.attackSkip = R.attackSkip * (0.85 + 0.3 * r());
        n.release = R.relIn;
      } else if (n.release == null) {
        n.release = isLast ? R.relOut : R.relOut * 0.55;
      }
      if (isLast) n.release = R.relOut * (0.9 + 0.2 * r());

      // 2. 句法力度弧线：弱起 → 2/3 处峰值 → 句尾收
      const p = len > 1 ? i / (len - 1) : 0;
      const peak = 0.66;
      const a = p <= peak ? p / peak : (1 - p) / (1 - peak);
      let arch = 1 + R.velRange * Math.sin(a * Math.PI * 0.5);
      if (isFirst) arch *= 0.92;
      if (isLast) arch *= 0.86;
      arch *= 0.97 + 0.06 * r();
      n.vel = clamp((n.vel != null ? n.vel : 0.6) * arch, 0.04, 1);

      // 3. 延迟颤音：只有撑得住的长音才颤
      if (R.vib && n.dur >= 0.5 && n.vibDepth == null) {
        n.vibDepth = R.vib[0] * (0.8 + 0.4 * r());
        n.vibRate = R.vib[1] * (0.94 + 0.12 * r());
        n.vibDelay = R.vib[2] * (0.85 + 0.35 * r());
      }

      // 4. 滑音：三度以上跳进从偏低/偏高滑到位
      if (R.glide && prev && Math.abs(n.midi - prev.midi) >= 3 && n.glideFrom == null) {
        const sign = Math.sign(n.midi - prev.midi);
        n.glideFrom = -sign * R.glide * (0.75 + 0.5 * r());
        n.glideTime = 0.055 + 0.035 * r();
      }

      // 5. 句尾微拖（rubato），只给独奏声部，避免破坏合奏对齐
      if (isLast && mono && fam !== 'bass' && r() > 0.45) {
        n.start += Math.min(0.028, 0.012 + 0.012 * r());
      }
    });
  }
  return touched;
}

/** 弹拨/键盘：不能连，靠滚奏、抖动与自然衰减分句 */
function phrasePlucked(list, fam, beat, seed) {
  const R = RULES[fam];
  const r = rng(hashSeed(fam + list[0].inst) ^ seed);
  list.sort((a, b) => a.start - b.start);

  // 同一时刻起音的音 → 和弦滚奏（钢琴/竖琴），或扫弦（吉他）
  let i = 0;
  while (i < list.length) {
    let j = i + 1;
    while (j < list.length && Math.abs(list[j].start - list[i].start) < 0.004) j++;
    const chordSize = j - i;
    if (chordSize >= 2) {
      const inst = list[i].inst;
      const isStrum = inst === 'guitar' || inst === 'egtr' || inst === 'guzheng';
      const isRoll = fam === 'keys' && !isStrum;
      if (isStrum || isRoll) {
        const step = isStrum ? 0.018 + 0.012 * r() : 0.010 + 0.010 * r();
        for (let k = 0; k < chordSize; k++) {
          const n = list[i + k];
          n.start += k * step;
          n.vel = clamp((n.vel || 0.5) * (k === 0 ? 1.04 : 0.96 + 0.06 * r()), 0.04, 1);
          n.phrased = true;
        }
      }
    }
    i = j;
  }

  // 时值与力度抖动：弹拨乐的人味在"不齐"上
  for (const n of list) {
    if (n.phrased) continue;
    n.phrased = true;
    const jitter = (r() - 0.5) * 0.012;
    if (n.start > 0.05) n.start += jitter;
    n.vel = clamp((n.vel != null ? n.vel : 0.5) * (0.96 + 0.08 * r()), 0.04, 1);
  }
  return list.length;
}

/** 鼓：只做 swing 与鬼音的微抖动，重拍不动 */
function phraseDrums(list, beat, seed, swingScale = 1) {
  const r = rng(hashSeed('drums' + list[0].inst) ^ seed);
  const swing = 0.055 * beat * swingScale;
  let touched = 0;
  for (const n of list) {
    n.phrased = true;
    touched++;
    const piece = n.piece || '';
    const isHat = piece === 'hat' || piece === 'openhat' || n.inst === 'perc' || piece === 'shaker';
    const posInBeat = ((n.start / beat) % 1 + 1) % 1;
    // 反拍八分位置后移，形成 swing 感
    if (isHat && Math.abs(posInBeat - 0.5) < 0.03) n.start += swing;
    // 只有镲/打击做毫秒抖动，底鼓军鼓保持网格
    if (isHat) n.start += (r() - 0.5) * 0.006;
    else if (piece !== 'kick' && piece !== 'snare') n.start += (r() - 0.5) * 0.003;
  }
  return touched;
}

/**
 * 对整份乐谱施加演奏法。就地修改音符并打 `phrased` 标记，幂等。
 * @param {{notes:Array, tempo?:number, phrasing?:boolean|object}} score
 * @param {{seed?:number, only?:string[]}} opts
 * @returns {number} 被处理的音符数
 */
export function applyPhrasing(score, opts = {}) {
  if (!score || !Array.isArray(score.notes)) return 0;
  const tempo = score.tempo || 96;
  const beat = 60 / tempo;
  const seed = (opts.seed || 0) >>> 0;
  const only = opts.only ? new Set(opts.only) : null;
  // swing=0 时鼓完全走直（摇滚/日系轻摇滚要的就是"直"，swing 会让律动变懒）
  const swingScale = opts.swing != null ? opts.swing : 1;

  const groups = new Map();
  for (const n of score.notes) {
    if (n.phrased) continue;
    if (only && !only.has(n.inst)) continue;
    if (!groups.has(n.inst)) groups.set(n.inst, []);
    groups.get(n.inst).push(n);
  }

  let touched = 0;
  for (const [inst, list] of groups) {
    const fam = familyOf(inst);
    if (fam === 'drums') touched += phraseDrums(list, beat, seed, swingScale);
    else if (fam === 'plucked' || fam === 'keys') touched += phrasePlucked(list, fam, beat, seed);
    else if (fam === 'fx') { for (const n of list) n.phrased = true; }
    else touched += phraseSustained(list, fam, beat, seed);
  }
  return touched;
}
