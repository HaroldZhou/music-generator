/**
 * 乐理工具（扩展版）：音名/MIDI、音阶、和弦与转位、和声功能、次级属、
 * 转调、声部进行检查（平行五八/导音解决）、节奏与拍号。
 *
 * 设计原则：纯函数、零依赖、所有随机可复现，便于编曲与验收。
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(m) {
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

export function nameToMidi(name) {
  const m = /^([A-G])(#|b)?(-?\d+)$/.exec(name);
  if (!m) throw new Error('bad note ' + name);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (parseInt(m[3], 10) + 1) * 12 + base + acc;
}

/**
 * 音阶表。
 *
 * 西方七声在前，中国调式在后。中国调式的数组都是「相对主音」的半音偏移，
 * 所以同一个数组配上不同主音就是不同的调。注意五声调式的五个音**不是**
 * 七声音阶删两个音那么简单——五声的每一个音都能当主音，主音变了调式名就变了：
 *
 *   宫调式 0 2 4 7 9   （大调色彩，最"正"）
 *   商调式 0 2 5 7 10  （略带忧郁，常用在叙述段）
 *   角调式 0 3 5 8 10  （最少用，色彩偏暗）
 *   徵调式 0 2 5 7 9   （明亮开阔）
 *   羽调式 0 3 5 7 10  （小调色彩，国风流行最常用）
 *
 * 后三个七声调式是「五声 + 两个偏音」，用来给五声骨架加经过音与和声色彩。
 */
export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  /* ── 中国五声 ── */
  pentatonicGong: [0, 2, 4, 7, 9],
  pentatonicShang: [0, 2, 5, 7, 10],
  pentatonicJue: [0, 3, 5, 8, 10],
  pentatonicZhi: [0, 2, 5, 7, 9],
  pentatonicYu: [0, 3, 5, 7, 10],
  /* ── 中国七声（五声 + 偏音，均以宫为主音）── */
  qingyue: [0, 2, 4, 5, 7, 9, 11],   // 清乐：加清角(5)与变宫(11)，等于自然大调
  yayue: [0, 2, 4, 6, 7, 9, 11],     // 雅乐：加变徵(6)，古雅、偏"宫廷"
  yanyue: [0, 2, 4, 5, 7, 9, 10],    // 燕乐：加闰(10)，偏"民间"、带小调味
};

/**
 * 五声调式的「宫音」相对主音的半音偏移。
 *
 * 这是算偏音的前提：偏音（清角/变徵/闰/变宫）是相对**宫音**定义的，
 * 不是相对主音。比如 D 羽调式的宫音是 F，所以 D 羽调式里的 B♭ 是"清角"，
 * 而 E 是"变宫"——如果按主音算，会把 G、C 误判成偏音。
 */
export const GONG_OF = {
  pentatonicGong: 0,
  pentatonicShang: 10,
  pentatonicJue: 8,
  pentatonicZhi: 5,
  pentatonicYu: 3,
};

/** 偏音相对宫音的级数：清角 5 / 变徵 6 / 闰 10 / 变宫 11 */
export const PIANYIN_DEG = [5, 6, 10, 11];

/**
 * 求某个调式的偏音音级集合（相对主音）。
 * @param {string} scaleName 五声调式名（如 'pentatonicYu'）
 * @returns {number[]} 相对主音的半音偏移，例如 D 羽调式 → [8, 9, 1, 2]（B♭ B C♯ E）
 */
export function pianyinOf(scaleName) {
  const gong = GONG_OF[scaleName];
  if (gong == null) return [];
  return [...new Set(PIANYIN_DEG.map((d) => (gong + d) % 12))].sort((a, b) => a - b);
}

/** 调式是否为五声（5 个音），用于旋律生成时切换"音级→音高"的换算方式 */
export function isPentatonic(scale) {
  return Array.isArray(scale) && scale.length === 5;
}

