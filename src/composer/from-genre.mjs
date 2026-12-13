/**
 * 由**曲风规格驱动**的编曲器（v1.34）。
 *
 * 为什么需要这个：`src/config/genres.mjs` 里 13 个曲风的规格写得相当细
 * （BPM、拍号、调式、走向、和声节奏、律动、乐器白名单、旋律密度/音域、混音倾向），
 * 但此前**没有任何生成器读它**——只有 `audit_genre.mjs` 在事后打分。
 * 于是每个编曲器都是手写的，写出来的东西自然越来越像。
 *
 * 这个文件做的事：把 `getGenre(id)` 的规格翻译成**生成参数**，再由一套通用流程产出。
 * 同一份代码，换 genre id 就换曲风——曲风差异来自规格，不来自手写分支。
 *
 * 规格 → 参数的映射（全部可查）：
 *   bpm / meter            → 速度、小节长度、律动骨架（grooveFromMeter）
 *   modes[0]               → 音阶
 *   progressions[i]        → 段落走向（罗马数字解析成级数）
 *   harmonicRhythmBeats    → 主歌用上限（疏）、副歌用下限（密）
 *   groove.backbeat/hats   → 军鼓落点、踩镲细分
 *   groove.swing           → 演奏法 swing
 *   instruments            → 分层配器（低音/和声/主旋律/色彩）
 *   melodyDensity          → 每小节音符数
 *   melodyRangeSemitones   → 旋律音域窗口
 *   mix                    → 母带预设
 */
import { SCALES, realizeProgression, spreadProgression, chordNotes, colorChord, meterSpec, grooveFromMeter, rng, clamp } from './theory.mjs';
import { realizePhrase } from './melody.mjs';
import { FILLS, pickFill } from './fills.mjs';
import { getGenre } from '../config/genres.mjs';

/* ── 罗马数字 → 级数 ─────────────────────────────────────────────────── */

const ROMAN = { I: 0, II: 1, III: 2, IV: 3, V: 4, VI: 5, VII: 6 };

/**
 * 'IV-V-III-vi' → [3, 4, 2, 5]
 * 大小写只表示"想要的色彩"，实际质量仍由音阶决定（realizeProgression 负责），
 * 因为同一个 vi 在大调里是小三、在混合利底亚里还是小三，但在小调里就是 VI 大三。
 */
export function parseProgression(str) {
  return String(str).split(/[-–—]/).map((tok) => {
    const m = /^(b?)([ivIV]+)/.exec(tok.trim());
    if (!m) return 0;
    const deg = ROMAN[m[2].toUpperCase()];
    return deg == null ? 0 : deg;
  });
}

/* ── 节奏细胞（按 groove.feel 选） ──────────────────────────────────── */

/** 每种 feel 的时值模板，长度 = 4 拍，用的时候按 barBeats 缩放 */
const CELLS = {
  straight: [1, 0.5, 0.5, 1, 1],
  syncopated: [0.75, 0.25, 1, 0.5, 0.5, 1],
  laidback: [1.5, 0.5, 1, 1],
  driving: [0.5, 0.5, 0.5, 0.5, 1, 1],
  sparse: [1, 1, 1, 1],
};

function cellFor(feel, barBeats) {
  const base = CELLS[feel] || CELLS.straight;
  const sum = base.reduce((a, b) => a + b, 0);
  const k = barBeats / sum;
  return base.map((b) => +(b * k).toFixed(4));
}

/**
 * 生成一条动机：时值来自节奏细胞，音高走"以级进为主 + 一个跳进"的随机游走。
 *
 * `leapRate` 由曲风给：摇滚/流行偏高（跳进是"劲"），抒情/民谣偏低。
 */
