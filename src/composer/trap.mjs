/**
 * 现代国风 / Trap 编曲器 v2：角色分层 + 万能和弦。
 *
 * v1 的问题（实测冲突总分 96.3，最差一对 23.9）：
 *  - 古筝 × 管风琴：音区相似 0.48、节奏同构 0.70、共存 72% —— 两件都在铺持续和弦，
 *    等于两个人抢同一架钢琴；
 *  - 电贝斯 × 808：音区相似度 1.00，同一条低音两个音源在弹 —— 纯粹浪费，还互相抵消；
 *  - 古筝 467 个音（7.7 音/小节），既做织体又做主旋律，一件乐器占两个角色。
 *
 * v2 的分层（每层一件，音区不重叠）：
 *
 *   层    | 乐器                        | 音区     | 出现段落
 *   ------|-----------------------------|----------|------------------
 *   低频  | eight08（hook）/ ebass      | 八度 2   | 二选一，绝不同时
 *   铺底  | organ                       | 八度 3-4 | intro/break/bridge/hook/outro
 *   节奏音| suona（stab）               | 八度 4-5 | verse/hook
 *   旋律  | xiao（主歌）/ guzheng（副歌）| 八度 4-6 | 只换不叠
 *   色彩  | erhu / glock                | 八度 6-8 | 副歌稀疏点缀
 *   节奏  | trapkit                     | —        | 贯穿
 *
 * 和声：主歌卡农进行、副歌 4536251、过渡 1645（与流行曲共用同一套万能和弦）。
 */
import { SCALES, CHORDS, UNIVERSAL, realizeProgression, spreadProgression, chordNotes, chordBass, colorChord, pianyinOf, meterSpec, grooveFromMeter, rng, clamp } from './theory.mjs';
import { MOTIFS, realizePhrase } from './melody.mjs';

const TEMPO = 88;
const KEY = 50;                     // D3
/**
 * 和声用自然小调、旋律用五声羽调式——这是国风流行最标准的做法：
 * 五声为骨（旋律不出现偏音），偏音为饰（只由和声提供色彩）。
 *
 * 之前全曲都用自然小调，旋律里 B♭、E 与五声音阶平起平坐，五声骨架就没了，
 * 听感立刻变成"西方小调套民乐音色"。
 */
const HARMONY = SCALES.minor;
const MELODY = SCALES.pentatonicYu;   // D–F–G–A–C

/** D 羽调式的偏音音级（Bb/B/Eb/E）。和声里遇到它们就把三音省掉，改成空五度。 */
const PIAN_PC = new Set(pianyinOf('pentatonicYu').map((d) => ((KEY % 12) + d) % 12));

/**
 * 国风式和弦排列：三音如果是偏音，直接省掉，只留根音 + 五音。
 *
 * 五声里本来就没有三全音，"和弦性质模糊"是国风的常态。古筝/笙的传统奏法
 * 也偏爱八度与空五度。省掉三音后，和声不再提供 Bb/E 这些偏音，
 * 整首曲子的音高材料就干净地落在五声之内。
 */
function voiceChord(root, q) {
  const pc = (m) => (((m % 12) + 12) % 12);
  const all = chordNotes(root, q);                      // [根, 三音, 五音]
  const kept = all.filter((m) => !PIAN_PC.has(pc(m)));
  const base = kept.length ? kept : all;
  if (base.length >= 3) return base;
  // 上声部只剩两个音时补一个八度撑住织体。低音声部（ebass/808）会弹根音，
  // 所以上声部省掉根音不会丢和声功能——这是"无根音排列"的常规做法。
  return [...base, base[0] + 12];
}

const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'p1645', role: 'intro', dyn: 0.62 },
  { name: 'verse1', bars: 8, prog: 'canon', role: 'verse', dyn: 0.78 },
  { name: 'pre1', bars: 4, prog: 'p6415', role: 'pre', dyn: 0.86 },
  { name: 'hook1', bars: 8, prog: 'p4536251', role: 'hook', dyn: 1.0 },
  { name: 'break', bars: 4, prog: 'p1645', role: 'break', dyn: 0.6 },
  { name: 'verse2', bars: 8, prog: 'canon', role: 'verse2', dyn: 0.8 },
  { name: 'hook2', bars: 8, prog: 'p4536251', role: 'hook2', dyn: 1.0 },
  { name: 'bridge', bars: 4, prog: 'p6415', role: 'bridge', dyn: 0.72 },
  { name: 'hook3', bars: 8, prog: 'p4536251', role: 'hook3', dyn: 1.0 },
  { name: 'outro', bars: 4, prog: 'p1645', role: 'outro', dyn: 0.55 },
];

