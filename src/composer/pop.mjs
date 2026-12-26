/**
 * 流行编曲器 v4：角色分层，一层一件。
 *
 * v3 的问题（实测）：每小节平均 5 件、最多 8 件同时响；钢琴一人分饰两角
 * （既弹和声织体又弹主旋律，370 个音 / 7.9 音每小节）；piano×strings 音区相似 0.51、
 * 节奏同构 0.66、共存 66% —— 两件乐器抢同一个位置，听感就是"打架"。
 *
 * v4 按配器原则重排（频段不冲突 / 音色性质不冲突 / 一层一件）：
 *
 *   层      | 乐器                     | 音区      | 节奏角色
 *   --------|--------------------------|-----------|------------------
 *   低频    | ebass / bass             | 八度 2-3  | 整小节根音（长）
 *   和声    | piano                    | 八度 4-5  | 切分分解 / 柱式
 *   旋律    | epiano（主歌）/ lead（副歌）| 八度 5-6 | 乐句
 *   节奏    | drums                    | —         | 8 分底鼓军鼓
 *   铺底    | strings（仅副歌）        | 八度 6    | 全音符长音
 *   色彩    | glock（副歌末小节）      | 八度 7    | 单点
 *   节奏吉他| egtr（仅副歌）           | 八度 3-4  | 反拍 stab
 *
 * 三条硬约束：① 同一层永远只有一件在响；② 主旋律换乐器只换不叠（音色保留原则）；
 * ③ 每件乐器的主音区不与他人重叠超过一个八度。
 *
 * 和声换成万能和弦：主歌卡农进行（1-5-6-3-4-1-4-5）、副歌 4536251、过渡 1645。
 */
import { SCALES, UNIVERSAL, realizeProgression, spreadProgression, chordNotes, colorChord, voiceLeadChord, secondaryDominant, borrowedChord, meterSpec, grooveFromMeter, rng } from './theory.mjs';
import { MOTIFS, realizePhrase } from './melody.mjs';

const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'p1645', role: 'intro', dyn: 0.62 },
  { name: 'verse1', bars: 8, prog: 'canon', role: 'verse', dyn: 0.78 },
  { name: 'pre1', bars: 4, prog: 'p6415', role: 'pre', dyn: 0.88 },
  { name: 'chorus1', bars: 8, prog: 'p4536251', role: 'chorus', dyn: 1.0 },
  { name: 'inter', bars: 2, prog: 'p1645', role: 'inter', dyn: 0.70 },
  { name: 'verse2', bars: 8, prog: 'canon', role: 'verse2', dyn: 0.80 },
  { name: 'chorus2', bars: 8, prog: 'p4536251', role: 'chorus2', dyn: 1.0 },
  { name: 'outro', bars: 4, prog: 'p1645', role: 'outro', dyn: 0.58 },
];

