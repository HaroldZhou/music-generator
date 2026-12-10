/**
 * 曲风合规校验：把一份 score 拿去和曲风规格对表，列出违规项。
 *
 * 为什么需要这个：docs/genre-catalog.md 里说过，绝大多数"听感怪异"来自
 * 混用了两个曲风的排他性元素。这件事光靠人耳事后听很费劲，能自动查的应该自动查。
 *
 * 检查项：
 *   1. BPM 是否在曲风区间内
 *   2. 乐器是否全在白名单里（混进别的曲风的身份证乐器 = 最典型的怪异来源）
 *   3. 调式覆盖率（国风必须五声，覆盖率不够就是夹生）
 *   4. 偏音占比（国风专项：偏音是装饰，不能当结构音）
 *   5. 增二度风险（b6 与自然 7 同时大量出现 = 和声小调色彩，国风禁用）
 *   6. 旋律密度（太稀像没写，太密像念经）
 *   7. 段落动态差（全曲一个力度 = 业余感）
 *
 * 用法：
 *   node tools/audit_genre.mjs out/trap.score.json guofengTrap
 *   node tools/audit_genre.mjs out/pop.score.json westernPop --json
 *   node tools/audit_genre.mjs --list
 */

import { readFileSync } from 'node:fs';
import { getGenre, listGenres, MODES } from '../src/config/genres.mjs';
import { pianyinOf } from '../src/composer/theory.mjs';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const DRUM_HINT = /kit|drum|kick|snare|hat|perc|cong|taiko|shaker|clap|impact|cym|timp|gong/i;
const BASS_HINT = /ebass|synthbass|^bass$|^cb$|tuba|eight08/i;
const isDrum = (i) => DRUM_HINT.test(i || '');
const isBass = (i) => BASS_HINT.test(i || '');

/** 音级权重（时值 × 力度），只算有音高的声部 */
function pitchWeights(notes) {
  const w = new Array(12).fill(0);
  const c = new Array(12).fill(0);
  for (const n of notes) {
    const pc = ((n.midi % 12) + 12) % 12;
    w[pc] += Math.max(0.02, n.dur || 0.1) * (0.25 + (n.vel == null ? 0.6 : n.vel));
    c[pc] += 1;
  }
  const total = w.reduce((a, b) => a + b, 0) || 1;
  return { w, c, total };
}

/** 主音：低音区里权重最大的音级（低音声部通常落主音或属音） */
function detectTonic(notes) {
  const pitched = notes.filter((n) => !isDrum(n.inst));
  if (!pitched.length) return 0;
  const sorted = [...pitched].sort((a, b) => a.midi - b.midi);
  const floor = sorted[Math.floor(sorted.length * 0.08)].midi;
  const h = pitchWeights(pitched.filter((n) => n.midi <= floor + 2));
  return h.w.indexOf(Math.max(...h.w));
}

/** 对一组候选调式，找出覆盖率最高的那一个（含 12 个移调） */
function bestModeCoverage(w, total, modeNames) {
  let best = { mode: null, root: 0, coverage: 0, set: [] };
  for (const name of modeNames) {
    const set = MODES[name];
    if (!set) continue;
    for (let root = 0; root < 12; root++) {
      const pcs = new Set(set.map((d) => (d + root) % 12));
      let inW = 0;
      for (let pc = 0; pc < 12; pc++) if (pcs.has(pc)) inW += w[pc];
      const cov = inW / total;
      if (cov > best.coverage) best = { mode: name, root, coverage: cov, set: [...pcs] };
    }
  }
  return best;
}