function makeMotif(r, barBeats, feel, leapRate, notesPerBar, startDeg = 0) {
  // 音数由曲风的 melodyDensity 决定：先把节奏细胞缩放/截断到目标音数，
  // 再把总时值重新归一到 barBeats——否则"密度"就只是个装饰参数。
  let durs = cellFor(feel, barBeats);
  while (durs.length < notesPerBar) durs = durs.concat(cellFor(feel, barBeats).map((b) => b * 0.5));
  if (durs.length > notesPerBar) durs = durs.slice(0, notesPerBar);
  const tot = durs.reduce((a, b) => a + b, 0);
  const k = barBeats / tot;
  durs = durs.map((b) => +(b * k).toFixed(4));
  const out = [];
  let deg = startDeg;
  let dir = 1;
  for (let i = 0; i < durs.length; i++) {
    out.push({ d: deg, b: durs[i] });
    // 下一个音：以级进为主，偶尔跳进（跳进后必须反向级进——masterclass §1.2）
    const leap = r() < leapRate;
    if (leap) {
      const jump = 3 + Math.floor(r() * 2);      // 三度/四度
      deg += dir * jump;
      dir = -dir;                                 // 跳进后立刻反向
    } else {
      if (r() < 0.72) deg += dir;                 // 级进
      else { dir = -dir; deg += dir; }            // 换向级进
    }
    deg = clamp(deg, -3, 9);
  }
  return out;
}

/* ── 乐器分层 ───────────────────────────────────────────────────────── */

/** 从白名单里挑出四类角色。挑不到就返回 null，对应层不生成。 */
function pickLayers(instruments) {
  const has = (id) => instruments.includes(id);
  const first = (...ids) => ids.find(has) || null;
  return {
    drums: has('drums') ? 'drums' : null,
    bass: first('ebass', 'bass', 'synthbass', 'eight08', 'cb'),
    harm: first('piano', 'epiano', 'guitar', 'pad', 'organ', 'harp'),
    lead: first('lead', 'piano', 'epiano', 'xiao', 'erhu', 'guzheng', 'glock', 'vln1', 'fl'),
    color: first('strings', 'pad', 'glock', 'brass', 'marimba', 'vibes'),
  };
}

/** 混音预设：按规格里的 reverb/width/tone 选一个已有的 MIX */
function pickMix(g) {
  const mix = g.mix || {};
  const fam = g.family || '';
  // 先看曲风族：摇滚类的母带压缩比流行重，用 'rock' 而不是 'modern'——
  // 实测 jRock 用 modern 时增益衰减 25dB（等于把鼓压平），rock 是 6dB 量级。
  if (/摇滚|rock/i.test(fam) || /Rock/i.test(g.id)) return 'rock';
  if (/电影|管弦|cinematic/i.test(fam) || g.id === 'cinematic') return 'orch';
  if (mix.reverb === 'long') return 'orch';
  if (/说唱|hiphop|trap/i.test(fam) || g.id === 'guofengTrap') return 'wide';
  if ((mix.width || 1) > 1.2) return 'wide';
  return 'pop';
}

/* ── 主流程 ─────────────────────────────────────────────────────────── */

const FORM = [
  { name: 'intro', bars: 4, role: 'intro', p: 0, dyn: 0.46 },
  { name: 'verse1', bars: 8, role: 'verse', p: 0, dyn: 0.66 },
  { name: 'pre1', bars: 4, role: 'pre', p: 1, dyn: 0.84 },
  { name: 'chorus1', bars: 8, role: 'chorus', p: 1, dyn: 1.0 },
  { name: 'verse2', bars: 8, role: 'verse2', p: 0, dyn: 0.7 },
  { name: 'pre2', bars: 4, role: 'pre2', p: 1, dyn: 0.86 },
  { name: 'chorus2', bars: 8, role: 'chorus2', p: 1, dyn: 1.0 },
  { name: 'bridge', bars: 4, role: 'bridge', p: 2, dyn: 0.54 },
  { name: 'chorus3', bars: 8, role: 'chorus3', p: 1, dyn: 1.0 },
  { name: 'outro', bars: 4, role: 'outro', p: 0, dyn: 0.42 },
];

const isChorusRole = (role) => role.startsWith('chorus');

