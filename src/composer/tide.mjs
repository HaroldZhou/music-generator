/**
 * 《潮汐》— 6/8 抒情，D 小调，v1.32
 *
 * 针对《烬灯》的六个诊断逐条修（见 docs/backlog §38）：
 *   1. 旋律级进只占 19%、小跳 68% → 旋律"唱不出来"，像器乐音型。本曲目标级进 ≥55%。
 *   2. 每句 4 小节只有 10–12 个音 → 太空。本曲每句 20–26 音。
 *   3. 副歌冲到 A6 / C#7 → 不是人声音域。本曲上限 D6，且只出现在最后一遍。
 *   4. 和声 i-VI-III-VII 循环 56 小节、和声节奏恒定 → 副歌改用安达卢西亚下行
 *      i-VII-VI-V，并在最后 2 小节切成 2 和弦/小节。
 *   5. 配器只有 6 层且弦乐 −32dB（等于没写）→ 本曲 7 层，按频段分工。
 *   6. 底鼓 −10.6dB 比旋律响 8dB → 本曲给每个底鼓音加 note.gain 0.55。
 */
import { SCALES, realizeProgression, spreadProgression, chordNotes, colorChord, voiceLeadChord, triadOf, meterSpec, grooveFromMeter, rng, clamp } from './theory.mjs';
import { realizePhrase } from './melody.mjs';
import { FILLS, pickFill } from './fills.mjs';

const KEY = 50;                  // D3
const SCALE = SCALES.minor;      // D E F G A Bb C
const TEMPO = 168;               // 6/8 的拍 = 八分音符 → 小节 2.14s

const SECTIONS = [
  { name: 'intro', bars: 4, role: 'intro', prog: 'verse', dyn: 0.46 },
  { name: 'verse1', bars: 8, role: 'verse', prog: 'verse', dyn: 0.66 },
  { name: 'pre1', bars: 4, role: 'pre', prog: 'pre', dyn: 0.84 },
  { name: 'chorus1', bars: 8, role: 'chorus', prog: 'chorus', dyn: 1.0 },
  { name: 'verse2', bars: 8, role: 'verse2', prog: 'verse', dyn: 0.7 },
  { name: 'pre2', bars: 4, role: 'pre2', prog: 'pre', dyn: 0.86 },
  { name: 'chorus2', bars: 8, role: 'chorus2', prog: 'chorus', dyn: 1.0 },
  { name: 'bridge', bars: 4, role: 'bridge', prog: 'bridge', dyn: 0.54 },
  { name: 'chorus3', bars: 8, role: 'chorus3', prog: 'chorus', dyn: 1.0, mod: 2 },
  { name: 'outro', bars: 4, role: 'outro', prog: 'verse', dyn: 0.42 },
];

/**
 * 走向。D 小调级数：0=D 1=E 2=F 3=G 4=A 5=Bb 6=C
 *  - verse : i - VI - iv - v     （Dm - Bb - Gm - Am）持续下沉，适合叙事
 *  - pre   : VI - VII - i - v    （Bb - C - Dm - Am）往上推，停在 V
 *  - chorus: i - VII - VI - V     （Dm - C - Bb - A）安达卢西亚下行，最"抓耳"的一条
 *  - bridge: iv - VI - VII - V   （Gm - Bb - C - A）
 */
const PROG = {
  verse: [0, 5, 3, 4],
  pre: [5, 6, 0, 4],
  chorus: [0, 6, 5, 4],
  bridge: [3, 5, 6, 4],
};

const DYNAMICS = {
  intro: -10.0, verse1: -4.5, pre1: -2.0, chorus1: 0, verse2: -3.5,
  pre2: -1.8, chorus2: 0, bridge: -6.0, chorus3: 0.5, outro: -11.0,
};

/**
 * 旋律动机（6 拍 = 1 小节 6/8）。
 *
 * 设计原则（针对"唱不出来"）：
 *  - **以级进为主**：相邻音大多 ±1/±2 级，跳进只用在句尾的"落点"
 *  - **重复音做 hook**：副歌 A 的 A5 连续三次，这是最容易记住的形态
 *  - **每句 20+ 音**：4 小节 24 拍，用八分与附点填满，不留大片空白
 *  - **音域 ≤ 12 半音**：人声舒适区
 */