export function auditGenre(score, genreId) {
  const g = getGenre(genreId);
  const notes = (score.notes || []).filter((n) => n && Number.isFinite(n.midi));
  if (!notes.length) throw new Error('score 里没有音符');

  const checks = [];
  const add = (check, pass, value, detail, soft = false) => checks.push({ check, pass, value, detail, soft });

  /* 1. BPM */
  const bpm = score.tempo;
  add(`BPM ∈ [${g.bpm[0]}, ${g.bpm[1]}]`, bpm >= g.bpm[0] && bpm <= g.bpm[1], bpm,
    bpm >= g.bpm[0] && bpm <= g.bpm[1] ? null : `${g.name}的典型速度是 ${g.typicalBpm}，当前 ${bpm} 已出区间`);

  /* 2. 乐器白名单 */
  const used = [...new Set(notes.map((n) => n.inst))].sort();
  const allowed = new Set(g.instruments);
  const intruders = used.filter((i) => !allowed.has(i));
  add('乐器全在白名单内', intruders.length === 0, intruders.length ? intruders.join(', ') : 'ok',
    intruders.length ? `这些乐器不属于${g.name}：${intruders.join(', ')}。混入别的曲风的身份证乐器是最典型的怪异来源` : null);

  /* 3. 调式覆盖率
        优先只测旋律声部：调式是旋律的属性，和声用偏音是允许的（"五声为骨、偏音为饰"
        说的是旋律）。编曲器若给音符打了 role:'melody' 标签就用它，否则退回全谱。 */
  const tonic = detectTonic(notes);
  const pitched = notes.filter((n) => !isDrum(n.inst));
  const tagged = pitched.filter((n) => n.role === 'melody');
  const melodic = tagged.length >= 20 ? tagged : pitched;
  const voiceLabel = tagged.length >= 20 ? '旋律声部' : '全谱';
  const H = pitchWeights(melodic);
  const modeHit = bestModeCoverage(H.w, H.total, g.modes);
  add(`调式覆盖率 >= ${(g.minModeCoverage * 100).toFixed(0)}%（${voiceLabel}）`,
    modeHit.coverage >= g.minModeCoverage,
    `${(modeHit.coverage * 100).toFixed(1)}%（${modeHit.mode} @${NOTE_NAMES[modeHit.root]}）`,
    modeHit.coverage >= g.minModeCoverage ? null
      : `实际材料只有 ${(modeHit.coverage * 100).toFixed(1)}% 落在${g.name}允许的调式里，其余是调外音——这就是"夹生"`);

  /* 4. 偏音占比（国风专项）
        偏音必须按**宫音**算，不是按主音算。D 羽调式的宫音是 F，
        所以 B♭ 是清角、E 是变宫；若按主音算会把 G、C 误判成偏音。 */
  if (g.maxPianyinRatio != null) {
    const pentaMode = modeHit.mode && modeHit.mode.startsWith('pentatonic') ? modeHit.mode : null;
    if (!pentaMode) {
      add(`偏音占比 <= ${(g.maxPianyinRatio * 100).toFixed(0)}%`, false, '无法判定',
        `最佳拟合调式 ${modeHit.mode} 不是五声调式，谈不上偏音——先让旋律落进五声`);
    } else {
      const pcs = pianyinOf(pentaMode).map((d) => (d + modeHit.root) % 12);
      let pw = 0;
      for (const pc of pcs) pw += H.w[pc];
      const ratio = pw / H.total;
      const names = pcs.map((pc) => NOTE_NAMES[pc]).join('/');
      // 全谱（含和声）的偏音占比也报出来，避免"只测旋律"看起来像在藏数据
      const Ha = pitchWeights(pitched);
      let pwAll = 0;
      for (const pc of pcs) pwAll += Ha.w[pc];
      const ratioAll = pwAll / Ha.total;
      add(`偏音占比 <= ${(g.maxPianyinRatio * 100).toFixed(0)}%（${voiceLabel}）`,
        ratio <= g.maxPianyinRatio,
        `${(ratio * 100).toFixed(1)}%（偏音 ${names}；全谱含和声 ${(ratioAll * 100).toFixed(1)}%）`,
        ratio <= g.maxPianyinRatio ? null : '偏音（清角/变徵/闰/变宫）是装饰音，占比过高就失去五声味');
    }
  }

  /* 5. 增二度风险：b6 与自然 7 同时大量出现 */
  if (g.forbidAugmentedSecond) {
    const deg = new Array(12).fill(0);
    for (let pc = 0; pc < 12; pc++) deg[(pc - tonic + 12) % 12] = H.w[pc];
    const degTotal = deg.reduce((a, b) => a + b, 0) || 1;
    const b6 = deg[8] / degTotal;
    const nat7 = deg[11] / degTotal;
    const risky = b6 > 0.015 && nat7 > 0.015;
    add(`无增二度风险（b6 与自然 7 不同时出现，${voiceLabel}）`, !risky,
      `b6 ${(b6 * 100).toFixed(1)}% / ♮7 ${(nat7 * 100).toFixed(1)}%`,
      risky ? 'b6 与自然 7 同时超过 1.5%，会形成增二度（和声小调色彩），国风禁用' : null);
  }

  /* 6. 旋律密度（软性指标：若编曲器打了 role:'melody' 标签就用它，
        否则按音高猜最可能的旋律声部，所以只报警不计入失败） */
  const COLOR_HINT = /glock|harp|vibes|xyl|marimba|crotales|gong|impact|timp|perc|tri|tubbell|cym/i;
  let densityVal = null;
  let densityInst = null;
  if (tagged.length >= 20) {
    const arr = tagged;
    const beat = 60 / bpm;
    const span = (Math.max(...arr.map((n) => n.start + n.dur)) - Math.min(...arr.map((n) => n.start))) / beat;
    densityVal = span > 0 ? arr.length / span : 0;
    densityInst = [...new Set(arr.map((n) => n.inst))].join('+') + '(标注)';
  } else {
    const melCand = [...new Set(pitched.filter((n) => !isBass(n.inst) && !COLOR_HINT.test(n.inst)).map((n) => n.inst))]
      .map((inst) => {
        const arr = pitched.filter((n) => n.inst === inst);
        return { inst, arr, mean: arr.reduce((a, n) => a + n.midi, 0) / arr.length };
      })
      .filter((x) => x.arr.length >= 15)
      .sort((a, b) => b.mean - a.mean);
    if (melCand.length) {
      const { inst, arr } = melCand[0];
      const beat = 60 / bpm;
      const span = (Math.max(...arr.map((n) => n.start + n.dur)) - Math.min(...arr.map((n) => n.start))) / beat;
      densityVal = span > 0 ? arr.length / span : 0;
      densityInst = inst;
    }
  }
  if (densityVal != null) {
    const ok = densityVal >= g.melodyDensity[0] && densityVal <= g.melodyDensity[1];
    add(`旋律密度 ∈ [${g.melodyDensity[0]}, ${g.melodyDensity[1]}] 音/拍（软指标）`,
      ok, `${densityVal.toFixed(2)}（${densityInst}）`,
      ok ? null : densityVal < g.melodyDensity[0]
        ? `旋律太稀，撑不住${g.name}。若判错了声部，用 --melody 指定`
        : `旋律太密，像念经，留不出呼吸。若判错了声部，用 --melody 指定`,
      true);
  }

  /* 7. 段落动态差 */
  const secs = score.sections || [];
  const dynTargets = score.dynamics && score.dynamics.targets;
  if (dynTargets && secs.length >= 2) {
    // 动态已经搬到增益自动化（renderer 的 gain riding）上时，力度只负责音色，
    // 再去量力度差就是在错的地方找对比。这里直接看各段目标响度的跨度。
    const vals = secs.map((s) => dynTargets[s.name]).filter((v) => v != null);
    const dbSpan = vals.length ? Math.max(...vals) - Math.min(...vals) : 0;
    add('段落动态差 >= 3dB（增益自动化）', dbSpan >= 3, dbSpan.toFixed(1) + 'dB',
      dbSpan >= 3 ? null : '各段目标响度几乎一样，缺少段落对比——这是最常见的"业余感"来源');
  } else if (secs.length >= 2 && score.barSec) {
    // 段落起点用 bars 累加推出来，不依赖 score 里有没有 t0（有的编曲器没写）
    let acc = 0;
    const spans = secs.map((s) => {
      const t0 = s.t0 != null ? s.t0 : acc * score.barSec;
      acc += s.bars;
      return { t0, t1: t0 + s.bars * score.barSec };
    });
    const means = spans.map(({ t0, t1 }) => {
      const inSec = notes.filter((n) => n.start >= t0 - 1e-6 && n.start < t1 - 1e-6);
      return inSec.length ? inSec.reduce((a, n) => a + (n.vel || 0), 0) / inSec.length : null;
    }).filter((x) => x != null);
    const span = means.length ? Math.max(...means) - Math.min(...means) : 0;
    add('段落动态差 >= 0.15', span >= 0.15, span.toFixed(2),
      span >= 0.15 ? null : '全曲力度几乎一样，缺少段落对比——这是最常见的"业余感"来源');
  }

  const hard = checks.filter((c) => !c.soft);
  const failCount = hard.filter((c) => !c.pass).length;
  const softWarnings = checks.filter((c) => c.soft && !c.pass).length;
  return {
    genre: { id: g.id, name: g.name, nameEn: g.nameEn },
    file: score.name || '',
    bpm,
    tonic: NOTE_NAMES[tonic],
    instrumentsUsed: used,
    melodyInstrument: densityInst,
    checks,
    failCount,
    softWarnings,
    verdict: failCount === 0 ? 'pass' : 'fail',
  };
}

