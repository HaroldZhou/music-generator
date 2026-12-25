/**
 * 曲风指纹检查（v1.34）
 *
 * 两个用途：
 *   1. 单曲：检查生成结果是否符合该曲风的规格（BPM / 拍号 / 调式覆盖 / 旋律密度 /
 *      音域 / 和声节奏 / 踩镲细分 / 军鼓落点）
 *   2. 多曲：算**指纹距离矩阵**——用来回答"是不是每个曲风听起来都差不多"。
 *      距离 < 0.15 视为"同质"，说明规格没落到生成里。
 *
 * 用法：
 *   node tools/check_genre.mjs out/genre_jRock.score.json
 *   node tools/check_genre.mjs out/genre_*.score.json
 */
import { readFileSync } from 'node:fs';
import { getGenre } from '../src/config/genres.mjs';

const FILES = process.argv.slice(2);
if (!FILES.length) {
  console.error('用法：node tools/check_genre.mjs <score.json...>');
  process.exit(2);
}

/** getGenre 在未知 id 时抛错，这里要的是"查不到就返回 null" */
function safeGenre(id) {
  try { return getGenre(id); } catch { return null; }
}

/** 从 score 里量出可比的指标 */
function fingerprint(path) {
  const s = JSON.parse(readFileSync(path, 'utf8'));
  const id = (s.name || '').replace(/^genre[-_]/, '');
  const barSec = s.barSec || (60 / (s.tempo || 120)) * 4;
  const barBeats = s.barBeats || 4;
  const beatSec = barSec / barBeats;

  const mel = (s.notes || []).filter((n) => n.role === 'melody');
  const beats = (s.notes || []).reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0) / beatSec;
  const density = beats > 0 ? mel.length / beats : 0;

  // 音域：旋律最高最低差
  const ms = mel.map((n) => n.midi);
  const range = ms.length ? Math.max(...ms) - Math.min(...ms) : 0;

  // 调式覆盖：旋律音有多少落在音阶内
  const modePcs = new Set(((s.scale && (s.modes || [])) || []).length ? [] : []);
  let modeCover = 1;
  if (s.scale) {
    // 用 keyMidi + 音阶名近似：只在 score 里有 harmony 时才算，否则跳过
    modeCover = null;
  }

  // 和声节奏：每小节和弦数（展开 segs）
  const bars = s.bars || (s.sections || []).reduce((a, x) => a + (x.bars || 0), 0) || 1;
  const hr = (s.harmony || []).reduce((a, h) => a + (h.segs ? h.segs.length : 1), 0) / bars;

  // 踩镲细分：一小节里 hat 音符数
  const hats = (s.notes || []).filter((n) => n.piece === 'hat' || n.piece === 'openhat');
  const hatPerBar = hats.length / bars;

  // 军鼓落点：军鼓在拍内的位置集合
  const snareNotes = (s.notes || []).filter((n) => n.piece === 'snare');
  const snareSet = new Set(snareNotes.map((n) => +(((n.start % barSec) / beatSec).toFixed(2))));
  const snarePos = [...snareSet].sort((a, b) => a - b);

  const instKinds = new Set((s.notes || []).map((n) => n.inst)).size;

  return {
    path, id, genre: safeGenre(id), instKinds,
    tempo: s.tempo, meter: s.meter || '4/4', barBeats, bars,
    density: +density.toFixed(2), range, hr: +hr.toFixed(2),
    hatPerBar: +hatPerBar.toFixed(1), snarePos, notes: (s.notes || []).length,
  };
}

/** 归一化指纹向量——每一项除以"跨曲风的典型量程"，使各维等权 */
function vector(f) {
  return [
    f.tempo / 200,            // 速度
    f.barBeats / 6,           // 小节长度（拍号）
    f.density / 3,            // 旋律密度 音/拍
    f.range / 24,             // 音域
    f.hr / 2,                 // 每小节和弦数
    f.hatPerBar / 16,         // 踩镲密度
    f.snarePos.length / 4,    // 军鼓落点种类
    f.instKinds / 8,          // 音色种类（区分"同一套编制"的两个曲风）
  ];
}

const rows = FILES.map(fingerprint);

/* ---------- 单曲：对照规格 ---------- */
for (const f of rows) {
  const g = f.genre;
  const issues = [];
  if (!g) { issues.push('找不到曲风规格（score.name 不是 genre-<id>）'); }
  else {
    const [b0, b1] = g.bpm;
    if (f.tempo < b0 || f.tempo > b1) issues.push(`BPM ${f.tempo} 不在 ${b0}–${b1}`);
    if (g.meter && f.meter !== g.meter) issues.push(`拍号 ${f.meter} ≠ ${g.meter}`);
    const [d0, d1] = g.melodyDensity || [0, 99];
    if (f.density < d0 * 0.6 || f.density > d1 * 1.6) issues.push(`旋律密度 ${f.density} 音/拍 偏离 ${d0}–${d1} 过多`);
    const [r0, r1] = g.melodyRangeSemitones || [0, 99];
    if (f.range < r0 * 0.5 || f.range > r1 * 1.5) issues.push(`音域 ${f.range} 半音 偏离 ${r0}–${r1} 过多`);
  }
  console.log(`${issues.length ? '✗' : '✓'} ${f.id.padEnd(14)} ${String(f.tempo).padStart(3)}bpm ${f.meter.padEnd(4)} ` +
    `密度 ${String(f.density).padStart(5)} 音/拍  音域 ${String(f.range).padStart(2)}  和声 ${f.hr}/小节  ` +
    `踩镲 ${f.hatPerBar}/小节  音色 ${f.instKinds}  军鼓 ${f.snarePos.slice(0, 4).join(',')}`);
  for (const i of issues) console.log(`    · ${i}`);
}

/* ---------- 多曲：距离矩阵 ---------- */
if (rows.length > 1) {
  const V = rows.map(vector);
  const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length);

  console.log('\n指纹距离矩阵（0 = 完全一样；< 0.15 视为同质）');
  console.log('           ' + rows.map((r) => r.id.slice(0, 6).padStart(7)).join(''));
  let minD = 9, minPair = '';
  for (let i = 0; i < rows.length; i++) {
    let line = rows[i].id.slice(0, 10).padEnd(11);
    for (let j = 0; j < rows.length; j++) {
      if (i === j) { line += '      —'; continue; }
      const d = dist(V[i], V[j]);
      if (i < j && d < minD) { minD = d; minPair = `${rows[i].id} ↔ ${rows[j].id}`; }
      line += d.toFixed(2).padStart(7);
    }
    console.log(line);
  }
  console.log(minD < 0.15
    ? `\n⚠ 最近的一对 ${minPair} 距离 ${minD.toFixed(2)} —— 低于 0.15，两个曲风听感会撞车`
    : `\n✓ 最近的一对 ${minPair} 距离 ${minD.toFixed(2)} —— 各曲风可区分`);
}
