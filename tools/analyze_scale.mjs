/**
 * 调式归属分析：把一首曲子的实际音高材料，拿去和各国调式模板做拟合。
 *
 * 解决的问题：一首用民乐音色写的曲子"听起来像日本"，到底是音阶真的用了都节，
 * 还是只是音色联想？光靠耳朵判断不了，得看音级分布。
 *
 * 方法：
 *  1. 音级直方图：按"时值 × 力度"加权，统计 12 个音级各占多少。旋律声部与伴奏声部分开统计
 *     ——旋律的调式决定"听起来像哪个国家"，伴奏只决定和声色彩。
 *  2. 调式拟合：对每个候选调式（含 12 个移调）算交叉熵。调内音得高概率、调外音得极低概率，
 *     所以"能覆盖全部材料的最小的音阶"胜出，自带奥卡姆剃刀。
 *     注意：互为调式的音阶（D 自然小调 = F 大调 = G 多利亚）音级集合完全相同，
 *     交叉熵必然并列——**音阶集合定不了调式，主音才定调式**。所以并列会被合并显示。
 *  3. 反证表：每个候选调式"表示不了"多少材料，具体是哪些音。这比拟合分更能说明问题。
 *  4. 骨架检验：材料有多少落在五声骨架（宫商角徵羽）上，多少落在偏音上。
 *  5. 旋律音程：相邻音的跨度分布，看是级进还是跳进、半音发生在哪两个音之间。
 *
 * 用法：
 *   node tools/analyze_scale.mjs out/trap.score.json --tonic 2
 *   node tools/analyze_scale.mjs out/trap.score.json --tonic 2 --json
 */

import { readFileSync } from 'node:fs';

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const flatKey = new Set([1, 3, 6, 8, 10]);
/** 显示用音名：升降号都给出，避免"D#"被误读成三级音 */
const NAME = (pc) => {
  const i = ((pc % 12) + 12) % 12;
  return flatKey.has(i) ? `${FLAT[i]}/${SHARP[i]}` : SHARP[i];
};
const shortName = (pc) => SHARP[((pc % 12) + 12) % 12];

/* ── 调式模板 ─────────────────────────────────────────────────────────────
 * 全部用"相对主音的半音数"表示，0 = 主音。
 */
const SCALE_LIB = [
  // 中国五声：同一个五声集合，换主音就是换调式
  { id: 'cn-gong', name: '中国五声·宫调式', set: [0, 2, 4, 7, 9], family: '中国' },
  { id: 'cn-shang', name: '中国五声·商调式', set: [0, 2, 5, 7, 10], family: '中国' },
  { id: 'cn-jue', name: '中国五声·角调式', set: [0, 3, 5, 8, 10], family: '中国' },
  { id: 'cn-zhi', name: '中国五声·徵调式', set: [0, 2, 5, 7, 9], family: '中国' },
  { id: 'cn-yu', name: '中国五声·羽调式', set: [0, 3, 5, 7, 10], family: '中国' },
  // 中国七声
  { id: 'cn-qingyue', name: '中国七声·清乐', set: [0, 2, 4, 5, 7, 9, 11], family: '中国' },
  { id: 'cn-yayue', name: '中国七声·雅乐', set: [0, 2, 4, 6, 7, 9, 11], family: '中国' },
  { id: 'cn-yanyue', name: '中国七声·燕乐', set: [0, 2, 4, 5, 7, 9, 10], family: '中国' },
  // 日本
  { id: 'jp-miyako', name: '日本·都节音阶', set: [0, 1, 5, 7, 8], family: '日本' },
  { id: 'jp-ritsu', name: '日本·律音阶', set: [0, 2, 5, 7, 9], family: '日本' },
  { id: 'jp-ryukyu-a', name: '日本·琉球音阶(A)', set: [0, 4, 5, 7, 11], family: '日本' },
  { id: 'jp-ryukyu-b', name: '日本·琉球音阶(B)', set: [0, 4, 5, 7, 10], family: '日本' },
  { id: 'jp-minyo', name: '日本·民谣音阶', set: [0, 2, 3, 5, 7, 8], family: '日本' },
  // 西方
  { id: 'west-nat-min', name: '西方·自然小调', set: [0, 2, 3, 5, 7, 8, 10], family: '西方' },
  { id: 'west-harm-min', name: '西方·和声小调', set: [0, 2, 3, 5, 7, 8, 11], family: '西方' },
  { id: 'west-mel-min', name: '西方·旋律小调', set: [0, 2, 3, 5, 7, 9, 11], family: '西方' },
  { id: 'west-major', name: '西方·大调', set: [0, 2, 4, 5, 7, 9, 11], family: '西方' },
  { id: 'west-dorian', name: '西方·多利亚', set: [0, 2, 3, 5, 7, 9, 10], family: '西方' },
  { id: 'west-phrygian', name: '西方·弗里几亚', set: [0, 1, 3, 5, 7, 8, 10], family: '西方' },
];