const MOTIFS = {
  verse: [
    // A：D5 起，级进下行到 A4，末尾小跳回 D5（提问）
    [{ d: 0, b: 1 }, { d: 1, b: 0.5 }, { d: 2, b: 0.5 }, { d: 1, b: 0.5 }, { d: 0, b: 1 },
      { d: 2, b: 0.5 }, { d: 5, b: 1 }, { d: 4, b: 0.5 }, { d: 3, b: 0.5 }],
    // B：从 A4 起，级进上行再回落（回答）
    [{ d: 4, b: 0.5 }, { d: 3, b: 0.5 }, { d: 2, b: 1 }, { d: 5, b: 0.5 }, { d: 4, b: 0.5 },
      { d: 2, b: 1 }, { d: 1, b: 0.5 }, { d: 0, b: 1.5 }],
  ],
  chorus: [
    // A：A5 连续三下（hook）+ 级进上行到 D6，再落回 A5
    [{ d: 4, b: 0.5 }, { d: 4, b: 0.5 }, { d: 4, b: 1 }, { d: 3, b: 0.5 }, { d: 4, b: 0.5 },
      { d: 7, b: 1.5 }, { d: 6, b: 0.5 }, { d: 5, b: 1 }],
    // B：从 D6 级进下行到 A4（落）
    [{ d: 7, b: 0.5 }, { d: 6, b: 0.5 }, { d: 5, b: 1 }, { d: 2, b: 1 }, { d: 3, b: 0.5 },
      { d: 2, b: 0.5 }, { d: 1, b: 0.5 }, { d: 0, b: 1.5 }],
  ],
};

const PLANS = {
  verse: [['identity', 'up2'], ['identity', 'retro'], ['down2', 'identity'], ['identity', 'seqUp']],
  chorus: [['identity', 'up2'], ['identity', 'up2'], ['down2', 'identity'], ['identity', 'retro']],
};


/**
 * 大跳反向填平（masterclass §1.2）。
 *
 * 规则：任何 ≥6 半音的跳进，后一个音必须**反方向、≤2 半音**。
 * 为什么需要后处理：动机本身写的是"跳进 + 反向级进"，但 `up2/down2/retro/invert`
 * 这些变形会把结构打乱——实测《潮汐》只有 14% 的大跳被接住。
 * 这里在生成之后逐音修：把跳进后的那个音挪到反方向的最近音阶音上。
 */
function fillLeaps(notes, scale, keyMidi) {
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
    const next = notes[i + 1].midi - notes[i].midi;
    if (Math.sign(next) === -Math.sign(leap) && Math.abs(next) <= 2) continue;
    // 跳进向上 → 下一个音往下级进；反之向上
    notes[i + 1].midi = snapTo(notes[i].midi, -Math.sign(leap));
  }
  return notes;
}

const isChorusRole = (role) => role.startsWith('chorus');