export function composePop(opt = {}) {
  const keyMidi = opt.keyMidi != null ? opt.keyMidi : 57;
  const scaleName = opt.scale || 'minor';
  const scale = SCALES[scaleName];
  const tempo = opt.tempo || 96;
  const meter = opt.meter || '4/4';
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  const groove = grooveFromMeter(meter);
  const seed = opt.seed || 7;
  const r = rng(seed);
  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const notes = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (midi < 0 || midi > 127) return;
    notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  // ── 每小节一个和弦：万能和弦按段落铺开 ──
  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    const chords = realizeProgression(keyMidi, scale, UNIVERSAL[sec.prog], { majorDominant: true });
    const perBar = spreadProgression(chords, sec.bars);
    perBar.forEach((c, b) => {
      grid.push({ sec, b, barIdx: cursor + b, t0: (cursor + b) * bar, chord: c });
    });
    cursor += sec.bars;
  }

  // ── 和声色彩（M04）：与 jrock 同一套规则（theory.colorChord） ──
  // 之前只有 jrock 上了色，其余三首色彩覆盖率 0%，`analyze_harmony` 一直报
  // "和声偏学生作业"。规则是通用的：属接主升属七、IV 加九/大七、iii/vi 加小七。
  for (let i = 0; i < grid.length; i++) {
    const g = grid[i];
    // M03：预副歌倒数第 2 小节用 V7/V（重属）推向末小节半终止 V；尾奏第 3 小节用同主音借用
    if (g.sec.role === 'pre' && g.b === g.sec.bars - 2) {
      const sd = secondaryDominant(keyMidi, scale, 4, 0);
      g.chord = { deg: 1, q: sd.quality, root: sd.root, secDom: 'V7/V' };
    } else if (g.sec.role === 'outro' && g.b === g.sec.bars - 2) {
      g.chord = borrowedChord(keyMidi, scaleName === 'major' ? 'iv' : 'bII');
    }
    g.chord = colorChord(g.chord, {
      barInSec: g.b,
      role: g.sec.role || g.sec.name,
      nextDeg: grid[i + 1] ? grid[i + 1].chord.deg : null,
      isLast: g.b === g.sec.bars - 1,
      scale: scaleName,
    });
  }

  const totalBars = cursor;

  // ── 主旋律：主歌中音长笛、副歌长笛（只换不叠） ──
  let phraseNo = 0;
  for (const sec of SECTIONS) {
    if (!['verse', 'pre', 'chorus', 'chorus2', 'verse2'].includes(sec.role)) continue;
    const isChorus = sec.role === 'chorus' || sec.role === 'chorus2';
    const secGrid = grid.filter(g => g.sec === sec);
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const line = realizePhrase({
        motif: isChorus ? MOTIFS.lift : MOTIFS.lyric,
        scale, keyMidi,
        register: 12,
        bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
        startTime: slice[0].t0,
        chords: slice.map(g => ({ root: g.chord.root, q: g.chord.q })),
        velBase: isChorus ? 0.6 : 0.5,
        breath: isChorus ? 0.5 : 0.75,
        r, phraseIndex: phraseNo, isChorus,
      });
      // 主歌 FM 电钢（暖、贴人声的位置），副歌换合成主音把亮度推上去。
      // 原来用长笛：长笛是轻音乐/影视的标志性音色，放在欧美流行里会被
      // 曲风校验判为"混入别的曲风的身份证乐器"，听感也偏新世纪。
      const inst = isChorus ? 'lead' : 'epiano';
      const pan = isChorus ? 0.12 : -0.16;
      const gMel = isChorus ? 0.58 : 6.0;
      for (const n of line) add(inst, n.midi, n.start, n.dur, n.vel, pan, { art: 'long', gain: gMel });
      phraseNo++;
    }
  }

  // ── 伴奏：每层一件，节奏互相错开（加入声部进行与钢琴踏板） ──
  let prevPianoVoicing = null;
  let prevStringsVoicing = null;
  for (const g of grid) {
    const { sec, b, t0, chord: c } = g;
    const role = sec.role;
    const chorus = role === 'chorus' || role === 'chorus2';
    const verse = role === 'verse' || role === 'verse2';
    const intro = role === 'intro' || role === 'inter' || role === 'outro';
    prevPianoVoicing = voiceLeadChord(prevPianoVoicing, c.root, c.q, 55, 79);
    const chord = prevPianoVoicing;
    const root = c.root;

    // 和声层：钢琴。主歌切分分解（带延音踏板），副歌柱式长音
    const pedalEnd = t0 + bar - 0.03;
    if (intro) {
      const nIntro = Math.max(1, Math.floor(barBeats));
      for (let k = 0; k < nIntro; k++) add('piano', chord[[0, 2, 1, 2][k % chord.length]], t0 + (k + 0.5) * beat, beat * 1.1, 0.3, -0.1, { pedalEnd, gain: 1.45 });
    } else if (verse) {
      const pos = [0, 1.5, 2.5, 3.5].filter((p) => p < barBeats - 1e-9);
      for (let k = 0; k < pos.length; k++) add('piano', chord[[0, 2, 1, 2][k % chord.length]], t0 + pos[k] * beat, beat * 0.85, 0.36, -0.1, { pedalEnd, gain: 1.45 });
    } else {
      for (const m of chord) add('piano', m, t0, bar * 0.96, 0.42, -0.1, { gain: 1.45 });
      if (barBeats >= 3) for (const m of chord) add('piano', m, t0 + (barBeats / 2) * beat, bar * 0.45, 0.3, -0.1, { gain: 1.45 });
    }

    // 低频层：主歌弓弦拨奏（短、木质），副歌电贝斯（长、有 sub）
    if (verse) {
      add('bass', root - 24, t0, bar * 0.5, 0.62, 0, { art: 'long', sub: false, gain: 12.0 });
      if (barBeats >= 3) add('bass', root - 24, t0 + (barBeats / 2) * beat, bar * 0.45, 0.56, 0, { art: 'long', sub: false, gain: 12.0 });
    }
    if (role === 'pre' || chorus) {
      add('ebass', root - 24, t0, bar * 0.94, 0.7, 0, { art: 'long', gain: 1.4 });
      // 副歌末拍加一个上行经过音，把下一小节推起来（不每拍都动）
      if (chorus && barBeats >= 1.5) add('ebass', root - 24 + 7, t0 + (barBeats - 0.5) * beat, beat * 0.4, 0.5, 0, { art: 'short', gain: 1.4 });
    }

    // 节奏层：鼓。主歌轻，副歌全
    const kicks = meter === '4/4' ? [0, 2] : groove.kick;
    const snares = meter === '4/4' ? [1, 3] : groove.snare;
    if (verse) {
      for (const bt of kicks) if (bt < barBeats - 1e-9) add('drums', 36, t0 + bt * beat, 0.12, bt === 0 ? 0.55 : 0.48, 0, { piece: 'kick' });
      for (let k = 0; k + 0.5 < barBeats - 1e-9; k++) add('drums', 42, t0 + (k + 0.5) * beat, 0.05, 0.16, 0.26, { piece: 'hat' });
    }
    if (role === 'pre' || chorus) {
      for (const bt of kicks) if (bt < barBeats - 1e-9) add('drums', 36, t0 + bt * beat, 0.12, bt === 0 ? 0.82 : 0.76, 0, { piece: 'kick' });
      for (const bt of snares) if (bt < barBeats - 1e-9) add('drums', 38, t0 + bt * beat, 0.1, bt >= barBeats / 2 ? 0.7 : 0.66, 0.04, { piece: 'snare' });
      for (let k = 0; k * 0.5 < barBeats - 1e-9; k++) add('drums', 42, t0 + k * beat * 0.5, 0.05, k % 2 ? 0.14 : 0.2, 0.26, { piece: 'hat' });
      if (chorus && b === 0) add('drums', 49, t0, 0.45, 0.44, -0.3, { piece: 'crash' });
    }

    // 铺底层：弦乐只在副歌，高八度长音（避开钢琴中频）。
    // 第一遍副歌后半段才进，第二遍全程铺满 —— 这是"渐进式进入"，不是一上来就叠满。
    const stringsIn = chorus && (role === 'chorus2' || b >= 4);
    if (stringsIn) {
      prevStringsVoicing = voiceLeadChord(prevStringsVoicing, c.root + 24, c.q, 72, 96);
      for (const m of prevStringsVoicing) add('strings', m, t0, bar * 0.98, 0.26, 0.3, { art: 'long', gain: 5.5 });
    } else {
      prevStringsVoicing = null;
    }

    // 节奏吉他：只在副歌，反拍 stab（与钢琴切分错开）
    if (chorus) {
      for (let bt = 0.5; bt < barBeats - 1e-9; bt += 1) {
        add('egtr', root - 12, t0 + bt * beat, beat * 0.32, 0.34, -0.42, { art: 'short', gain: 3.2 });
      }
    }

    // 色彩层：钟琴只在副歌第 4/8 小节点一下，极稀疏
    if (chorus && b % 4 === 3 && barBeats >= 1.5) add('glock', chord[2] + 36, t0 + (barBeats - 1) * beat, beat * 0.8, 0.12, 0.4);

    // 过门：段落最后一小节的三连音通鼓
    if (b === sec.bars - 1 && (role === 'pre' || chorus) && barBeats >= 1.5) {
      for (let k = 0; k < 3; k++) add('drums', 47, t0 + (barBeats - 1 + k * 0.33) * beat, 0.08, 0.4 + k * 0.08, 0.3, { piece: 'tomHigh' });
    }
  }

  // 段落力度：整段统一缩放，主歌到副歌才有真正的"推上去"
  // （之前 SECTIONS 没有 dyn，全曲只有一个 velBase 0.6/0.5 的差别，力度是平的）
  let acc = 0;
  const spans = SECTIONS.map((s) => {
    const t0 = acc * bar;
    acc += s.bars;
    return { t0, t1: acc * bar, dyn: s.dyn };
  });
  for (const n of notes) {
    const sp = spans.find((x) => n.start >= x.t0 - 1e-6 && n.start < x.t1 - 1e-6);
    n.vel = Math.min(1, Math.max(0.03, n.vel * (sp ? sp.dyn : 0.78)));
  }

  return {
    name: 'pop', mix: 'pop', tempo, keyMidi, scale: scaleName,
    pieceGainOverrides: { kick: 0.55, snare: 1.9, hat: 3.5, tomHigh: 1.8 },
    meter, barBeats, barSec: bar,
    // 和声网格落盘（analyze_harmony 读它）。pop 还没有和声色彩，这里如实记录，
    // 工具会报"色彩覆盖率 0%"——那正是它该报的。
    harmony: grid.map((g) => ({
      bar: g.barIdx, role: g.sec.role || g.sec.name,
      deg: g.chord.deg, root: g.chord.root, q: g.chord.q, inv: g.chord.inv || 0,
      ...(g.chord.secDom ? { secDom: g.chord.secDom } : {}),
      ...(g.chord.borrowed ? { borrowed: g.chord.borrowed } : {}),
    })),
    bars: totalBars, duration: totalBars * bar + 2.5,
    // 句尾延长 6%：流行曲的乐句需要"收"，否则每个乐句都被切平
    phrasing: { rubato: 0.06 },
    sections: SECTIONS.map((s, i) => ({
      name: s.name, bars: s.bars, dyn: s.dyn,
      t0: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0) * bar,
      startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0),
    })),
    notes,
  };
}