/* ── CLI ───────────────────────────────────────────────────────────────── */

if (process.argv[1] && process.argv[1].endsWith('audit_genre.mjs')) {
  const args = process.argv.slice(2);

  if (args.includes('--list')) {
    console.log('\n可用曲风：\n');
    for (const g of listGenres()) {
      console.log(`  ${g.id.padEnd(14)} ${g.name.padEnd(18)} ${g.family.padEnd(4)} ${g.bpm[0]}-${g.bpm[1]} BPM  代表作 ${g.refs} 首`);
    }
    console.log('');
    process.exit(0);
  }

  const [file, genreId] = args.filter((a) => !a.startsWith('--'));
  if (!file || !genreId) {
    console.error('用法: node tools/audit_genre.mjs <score.json> <genreId> [--json]');
    console.error('      node tools/audit_genre.mjs --list');
    process.exit(1);
  }

  const r = auditGenre(JSON.parse(readFileSync(file, 'utf8')), genreId);

  if (args.includes('--json')) {
    console.log(JSON.stringify(r, null, 1));
    process.exit(r.failCount ? 1 : 0);
  }

  console.log(`\n曲风校验：${file}`);
  console.log(`规格: ${r.genre.name}（${r.genre.nameEn}）  BPM ${r.bpm}  主音 ${r.tonic}`);
  console.log(`乐器: ${r.instrumentsUsed.join(', ')}\n`);
  for (const c of r.checks) {
    const mark = c.pass ? '✓' : c.soft ? '!' : '✗';
    console.log(`  ${mark} ${c.check}  →  ${c.value}`);
    if (c.detail) console.log(`      ${c.detail}`);
  }
  const tail = [];
  if (r.failCount) tail.push(`${r.failCount} 项不通过`);
  if (r.softWarnings) tail.push(`${r.softWarnings} 项提醒（软指标）`);
  console.log(`\n${tail.length ? tail.join('，') : '全部通过'}\n`);
  process.exit(r.failCount ? 1 : 0);
}
