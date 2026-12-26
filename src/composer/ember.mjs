/**
 * 《烬灯》— 6/8 抒情曲（v1.31 验收曲）
 *
 * 存在的理由：前 30 个版本都在改 jrock 一首歌，所有标定都对着同一首参照。
 * 这首用**完全不同的拍号（6/8）、调式（A 自然小调）、编制（钢琴主导 + 弦乐）**
 * 走一遍引擎，检验这些能力是不是真的通用，而不是被 jrock 调出来的特例。
 *
 * 结构：56 小节，约 133 秒。
 *   intro 4 | verse 8 | pre 4 | chorus 8 | verse2 8 | chorus2 8 | bridge 4 | chorus3 8 | outro 4
 */
import { SCALES, realizeProgression, spreadProgression, chordNotes, colorChord, triadOf, voiceLeadChord, meterSpec, grooveFromMeter, sixteenthsOk, rng, clamp } from './theory.mjs';
import { realizePhrase } from './melody.mjs';
import { FILLS, pickFill } from './fills.mjs';

const KEY = 57;                 // A3
const SCALE = SCALES.minor;     // A B C D E F G
const TEMPO = 152;              // 6/8 的"拍"是八分音符 → 小节 2.37s

/** 段落。6/8 的乐句是 4 小节（=12 个四分音符），所以段落长度都用 4 的倍数。 */
const SECTIONS = [
  { name: 'intro', bars: 4, role: 'intro', prog: 'verse', dyn: 0.5 },
  { name: 'verse1', bars: 8, role: 'verse', prog: 'verse', dyn: 0.68 },
  { name: 'pre1', bars: 4, role: 'pre', prog: 'pre', dyn: 0.84 },
  { name: 'chorus1', bars: 8, role: 'chorus', prog: 'chorus', dyn: 1.0 },
  { name: 'verse2', bars: 8, role: 'verse2', prog: 'verse', dyn: 0.7 },
  { name: 'chorus2', bars: 8, role: 'chorus2', prog: 'chorus', dyn: 1.0 },
  { name: 'bridge', bars: 4, role: 'bridge', prog: 'bridge', dyn: 0.56 },
  { name: 'chorus3', bars: 8, role: 'chorus3', prog: 'chorus', dyn: 1.0, mod: 2 },
  { name: 'outro', bars: 4, role: 'outro', prog: 'verse', dyn: 0.46 },
];

/** 走向：i–VI–III–VII 是抒情曲最稳的一条（A 小调：Am–F–C–G）。 */
const PROG = {
  verse: [0, 5, 2, 6],
  pre: [3, 4, 0, 5],
  chorus: [0, 5, 2, 6],
  bridge: [5, 6, 3, 4],
};

const DYNAMICS = {
  intro: -9.0, verse1: -4.0, pre1: -2.0, chorus1: 0, verse2: -3.5,
  chorus2: 0, bridge: -5.5, chorus3: 0.5, outro: -10.0,
};

/** 旋律动机（6 拍 = 1 小节 6/8）。A 上行提问、B 下行回答。 */
const MOTIFS = {
  verse: [
    [{ d: 0, b: 1 }, { d: 2, b: 0.5 }, { d: 4, b: 1.5 }, { d: 2, b: 0.5 }, { d: 0, b: 1.5 }, { d: 2, b: 1 }],
    [{ d: 4, b: 0.5 }, { d: 2, b: 0.5 }, { d: 0, b: 1 }, { d: 2, b: 1.5 }, { d: 0, b: 2.5 }],
  ],
  chorus: [
    [{ d: 4, b: 0.5 }, { d: 7, b: 0.5 }, { d: 6, b: 1 }, { d: 4, b: 1 }, { d: 2, b: 1.5 }, { d: 4, b: 1.5 }],
    [{ d: 6, b: 0.5 }, { d: 7, b: 1 }, { d: 6, b: 0.5 }, { d: 4, b: 1.5 }, { d: 2, b: 1 }, { d: 4, b: 1.5 }],
  ],
};

const PLANS = {
  verse: [['identity', 'up2'], ['down2', 'identity'], ['identity', 'retro'], ['up2', 'down2']],
  chorus: [['identity', 'up2'], ['up2', 'identity'], ['identity', 'retro'], ['down2', 'seqUp']],
};

const isChorusRole = (role) => role.startsWith('chorus');

