/**
 * 织体密度曲线（M15，v1.24）
 *
 * 密度 = 每小节音符数（含所有声部）。这是"配器密度"，不是响度——
 * 响度由 renderer 的 gain riding 管，密度由编曲层决定。两者分开之后，
 * "副歌更满"和"副歌更响"才能分别调。
 *
 * 为什么要显式声明目标：密度是编曲表的**涌现结果**，改一个 GTR 落点就会变。
 * 没有目标值时，"预副歌有没有把密度推起来"只能靠听——实测 v1.23 的预副歌
 * 57.5 vs 主歌 53.5（只差 7%），"蓄力"根本没发生，但没有任何指标报出来。
 *
 * 用法：
 *   node tools/analyze_density.mjs out/jrock.score.json
 */
import { readFileSync } from 'node:fs';

/**
 * 目标区间（每小节音符数，**按 4/4 标定**）。
 * 换成 3/4 时整条曲线按 barBeats/4 缩放：3/4 的小节只有 3 拍，
 * 同样多的八分音符自然只有 4/4 的 3/4（实测 65.8 / 91.0 = 0.72）。
 * 不缩放的话 3/4 会被判成"整首都偏低"，而那只是小节短了。
 */
const TARGET = {
  intro: [18, 36],
  verse: [44, 62],
  pre: [56, 80],
  chorus: [82, 106],
  inter: [38, 56],
  bridge: [28, 46],
  outro: [28, 46],
};

/** 段落角色 → 目标类别（chorus2/chorus3 都归 chorus） */
function kindOf(role) {
  if (/^chorus/.test(role)) return 'chorus';
  if (/^verse/.test(role)) return 'verse';
  if (/^pre/.test(role)) return 'pre';
  return role;
}

const path = process.argv[2] || 'out/jrock.score.json';
const score = JSON.parse(readFileSync(path, 'utf8'));
const barSec = score.barSec || (60 / (score.tempo || 120)) * 4;
const barBeats = score.barBeats || 4;
// 复合拍（6/8、12/8）再降一档：吉他落在大拍上（2 下/小节），
// 密度天然比 4/4 低 10–12%（实测副歌 59.8 vs 91.0 的 3/4 折算值 68）。
const COMPOUND = /^(6|12)\/8$/.test(score.meter || '4/4') ? 0.88 : 1;
const SCALE = (barBeats / 4) * COMPOUND;
const secs = score.sections || [];
if (!secs.length) {
  console.error('score 里没有 sections，无法分段落统计');
  process.exit(2);
}

const rows = [];
for (const sec of secs) {
  const t0 = sec.startBar * barSec;
  const t1 = (sec.startBar + sec.bars) * barSec;
  const notes = score.notes.filter((n) => n.start >= t0 - 1e-6 && n.start < t1 - 1e-6);
  const per = notes.length / sec.bars;
  const layers = new Set(notes.map((n) => n.inst));
  // score.sections 只落盘 name/bars/startBar（role 是编曲器内部的），
  // 所以按名字归类比读 role 稳。
  rows.push({ name: sec.name, role: sec.role || sec.name, bars: sec.bars, per, layers });
}

console.log('段落        小节  音符/小节  层数  目标区间      判定');
let bad = 0;
for (const r of rows) {
  const k = kindOf(r.role);
  const t0t = TARGET[k];
  const t = t0t ? [Math.round(t0t[0] * SCALE), Math.round(t0t[1] * SCALE)] : null;
  let verdict = '—';
  if (t) {
    if (r.per < t[0]) { verdict = `偏低（<${t[0]}）`; bad++; }
    else if (r.per > t[1]) { verdict = `偏高（>${t[1]}）`; bad++; }
    else verdict = '✓';
  }
  console.log(
    r.name.padEnd(11) + String(r.bars).padStart(4) + r.per.toFixed(1).padStart(10) +
    String(r.layers.size).padStart(6) + '  ' + (t ? `${t[0]}–${t[1]}` : '—').padEnd(13) + verdict,
  );
}

/* 曲线形状：副歌 > 预副歌 > 主歌 > 桥段/间奏。这是"能量曲线"在密度上的投影。 */
const avg = (re) => {
  const xs = rows.filter((r) => re.test(r.role)).map((r) => r.per);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
};
const A = {
  chorus: avg(/^chorus/),
  pre: avg(/^pre/),
  verse: avg(/^verse/),
  bridge: avg(/^bridge/),
  inter: avg(/^inter/),
};

const shape = [];
const need = (label, a, b) => {
  if (a == null || b == null) return;
  const ok = a > b;
  shape.push(`${ok ? '✓' : '✗'} ${label} ${a.toFixed(1)} ${ok ? '>' : '≤'} ${b.toFixed(1)}`);
  if (!ok) bad++;
};
need('副歌 > 预副歌', A.chorus, A.pre);
need('预副歌 > 主歌', A.pre, A.verse);
need('主歌 > 桥段', A.verse, A.bridge);
need('主歌 > 间奏', A.verse, A.inter);

console.log('\n曲线形状（能量在密度上的投影）');
for (const s of shape) console.log('  ' + s);

console.log(bad ? `\n✗ ${bad} 项不符合` : '\n✓ 密度曲线符合预期');
process.exit(bad ? 1 : 0);