export const CHORDS = {
  min: [0, 3, 7],
  maj: [0, 4, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  min7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  dom7: [0, 4, 7, 10],
  dim7: [0, 3, 6, 9],
  sus4: [0, 5, 7],
  add9: [0, 4, 7, 14],
  min9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
};

export const PROGRESSIONS = {
  popMinor: [{ deg: 0, q: 'min' }, { deg: 5, q: 'maj' }, { deg: 2, q: 'maj' }, { deg: 6, q: 'maj' }],
  popMajor: [{ deg: 0, q: 'maj' }, { deg: 4, q: 'maj' }, { deg: 5, q: 'min' }, { deg: 3, q: 'maj' }],
  epic: [{ deg: 0, q: 'min' }, { deg: 3, q: 'maj' }, { deg: 5, q: 'maj' }, { deg: 4, q: 'min' }],
  cinematic: [{ deg: 0, q: 'min' }, { deg: 5, q: 'maj' }, { deg: 2, q: 'maj' }, { deg: 4, q: 'min' }],
};

/**
 * 万能和弦进行（用音级序号表示，0 = 主和弦）。
 *
 * 这些是流行/华语/日系里被验证过成千上万次的走向，直接拿来用比自己硬凑和弦安全得多：
 *  - canon 卡农（黄金八和弦）1-5-6-3-4-1-4-5：8 小节刚好一遍，适合主歌铺陈；
 *  - 4536251：从下属开始、层层推进，副歌最常用（《可惜不是你》《淘汰》）；
 *  - 1645 / 6415 / 4536 / 2516：4 小节循环，适合短段落与过门。
 *
 * 注意：这里只写级数，和弦性质由调式自动推导（见 realizeProgression），
 * 所以同一份走向在大调和小调下会自动得到正确的大三/小三。
 */
export const UNIVERSAL = {
  canon: [0, 4, 5, 2, 3, 0, 3, 4],
  p4536251: [3, 4, 2, 5, 1, 4, 0],
  p1645: [0, 5, 3, 4],
  p6415: [5, 3, 0, 4],
  p4536: [3, 4, 2, 5],
  p2516: [1, 4, 0, 5],
  p1564: [0, 4, 5, 3],
};

/**
 * 把级数走向落实成和弦。
 *
 * 两条编曲常识写进代码：
 *  1. 减三和弦（小调 ii°）在流行里几乎不用，替换成小三和弦，避免刺耳；
 *  2. 小调的属和弦（v 级）是自然小调的"软属"，解决感弱；
 *     终止前把它升成大三/属七（借和声小调），终止才立得住。
 *
 * @param {number} rootMidi 主音 MIDI
 * @param {number[]} scale 音阶半音数组
 * @param {number[]} degrees 级数序列（0 起）
 * @param {{majorDominant?:boolean, dom7?:boolean}} opts
 * @returns {Array<{deg:number,q:string,root:number}>}
 */
export function realizeProgression(rootMidi, scale, degrees, opts = {}) {
  const out = [];
  for (let i = 0; i < degrees.length; i++) {
    const deg = degrees[i];
    const next = degrees[(i + 1) % degrees.length];
    let q = triadQuality(scale, deg);
    if (q === 'dim') q = 'min';
    if (q === 'aug') q = 'maj';
    // 属 → 主 的解决：把 v 升成大（或属七）
    if (opts.majorDominant !== false && next === 0 && (deg === 4 || deg === 6)) {
      q = opts.dom7 ? 'dom7' : 'maj';
    }
    out.push({ deg, q, root: degreeToMidi(rootMidi, scale, deg) });
  }
  return out;
}

/** 把走向按小节数循环铺开，返回每小节一个和弦 */
export function spreadProgression(chords, bars) {
  const out = [];
  for (let b = 0; b < bars; b++) out.push(chords[b % chords.length]);
  return out;
}

export function degreeToMidi(root, scale, deg) {
  const oct = Math.floor(deg / scale.length);
  const idx = ((deg % scale.length) + scale.length) % scale.length;
  return root + oct * 12 + scale[idx];
}

/** 和弦音（MIDI）。inversion = 转位次数：把最低音移到高八度。 */
export function chordNotes(rootMidi, quality, octave = 0, inversion = 0) {
  const ivs = CHORDS[quality];
  if (!ivs) throw new Error('bad chord ' + quality);
  const inv = ((inversion % ivs.length) + ivs.length) % ivs.length;
  const out = ivs.map(iv => rootMidi + iv + octave * 12);
  for (let i = 0; i < inv; i++) out.push(out.shift() + 12);
  return out.sort((a, b) => a - b);
}

/** 转位后的低音 MIDI。 */
export function chordBass(rootMidi, quality, octave = 0, inversion = 0) {
  const ivs = CHORDS[quality];
  const inv = ((inversion % ivs.length) + ivs.length) % ivs.length;
  return rootMidi + ivs[inv] + octave * 12;
}

/**
 * 三和弦骨架：把七/九/挂留和弦退回三和弦。
 *
 * 用途：给**音域受限**的声部（弦乐、铜管）用。add9 在 +12 的八度上会多出 14 个半音，
 * 叠到弦乐本来就高的音区就会顶到上限；同一个和弦里"pad 用 add9、弦乐用三和弦"
 * 是完全正常的配器做法（弦乐负责厚度，键盘负责色彩）。
 */
export function triadOf(q) {
  if (q === 'sus4') return 'sus4';
  if (q === 'min7' || q === 'min9') return 'min';
  if (q === 'maj7' || q === 'maj9' || q === 'add9') return 'maj';
  if (q === 'dom7') return 'maj';
  if (q === 'dim7') return 'dim';
  return q;
}

/**
 * 声部进行（Voice Leading）：从前一个和弦排列出发，选择总半音移动量最小的转位与八度。
 * 保持共同音不动、其余声部尽量级进（1–2 半音），消除伴奏层整体上下跳的"机械铺块感"。
 *
 * @param {number[]|null} prevNotes 上一个和弦的实际 MIDI 音高数组
 * @param {number} rootMidi 目标和弦根音
 * @param {string} quality 和弦性质
 * @param {number} [lo=48]
 * @param {number} [hi=84]
 */
export function voiceLeadChord(prevNotes, rootMidi, quality, lo = 48, hi = 84) {
  const base = chordNotes(rootMidi, quality, 0);
  const candidates = [];
  for (let oct = -2; oct <= 2; oct++) {
    for (let inv = 0; inv < base.length; inv++) {
      const c = chordNotes(rootMidi, quality, oct, inv);
      if (c[0] >= lo && c[c.length - 1] <= hi) candidates.push(c);
    }
  }
  if (!candidates.length) {
    const mid = (lo + hi) * 0.5;
    const c = chordNotes(rootMidi, quality, 0, 0);
    const shift = Math.round((mid - (c[0] + c[c.length - 1]) * 0.5) / 12) * 12;
    return c.map((m) => m + shift);
  }
  if (!prevNotes || !prevNotes.length) {
    const mid = (lo + hi) * 0.5;
    return candidates.reduce((best, c) => {
      const cm = (c[0] + c[c.length - 1]) * 0.5;
      const bm = (best[0] + best[best.length - 1]) * 0.5;
      return Math.abs(cm - mid) < Math.abs(bm - mid) ? c : best;
    });
  }
  const prev = prevNotes.slice().sort((a, b) => a - b);
  let best = candidates[0];
  let bestCost = Infinity;
  for (const c of candidates) {
    const n = Math.min(prev.length, c.length);
    let cost = 0;
    for (let i = 0; i < n; i++) cost += Math.abs(c[i] - prev[i]);
    for (let i = n; i < c.length; i++) {
      cost += Math.min(...prev.map((p) => Math.abs(c[i] - p)));
    }
    cost += Math.max(0, (c[c.length - 1] - c[0]) - 15) * 0.25;
    if (cost < bestCost) { bestCost = cost; best = c; }
  }
  return best;
}

/**
 * 同主音借用和弦（M03）：大调借小调 iv / bVI / bVII，小调借多利亚 IV / 那不勒斯 bII。
 */
export function borrowedChord(rootMidi, kind) {
  switch (kind) {
    case 'iv': return { deg: 3, q: 'min', root: rootMidi + 5, borrowed: 'iv' };
    case 'bVI': return { deg: 5, q: 'maj', root: rootMidi + 8, borrowed: 'bVI' };
    case 'bVII': return { deg: 6, q: 'maj', root: rootMidi + 10, borrowed: 'bVII' };
    case 'IV': return { deg: 3, q: 'maj', root: rootMidi + 5, borrowed: 'IV' };
    case 'bII': return { deg: 1, q: 'maj', root: rootMidi + 1, borrowed: 'bII' };
    default: return { deg: 3, q: 'min', root: rootMidi + 5, borrowed: 'iv' };
  }
}

/**
 * 和声色彩：按"小节在段落里的位置"给三和弦上色。
 *
 * 为什么需要：`realizeProgression` 只会产出 maj / min 两种质量，
 * 而 CHORDS 表里明明有 min7 / maj7 / dom7 / sus4 / add9 / min9 / maj9 七种。
 * 结果就是 4 个三和弦循环 64 小节 —— 这是"编曲听着平"的和声侧根因。
 *
 * 四条规则（都是流行/摇滚编曲的通行做法，不是拍脑袋）：
 *  1. **属七**：属和弦接主和弦时用 dom7，终止感才立得住（三和弦的属→主是"软解决"）。
 *  2. **主和弦加九**：副歌的主和弦用 add9 加宽。主歌保持干净——主歌要留空间给旋律。
 *  3. **小和弦加七**：段内第 2、4 小节的小和弦用 min7，给中频一点"雾"，
 *     避免 4 个三和弦听起来像练琴。
 *  4. **下属大七**：主歌第 4 小节用 maj7，是日系流行最典型的"浮起来"处理。
 *
 * 全部**确定性**（同一位置永远同一结果）：随机上色会让同一份谱两次渲染不同，
 * 而且没法用指标验收——这个项目在 v1.13 已经为"不可复现"付过一次代价。
 *
 * @param {{deg:number,q:string,root:number}} chord
 * @param {{barInSec?:number, role?:string, nextDeg?:number|null}} ctx
 */
export function colorChord(chord, ctx = {}) {
  const { barInSec = 0, role = 'verse', nextDeg = null, isLast = false, scale = 'major' } = ctx;
  // trap 的副歌角色叫 hook / hook2 / hook3，和 pop 的 chorus 是一回事
  const isChorus = role.startsWith('chorus') || role.startsWith('hook');
  const base = chord.q;
  const deg = chord.deg;
  let q = base;

  // 注意：规则必须对着**实际在用的走向**写。jrock 副歌是王道進行 IV-V-iii-vi
  // （级数 3-4-2-5），整段没有主和弦——第一版把 add9 挂在"副歌主和弦"上，
  // 结果一次都没触发（实测 64 小节里 add9 = 0）。
  if (base === 'maj' && nextDeg === 0 && (deg === 4 || deg === 6)) {
    q = 'dom7';                       // 属接主：属七，终止才立得住
  } else if (base === 'maj' && deg === 3) {
    // 下属：副歌加九（宽），主歌大七（浮）。
    // **但大七只在自然大调里成立**：小调的大 IV 本身就是借用和弦
    // （D 小调的 G B D），再叠七度会引入调外的 F#，实测把 orchestra 的
    // 谱质心从 934 拉到 905、125Hz 带 +1.5pp —— 那不是"更丰富"，是染色错了。
    q = (isChorus || scale !== 'major') ? 'add9' : 'maj7';
  } else if (base === 'maj' && deg === 0 && isChorus) {
    q = 'add9';                       // 副歌主和弦：加九
  } else if (base === 'min' && barInSec > 0 && !isLast) {
    // iii / vi：小七，避免"练琴感"；段首和段尾保持干净——
    // 段尾的主和弦带七度会"悬着不落地"（实测 orchestra 的 C 段收在 i7，正格终止被削弱）
    q = 'min7';
  }
  return { ...chord, q, color: q === base ? null : q };
}


/** 通用转位：把最低 n 个音移高八度。 */
export function invertChord(notes, n = 1) {
  const out = notes.slice().sort((a, b) => a - b);
  for (let i = 0; i < n; i++) out.push(out.shift() + 12);
  return out.sort((a, b) => a - b);
}

export const FUNCTIONS = {
  major: ['T', 'S', 'T', 'S', 'D', 'T', 'D'],
  minor: ['T', 'S', 'T', 'S', 'D', 'S', 'D'],
};

/** 和声功能：T=主、S=下属、D=属。 */
export function harmonicFunction(degree, mode = 'major') {
  const table = FUNCTIONS[mode] || FUNCTIONS.major;
  return table[((degree % 7) + 7) % 7];
}

/** 由音阶推出该音级三和弦的性质。 */
export function triadQuality(scale, degree) {
  const at = d => scale[((d % scale.length) + scale.length) % scale.length] + Math.floor(d / scale.length) * 12;
  const third = ((at(degree + 2) - at(degree)) % 12 + 12) % 12;
  const fifth = ((at(degree + 4) - at(degree)) % 12 + 12) % 12;
  if (third === 4 && fifth === 7) return 'maj';
  if (third === 3 && fifth === 7) return 'min';
  if (third === 3 && fifth === 6) return 'dim';
  if (third === 4 && fifth === 8) return 'aug';
  return 'maj';
}

/** 某音级上的和弦：根音、性质、音、功能。 */
export function chordAt(rootMidi, scale, degree, octave = 0, mode = 'major') {
  const root = degreeToMidi(rootMidi, scale, degree) + octave * 12;
  const quality = triadQuality(scale, degree);
  return { root, quality, notes: chordNotes(root, quality), function: harmonicFunction(degree, mode), degree };
}

/** 次级属和弦：目标音级上方五度的属七。 */
export function secondaryDominant(rootMidi, scale, targetDegree, octave = 0) {
  const target = degreeToMidi(rootMidi, scale, targetDegree);
  const root = target + 7 + octave * 12;
  return { root, quality: 'dom7', notes: chordNotes(root, 'dom7'), target, function: 'D', of: targetDegree };
}

export function secondaryDominantNotes(rootMidi, scale, targetDegree, octave = 0) {
  return secondaryDominant(rootMidi, scale, targetDegree, octave).notes;
}

export function transposeKey(rootMidi, semitones) {
  return rootMidi + semitones;
}

/** 两调共有的三和弦（按 pitch class 集合比较）。 */
export function commonChords(rootA, modeA, rootB, modeB) {
  const setOf = (root, mode, deg) => {
    const scale = SCALES[mode];
    const q = triadQuality(scale, deg);
    return chordNotes(degreeToMidi(root, scale, deg), q).map(n => ((n % 12) + 12) % 12).sort((a, b) => a - b).join(',');
  };
  const out = [];
  for (let a = 0; a < 7; a++) for (let b = 0; b < 7; b++) {
    if (setOf(rootA, modeA, a) === setOf(rootB, modeB, b)) {
      out.push({
        a: { degree: a, ...chordAt(rootA, SCALES[modeA], a, 0, modeA) },
        b: { degree: b, ...chordAt(rootB, SCALES[modeB], b, 0, modeB) },
      });
    }
  }
  return out;
}

/** 音程类：0=同度/八度，1=小二…6=三全音。 */
export function intervalClass(a, b) {
  const d = Math.abs(a - b) % 12;
  return Math.min(d, 12 - d);
}

/** 两条声部（按和弦位置对齐）是否有平行五度/八度。 */
export function checkParallels(upper, lower) {
  const issues = [];
  for (let i = 1; i < Math.min(upper.length, lower.length); i++) {
    const p1 = ((upper[i - 1] - lower[i - 1]) % 12 + 12) % 12;
    const p2 = ((upper[i] - lower[i]) % 12 + 12) % 12;
    const m1 = Math.sign(upper[i] - upper[i - 1]);
    const m2 = Math.sign(lower[i] - lower[i - 1]);
    if (m1 !== 0 && m1 === m2 && (p1 === 0 || p1 === 7) && p1 === p2) {
      issues.push({ type: 'parallel', interval: p1 === 0 ? 'octave' : 'fifth', index: i });
    }
  }
  return issues;
}

export function leadingTone(rootMidi, mode = 'major') {
  return degreeToMidi(rootMidi, SCALES[mode], 6);
}

/** 导音是否解决到主音。prev/next 同一声部前后音。 */
export function checkLeadingTone(prev, next, rootMidi, mode = 'major') {
  const lead = ((leadingTone(rootMidi, mode) % 12) + 12) % 12;
  const tonic = ((rootMidi % 12) + 12) % 12;
  if ((((prev % 12) + 12) % 12) === lead && (((next % 12) + 12) % 12) !== tonic) {
    return [{ type: 'leadingTone', prev, next }];
  }
  return [];
}

/** 综合声部进行检查。voices 按高→低排列，每个声部是按和弦位置对齐的音高数组。 */
export function checkVoiceLeading(voices, rootMidi, mode = 'major', opts = {}) {
  const issues = [];
  for (let i = 0; i < voices.length; i++) for (let j = i + 1; j < voices.length; j++) {
    issues.push(...checkParallels(voices[i], voices[j]));
    for (let k = 0; k < Math.min(voices[i].length, voices[j].length); k++) {
      if (voices[i][k] < voices[j][k]) issues.push({ type: 'crossing', upper: i, lower: j, index: k });
      if (opts.maxSpacing != null && Math.abs(voices[i][k] - voices[j][k]) > opts.maxSpacing) issues.push({ type: 'spacing', upper: i, lower: j, index: k });
    }
  }
  for (const v of voices) for (let k = 1; k < v.length; k++) issues.push(...checkLeadingTone(v[k - 1], v[k], rootMidi, mode));
  return issues;
}

export const RHYTHM_PATTERNS = {
  basic: [0, 1, 2, 3],
  eighth: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
  syncopated: [0, 1.5, 2.5, 3],
  halfTime: [0, 2],
  fourOnFloor: [0, 1, 2, 3],
  tresillo: [0, 1.5, 2, 3.5],
  clave: [0, 1.5, 3, 3.5],
  shuffle: [0, 0.66, 1, 1.66, 2, 2.66, 3, 3.66],
};

export function rhythmPattern(name) {
  const p = RHYTHM_PATTERNS[name];
  if (!p) throw new Error('bad rhythm ' + name);
  return p.slice();
}

export function parseMeter(ts) {
  const m = /^(\d+)\/(\d+)$/.exec(ts);
  if (!m) throw new Error('bad meter ' + ts);
  const beats = parseInt(m[1], 10), unit = parseInt(m[2], 10);
  return { beats, unit, barBeats: beats * 4 / unit };
}

/**
 * 拍号规格表。
 *
 * 拍号混了三个**互相独立**的东西，必须拆开，否则设计一定错：
 *
 *  1. **小节总长**（barBeats，以四分音符计）——决定小节有多长。
 *     4/4 与 8/8 与 16/16 都是 4；2/4 与 4/8 与 8/16 都是 2。
 *  2. **拍的单位**（unit）——决定"一拍"多长，也决定 tempo 标的是谁。
 *     同一首曲子写 4/4 还是 8/8，BPM 的物理含义完全不同（见 beatSeconds）。
 *  3. **重音分组**（grouping）——决定律动骨架。这是拍号的灵魂。
 *     4/4 是 2+2；8/8 如果是 2+2+2+2 就该写成 4/4，
 *     写成 8/8 就是在声明**不对称分组**（3+3+2）。
 *
 * 换句话说：**同样的物理长度可以有完全不同的音乐含义**。
 * 4/4 / 8/8 / 16/16 长度一样，但重音骨架和"一拍多长"都不同。
 *
 * grouping 以**拍单位**计；`meterSpec()` 会把它换算成四分音符坐标（accents），
 * 这样能和现有的鼓组/和弦落点表直接对齐（那些表全是按四分音符写的）。
 */
export const METERS = {
  '4/4': { beats: 4, unit: 4, grouping: [2, 2], feel: 'simple-quadruple' },
  '2/4': { beats: 2, unit: 4, grouping: [1, 1], feel: 'simple-duple' },
  '3/4': { beats: 3, unit: 4, grouping: [1, 1, 1], feel: 'simple-triple' },
  '4/8': { beats: 4, unit: 8, grouping: [2, 2], feel: 'simple-quadruple-eighth' },
  '6/8': { beats: 6, unit: 8, grouping: [3, 3], feel: 'compound-duple' },
  '8/8': { beats: 8, unit: 8, grouping: [3, 3, 2], feel: 'asymmetric-tresillo' },
  '12/8': { beats: 12, unit: 8, grouping: [3, 3, 3, 3], feel: 'compound-quadruple' },
  '8/16': { beats: 8, unit: 16, grouping: [3, 3, 2], feel: 'asymmetric-16th' },
  '16/16': { beats: 16, unit: 16, grouping: [3, 3, 3, 3, 4], feel: 'asymmetric-16th-complex' },
};

/**
 * 拍号 → 生成层需要的参数。
 *
 * @param {string} ts 例如 '6/8'
 * @returns {{beats:number, unit:number, grouping:number[], feel:string,
 *            barBeats:number, beatQuarters:number, accents:number[]}}
 *   barBeats      小节总长（以四分音符为单位，可直接和现有落点表比较）
 *   beatQuarters  一拍等于几个四分音符（4/4 → 1，6/8 → 0.5，8/16 → 0.25）
 *   accents       强拍落点，已换算到四分音符坐标（0 起）
 */
export function meterSpec(ts) {
  const m = METERS[ts];
  if (!m) throw new Error(`unsupported meter ${ts}（支持：${Object.keys(METERS).join(' ')}）`);
  const barBeats = m.beats * 4 / m.unit;
  const beatQuarters = 4 / m.unit;
  const accents = [];
  let acc = 0;
  for (const g of m.grouping) {
    accents.push(+acc.toFixed(6));
    acc += g * beatQuarters;
  }
  return { ...m, barBeats, beatQuarters, accents, beatGroup: m.grouping[0] * beatQuarters, compound: m.feel.startsWith('compound') };
}

/**
 * 从拍号派生鼓组骨架（v1.23 / M07）。
 *
 * 返回的落点全部是**四分音符坐标**（0 = 小节第一拍），和 jrock 里手写的
 * `KICK` / `GTR` 表同单位，可以直接替换。
 *
 * 为什么不能只改小节长度：3/4 用 4/4 的落点表会得到"底鼓 0/2、军鼓 1/3"，
 * 但 3/4 根本没有第 4 拍——第 3 拍的军鼓会落在小节外，第 4 拍直接丢音。
 * 律动必须由 `grouping` 派生，否则"小节长度对了、内容还是 4/4"。
 *
 * 四种形状，对应四类拍号：
 *
 * | 形状 | 拍号 | 底鼓 | 军鼓 | 道理 |
 * |---|---|---|---|---|
 * | 每拍一组 | 2/4、3/4 | 第 1 拍 | 其余各拍 | 进行曲"咚-哒"、圆舞曲"嘭-恰-恰" |
 * | 偶数分组 | 4/4（2+2） | 每组起点 | 每组中点 | 标准的 1/3 拍反拍 |
 * | 复合拍 | 6/8、12/8 | 每组起点 | 隔组一次 | 大拍是附点四分，军鼓落第 2、4 个大拍 |
 * | 不对称 | 8/8（3+3+2）、16/16 | 每组起点 | 只落小节中点 | tresillo 的底鼓走 3+3+2，军鼓一下 |
 *
 * 8/8 的军鼓为什么只有一下：每个组中点都打军鼓会得到 1.5 / 3 / 4 三下连击，
 * 那是"三连音进行曲"，不是 tresillo。tresillo 的军鼓/拍手落在小节中点（2），
 * 正好是第二组的中腰——这才是 reggaeton / dembow 的形状。
 *
 * @param {string} ts 拍号，如 '4/4' / '3/4' / '8/8'
 * @returns {{meter:string, barBeats:number, beatQuarters:number, kick:number[], snare:number[], accents:number[]}}
 */
export function grooveFromMeter(ts) {
  const spec = meterSpec(ts);
  const G = spec.grouping.map((g) => g * spec.beatQuarters);
  const eq = (a, b) => Math.abs(a - b) < 1e-9;
  const r6 = (v) => +v.toFixed(6);
  const kick = [];
  const snare = [];
  let acc = 0;

  if (G.every((g) => eq(g, 1))) {
    // 每拍自成一组的单拍子：2/4（1+1）、3/4（1+1+1）
    kick.push(0);
    for (let i = 1; i < G.length; i++) snare.push(r6(acc + i * spec.beatQuarters));
  } else if (eq(spec.beatQuarters, 1)) {
    // 拍单位是四分、每组 >= 2 拍：4/4（2+2）、2/2（2+2）
    for (const g of G) {
      kick.push(r6(acc));
      snare.push(r6(acc + g / 2));
      acc += g;
    }
  } else if (G.every((g) => eq(g, G[0]))) {
    // 复合拍：6/8（3+3）、12/8（3+3+3+3）—— 军鼓隔组一次
    G.forEach((g, i) => {
      kick.push(r6(acc));
      if (i % 2 === 1) snare.push(r6(acc));
      acc += g;
    });
  } else {
    // 不对称分组：8/8（3+3+2）、16/16 —— 底鼓走 tresillo，军鼓只落中点
    for (const g of G) {
      kick.push(r6(acc));
      acc += g;
    }
    snare.push(r6(spec.barBeats / 2));
  }

  return {
    meter: ts,
    barBeats: spec.barBeats,
    beatQuarters: spec.beatQuarters,
    accents: spec.accents,
    kick,
    snare,
  };
}

/**
 * 十六分音符在什么速度区间内"能听清"。
 *
 * 16 分 = 一拍的 1/4，时间 = 15000/tempo 毫秒：
 *   168 BPM → 89ms（摇滚踩镲的常规密度，可用）
 *   120 BPM → 125ms（偏松但可用）
 *   190 BPM → 79ms（12.6 音/秒，开始糊成噪声）
 *    96 BPM → 156ms（16 分听着像 8 分半，慢歌里显得急）
 *
 * 所以只有 **120–190 BPM** 这个区间用 16 分：更慢改用 8 分（慢歌别催），
 * 更快也改用 8 分（再快就糊）。这不是感知阈值，是编曲惯例——
 * 但它在代码里必须写成一条明确规则，否则"同一套模板套所有速度"的问题会一直在。
 */
export function sixteenthsOk(tempo, unit = 4) {
  // 判据必须是**十六分音符的实际时长**，不是 tempo 数字。
  // v1.23 写的是 `tempo >= 120 && <= 190`，隐含假设"拍单位是四分音符"——
  // 8/8@336 的十六分是 89ms（和 4/4@168 一样），却被判成"太快、不许用 16 分"，
  // 于是 8/8 副歌的踩镲退回八分，密度掉 8 音/小节。
  // 16 分时长 = 15/tempo × (unit/4) 秒 = 15000/tempo × (unit/4) 毫秒。
  const ms = (15000 / tempo) * (unit / 4);
  return ms >= 79 && ms <= 125;
}

/**
 * 一拍多少秒。
 *
 * 关键：**bpm 指的是"拍单位"，不是四分音符**。
 * 4/4 标 120 → 四分音符 0.5s，小节 2s；
 * 8/8 标 120 → 八分音符 0.5s，小节 4s（听起来比 4/4 慢一倍）。
 * 想让 8/8 和 4/4@120 同速，得标 240。
 *
 * @param {number} bpm
 * @param {number} [unit=4] 拍单位的分母（4=四分，8=八分，16=十六分）
 */
export function beatSeconds(bpm, unit = 4) {
  return (60 / bpm) * (4 / unit);
}

export function barSeconds(ts, bpm) {
  return parseMeter(ts).barBeats * (60 / bpm);
}

export function gridPositions(beats, step = 0.5) {
  const out = [];
  for (let p = 0; p < beats; p += step) out.push(+p.toFixed(6));
  return out;
}

export function swingPositions(pattern, amount = 0.1) {
  return pattern.map(p => (Math.abs(p - Math.round(p)) < 1e-9 ? p : p + amount));
}

export function rng(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (arr, r) => arr[Math.floor(r * arr.length) % arr.length];
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
