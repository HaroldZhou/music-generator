import { readFileSync, writeFileSync } from 'node:fs';
const man = JSON.parse(readFileSync('src/config/manifest.json', 'utf8'));
const reg = JSON.parse(readFileSync('samples/SOURCES.json', 'utf8'));
const rows = []; let total = 0;
for (const b of Object.keys(man.banks)) {
  const info = man.banks[b];
  const roots = [...new Set(info.samples.map(s => s.midi).filter(x => x != null))].sort((a, b) => a - b);
  const vels = new Set(info.samples.map(s => s.vel)).size;
  const rrs = new Set(info.samples.map(s => s.rr)).size;
  const src = reg.sources[reg.banks[b]];
  total += info.samples.length;
  rows.push('| \`' + b + '\` | \`' + info.dir + '\` | ' + reg.banks[b] + ' | ' + (src ? src.license : '?') + ' | ' + info.samples.length + ' | ' + (roots.length ? roots[0] + '–' + roots[roots.length-1] : '固定音高') + ' | ' + vels + ' | ' + rrs + ' |');
}
const L = ['# 采样来源与授权登记（当前库）','','> 由 tools/gen_provenance.mjs 从 src/config/manifest.json 与 samples/SOURCES.json 生成。','> 校验：node tools/check_provenance.mjs','','## 总览','', '- bank 数：**' + Object.keys(man.banks).length + '**', '- 采样文件：**' + total + '**', '- 授权：见来源汇总；当前含 CC0-1.0 与 Iowa 站点无限制声明','', '## 来源汇总','', '| 来源 | 名称 | 许可 | banks |','|---|---|---|---|'];
for (const [id, s] of Object.entries(reg.sources)) {
  const n = Object.values(reg.banks).filter(v => v === id).length;
  L.push('| ' + id + ' | ' + s.name + ' | ' + s.license + ' | ' + n + ' |');
}
L.push('', '## 逐 bank 登记', '', '| bank | 目录 | 来源 | 许可 | 文件 | MIDI 音域 | 力度层 | RR |', '|---|---|---|---|---|---|---|---|', ...rows, '', '## 修改说明', '- VCSL：裁尾、24→16bit、末尾淡出。', '- VSCO-2-CE：按编制筛选，八度记法 +12 修正。', '- Iowa MIS：24/96 AIFF → 44.1k/16bit WAV，低通重采样，统一命名。', '', '## 致谢', '感谢 Versilian Studios（VCSL / VSCO-2-CE，CC0）与 University of Iowa MIS 公开采样。', '');
writeFileSync('docs/sample-provenance.md', L.join('\n') + '\n');
console.log('wrote docs/sample-provenance.md banks=' + rows.length + ' files=' + total);
