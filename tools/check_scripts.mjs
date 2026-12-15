/**
 * 命令自检：文档里写的命令，是不是真的还能跑。
 *
 * 起因：`package.json` 里同时存在两个 `genre` 脚本——JSON 解析器不报错，
 * 后一个覆盖前一个，于是 README 里 `npm run genre -- out/trap.score.json guofengTrap`
 * 实际执行的是"渲染一首 genre_jRock"并忽略参数。这类事故没有任何现行检查能发现。
 *
 * 检查四项：
 *  1. `package.json` 的 scripts 里**没有同名键**（JSON.parse 看不到，必须扫原文）；
 *  2. 每个脚本里 `node <文件>` / `python <文件>` 指向的文件存在；
 *  3. 文档（README + docs/*.md）里出现的 `npm run <name>` 在 scripts 里存在；
 *  4. 文档里出现的 `node tools/...` / `node src/...` 路径存在（out/、samples/ 跳过，
 *     它们是产物/资产）。
 *
 * 用法：node tools/check_scripts.mjs          # 失败退出 1
 *       node tools/check_scripts.mjs --warn   # 只报告
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const warnOnly = process.argv.includes('--warn');
const problems = [];

/* 1. 同名键 */
const raw = readFileSync(join(ROOT, 'package.json'), 'utf8');
const seen = new Map();
for (const m of raw.matchAll(/^ {4}"([^"]+)"\s*:/gm)) {
  seen.set(m[1], (seen.get(m[1]) || 0) + 1);
}
for (const [k, n] of seen) if (n > 1) problems.push(`package.json 脚本重复定义: "${k}" ×${n}（后者会静默覆盖前者）`);

const pkg = JSON.parse(raw);
const scripts = pkg.scripts || {};

/* 2. 脚本内文件存在性 */
for (const [name, cmd] of Object.entries(scripts)) {
  const toks = cmd.split(/\s+/);
  for (let i = 0; i < toks.length; i++) {
    if (!['node', 'python', 'python3'].includes(toks[i])) continue;
    const f = toks[i + 1];
    if (!f || !/\.(mjs|js|py)$/.test(f)) continue;   // node tools/x.mjs <参数> 里的参数跳过
    if (!existsSync(join(ROOT, f))) problems.push(`脚本 "${name}" 引用了不存在的文件: ${f}`);
  }
}

/* 3/4. 文档中的命令 */
const docs = ['README.md'];
for (const f of readdirSync(join(ROOT, 'docs'))) if (f.endsWith('.md')) docs.push(join('docs', f));

const scriptNames = new Set(Object.keys(scripts));
for (const rel of docs) {
  const text = readFileSync(join(ROOT, rel), 'utf8');
  for (const m of text.matchAll(/npm (?:run )?([a-zA-Z0-9:_-]+)/g)) {
    const name = m[1];
    if (name === 'run' || name === 'install' || name === 'test') continue;
    // 占位符（文档里写 `npm run x` / `npm run <名字>`）不是真实命令，跳过
    if (!/^[a-z][a-z0-9:_-]{1,}$/.test(name)) continue;
    if (!scriptNames.has(name)) problems.push(`${rel}: 文档提到 \`npm run ${name}\`，但 scripts 里没有这个脚本`);
  }
  for (const m of text.matchAll(/node ((?:tools|src)\/[\w./-]+\.(?:mjs|js))/g)) {
    if (!existsSync(join(ROOT, m[1]))) problems.push(`${rel}: 文档提到 \`node ${m[1]}\`，但文件不存在`);
  }
}

if (!problems.length) {
  console.log(`✓ 命令自检通过（${scriptNames.size} 个脚本 / ${docs.length} 份文档）`);
  process.exit(0);
}
console.log(`发现 ${problems.length} 处文档/脚本问题：`);
for (const p of problems) console.log('  ✗ ' + p);
if (!warnOnly) process.exit(1);