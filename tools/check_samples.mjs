/**
 * 采样完整性检查：manifest 里登记的每个文件是否真的在磁盘上。
 *
 * 为什么需要它：`voice.mjs` 在采样取不到时会**静默落回正弦+三角波合成兜底**，
 * 于是"换一台机器 / 没拷 samples/ / 清理过目录"的后果不是报错，而是
 * "歌能出、但音色全错"，`verify` 的阈值又很宽（peak/RMS/Crest/静音率），
 * 一条都不会触发。这个检查把"静默降级"变成一条会在 `npm test` 里失败的命令。
 *
 * 用法：
 *   node tools/check_samples.mjs            # 缺任何一个都失败
 *   node tools/check_samples.mjs --warn     # 只报告不失败（探索/裁剪阶段用）
 *   node tools/check_samples.mjs --top 10   # 按 bank 列出缺失最多的前 10 个
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = join(ROOT, 'src', 'config', 'manifest.json');
const SAMPLES = join(ROOT, 'samples');

const argv = process.argv.slice(2);
const warnOnly = argv.includes('--warn');
const topIdx = argv.indexOf('--top');
const topN = topIdx >= 0 ? Math.max(1, parseInt(argv[topIdx + 1], 10) || 5) : 5;

if (!existsSync(MANIFEST)) {
  console.error(`缺少 ${MANIFEST}`);
  process.exit(2);
}
if (!existsSync(SAMPLES)) {
  console.error(`缺少采样目录 ${SAMPLES}（samples/ 不入库，需按 docs/sample-library.md 导入）`);
  process.exit(2);
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const rows = [];
let total = 0;
let missing = 0;
let bytes = 0;

for (const [bankId, bank] of Object.entries(manifest.banks)) {
  let m = 0;
  const examples = [];
  for (const s of bank.samples) {
    total++;
    const p = join(SAMPLES, bank.dir, s.f);
    if (!existsSync(p)) {
      missing++;
      m++;
      if (examples.length < 2) examples.push(s.f);
    } else {
      bytes += statSync(p).size;
    }
  }
  if (m) rows.push({ bankId, m, n: bank.samples.length, examples });
}

const pct = total ? (100 * missing) / total : 0;
console.log(`采样清单: ${Object.keys(manifest.banks).length} banks / ${total} files`);
console.log(`磁盘占用: ${(bytes / 1e9).toFixed(2)} GB`);
console.log(`缺失: ${missing} / ${total}（${pct.toFixed(2)}%）`);

if (rows.length) {
  rows.sort((a, b) => b.m - a.m);
  console.log(`缺失集中在 ${rows.length} 个 bank，前 ${Math.min(topN, rows.length)} 个：`);
  for (const r of rows.slice(0, topN)) {
    console.log(`  ${r.bankId.padEnd(12)} ${r.m}/${r.n}  例如 ${r.examples.join(', ')}`);
  }
  console.log('\n采集/导入步骤见 docs/sample-library.md；重扫清单用 `python tools/build_manifest.py`。');
  if (!warnOnly) process.exit(1);
} else {
  console.log('✓ 采样齐全');
}