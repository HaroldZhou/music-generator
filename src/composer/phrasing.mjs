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
  // overlap：连奏时前一音延长到"下一音起点前 overlap 秒"。
  //   以前只设了短 release、却没延长时值，音在时值处就死了，
  //   到下一音起音时已经归零 —— 这是"顿挫感"的主因。
  // glideIv：只有跳进 ≥ 这个半音数才滑音。原来是 3（小三度），
  //   旋律里三度以上跳进占多数，等于每个音都"扫"进去，听起来发飘。
  wind: { gap: 0.42, legatoGap: 0.06, attackSkip: 0.020, relIn: 0.020, relOut: 0.30, vib: [16, 5.0, 0.22], glide: 45, glideIv: 7, glideP: 0.55, overlap: 0.002, velRange: 0.24 },
  brass: { gap: 0.50, legatoGap: 0.05, attackSkip: 0.016, relIn: 0.020, relOut: 0.24, vib: [9, 5.4, 0.30], glide: 30, glideIv: 7, glideP: 0.45, overlap: 0.002, velRange: 0.18 },
  bowed: { gap: 0.50, legatoGap: 0.07, attackSkip: 0.030, relIn: 0.015, relOut: 0.34, vib: [11, 5.2, 0.26], glide: 40, glideIv: 5, glideP: 0.55, overlap: 0.002, velRange: 0.22 },
  bass: { gap: 0.80, legatoGap: 0.05, attackSkip: 0.012, relIn: 0.050, relOut: 0.10, vib: null, glide: 22, glideIv: 7, glideP: 0.30, overlap: 0.002, velRange: 0.10 },
  plucked: { gap: 0.60, legatoGap: 0, attackSkip: 0, relIn: 0, relOut: 0, vib: null, glide: 0, overlap: 0.002, bridge: 0.07, velRange: 0.14 },
  keys: { gap: 0.60, legatoGap: 0, attackSkip: 0, relIn: 0, relOut: 0, vib: null, glide: 0, overlap: 0.002, bridge: 0.07, velRange: 0.14 },
  synth: { gap: 0.80, legatoGap: 0.05, attackSkip: 0, relIn: 0.03, relOut: 0.20, vib: null, glide: 0, overlap: 0.002, velRange: 0.10 },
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
      const next = i < len - 1 ? ph[i + 1] : null;
      const isFirst = i === 0, isLast = i === len - 1;
      const gap = prev ? n.start - (prev.start + prev.dur) : Infinity;

      // 1. 连奏：句内紧邻的音不重新起音，**并把时值延长到下一音起点**
      //
      //    只改包络不改时值是上一版最大的漏洞：音在 n.dur 处开始衰减，
      //    release 只有 20ms，而到下一音还有 20–40ms 的空隙，
      //    于是每个音都在下一音响起前就归零了 —— 这正是"顿挫"。
      //    真实演奏里音会一直保持到下一个音按下（管乐换指、弦乐换弓、
      //    贝斯换品都是这样），所以时值必须跟着延长。
      //    同音反复（n 与 prev 同音高）不算连奏：连奏会跳过起音，
      //    而重复音必须重新起音，否则听起来是"结巴"而不是"重复"。
      const repeat = prev && prev.midi === n.midi;
      if (mono && prev && !repeat && gap <= R.legatoGap && gap > -0.6) {
        n.legato = true;
        n.attackSkip = R.attackSkip * (0.85 + 0.3 * r());
        n.release = R.relIn;
        if (next) {
          const spacing = next.start - n.start;
          // 后面接同音反复时留 10ms 缝给新起音，否则同相位叠加会顶出 6dB 鼓包
          const same = next.midi === n.midi;
          const reach = spacing - (same ? 0.010 : R.overlap);
          if (reach > n.dur) n.dur = reach;
        }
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

      // 4. 滑音：只有五度以上跳进才滑，且不是每个都滑
      //
      //    原来是"≥ 小三度就滑"，实测 75–88% 的音都带滑音 —— 每个音都从
      //    低 20 音分扫进来，旋律线听起来发飘、起音不稳。真实演奏里滑音
      //    是表现手段，用在远距离跳进和句首，不是默认动作。
      if (R.glide && prev && n.glideFrom == null) {
        const iv = Math.abs(n.midi - prev.midi);
        if (iv >= R.glideIv && r() < R.glideP) {
          const sign = Math.sign(n.midi - prev.midi);
          const scale = Math.min(1, (iv - R.glideIv + 3) / 7);   // 跳得越远滑得越深
          n.glideFrom = -sign * R.glide * scale * (0.55 + 0.5 * r());
          n.glideTime = 0.045 + 0.030 * r();
        }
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

  // 小间隙桥接：旋律音之间只差几十毫秒时，把时值延到下一音起点。
  //
  // 钢琴/吉他的"连奏"不是靠延音，而是靠**不提前松键**。原来时值按谱面写死
  // （占空比 0.93），音在下一音前 7% 处就被止音了，听感上每个音都被"提起来"一次。
  // 只桥接 gap < R.bridge 的接缝，真正的断奏（占空比 0.3 的闷音、扫弦）不受影响。
  let k2 = 0;
  while (k2 < list.length) {
    const n = list[k2];
    let j = k2 + 1;
    while (j < list.length && Math.abs(list[j].start - n.start) < 0.004) j++;
    const next = list[j];
    if (next) {
      const gap = next.start - (n.start + n.dur);
      if (gap > -0.6 && gap < R.bridge) {
        const reach = next.start - n.start - R.overlap;
        if (reach > n.dur) n.dur = reach;
      }
    }
    k2 = j;
  }

  // 延音踏板：带 pedalEnd 的键盘伴奏音延至换和弦前抬踏板（真实钢琴触键+踏板共鸣）
  for (const n of list) {
    if (fam === 'keys' && n.pedalEnd != null && n.pedalEnd > n.start + n.dur) {
      n.dur = n.pedalEnd - n.start;
      if (n.release == null) n.release = 0.35;
    }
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

/**
 * 句尾延长（agogic lengthening）。
 *
 * 现在的人性化只有 ±6ms 的**随机**抖动，听起来是"不稳"，不是"有表情"。
 * 真人演奏的时值偏差是有方向的：一句唱完，最后 1–2 个音会自然延长并收弱，
 * 这叫收句（cadence）。缺了它，每个乐句都像被刀切平。
 *
 * 只改时值、不改起点。改起点会和鼓的固定网格错开，产生 flam；
 * 而"音多响一会儿"已经足够让句尾有落点。
 *
 * @param {Array} list 同一乐器的音符（未排序也可以）
 * @param {number} beat 一拍秒数
 * @param {number} amount 延长比例，0.06 = 6%
 */
function applyRubato(list, beat, amount) {
  if (!(amount > 0) || list.length < 3) return;
  const sorted = list.slice().sort((a, b) => a.start - b.start);
  // 起始时间相同的音算一个"事件"（和弦不能被拆开延长）
  const ev = [];
  for (const n of sorted) {
    const last = ev[ev.length - 1];
    if (last && Math.abs(last[0].start - n.start) < 0.004) last.push(n);
    else ev.push([n]);
  }
  const gapThr = beat * 0.9;    // 与下一事件间隔超过 0.9 拍 = 句读
  const endOf = (e) => Math.max(...e.map((n) => n.start + n.dur));

  let i = 0;
  while (i < ev.length) {
    let j = i;
    while (j + 1 < ev.length && ev[j + 1][0].start - endOf(ev[j]) < gapThr) j++;
    if (j > i) {
      const limit = j + 1 < ev.length ? ev[j + 1][0].start : Infinity;
      for (const n of ev[j]) {
        const room = limit - n.start - 0.03;
        if (room > n.dur) n.dur = Math.min(n.dur * (1 + amount), room);
        n.vel = clamp((n.vel != null ? n.vel : 0.5) * 0.93, 0.03, 1);
      }
      // 倒数第二个事件也跟着松一点，避免只有最后一个音突兀地长
      for (const n of ev[j - 1]) n.dur *= 1 + amount * 0.4;
    }
    i = j + 1;
  }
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

/* 关于"鼓组力度人性化"（v1.13 试过，已回退）
 * ────────────────────────────────────────────
 * 做法：给 kick/snare/tom 叠 ±10~15% 的 vel 抖动 + 正反拍 5~8% 重音加权，
 * 踩镲不抖（它的 vel 已是 0.442/0.346 两档，且是全曲质心的唯一主导）。
 *
 * 实测结果（seed 42）：
 *   力度跨度     8.8 → 9.4 dB（+0.6，参照 15.6）
 *   力度标准差   3.5 → 3.6 dB
 *   力度-音色相关 0.05 → 0.02（**变差**）
 *   谱质心       261 → 268（+7Hz，军鼓 40% 能量在 500Hz、35% 在 250Hz，变响就推亮质心）
 *
 * 为什么放弃：抖动幅度不足以跨过采样层，所以只改了电平、没改音色 ——
 * "力度-音色相关"下降就是证据：力度在动，音色没跟着动，等于假人性化。
 * 要让音色真的变，抖动必须跨层；而跨层会让质心剧烈漂移（踩镲 ×0.96 就能动 5Hz）。
 *
 * 真正有效的做法是**编曲层按拍位分级**（正拍 0.85、反拍 0.65、经过音 0.45），
 * 让重音落到不同采样层上。但那会重排整套鼓的平衡，需要连带重标每件鼓的 gain，
 * 属于第二批（见 docs/optimization-roadmap-2026-12.md 的 O2）。
 */

/**
 * 对整份乐谱施加演奏法。就地修改音符并打 `phrased` 标记，幂等。
 * @param {{notes:Array, tempo?:number, phrasing?:boolean|object}} score
 * @param {{seed?:number, only?:string[]}} opts
 * @returns {number} 被处理的音符数
 */
export function applyPhrasing(score, opts = {}) {
  if (!score || !Array.isArray(score.notes)) return 0;
  const tempo = score.tempo || 96;
  const beat = (score.barSec && score.barBeats) ? (score.barSec / score.barBeats) : (60 / tempo);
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

  // 句尾延长：默认关闭，由编曲器显式开启（phrasing.rubato）。
  // 摇滚/日系轻摇滚要的是"直"，开了会变拖；流行与交响需要收句。
  const rubato = opts.rubato != null ? opts.rubato
    : (score.phrasing && score.phrasing.rubato) || 0;
  if (rubato > 0) {
    for (const [inst, list] of groups) {
      const fam = familyOf(inst);
      if (fam === 'drums' || fam === 'fx') continue;
      applyRubato(list, beat, rubato);
    }
  }
  return touched;
}