export function composeEmber(opt = {}) {
  const tempo = opt.tempo || TEMPO;
  const meter = opt.meter || '6/8';
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const groove = grooveFromMeter(meter);
  const r = rng(opt.seed || 7);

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

  /* ── 段落终止式：副歌最后 2 小节 V7 → i，预副歌/桥段停 V ── */
  const chordOf = (key, deg) => realizeProgression(key, SCALE, [deg])[0];
  for (const sec of SECTIONS) {
    const list = grid.filter((g) => g.sec === sec);
    if (list.length < 2) continue;
    const last = list[list.length - 1];
    if (isChorusRole(sec.role) && list.length >= 3) {
      list[list.length - 2].chord = chordOf(last.key, 4);   // V（上色后成 V7）
      last.chord = chordOf(last.key, 0);                    // i
    } else if (sec.role === 'pre' || sec.role === 'bridge') {
      last.chord = chordOf(last.key, 4);                    // 半终止
    }
  }

  /* ── 旋律 + 对位 ── */
  let versePhrase = 0;
  let chorusPhrase = 0;
  for (const sec of SECTIONS) {
    if (!['verse', 'pre', 'chorus', 'verse2', 'chorus2', 'bridge', 'chorus3'].includes(sec.role)) continue;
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
        velBase: big ? 0.60 : 0.46,
        breath: big ? 0.35 : 0.6,
        snap: 2,
        hiOffset: big ? (sec.role === 'chorus3' ? 14 : 12) : 11,
        r, phraseIndex: idx, isChorus: big,
      });
      for (const n of line) add('piano', n.midi, n.start, n.dur, n.vel, -0.08, { role: 'melody', hp: 180, gain: 2.30 });

      // 对位：副歌用倒影、低八度、力度 0.28（和 jrock 同一套规则）
      if (big && sec.role !== 'chorus3') {
        const cm = realizePhrase({
          motif: bank[idx % bank.length].slice().reverse().map((x) => ({ ...x, d: 2 * bank[idx % bank.length][0].d - x.d })),
          plan: ['identity', 'retro'],
          scale: SCALE, keyMidi: slice[0].key,
          register: 12, bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
          startTime: slice[0].t0,
          chords: slice.map((g) => ({ root: g.chord.root, q: g.chord.q })),
          velBase: 0.28, breath: 0.5, snap: 2,
          r, phraseIndex: idx, isChorus: true,
        });
        for (const n of cm) {
          const clash = line.find((m) => Math.abs(m.start - n.start) < 0.05
            && Math.abs(((m.midi - n.midi) % 12 + 12) % 12) < 3);
          add('glock', clash ? n.midi + 5 : n.midi, n.start, n.dur * 0.9, n.vel, 0.36, { role: 'counter', hp: 300 });
        }
      }
      if (big) chorusPhrase++; else versePhrase++;
    }
  }

  /* ── 伴奏 ── */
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
    const c = colorChord(grid[i].chord, {
      barInSec: b, role, scale: 'minor',
      nextDeg: grid[i + 1] ? grid[i + 1].chord.deg : null,
      isLast: b === sec.bars - 1,
    });
    const drumsIn = !(role === 'intro' && b < 2) && role !== 'bridge';

    /* 贝斯：6/8 的八分线（每小节 6 个），最后一个是导音 */
    if (!(role === 'intro' && b < 1)) {
      const appr = approachBelow(nextChord.root - 12);
      const steps = [];
      for (let p = 0; p < barBeats - 1e-9; p += 0.5) steps.push(+p.toFixed(6));
      const tones = chordNotes(c.root, c.q, 0, c.inv || 0).map((m) => m - 12);
      const pool = [tones[0], tones[0], tones[2] ?? tones[0] + 7, tones[0] + 12,
        tones[1] ?? tones[0] + 4, tones[2] ?? tones[0] + 7];
      for (let k = 0; k < steps.length; k++) {
        const last = k === steps.length - 1;
        const acc = k === 0 ? 1.0 : k === 3 ? 0.92 : last ? 0.82 : 0.88;
        add('ebass', last ? appr : pool[k % pool.length], t0 + steps[k] * beat, beat * 0.46,
          (hook ? 0.78 : 0.68) * acc, 0, { art: 'long', gain: 1.45, cab: 1600 });
      }
    }

    /* 钢琴伴奏：6/8 的分解和弦（根-五-十度，每小节两遍） */
    if (role !== 'intro' || b >= 2) {
      const comp = chordNotes(c.root + 12, c.q);
      const pat = [comp[0], comp[2] ?? comp[0] + 7, comp[1] ?? comp[0] + 4,
        comp[0] + 12, comp[2] ?? comp[0] + 7, comp[1] ?? comp[0] + 4];
      for (let k = 0; k < pat.length; k++) {
        add('piano', pat[k], t0 + k * 0.5 * beat, beat * 0.42, (hook ? 0.34 : 0.28) * (k === 0 ? 1.1 : 0.9), 0.18,
          { hp: 150, gain: 1.55 });
      }
    }

    /* 鼓：6/8 底鼓在 0/1.5、军鼓在 1.5，踩镲走八分
     *
     * v1.31 修配平事故：第一版把贝斯 gain 从 2.6 加到 3.4（为了补 20Hz 带），
     * 结果贝斯 −13.5dB、钢琴 −25.5dB —— **贝斯比旋律响 12dB，成了主奏乐器**。
     * 这是"按频段指标调音"的典型错误：为了补一个八度带，破坏了乐器之间的电平关系。
     * 现在的顺序（每件乐器的 RMS）：piano −19.1 > ebass −20.2 > snare −25.4 > pad/strings −32。
     * 底鼓 −10.6 仍然偏响，原因是鼓的音量由 `instruments.mjs` 的 piece.gain 决定、
     * 不吃 note.vel（vel 只选力度层），而那个 gain 是全局共享的、jrock 也用它。
     * 要单独压这一首的底鼓，需要"每首曲子可覆盖 piece.gain"——目前没有这个机制。
     */
    if (drumsIn) {
      for (const bt of groove.kick) add('drums', 36, t0 + bt * beat, 0.12, hook ? 0.34 : 0.28, 0, { piece: 'kick' });
      for (const bt of groove.snare) add('drums', 38, t0 + bt * beat, 0.1, hook ? 0.86 : 0.74, 0.04, { piece: 'snare' });
      const hatStep = 0.5;
      for (let k = 0; k * hatStep < barBeats - 1e-9; k++) {
        const pos = k * hatStep;
        const accent = groove.accents.some((a) => Math.abs(pos - a) < 1e-6);
        add('drums', 42, t0 + pos * beat, 0.05, accent ? 0.40 : 0.28, 0.26,
          { piece: accent && hook ? 'openhat' : 'hat' });
      }
      if (hook && b === 0) add('drums', 49, t0, 0.5, 0.40, -0.3, { piece: 'crash' });
    }

    /* 弦乐：副歌长音铺底（6/8 一小节一个和弦，声部进行就近转位） */
    if (hook) {
      prevStrVoicing = voiceLeadChord(prevStrVoicing, c.root + 24, triadOf(c.q), 64, 92);
      for (const m of prevStrVoicing) {
        add('strings', m, t0, bar * 0.97, 0.5, 0.4, { art: 'long', hp: 220, gain: 5.0 });
      }
    } else {
      prevStrVoicing = null;
    }
    /* 垫底：副歌与桥段（声部进行就近转位） */
    if (hook || role === 'bridge') {
      prevPadVoicing = voiceLeadChord(prevPadVoicing, c.root + 12, c.q, 60, 84);
      for (const m of prevPadVoicing) {
        add('pad', m, t0, bar * 0.96, 0.36, 0.45, { art: 'long', gain: 0.70, hp: 260 });
      }
    } else {
      prevPadVoicing = null;
    }

    /* 过门 */
    if (b === sec.bars - 1) {
      const nextRole = SECTIONS[SECTIONS.indexOf(sec) + 1] ? SECTIONS[SECTIONS.indexOf(sec) + 1].role : null;
      const fillName = pickFill(role, nextRole);
      const fill = fillName ? FILLS[fillName] : null;
      if (fill && drumsIn) {
        for (const f of fill) {
          const at = barBeats + f.at;
          if (at < -1e-9) continue;
          add('drums', f.midi, t0 + at * beat, f.dur, f.vel * 0.85, f.piece === 'kick' ? 0 : 0.22, { piece: f.piece });
        }
        fillLog.push({ bar: grid.indexOf(grid[i]), name: fillName, role });
      }
    }
  }

  /* 段落音色微差（鼓不参与） */
  for (const n of notes) {
    const g = grid[Math.floor(n.start / bar + 1e-6)];
    if (!g || n.inst === 'drums') continue;
    n.vel = clamp(n.vel * (1 + (g.sec.dyn - 1) * 0.2), 0.03, 1);
  }

  return {
    name: 'ember', mix: 'orch', tempo, keyMidi: KEY, scale: 'minor',
    masterOverrides: { targetLufs: -15.5, truePeakDb: -1.0 },
    pieceGainOverrides: { kick: 0.45, snare: 1.25 },
    meter, barBeats, barSec: bar,
    fills: fillLog,
    harmony: grid.map((g, i) => {
      const cc = colorChord(g.chord, {
        barInSec: g.b, role: g.sec.role, scale: 'minor',
        nextDeg: grid[i + 1] ? grid[i + 1].chord.deg : null,
        isLast: g.b === g.sec.bars - 1,
      });
      return { bar: i, role: g.sec.role, deg: cc.deg, root: cc.root, q: cc.q, inv: cc.inv || 0 };
    }),
    bars: barsTotal, duration: barsTotal * bar + 3.0,
    phrasing: { swing: 0 },
    dynamics: {
      targets: DYNAMICS, riseBars: 2, fallBars: 1.0, chorusDb: -24,
      fadeOutAt: (barsTotal - 1) * bar, fadeOutSec: bar + 2.6,
    },
    sidechain: { target: 'ebass', source: 'drums', piece: 'kick', depthDb: 2.0, attack: 0.008, release: 0.08 },
    sections: SECTIONS.map((s, i) => ({
      name: s.name, bars: s.bars,
      startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0),
    })),
    notes,
  };
}
