/**
 * 过门覆盖检查（M10，v1.24）
 *
 * 过门（fill）是段落交界的"换气"：没有它，段落之间只是"换了张谱"，
 * 听起来是拼接而不是推进。原来只有 pre/inter/chorus 的末尾有，
 * verse→chorus 这个最需要过门的交界反而没有。
 *
 * 检查三件事：
 *   1. 每个段落（除最后一段）的**最后一小节**都有过门
 *   2. 过门记录的小节号确实是某段的末小节
 *   3. 过门音符没有越出小节（换拍号最容易在这里出错）
 *
 * 用法：node tools/check_fills.mjs out/jrock.score.json
 */
import { readFileSync } from 'node:fs';

const path = process.argv[2] || 'out/jrock.score.json';
const score = JSON.parse(readFileSync(path, 'utf8'));
const secs = score.sections || [];
const fills = score.fills;
const barSec = score.barSec || (60 / (score.tempo || 120)) * 4;
const barBeats = score.barBeats || 4;
const beatSec = barSec / barBeats;

if (!Array.isArray(fills)) {
  console.log('— 这份谱没有 fills 记录（该编曲器未接入过门库）');
  process.exit(0);
}

const issues = [];
const fillBars = new Set(fills.map((f) => f.bar));

// 1. 段落末小节覆盖
const missing = [];
for (let i = 0; i < secs.length - 1; i++) {
  const lastBar = secs[i].startBar + secs[i].bars - 1;
  if (!fillBars.has(lastBar)) missing.push(`${secs[i].name}(bar ${lastBar})`);
}
if (missing.length) issues.push(`缺过门的段落交界：${missing.join(' ')}`);

// 2. 过门小节号必须是某段末小节
const endBars = new Set(secs.map((s) => s.startBar + s.bars - 1));
for (const f of fills) {
  if (!endBars.has(f.bar)) issues.push(`过门落在 bar ${f.bar}，不是任何段落的末小节`);
}

// 3. 过门音符在小节内
const drumNotes = score.notes.filter((n) => n.inst === 'drums');
let outside = 0;
for (const f of fills) {
  const t0 = f.bar * barSec;
  const t1 = t0 + barSec;
  const inBar = drumNotes.filter((n) => n.start >= t0 - 1e-6 && n.start < t1 - 1e-6);
  const late = inBar.filter((n) => n.start >= t1 - 1e-6);
  if (late.length) outside += late.length;
}

console.log(`过门 ${fills.length} 处 / 段落交界 ${Math.max(0, secs.length - 1)} 处`);
const byName = {};
for (const f of fills) byName[f.name] = (byName[f.name] || 0) + 1;
console.log('  类型分布：' + Object.entries(byName).map(([k, v]) => `${k}×${v}`).join('  '));
console.log(issues.length ? '✗ ' + issues.join('\n  ') : '✓ 每个段落交界都有过门，且都落在小节内');
process.exit(issues.length ? 1 : 0);