const PENTA_MODES = {
  宫: [0, 2, 4, 7, 9],
  商: [0, 2, 5, 7, 10],
  角: [0, 3, 5, 8, 10],
  徵: [0, 2, 5, 7, 9],
  羽: [0, 3, 5, 7, 10],
};
const PIANYIN_ROLE = { 5: '清角', 6: '变徵', 10: '闰', 11: '变宫' };

/** 各调式下，相对主音的每个度数叫什么名字（宫商角徵羽） */
const MODE_DEGREE_NAME = {
  宫: { 0: '宫', 2: '商', 4: '角', 7: '徵', 9: '羽' },
  商: { 0: '商', 2: '角', 5: '徵', 7: '羽', 10: '宫' },
  角: { 0: '角', 3: '徵', 5: '羽', 8: '宫', 10: '商' },
  徵: { 0: '徵', 2: '羽', 5: '宫', 7: '商', 9: '角' },
  羽: { 0: '羽', 3: '宫', 5: '商', 7: '角', 10: '徵' },
};

const DRUM_HINT = /kit|drum|kick|snare|hat|perc|cong|taiko|shaker|clap|impact/i;
const isDrum = (inst) => DRUM_HINT.test(inst || '');

/* ── 直方图 ───────────────────────────────────────────────────────────── */

function histogram(notes) {
  const w = new Array(12).fill(0);
  const c = new Array(12).fill(0);
  for (const n of notes) {
    const pc = ((n.midi % 12) + 12) % 12;
    const dur = Math.max(0.02, n.dur || 0.1);
    const v = n.vel == null ? 0.6 : n.vel;
    w[pc] += dur * (0.25 + v);
    c[pc] += 1;
  }
  const total = w.reduce((a, b) => a + b, 0) || 1;
  return { w, c, total };
}

/* ── 拟合 ─────────────────────────────────────────────────────────────── */

function fitScales(w, total, EPS = 0.02) {
  const out = [];
  for (const sc of SCALE_LIB) {
    for (let root = 0; root < 12; root++) {
      const pcs = new Set(sc.set.map((d) => (d + root) % 12));
      let ll = 0;
      let inW = 0;
      const missing = [];
      for (let pc = 0; pc < 12; pc++) {
        const p = w[pc] / total;
        if (p <= 0) continue;
        const prob = pcs.has(pc) ? (1 - EPS) / pcs.size : EPS / 12;
        ll += p * Math.log(prob);
        if (pcs.has(pc)) inW += w[pc];
        else missing.push({ pc, pct: +(p * 100).toFixed(1) });
      }
      missing.sort((a, b) => b.pct - a.pct);
      out.push({
        id: sc.id,
        name: sc.name,
        family: sc.family,
        size: sc.set.length,
        key: [...pcs].sort((a, b) => a - b).join(','),
        root,
        rootName: shortName(root),
        coverage: +(inW / total).toFixed(4),
        logLik: +ll.toFixed(4),
        missing,
      });
    }
  }
  return out;
}