export function composeTide(opt = {}) {
  const tempo = opt.tempo || TEMPO;
  const meter = opt.meter || '6/8';
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const groove = grooveFromMeter(meter);
  const r = rng(opt.seed || 11);

  const notes = [];
  const fillLog = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (!Number.isFinite(midi) || midi < 0 || midi > 127) return;
    notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  /* ── 和声网格 ── */
  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    const key = KEY + (sec.mod || 0);
    const chords = realizeProgression(key, SCALE, PROG[sec.prog]);
    const perBar = spreadProgression(chords, sec.bars);
    perBar.forEach((c, b) => grid.push({ sec, b, key, t0: (cursor + b) * bar, chord: c }));
    cursor += sec.bars;
  }
  const barsTotal = cursor;

  const chordOf = (key, deg) => realizeProgression(key, SCALE, [deg])[0];

  /* ── 终止式 + 副歌末尾和声加密（2 和弦/小节） ── */
  for (const sec of SECTIONS) {
    const list = grid.filter((g) => g.sec === sec);
    if (list.length < 3) continue;
    const last = list[list.length - 1];
    const key = last.key;
    if (isChorusRole(sec.role)) {
      // 最后 2 小节：V7 前半 / i 后半 → 正格终止落地
      const vBar = list[list.length - 2];
      vBar.chord = chordOf(key, 4);
      vBar.segs = [{ at: 0, chord: chordOf(key, 4) }, { at: 3, chord: chordOf(key, 0) }];
      last.chord = chordOf(key, 0);
    } else if (sec.role === 'pre' || sec.role === 'pre2' || sec.role === 'bridge') {
      last.chord = chordOf(key, 4);   // 半终止
    }
  }

  /* ── 旋律 + 副歌对位 ── */
  let versePhrase = 0;
  let chorusPhrase = 0;
  for (const sec of SECTIONS) {
    if (!['verse', 'pre', 'chorus', 'verse2', 'pre2', 'chorus2', 'bridge', 'chorus3'].includes(sec.role)) continue;
    const big = isChorusRole(sec.role);
    const secGrid = grid.filter((g) => g.sec === sec);
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const idx = big ? chorusPhrase : versePhrase;
      const bank = big ? MOTIFS.chorus : MOTIFS.verse;
      const line = realizePhrase({
        motif: bank[idx % bank.length],
        plan: PLANS[big ? 'chorus' : 'verse'][idx % 4],
        scale: SCALE, keyMidi: slice[0].key,
        register: big ? 24 : 12,
        bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
        startTime: slice[0].t0,
        chords: slice.map((g) => ({ root: g.chord.root, q: g.chord.q })),
        velBase: big ? 0.58 : 0.46,
        breath: big ? 0.3 : 0.5,
        snap: 2,
        hiOffset: big ? (sec.role === 'chorus3' ? 13 : 12) : 11,
        r, phraseIndex: idx, isChorus: big,
      });
      fillLeaps(line, SCALE, slice[0].key);
      for (const n of line) add('piano', n.midi, n.start, n.dur, n.vel, -0.06, { role: 'melody', hp: 170, gain: 2.3 });

      // 副歌对位：动机倒影、低八度、只在前两遍副歌
      if (big && sec.role !== 'chorus3') {
        const base = bank[idx % bank.length];
        const cm = realizePhrase({
          motif: base.map((x) => ({ d: 2 * base[0].d - x.d, b: x.b })),
          plan: ['identity', 'retro'],
          scale: SCALE, keyMidi: slice[0].key,
          register: 12, bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
          startTime: slice[0].t0,
          chords: slice.map((g) => ({ root: g.chord.root, q: g.chord.q })),
          velBase: 0.26, breath: 0.5, snap: 2, hiOffset: 10,
          r, phraseIndex: idx, isChorus: true,
        });
        for (const n of cm) {
          const clash = line.find((m) => Math.abs(m.start - n.start) < 0.05
            && Math.abs(((m.midi - n.midi) % 12 + 12) % 12) < 3);
          add('glock', clash ? n.midi + 5 : n.midi, n.start, n.dur * 0.9, n.vel, 0.4, { role: 'counter', hp: 320, gain: 1.5 });
        }
      }
      if (big) chorusPhrase++; else versePhrase++;
    }
  }

  /* ── 伴奏：五层按频段分工 ── */
  const scalePcs = new Set(SCALE.map((d) => ((KEY + d) % 12 + 12) % 12));
  const approachBelow = (m) => {
    for (let k = 1; k <= 3; k++) if (scalePcs.has((((m - k) % 12) + 12) % 12)) return m - k;
    return m - 1;
  };

  let prevStrVoicing = null;
  let prevPadVoicing = null;
  for (let i = 0; i < grid.length; i++) {
    const { sec, b, t0 } = grid[i];
    const role = sec.role;
    const hook = isChorusRole(role);
    const nextChord = grid[i + 1] ? grid[i + 1].chord : grid[i].chord;
    const rawSegs = grid[i].segs || [{ at: 0, chord: grid[i].chord }];
    const segs = rawSegs.map((sg, si) => ({
      at: sg.at,
      chord: colorChord(sg.chord, {
        barInSec: b, role, scale: 'minor',
        nextDeg: si + 1 < rawSegs.length ? rawSegs[si + 1].chord.deg
          : grid[i + 1] ? grid[i + 1].chord.deg : null,
        isLast: b === sec.bars - 1,
      }),
    }));
    const c = segs[segs.length - 1].chord;
    const chordAtBeat = (bt) => {
      let cur = segs[0].chord;
      for (const sg of segs) if (bt >= sg.at - 1e-9) cur = sg.chord;
      return cur;
    };

    // 分层进场：intro 只有钢琴；verse 加贝斯与轻鼓；pre 加弦乐；副歌全进；bridge 撤鼓
    const pianoIn = true;
    const bassIn = !(role === 'intro' && b < 2);
    const drumsIn = !(role === 'intro' && b < 2) && role !== 'bridge';
    const stringsIn = hook || role === 'pre' || role === 'pre2' || role === 'bridge' || role === 'outro';

    /* L1 贝斯：跟底鼓起音，八分线 */
    if (bassIn) {
      const appr = approachBelow(nextChord.root - 12);
      const steps = [];
      for (let p = 0; p < barBeats - 1e-9; p += 0.5) steps.push(+p.toFixed(6));
      for (let k = 0; k < steps.length; k++) {
        const last = k === steps.length - 1;
        const cc = chordAtBeat(steps[k]);
        const tones = chordNotes(cc.root, cc.q, 0, cc.inv || 0).map((m) => m - 12);
        const pool = [tones[0], tones[0], tones[2] ?? tones[0] + 7, tones[0] + 12,
          tones[1] ?? tones[0] + 4, tones[2] ?? tones[0] + 7];
        const acc = k === 0 ? 1.0 : k === 3 ? 0.9 : last ? 0.82 : 0.86;
        add('ebass', last ? appr : pool[k % pool.length], t0 + steps[k] * beat, beat * 0.46,
          (hook ? 0.72 : 0.62) * acc, 0, { art: 'long', gain: 1.20, cab: 1400 });
      }
    }

    /* L2 钢琴左手：大拍上的八度（每小节 2 下，给和声根与五度） */
    if (pianoIn && (role !== 'intro' || b >= 1)) {
      for (const sg of segs) {
        const cc = sg.chord;
        const root = cc.root - 12;
        add('piano', root, t0 + sg.at * beat, beat * 1.3, 0.30, -0.12, { hp: 90, gain: 0.62 });
        add('piano', root + 7, t0 + sg.at * beat, beat * 1.3, 0.22, -0.12, { hp: 90, gain: 0.38 });
      }
    }

    /* L3 钢琴右手：6/8 的分解（每小节 6 个八分，带延音踏板到换和弦前） */
    if (pianoIn && (role !== 'intro' || b >= 2)) {
      for (const sg of segs) {
        const endAt = segs.indexOf(sg) + 1 < segs.length ? segs[segs.indexOf(sg) + 1].at : barBeats;
        const pedalEnd = t0 + endAt * beat - 0.03;
        const cc = sg.chord;
        const tones = chordNotes(cc.root + 12, cc.q);
        const pat = [tones[0], tones[2] ?? tones[0] + 7, tones[1] ?? tones[0] + 4,
          tones[0] + 12, tones[2] ?? tones[0] + 7, tones[1] ?? tones[0] + 4];
        const n = Math.round((endAt - sg.at) * 2);
        for (let k = 0; k < n; k++) {
          const m = pat[k % pat.length];
          add('piano', m, t0 + (sg.at + k * 0.5) * beat, beat * 0.4,
            (hook ? 0.32 : 0.26) * (k === 0 ? 1.12 : 0.9), 0.16, { hp: 150, gain: 1.35, pedalEnd });
        }
      }
    }

    /* L4 弦乐：长音铺和声（声部进行就近转位），副歌抬高八度 */
    if (stringsIn) {
      for (const sg of segs) {
        const endAt = segs.indexOf(sg) + 1 < segs.length ? segs[segs.indexOf(sg) + 1].at : barBeats;
        const durSec = ((endAt - sg.at) / barBeats) * bar * 0.96;
        prevStrVoicing = voiceLeadChord(prevStrVoicing, sg.chord.root, triadOf(sg.chord.q), 50, 74);
        for (const m of prevStrVoicing) {
          add('strings', m, t0 + sg.at * beat, durSec, hook ? 0.42 : 0.3, 0.2, { art: 'long', hp: 300, gain: 7.5 });
          if (hook) add('strings', m + 12, t0 + sg.at * beat, durSec, 0.3, 0.28, { art: 'long', hp: 240, gain: 5.5 });
        }
      }
    } else {
      prevStrVoicing = null;
    }

    /* L5 垫底：副歌与桥段（声部进行） */
    if (hook || role === 'bridge') {
      prevPadVoicing = voiceLeadChord(prevPadVoicing, c.root + 12, c.q, 60, 84);
      for (const m of prevPadVoicing) {
        add('pad', m, t0, bar * 0.96, 0.32, 0.3, { art: 'long', gain: 0.90, hp: 380 });
      }
    } else {
      prevPadVoicing = null;
    }

    /* L6 鼓：底鼓大拍、军鼓第 4 个八分、踩镲八分（重音在大拍） */
    if (drumsIn) {
      // 低鼓改用**管弦乐大鼓**（bd）而不是套鼓的 kick。
      //
      // 两个理由：一是音色——抒情曲的"咚"应该是鼓皮的圆音，不是摇滚 kick 的点击；
      // 二是电平——`drums` 套鼓的 kick 音量由 piece.gain 决定，而那是全局配置
      // （jrock 也用它），`note.gain` 对它不生效（实测 0.55 只降了 0.1dB）。
      // 换成独立乐器 `bd` 之后，电平由 bd 自己的 gain 控制，可以单独为这首曲子标定。
      // 两层低频：`bd`（管弦大鼓，给"鼓皮"的实体感）+ `drums:kick`（只在小节第一拍，
      // 用它自带的 44Hz 正弦 sub 层填 20–40Hz）。
      //
      // 为什么 kick 只打一下：套鼓 kick 的电平由 piece.gain 决定、note.gain 对它不生效
      // （实测 0.55 只降 0.1dB），所以唯一的电平杠杆是**减少击打次数**——
      // 一小节 3 下改成 1 下，能量降到 1/3，同时保住 sub 层。
      for (const bt of groove.kick) {
        add('bd', 33, t0 + bt * beat, 0.55, hook ? 0.72 : 0.58, 0, { gain: 4.0 });
      }
      // 不用套鼓 kick：它的电平只由全局 piece.gain 决定（vel 只选力度层，
      // 实测 vel 0.5→0.2 电平只降 0.1dB），在抒情曲里必然过响。
      // 低频交给 bd（管弦大鼓）+ 贝斯，这也是这类编曲的常规做法。
      for (const bt of groove.snare) {
        add('drums', 38, t0 + bt * beat, 0.1, hook ? 0.8 : 0.66, 0.04, { piece: 'snare', gain: 1.15 });
      }
      for (let k = 0; k * 0.5 < barBeats - 1e-9; k++) {
        const pos = k * 0.5;
        const accent = groove.accents.some((a) => Math.abs(pos - a) < 1e-6);
        add('drums', 42, t0 + pos * beat, 0.05, accent ? 0.40 : 0.26, 0.26,
          { piece: accent && hook ? 'openhat' : 'hat' });
      }
      if (hook && b === 0) add('drums', 49, t0, 0.5, 0.38, -0.3, { piece: 'crash', gain: 0.8 });
    }

    /* 过门 */
    if (b === sec.bars - 1 && drumsIn) {
      const nextRole = SECTIONS[SECTIONS.indexOf(sec) + 1] ? SECTIONS[SECTIONS.indexOf(sec) + 1].role : null;
      const fillName = pickFill(role, nextRole);
      const fill = fillName ? FILLS[fillName] : null;
      if (fill) {
        for (const f of fill) {
          const at = barBeats + f.at;
          if (at < -1e-9) continue;
          add('drums', f.midi, t0 + at * beat, f.dur, f.vel * 0.8, f.piece === 'kick' ? 0 : 0.22,
            { piece: f.piece, gain: f.piece === 'kick' ? 0.55 : 1 });
        }
        fillLog.push({ bar: grid.indexOf(grid[i]), name: fillName, role });
      }
    }

    /* 点缀：最后一遍副歌的高音钟琴（八度叠加，只在第 1、5 小节） */
    if (role === 'chorus3' && (b === 0 || b === 4)) {
      add('glock', c.root + 48, t0, beat * 2, 0.34, 0.5, { hp: 600, gain: 1.2 });
    }
  }

  for (const n of notes) {
    const g = grid[Math.floor(n.start / bar + 1e-6)];
    if (!g || n.inst === 'drums') continue;
    n.vel = clamp(n.vel * (1 + (g.sec.dyn - 1) * 0.18), 0.03, 1);
  }

  return {
    name: 'tide', mix: 'orch', tempo, keyMidi: KEY, scale: 'minor',
    // 借 'orch' 的长混响，但按流行抒情曲的 −14.5 LUFS 交付（不是交响的 −18）
    masterOverrides: { targetLufs: -14.5, truePeakDb: -1.0 },
    meter, barBeats, barSec: bar,
    fills: fillLog,
    harmony: grid.map((g, i) => {
      const raw = g.segs || [{ at: 0, chord: g.chord }];
      const sgs = raw.map((sg) => {
        const cc = colorChord(sg.chord, {
          barInSec: g.b, role: g.sec.role, scale: 'minor',
          nextDeg: null, isLast: g.b === g.sec.bars - 1,
        });
        return { at: sg.at, deg: cc.deg, root: cc.root, q: cc.q, color: cc.color, inv: cc.inv || 0 };
      });
      const lastS = sgs[sgs.length - 1];
      return {
        bar: i, role: g.sec.role, deg: lastS.deg, root: lastS.root, q: lastS.q, inv: lastS.inv,
        segs: sgs.length > 1 ? sgs : null,
      };
    }),
    bars: barsTotal, duration: barsTotal * bar + 3.2,
    phrasing: { swing: 0 },
    dynamics: {
      targets: DYNAMICS, riseBars: 2, fallBars: 1.0, chorusDb: -24,
      fadeOutAt: (barsTotal - 1) * bar, fadeOutSec: bar + 2.8,
    },
    sidechain: { target: 'ebass', source: 'drums', piece: 'kick', depthDb: 1.8, attack: 0.008, release: 0.08 },
    sections: SECTIONS.map((s, i) => ({
      name: s.name, bars: s.bars,
      startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0),
    })),
    notes,
  };
}