export function composeFromGenre(genreId, opt = {}) {
  const g = getGenre(genreId);
  if (!g) throw new Error(`unknown genre ${genreId}`);

  const tempo = opt.tempo || g.typicalBpm || 120;
  const meter = opt.meter || g.meter || '4/4';
  const mode = opt.mode || (g.modes && g.modes[0]) || 'major';
  const SCALE = SCALES[mode] || SCALES.major;
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const groove = grooveFromMeter(meter);
  const r = rng(opt.seed || 3);

  const L = pickLayers(g.instruments || ['piano', 'ebass', 'drums']);
  const KEY = opt.key != null ? opt.key : 50;
  const feel = (g.groove && g.groove.feel) || 'straight';
  const leapRate = feel === 'syncopated' ? 0.22 : feel === 'driving' ? 0.18 : 0.12;

  // 旋律密度（音/拍）→ 每小节音数
  const dens = g.melodyDensity || [1.2, 2.4];
  const notesPerBar = Math.max(4, Math.round(((dens[0] + dens[1]) / 2) * barBeats));
  // 音域窗口：规格给的是"全曲跨度"，单句取一半左右
  const span = g.melodyRangeSemitones || [12, 20];
  const hiOffset = Math.round((span[0] + span[1]) / 4);

  // 和声节奏：主歌疏（上限）、副歌密（下限）
  const hr = g.harmonicRhythmBeats || [2, 4];
  const beatsPerChordVerse = Math.max(hr[1], barBeats);
  const beatsPerChordChorus = Math.max(hr[0], barBeats / 2);

  const notes = [];
  const fillLog = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (!inst || !Number.isFinite(midi) || midi < 0 || midi > 127) return;
    notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  /* ── 和声网格 ── */
  const progList = (g.progressions && g.progressions.length) ? g.progressions : ['I-V-vi-IV'];
  const grid = [];
  let cursor = 0;
  for (const sec of FORM) {
    const prog = parseProgression(progList[Math.min(sec.p, progList.length - 1)]);
    const chords = realizeProgression(KEY, SCALE, prog);
    const perBar = spreadProgression(chords, sec.bars);
    perBar.forEach((c, b) => grid.push({ sec, b, key: KEY, t0: (cursor + b) * bar, chord: c }));
    cursor += sec.bars;
  }
  const barsTotal = cursor;

  /* ── 终止式：副歌 V→I，pre/bridge 半终止 ── */
  const chordOf = (deg) => realizeProgression(KEY, SCALE, [deg])[0];
  for (const sec of FORM) {
    const list = grid.filter((x) => x.sec === sec);
    if (list.length < 3) continue;
    const last = list[list.length - 1];
    if (isChorusRole(sec.role)) {
      last.chord = chordOf(0);
    } else if (sec.role === 'pre' || sec.role === 'pre2' || sec.role === 'bridge') {
      last.chord = chordOf(4);
    }
  }

  /* ── 旋律 ── */
  let vPhrase = 0;
  let cPhrase = 0;
  for (const sec of FORM) {
    if (!['verse', 'pre', 'chorus', 'verse2', 'pre2', 'bridge', 'chorus3'].includes(sec.role)) continue;
    const big = isChorusRole(sec.role);
    const secGrid = grid.filter((x) => x.sec === sec);
    const motif = makeMotif(r, barBeats, feel, big ? leapRate : leapRate * 0.7, big ? Math.round(notesPerBar * 1.25) : notesPerBar, 0);
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const idx = big ? cPhrase : vPhrase;
      const line = realizePhrase({
        motif,
        plan: idx % 2 === 0 ? ['identity', 'up2'] : ['down2', 'retro'],
        scale: SCALE, keyMidi: slice[0].key,
        register: big ? 24 : 12,
        bars: slice.length, beat, barBeats,
        startTime: slice[0].t0,
        chords: slice.map((x) => ({ root: x.chord.root, q: x.chord.q })),
        velBase: big ? 0.58 : 0.46,
        breath: big ? 0.3 : 0.5,
        snap: 2, hiOffset,
        r, phraseIndex: idx, isChorus: big,
      });
      fillLeaps(line, SCALE, slice[0].key);
      for (const n of line) add(L.lead, n.midi, n.start, n.dur, n.vel, -0.06, { role: 'melody', hp: 170, gain: 3.0 });
      if (big) cPhrase++; else vPhrase++;
    }
  }

  /* ── 伴奏 ── */
  const pcs = new Set(SCALE.map((d) => ((KEY + d) % 12 + 12) % 12));
  const approachBelow = (m) => {
    for (let k = 1; k <= 3; k++) if (pcs.has((((m - k) % 12) + 12) % 12)) return m - k;
    return m - 1;
  };

  for (let i = 0; i < grid.length; i++) {
    const { sec, b, t0 } = grid[i];
    const role = sec.role;
    const hook = isChorusRole(role);
    const next = grid[i + 1] ? grid[i + 1].chord : grid[i].chord;
    const c = colorChord(grid[i].chord, {
      barInSec: b, role, scale: mode,
      nextDeg: grid[i + 1] ? grid[i + 1].chord.deg : null,
      isLast: b === sec.bars - 1,
    });
    const drumsIn = !(role === 'intro' && b < 2) && role !== 'bridge';
    const beatsPerChord = hook ? beatsPerChordChorus : beatsPerChordVerse;

    /* 低音 */
    if (!(role === 'intro' && b < 1)) {
      const steps = [];
      for (let p = 0; p < barBeats - 1e-9; p += 0.5) steps.push(+p.toFixed(6));
      const appr = approachBelow(next.root - 12);
      const tones = chordNotes(c.root, c.q, 0, c.inv || 0).map((m) => m - 12);
      const pool = [tones[0], tones[0], tones[2] ?? tones[0] + 7, tones[0] + 12,
        tones[1] ?? tones[0] + 4, tones[2] ?? tones[0] + 7];
      for (let k = 0; k < steps.length; k++) {
        const last = k === steps.length - 1;
        add(L.bass, last ? appr : pool[k % pool.length], t0 + steps[k] * beat, beat * 0.46,
          (hook ? 0.74 : 0.64) * (k === 0 ? 1 : last ? 0.82 : 0.88), 0,
          { art: 'long', gain: 2.2, cab: 1600 });
      }
    }

    /* 和声层：按 harmonicRhythmBeats 切段，不是每小节一个 */
    const nSeg = Math.max(1, Math.round(barBeats / beatsPerChord));
    for (let s = 0; s < nSeg; s++) {
      const at = (s * barBeats) / nSeg;
      const durBeats = barBeats / nSeg;
      const cc = s === 0 ? c : colorChord(chordAt(grid, i, s, nSeg), { barInSec: b, role, scale: mode });
      for (const m of chordNotes(cc.root, cc.q)) {
        add(L.harm, m, t0 + at * beat, durBeats * beat * 0.95, hook ? 0.3 : 0.25, 0.18, { hp: 120, gain: 1.1 });
      }
    }

    /* 色彩层：副歌与桥段 */
    if (L.color && (hook || role === 'bridge')) {
      for (const m of chordNotes(c.root + 12, c.q)) {
        add(L.color, m, t0, bar * 0.96, hook ? 0.36 : 0.28, 0.4, { art: 'long', hp: 240, gain: 1.2 });
      }
    }

    /* 鼓：backbeat 与 hats 全部来自规格 */
    if (L.drums && drumsIn) {
      const backbeat = (g.groove && g.groove.backbeat) || [2, 4];
      const hatSpec = (g.groove && g.groove.hats) || '8th';
      const hatStep = hatSpec === '16th' ? 0.25 : hatSpec === 'quarter' ? 1 : 0.5;
      const kicks = meter === '4/4' ? (g.groove && g.groove.kick === 'off-grid' ? [0, 1.5, 2.5, 3.5] : groove.kick) : groove.kick;
      for (const bt of kicks) if (bt < barBeats - 1e-9) add(L.drums, 36, t0 + bt * beat, 0.12, hook ? 0.3 : 0.26, 0, { piece: 'kick' });
      for (const bt of backbeat) {
        const pos = bt - 1;   // backbeat 用 1-based 拍号（2、4 → 1、3）
        if (pos < barBeats - 1e-9) add(L.drums, 38, t0 + pos * beat, 0.1, hook ? 0.78 : 0.66, 0.04, { piece: 'snare' });
      }
      for (let k = 0; k * hatStep < barBeats - 1e-9; k++) {
        const pos = k * hatStep;
        const onBeat = Math.abs(pos - Math.round(pos)) < 1e-6;
        add(L.drums, 42, t0 + pos * beat, 0.05, onBeat ? 0.36 : 0.24, 0.26, { piece: 'hat' });
      }
      if (hook && b === 0) add(L.drums, 49, t0, 0.5, 0.34, -0.3, { piece: 'crash' });
    }

    /* 过门 */
    if (b === sec.bars - 1 && L.drums && drumsIn) {
      const nextSec = FORM[FORM.indexOf(sec) + 1];
      const name = pickFill(role, nextSec ? nextSec.role : null);
      const fill = name ? FILLS[name] : null;
      if (fill) {
        for (const f of fill) {
          const at = barBeats + f.at;
          if (at < -1e-9) continue;
          add(L.drums, f.midi, t0 + at * beat, f.dur, f.vel * 0.8, 0.22, { piece: f.piece });
        }
        fillLog.push({ bar: i, name, role });
      }
    }
  }

  /* 段落音色微差 */
  for (const n of notes) {
    const gsec = grid[Math.floor(n.start / bar + 1e-6)];
    if (!gsec || n.inst === L.drums) continue;
    n.vel = clamp(n.vel * (1 + (gsec.sec.dyn - 1) * 0.18), 0.03, 1);
  }

  return {
    name: `genre-${g.id}`, mix: pickMix(g), tempo, keyMidi: KEY, scale: mode,
    meter, barBeats, barSec: bar,
    fills: fillLog,
    harmony: grid.map((x, idx) => {
      const cc = colorChord(x.chord, { barInSec: x.b, role: x.sec.role, scale: mode, nextDeg: null });
      return { bar: idx, role: x.sec.role, deg: cc.deg, root: cc.root, q: cc.q, inv: cc.inv || 0 };
    }),
    bars: barsTotal, duration: barsTotal * bar + 3.0,
    phrasing: { swing: (g.groove && g.groove.swing) || 0 },
    dynamics: {
      targets: Object.fromEntries(FORM.map((s) => [s.name, Math.round((s.dyn - 1) * 10)])),
      riseBars: 2, fallBars: 1.0, chorusDb: -24,
      fadeOutAt: (barsTotal - 1) * bar, fadeOutSec: bar + 2.6,
    },
    sidechain: { target: L.bass, source: 'drums', piece: 'kick', depthDb: 2.0, attack: 0.008, release: 0.08 },
    sections: FORM.map((s, i) => ({
      name: s.name, bars: s.bars,
      startBar: FORM.slice(0, i).reduce((a, x) => a + x.bars, 0),
    })),
    notes,
  };
}

/** 和声段内的和弦（harmonicRhythm 切段时用） */
function chordAt(grid, i, segIndex, nSeg) {
  const cur = grid[i].chord;
  const nxt = grid[i + 1] ? grid[i + 1].chord : cur;
  // 段数 > 1 时，后半段借用下一个和弦（提前半小节进）——这是"和声节奏加密"的常见做法
  return segIndex >= nSeg / 2 ? nxt : cur;
}

/**
 * 跳进反向填平（masterclass §1.2）——与 tide.mjs 同一套规则。
 * 抽在这里是因为规格驱动生成器同样需要：随机游走产生的跳进必须被接住。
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
    const nx = notes[i + 1].midi - notes[i].midi;
    if (Math.sign(nx) === -Math.sign(leap) && Math.abs(nx) <= 2) continue;
    notes[i + 1].midi = snapTo(notes[i].midi, -Math.sign(leap));
  }
  return notes;
}