/* ── 主分析 ───────────────────────────────────────────────────────────── */

export function analyzeScale(score, opt = {}) {
  const all = (score.notes || []).filter((n) => n && Number.isFinite(n.midi) && !isDrum(n.inst));
  if (!all.length) throw new Error('no pitched notes');

  // 主音：默认取"时值权重最大的最低音区"——低音声部通常落在主音或属音
  let tonic = opt.tonic;
  if (tonic == null) {
    const sorted = [...all].sort((a, b) => a.midi - b.midi);
    const floor = sorted[Math.floor(sorted.length * 0.08)].midi;
    const lows = all.filter((n) => n.midi <= floor + 2);
    const h = histogram(lows);
    tonic = h.w.indexOf(Math.max(...h.w));
  }
  tonic = ((tonic % 12) + 12) % 12;

  const H = histogram(all);
  const fits = fitScales(H.w, H.total);

  // 同一音级集合只留一条（互为调式的音阶交叉熵必然相同）
  const byKey = new Map();
  for (const f of fits) {
    const cur = byKey.get(f.key);
    if (!cur || f.logLik > cur.logLik) byKey.set(f.key, { ...f, aliases: cur ? [...cur.aliases, cur] : [] });
    else cur.aliases.push(f);
  }
  const uniq = [...byKey.values()].sort((a, b) => b.logLik - a.logLik);

  // 反证表：关注几个关键候选，把"表示不了哪些音"摊开
  const FOCUS = ['jp-miyako', 'jp-ryukyu-a', 'jp-ryukyu-b', 'jp-ritsu', 'cn-yu', 'cn-gong', 'west-nat-min', 'west-harm-min'];
  const falsify = FOCUS.map((id) => {
    const cands = fits.filter((f) => f.id === id);
    // 允许用户指定主音，也给出全局最优移调
    const atTonic = cands.find((f) => f.root === tonic) || cands[0];
    const best = cands.reduce((a, b) => (b.logLik > a.logLik ? b : a));
    return {
      id,
      name: atTonic.name,
      atTonic: { root: atTonic.rootName, coverage: atTonic.coverage, logLik: atTonic.logLik, missing: atTonic.missing.slice(0, 4) },
      best: { root: best.rootName, coverage: best.coverage, logLik: best.logLik },
    };
  });

  // 五声骨架：五种调式都试，看材料最贴合哪一种
  const deg = new Array(12).fill(0);
  for (let pc = 0; pc < 12; pc++) deg[(pc - tonic + 12) % 12] = H.w[pc];
  const degTotal = deg.reduce((a, b) => a + b, 0) || 1;
  const pentaFit = Object.entries(PENTA_MODES).map(([mode, set]) => {
    const w = set.reduce((a, d) => a + deg[d], 0);
    return { mode, pct: +((w / degTotal) * 100).toFixed(1), set };
  }).sort((a, b) => b.pct - a.pct);
  const bestPenta = pentaFit[0];

  const modeNames = MODE_DEGREE_NAME[bestPenta.mode] || {};
  const degreeProfile = deg.map((v, d) => ({
    degree: d,
    name: NAME((tonic + d) % 12),
    pct: +((v / degTotal) * 100).toFixed(1),
    count: H.c[(tonic + d) % 12],
    role: modeNames[d] ? `五声·${modeNames[d]}` : PIANYIN_ROLE[d] || '调外音',
  }));

  // 旋律 vs 伴奏：分开算，因为"像哪国"是旋律决定的
  const MELODIC = /xiao|guzheng|erhu|suona|fl|afl|vln|ob|cl|saw|lead|glock|piano|ep|cp80|harp|trp|hn/i;
  const melNotes = all.filter((n) => MELODIC.test(n.inst || ''));
  const melH = histogram(melNotes.length ? melNotes : all);
  const melDeg = new Array(12).fill(0);
  for (let pc = 0; pc < 12; pc++) melDeg[(pc - tonic + 12) % 12] = melH.w[pc];
  const melTotal = melDeg.reduce((a, b) => a + b, 0) || 1;

  // 按乐器分别出音级集合——最容易看出"两个调"的问题
  const perInst = new Map();
  for (const n of all) {
    if (!perInst.has(n.inst)) perInst.set(n.inst, []);
    perInst.get(n.inst).push(n);
  }
  const instProfile = [...perInst.entries()].map(([inst, arr]) => {
    const h = histogram(arr);
    const pcs = h.w.map((v, pc) => ({ pc, v, pct: v / h.total })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
    return {
      inst,
      notes: arr.length,
      range: [Math.min(...arr.map((n) => n.midi)), Math.max(...arr.map((n) => n.midi))],
      pitchClasses: pcs.map((x) => ({ name: NAME(x.pc), pct: +(x.pct * 100).toFixed(1) })),
      chroma: pcs.slice(0, 8).map((x) => x.pc),
    };
  }).sort((a, b) => b.notes - a.notes);

  // 旋律音程
  const byInst = new Map();
  for (const n of melNotes) {
    if (!byInst.has(n.inst)) byInst.set(n.inst, []);
    byInst.get(n.inst).push(n);
  }
  const intervalHist = {};
  const semitonePairs = {};
  let step = 0, leap = 0, semi = 0, up = 0, down = 0, sumAbs = 0;
  for (const [, arr] of byInst) {
    arr.sort((a, b) => a.start - b.start);
    for (let i = 1; i < arr.length; i++) {
      const d = arr[i].midi - arr[i - 1].midi;
      if (d === 0) continue;
      const a = Math.abs(d);
      intervalHist[a] = (intervalHist[a] || 0) + 1;
      sumAbs += a;
      if (a === 1) {
        semi++;
        const k = [shortName(arr[i - 1].midi), shortName(arr[i].midi)].sort().join('–');
        semitonePairs[k] = (semitonePairs[k] || 0) + 1;
      }
      if (a <= 2) step++; else leap++;
      if (d > 0) up++; else down++;
    }
  }
  const ivTotal = step + leap || 1;

  return {
    file: score.name || '',
    tonic: NAME(tonic),
    tonicPc: tonic,
    notesAnalyzed: all.length,
    topScales: uniq.slice(0, 8).map((f) => ({
      name: f.name, family: f.family, root: f.rootName,
      coverage: f.coverage, logLik: f.logLik,
      alsoRead: f.aliases.filter((a) => a.root === tonic).map((a) => `${a.name}(${a.rootName})`),
    })),
    byFamily: ['中国', '日本', '西方'].map((fam) => {
      const b = uniq.filter((f) => f.family === fam)[0];
      return b ? { family: fam, name: b.name, root: b.rootName, coverage: b.coverage, logLik: b.logLik } : null;
    }).filter(Boolean),
    falsify,
    skeleton: {
      bestPentatonicMode: bestPenta.mode,
      pentatonicPct: bestPenta.pct,
      pentaRanking: pentaFit.map((p) => ({ mode: p.mode, pct: p.pct })),
    },
    degreeProfile,
    melody: {
      instruments: [...byInst.keys()],
      degreePct: melDeg.map((v, d) => ({ degree: d, name: NAME((tonic + d) % 12), pct: +((v / melTotal) * 100).toFixed(1) })),
      intervals: Object.entries(intervalHist).map(([k, v]) => ({ semitones: +k, count: v, pct: +((v / ivTotal) * 100).toFixed(1) })).sort((a, b) => a.semitones - b.semitones),
      stepPct: +((step / ivTotal) * 100).toFixed(1),
      leapPct: +((leap / ivTotal) * 100).toFixed(1),
      semitonePct: +((semi / ivTotal) * 100).toFixed(1),
      semitonePairs: Object.entries(semitonePairs).map(([k, v]) => ({ pair: k, count: v })).sort((a, b) => b.count - a.count).slice(0, 6),
      upPct: +((up / ivTotal) * 100).toFixed(1),
      downPct: +((down / ivTotal) * 100).toFixed(1),
      avgAbsInterval: +(sumAbs / ivTotal).toFixed(2),
    },
    instruments: instProfile,
  };
}

/* ── CLI ───────────────────────────────────────────────────────────────── */

if (process.argv[1] && process.argv[1].endsWith('analyze_scale.mjs')) {
  const file = process.argv[2];
  if (!file) {
    console.error('用法: node tools/analyze_scale.mjs <score.json> [--tonic 2] [--json]');
    process.exit(1);
  }
  const ti = process.argv.indexOf('--tonic');
  const opt = {};
  if (ti > 0) opt.tonic = parseInt(process.argv[ti + 1], 10);
  const r = analyzeScale(JSON.parse(readFileSync(file, 'utf8')), opt);

  if (process.argv.includes('--json')) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }

  console.log(`\n文件: ${file}   主音: ${r.tonic}   分析音数: ${r.notesAnalyzed}`);

  console.log('\n【音级分布】相对主音，按权重');
  for (const d of r.degreeProfile) {
    if (d.count === 0) continue;
    console.log(`  ${String(d.degree).padStart(2)}度 ${d.name.padEnd(7)} ${String(d.pct).padStart(5)}% ${String(d.count).padStart(4)}音  ${d.role.padEnd(6)} ${'█'.repeat(Math.round(d.pct / 1.2))}`);
  }

  console.log(`\n【五声骨架】最贴合: ${r.skeleton.bestPentatonicMode}调式 ${r.skeleton.pentatonicPct}%`);
  console.log(`  五种调式排名: ${r.skeleton.pentaRanking.map((p) => `${p.mode}${p.pct}%`).join('  ')}`);

  console.log('\n【调式拟合】交叉熵越大越贴合（互为调式的音阶会并列）');
  for (const f of r.topScales) {
    const also = f.alsoRead.length ? `  ≡ ${f.alsoRead.join(' / ')}` : '';
    console.log(`  ${f.logLik.toFixed(3).padStart(8)}  ${f.name.padEnd(18)} 主音 ${f.root.padEnd(3)} 覆盖 ${(f.coverage * 100).toFixed(1)}%${also}`);
  }

  console.log('\n【反证表】该调式表示不了的音');
  for (const f of r.falsify) {
    const miss = f.atTonic.missing.map((m) => `${NAME(m.pc)} ${m.pct}%`).join(', ') || '无';
    console.log(`  ${f.name.padEnd(18)} @${f.atTonic.root.padEnd(3)} 覆盖 ${(f.atTonic.coverage * 100).toFixed(1).padStart(5)}%  缺: ${miss}`);
  }

  console.log('\n【各乐器音级】按音数排序');
  for (const it of r.instruments.slice(0, 8)) {
    console.log(`  ${it.inst.padEnd(9)} ${String(it.notes).padStart(4)}音 [${it.range[0]}-${it.range[1]}]  ${it.pitchClasses.slice(0, 7).map((p) => p.name).join(' ')}`);
  }

  console.log('\n【旋律音程】');
  console.log(`  级进(≤2半音) ${r.melody.stepPct}%   跳进 ${r.melody.leapPct}%   半音 ${r.melody.semitonePct}%`);
  console.log(`  上行 ${r.melody.upPct}%   下行 ${r.melody.downPct}%   平均跨度 ${r.melody.avgAbsInterval} 半音`);
  if (r.melody.semitonePairs.length) console.log(`  半音出现在: ${r.melody.semitonePairs.map((p) => `${p.pair}×${p.count}`).join('  ')}`);
  console.log('');
}
