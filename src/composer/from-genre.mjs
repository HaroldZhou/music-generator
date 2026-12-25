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
import { SCALES, realizeProgression, spreadProgression, chordNotes, colorChord, voiceLeadChord, triadOf, secondaryDominant, borrowedChord, meterSpec, grooveFromMeter, rng, clamp } from './theory.mjs';
import { realizePhrase, fillLeaps } from './melody.mjs';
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

/** 从白名单里按曲风音色身份挑出分层角色，避免所有曲风都落回同一套 piano+ebass+drums。 */
function pickLayers(g) {
  const instruments = g.instruments || ['piano', 'ebass', 'drums'];
  const id = g.id || '';
  const has = (x) => instruments.includes(x);
  const first = (...ids) => ids.find(has) || null;

  const drums = id === 'guofengTrap' ? first('trapkit', 'drums') : first('drums', 'trapkit');
  const bass = id === 'guofengTrap'
    ? first('eight08', 'ebass', 'bass')
    : /^(lofi|rnb)$/.test(id)
      ? first('synthbass', 'ebass', 'bass')
      : first('ebass', 'bass', 'synthbass', 'eight08', 'cb');

  let harm;
  if (id === 'jRock' || id === 'popRock') harm = first('egtr', 'piano', 'epiano', 'guitar');
  else if (id === 'folk' || id === 'bossaNova') harm = first('guitar', 'piano', 'harp');
  else if (/^(cityPop|rnb|lofi)$/.test(id)) harm = first('epiano', 'wurli', 'cp80', 'piano', 'pad');
  else if (id === 'guofengTrap') harm = first('guzheng', 'organ', 'pad', 'harp');
  else if (id === 'cinematic') harm = first('strings', 'harp', 'piano');
  else if (id === 'soul') harm = first('organ', 'piano', 'epiano');
  else harm = first('piano', 'epiano', 'guitar', 'pad', 'organ', 'harp');

  let lead;
  if (id === 'guofengTrap') lead = first('xiao', 'erhu', 'guzheng');
  else if (id === 'cityPop' || id === 'rnb') lead = first('cp80', 'lead', 'epiano', 'piano');
  else if (id === 'bossaNova') lead = first('fl', 'vibes', 'piano');
  else if (id === 'cinematic') lead = first('vln1', 'hn', 'fl', 'piano');
  else if (id === 'folk') lead = first('piano', 'guitar', 'vln1');
  else lead = first('lead', 'piano', 'epiano', 'xiao', 'erhu', 'guzheng', 'glock', 'vln1', 'fl');

  const color = /^(cityPop|soul)$/.test(id)
    ? first('brass', 'strings', 'pad', 'vibes')
    : id === 'guofengTrap'
      ? first('pad', 'strings', 'glock')
      : first('strings', 'pad', 'glock', 'brass', 'marimba', 'vibes');

  return { drums, bass, harm, lead, color };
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

  const L = pickLayers(g);
  const KEY = opt.key != null ? opt.key : 50;
  const feel = (g.groove && g.groove.feel) || 'straight';
  const leapRate = feel === 'syncopated' ? 0.22 : feel === 'driving' ? 0.18 : 0.12;

  // 旋律密度（音/拍）→ 每小节音数（不强行抬到 4，否则慢速抒情/民谣会超出密度上限）
  const dens = g.melodyDensity || [1.2, 2.4];
  const notesPerBar = Math.max(2, Math.round(((dens[0] + dens[1]) / 2) * barBeats));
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

  /* ── 终止式 + 次级属 M03 ── */
  const chordOf = (deg) => realizeProgression(KEY, SCALE, [deg])[0];
  const isPenta = mode.startsWith('pentatonic');
  for (const sec of FORM) {
    const list = grid.filter((x) => x.sec === sec);
    if (list.length < 3) continue;
    const last = list[list.length - 1];
    if (!isPenta && (sec.role === 'chorus2' || sec.role === 'chorus3') && list.length >= 4 && list[3].chord.deg === 5) {
      const sd = secondaryDominant(KEY, SCALE, 5, 0);
      list[2].chord = { deg: 2, q: sd.quality, root: sd.root, secDom: 'V7/vi' };
    } else if (!isPenta && sec.role === 'outro' && list.length >= 4) {
      list[2].chord = borrowedChord(KEY, mode.startsWith('min') ? 'bII' : 'iv');
    }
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
        bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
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

  const isBalladLike = /ballad|folk|cinematic/i.test(g.id);
  const isBossa = g.id === 'bossaNova';
  const isGrooveSparse = /lofi|rnb|soul|guofengTrap/i.test(g.id);
  const bassStyle = isBossa ? 'bossa'
    : isBalladLike ? 'sustained'
    : /^(cityPop|soul)$/.test(g.id) ? 'walking'
    : isGrooveSparse ? 'sparse' : 'driving';
  const harmStyle = isBossa ? 'bossa' : isBalladLike ? 'arp' : isGrooveSparse ? 'laidback' : 'block';
  let prevHarmVoicing = null;
  let prevColorVoicing = null;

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

    /* 低音：按曲风分化织体（长音铺底 / Bossa 切分 / 稀疏留白 / 八分推进） */
    if (!(role === 'intro' && b < 1)) {
      const appr = approachBelow(next.root - 12);
      const tones = chordNotes(c.root, c.q, 0, c.inv || 0).map((m) => m - 12);
      const rootB = tones[0];
      const fifthB = tones[2] ?? tones[0] + 7;
      if (bassStyle === 'sustained') {
        const half = barBeats / 2;
        add(L.bass, rootB, t0, half * beat * 0.94, hook ? 0.72 : 0.60, 0, { art: 'long', gain: 2.0, cab: 1400 });
        if (barBeats >= 3) add(L.bass, fifthB, t0 + half * beat, (barBeats - half) * beat * 0.90, hook ? 0.62 : 0.52, 0, { art: 'long', gain: 2.0, cab: 1400 });
      } else if (bassStyle === 'bossa') {
        const pat = [[0, rootB, 1.4], [1.5, fifthB, 0.45], [2, rootB, 1.4], [3.5, fifthB, 0.45]];
        for (const [bt, m, d] of pat) {
          if (bt < barBeats - 1e-9) add(L.bass, m, t0 + bt * beat, Math.min(d, barBeats - bt) * beat, hook ? 0.72 : 0.62, 0, { art: 'long', gain: 2.0, cab: 1400 });
        }
      } else if (bassStyle === 'walking') {
        const thirdB = tones[1] ?? rootB + 4;
        const walk = [rootB, thirdB, fifthB, appr];
        const steps = Math.max(1, Math.floor(barBeats));
        for (let k = 0; k < steps; k++) {
          const m = k === steps - 1 ? appr : walk[k % walk.length];
          add(L.bass, m, t0 + k * beat, beat * 0.90, (hook ? 0.74 : 0.64) * (k === 0 ? 1 : 0.90), 0,
            { art: 'long', gain: 2.1, cab: 1500 });
        }
      } else if (bassStyle === 'sparse') {
        const pat = [[0, rootB, 1.3], [1.5, fifthB, 0.8], [2.75, appr, 0.75]];
        for (const [bt, m, d] of pat) {
          if (bt < barBeats - 1e-9) add(L.bass, m, t0 + bt * beat, Math.min(d, barBeats - bt) * beat, hook ? 0.74 : 0.62, 0, { art: 'long', gain: 2.1, cab: 1400 });
        }
      } else {
        const steps = [];
        for (let p = 0; p < barBeats - 1e-9; p += 0.5) steps.push(+p.toFixed(6));
        const pool = [rootB, rootB, fifthB, rootB + 12,
          tones[1] ?? rootB + 4, fifthB];
        for (let k = 0; k < steps.length; k++) {
          const last = k === steps.length - 1;
          add(L.bass, last ? appr : pool[k % pool.length], t0 + steps[k] * beat, beat * 0.46,
            (hook ? 0.74 : 0.64) * (k === 0 ? 1 : last ? 0.82 : 0.88), 0,
            { art: 'long', gain: 2.2, cab: 1600 });
        }
      }
    }

    /* 和声层：按 harmonicRhythmBeats 切段 + 声部进行 + 曲风织体（分解 / 切分 / 柱式） */
    const nSeg = Math.max(1, Math.round(barBeats / beatsPerChord));
    for (let s = 0; s < nSeg; s++) {
      const at = (s * barBeats) / nSeg;
      const durBeats = barBeats / nSeg;
      const cc = s === 0 ? c : colorChord(chordAt(grid, i, s, nSeg), { barInSec: b, role, scale: mode });
      prevHarmVoicing = voiceLeadChord(prevHarmVoicing, cc.root, cc.q, 52, 78);
      const pedalEnd = t0 + (at + durBeats) * beat - 0.03;
      if (L.harm === 'egtr') {
        const power = hook ? [cc.root, cc.root + 7, cc.root + 12] : [cc.root, cc.root + 7];
        const step = 0.5;
        const count = Math.max(1, Math.round(durBeats / step));
        const drv = hook ? 0.30 : 0.16;
        for (let k = 0; k < count; k++) {
          const bt = at + k * step;
          const isDown = Math.abs(bt - Math.round(bt)) < 1e-6;
          const dur = hook ? beat * (isDown ? 0.65 : 0.44) : beat * 0.18;
          const vel = (hook ? 0.46 : 0.36) * (isDown ? 1.0 : 0.88);
          for (const m of power) {
            add('egtr', m, t0 + bt * beat, dur, vel, -0.60, { art: 'long', hp: 190, drive: drv, cab: 5900, gain: 0.90, panAbs: true, ampBus: true });
            add('egtr', m, t0 + bt * beat + 0.015, dur, vel * 0.86, 0.60, { art: 'long', hp: 215, drive: drv, cab: 5400, gain: 0.90, cents: 6, panAbs: true, ampBus: true });
          }
        }
      } else if (harmStyle === 'arp') {
        const step = 0.5;
        const count = Math.max(1, Math.round(durBeats / step));
        for (let k = 0; k < count; k++) {
          const m = prevHarmVoicing[k % prevHarmVoicing.length];
          add(L.harm, m, t0 + (at + k * step) * beat, beat * 0.45, (hook ? 0.30 : 0.24) * (k === 0 ? 1.1 : 0.92), 0.18,
            { hp: 130, gain: 1.1, pedalEnd });
        }
      } else if (harmStyle === 'bossa') {
        const hits = [0, 0.75, 1.5, 2.5, 3.25].filter((p) => p < durBeats - 1e-6);
        for (const h of hits) {
          for (const m of prevHarmVoicing) {
            add(L.harm, m, t0 + (at + h) * beat, beat * 0.32, hook ? 0.28 : 0.23, 0.18, { hp: 140, gain: 1.05 });
          }
        }
      } else if (harmStyle === 'laidback') {
        const hits = durBeats >= 3 ? [0, 2.5] : [0];
        for (const h of hits) {
          const d = h === 0 ? Math.min(2.2, durBeats) : (durBeats - h);
          for (const m of prevHarmVoicing) {
            add(L.harm, m, t0 + (at + h) * beat, d * beat * 0.9, hook ? 0.30 : 0.24, 0.18, { hp: 120, gain: 1.1, pedalEnd });
          }
        }
      } else {
        for (const m of prevHarmVoicing) {
          add(L.harm, m, t0 + at * beat, durBeats * beat * 0.95, hook ? 0.3 : 0.25, 0.18, { hp: 120, gain: 1.1 });
        }
      }
    }

    /* 色彩层：副歌与桥段（声部进行就近转位） */
    if (L.color && (hook || role === 'bridge')) {
      prevColorVoicing = voiceLeadChord(prevColorVoicing, c.root + 12, triadOf(c.q), 62, 86);
      for (const m of prevColorVoicing) {
        add(L.color, m, t0, bar * 0.96, hook ? 0.36 : 0.28, 0.4, { art: 'long', hp: 240, gain: 1.2 });
      }
    } else {
      prevColorVoicing = null;
    }

    /* 鼓：backbeat 与 hats 全部来自规格 */
    if (L.drums && drumsIn) {
      const backbeat = (g.groove && g.groove.backbeat) || [2, 4];
    const hatSpec = (g.groove && g.groove.hats) || '8th';
      const kicks = meter === '4/4' ? (g.groove && g.groove.kick === 'off-grid' ? [0, 1.5, 2.5, 3.5] : groove.kick) : groove.kick;
      for (const bt of kicks) if (bt < barBeats - 1e-9) add(L.drums, 36, t0 + bt * beat, 0.12, hook ? 0.3 : 0.26, 0, { piece: 'kick' });
      for (const bt of backbeat) {
        const pos = bt - 1;   // backbeat 用 1-based 拍号（2、4 → 1、3）
        if (pos < barBeats - 1e-9) add(L.drums, 38, t0 + pos * beat, 0.1, hook ? 0.78 : 0.66, 0.04, { piece: 'snare' });
      }
      if (hatSpec === 'triplet') {
        const hatStep = 1 / 3;
        for (let k = 0; k * hatStep < barBeats - 1e-6; k++) {
          const pos = k * hatStep;
          const onBeat = Math.abs(pos - Math.round(pos)) < 1e-3;
          add(L.drums, 42, t0 + pos * beat, 0.04, onBeat ? 0.34 : 0.20, 0.26, { piece: 'hat' });
          if (b % 4 === 3 && Math.abs(pos - 2) < 1e-3) {
            add(L.drums, 42, t0 + (pos + 1 / 6) * beat, 0.03, 0.16, 0.26, { piece: 'hat' });
          }
        }
      } else if (hatSpec === 'brush') {
        for (let pos = 0.5; pos < barBeats - 1e-9; pos += 1) {
          add(L.drums, 42, t0 + pos * beat, 0.06, 0.18, 0.24, { piece: 'hat' });
        }
      } else if (hatSpec !== 'none') {
        // jRock 仅在 pre/chorus1/chorus2 推到 16 分，主歌与尾奏走 8 分以留出段落张力对比
        const use16 = hatSpec === '16th' && (g.id !== 'jRock' || hook || role === 'pre' || role === 'pre2');
        const hatStep = use16 ? 0.25 : hatSpec === 'quarter' ? 1 : 0.5;
        for (let k = 0; k * hatStep < barBeats - 1e-9; k++) {
          const pos = k * hatStep;
          const onBeat = Math.abs(pos - Math.round(pos)) < 1e-6;
          add(L.drums, 42, t0 + pos * beat, 0.05, onBeat ? 0.36 : 0.24, 0.26, { piece: 'hat' });
        }
      }
      if (hook && b === 0) add(L.drums, 49, t0, 0.5, 0.34, -0.3, { piece: 'crash' });
    } else if (!L.drums && drumsIn && g.groove && g.groove.hats === 'shaker' && (g.instruments || []).includes('perc')) {
      for (let k = 0; k * 0.5 < barBeats - 1e-9; k++) {
        const pos = k * 0.5;
        add('perc', 70, t0 + pos * beat, 0.06, k % 2 === 0 ? 0.16 : 0.10, 0.25, { art: 'hit' });
      }
    }

    /* jRock 风格前奏末/尾奏首钟琴点缀 */
    if (g.id === 'jRock' && (g.instruments || []).includes('glock') && ((role === 'intro' && b === sec.bars - 1) || (role === 'outro' && b === 0))) {
      add('glock', c.root + 36, t0, beat * 0.9, 0.45, 0.65);
    }

    /* 过门（trapkit 用 kickPush，保留 half-time 军鼓留白） */
    if (b === sec.bars - 1 && L.drums && drumsIn) {
      const nextSec = FORM[FORM.indexOf(sec) + 1];
      const name = L.drums === 'trapkit' ? 'kickPush' : pickFill(role, nextSec ? nextSec.role : null);
      const fill = name ? FILLS[name] : null;
      if (fill) {
        for (const f of fill) {
          const at = barBeats + f.at;
          if (at < -1e-9) continue;
          const piece = (L.drums === 'trapkit' && /^tom/.test(f.piece)) ? 'tomLow' : f.piece;
          add(L.drums, f.midi, t0 + at * beat, f.dur, f.vel * 0.8, 0.22, { piece });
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
      const hook = isChorusRole(x.sec.role);
      const bpc = hook ? beatsPerChordChorus : beatsPerChordVerse;
      const nSeg = Math.max(1, Math.round(barBeats / bpc));
      const segs = [];
      for (let s = 0; s < nSeg; s++) {
        const base = s === 0 ? x.chord : chordAt(grid, idx, s, nSeg);
        const cc = colorChord(base, { barInSec: x.b, role: x.sec.role, scale: mode, nextDeg: null });
        segs.push({
          at: (s * barBeats) / nSeg, deg: cc.deg, root: cc.root, q: cc.q, inv: cc.inv || 0,
          ...(cc.secDom ? { secDom: cc.secDom } : {}),
          ...(cc.borrowed ? { borrowed: cc.borrowed } : {}),
        });
      }
      const last = segs[segs.length - 1];
      return {
        bar: idx, role: x.sec.role, deg: last.deg, root: last.root, q: last.q, inv: last.inv,
        ...(last.secDom ? { secDom: last.secDom } : {}),
        ...(last.borrowed ? { borrowed: last.borrowed } : {}),
        ...(segs.length > 1 ? { segs } : {}),
      };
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