export function composeTrap(opt = {}) {
  const tempo = opt.tempo || TEMPO;
  const meter = opt.meter || '4/4';
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  const groove = grooveFromMeter(meter);
  const seed = opt.seed || 3;
  const r = rng(seed);
  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const notes = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (!Number.isFinite(midi) || midi < 0 || midi > 127) return;
    notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    const chords = realizeProgression(KEY, HARMONY, UNIVERSAL[sec.prog], { majorDominant: false });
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
    g.chord = colorChord(g.chord, {
      barInSec: g.b,
      role: g.sec.role || g.sec.name,
      nextDeg: grid[i + 1] ? grid[i + 1].chord.deg : null,
      isLast: g.b === g.sec.bars - 1,
      scale: 'pentatonicYu',
    });
  }

  // ── 主旋律：主歌箫（八度 4-5）、副歌古筝（八度 5-6），只换不叠 ──
  let phraseNo = 0;
  for (const sec of SECTIONS) {
    if (!['verse', 'pre', 'hook', 'verse2', 'hook2', 'bridge', 'hook3'].includes(sec.role)) continue;
    const isHook = sec.role.startsWith('hook');
    const secGrid = grid.filter(g => g.sec === sec);
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const line = realizePhrase({
        motif: isHook ? MOTIFS.lift : MOTIFS.lyric,
        scale: MELODY, keyMidi: KEY,
        register: isHook ? 24 : 12,
        bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
        startTime: slice[0].t0,
        chords: slice.map(g => ({ root: g.chord.root, q: g.chord.q })),
        velBase: isHook ? 0.58 : 0.46,
        breath: isHook ? 0.5 : 0.75,
        r, phraseIndex: phraseNo, isChorus: isHook,
      });
      const inst = isHook ? 'guzheng' : 'xiao';
      for (const n of line) add(inst, n.midi, n.start, n.dur, n.vel, isHook ? -0.55 : -0.3, { art: 'long', role: 'melody', gain: isHook ? 1.4 : 1.8 });
      phraseNo++;
    }
  }

  // ── 伴奏：每层一件 ──
  for (const g of grid) {
    const { sec, b, t0, chord: c } = g;
    const role = sec.role;
    const hook = role.startsWith('hook');
    const verse = role === 'verse' || role === 'verse2';
    const chord = voiceChord(c.root, c.q);
    const bass = chordBass(c.root, c.q) - 24;      // 八度 2

    // 和声层：古筝只在主歌/过渡做分解织体；副歌古筝去弹旋律，和声交给管风琴
    if (verse || role === 'intro' || role === 'outro' || role === 'break') {
      const pos = [0, 1, 2, 1, 0, 2, 1, 2];
      const maxSteps = Math.max(1, Math.round(barBeats * 2));
      const n = Math.min(maxSteps, (role === 'break' || role === 'intro' || role === 'outro') ? 4 : 8);
      const v = role === 'intro' || role === 'outro' ? 0.26 : 0.32;
      for (let k = 0; k < n; k++) add('guzheng', chord[pos[k] % chord.length], t0 + k * beat * 0.5, beat * 0.8, v, -1.0, { gain: 1.4 });
    }

    // 铺底层：管风琴，低八度长音
    if (role === 'intro' || role === 'break' || role === 'bridge' || hook || role === 'outro') {
      for (const m of chord) add('organ', m - 12, t0, bar * 0.98, hook ? 0.26 : 0.22, 1.0, { art: 'long', gain: 3.5 });
    }

    // 节奏音：唢呐 stab
    if (verse) {
      for (const bt of [1.5, 3.5]) if (bt < barBeats - 1e-9) add('suona', chord[1], t0 + bt * beat, beat * 0.4, 0.24, 1.0, { art: 'short', gain: 1.0 });
    }
    if (hook) {
      for (const bt of [0, 1.5, 2.5, 3.5]) if (bt < barBeats - 1e-9) add('suona', chord[0] + 12, t0 + bt * beat, beat * 0.35, 0.34, 1.0, { art: 'short', gain: 1.0 });
    }

    // 低频层：主歌电贝斯、副歌 808 —— 二选一，绝不同时
    if (verse || role === 'pre') {
      add('ebass', bass, t0, bar * 0.9, 0.68, 0, { art: 'long', gain: 2.2 });
      if (b % 2 === 1 && barBeats >= 1.5) add('ebass', bass + 7, t0 + (barBeats - 0.5) * beat, beat * 0.4, 0.46, 0, { art: 'short', gain: 2.2 });
    }
    if (hook || role === 'bridge') {
      add('eight08', bass, t0, bar * 0.85, 0.5, 0, { art: 'long', gain: 0.42 });
    }

    // 节奏层：鼓
    const kicks = meter === '4/4' ? [0, 2] : groove.kick;
    const snares = meter === '4/4' ? [1, 3] : groove.snare;
    if (verse) {
      for (const bt of kicks) if (bt < barBeats - 1e-9) add('trapkit', 36, t0 + bt * beat, 0.12, bt === 0 ? 0.54 : 0.48, 0, { piece: 'kick' });
      for (let k = 0; k + 0.5 < barBeats - 1e-9; k++) add('trapkit', 42, t0 + (k + 0.5) * beat, 0.05, 0.22, 0.24, { piece: 'hat' });
    }
    if (role === 'pre' || hook) {
      for (const bt of kicks) if (bt < barBeats - 1e-9) add('trapkit', 36, t0 + bt * beat, 0.12, bt === 0 ? 0.8 : 0.76, 0, { piece: 'kick' });
      for (const bt of snares) if (bt < barBeats - 1e-9) add('trapkit', 38, t0 + bt * beat, 0.1, bt >= barBeats / 2 ? 0.68 : 0.66, 0.04, { piece: 'snare' });
      for (let k = 0; k * 0.5 < barBeats - 1e-9; k++) add('trapkit', 42, t0 + k * beat * 0.5, 0.05, k % 2 ? 0.24 : 0.34, 0.24, { piece: 'hat' });
      if (b % 2 === 1 && barBeats >= 1.5) add('trapkit', 46, t0 + (barBeats - 0.5) * beat, 0.12, 0.28, 0.28, { piece: 'openhat' });
      if (hook && b === 0) add('trapkit', 49, t0, 0.45, 0.4, -0.34, { piece: 'crash' });
    }
    if (role === 'bridge') {
      add('trapkit', 36, t0, 0.2, 0.56, 0, { piece: 'kick' });
      if (barBeats >= 2.5) add('trapkit', 38, t0 + (barBeats / 2) * beat, 0.2, 0.5, 0.04, { piece: 'snare' });
      if (b === 0) add('impact', 48, t0, bar * 0.9, 0.38, 0.2, { art: 'hit' });
    }
    if (role === 'break' && b >= 2) {
      const nTom = Math.min(4, Math.max(1, Math.floor(barBeats)));
      for (let k = 0; k < nTom; k++) add('trapkit', 47, t0 + k * beat, 0.08, 0.26 + k * 0.06, 0.26, { piece: 'tomLow' });
    }

    // 色彩层：极稀疏。二胡只在最后一遍副歌，钟琴只点小节末
    if (role === 'hook3' && b % 4 === 2) add('erhu', chord[2] + 24, t0 + (barBeats / 2) * beat, beat * 1.5, 0.18, 0.95, { art: 'long', gain: 4.5 });
    if (hook && b % 2 === 1 && barBeats >= 1.5) add('glock', chord[2] + 36, t0 + (barBeats - 1) * beat, beat * 0.7, 0.1, 1.0);

    // 竖琴/电钢：只在 break 与 outro 换色彩
    if (role === 'break' || role === 'outro') {
      const nHarp = Math.min(4, Math.max(1, Math.floor(barBeats)));
      for (let k = 0; k < nHarp; k++) add('harp', chord[[1, 2, 1, 0][k]] + 12, t0 + k * beat, beat * 0.8, 0.16, 1.0, { gain: 4.5 });
    }
    if (role === 'break' && b % 2 === 1) add('cp80', chord[2] + 24, t0, beat * 1.1, 0.16, 0.65, { art: 'hit', gain: 4.0 });

    // 过门（trapkit 无 tomHigh，改用 tomLow 避免 −180dB 静音）
    if (b === sec.bars - 1 && (role === 'pre' || hook) && barBeats >= 1.5) {
      for (let k = 0; k < 3; k++) add('trapkit', 47, t0 + (barBeats - 1 + k * 0.33) * beat, 0.08, 0.36 + k * 0.08, 0.26, { piece: 'tomLow' });
    }
  }

  // 段落力度
  for (const n of notes) {
    const barIdx = Math.floor(n.start / bar + 1e-6);
    const g = grid[barIdx];
    n.vel = clamp(n.vel * (g ? g.sec.dyn : 0.75), 0.03, 1);
  }

  return {
    name: 'trap', mix: 'wide', tempo, keyMidi: KEY, scale: 'pentatonicYu',
    pieceGainOverrides: { kick: 0.90, snare: 2.2, hat: 4.5, openhat: 4.0, crash: 2.2 },
    meter, barBeats, barSec: bar,
    harmony: grid.map((g) => ({ bar: g.barIdx, role: g.sec.role || g.sec.name, deg: g.chord.deg, q: g.chord.q })),
    bars: cursor, duration: cursor * bar + 3,
    sections: SECTIONS.map((s, i) => ({ name: s.name, bars: s.bars, startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0) })),
    notes,
  };
}
