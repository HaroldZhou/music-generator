/**
 * 授权登记校验：确保 manifest 里每个 bank 都能追溯到一个「可商用 + 可再分发」的来源。
 * 用法：node tools/check_provenance.mjs  （退出码 0=通过，1=有未登记或不合规项）
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const man = JSON.parse(readFileSync(join(ROOT, 'src/config/manifest.json'), 'utf8'))
const reg = JSON.parse(readFileSync(join(ROOT, 'samples/SOURCES.json'), 'utf8'))
const problems = []
const bankIds = Object.keys(man.banks)
for (const b of bankIds) {
  const sid = reg.banks[b]
  if (!sid) { problems.push(`bank ${b} 未登记来源`); continue }
  const s = reg.sources[sid]
  if (!s) { problems.push(`bank ${b} 指向未定义来源 ${sid}`); continue }
  if (!s.license) problems.push(`${b}: 来源 ${sid} 缺 license`)
  if (!s.commercial) problems.push(`${b}: 来源 ${sid} 不允许商用`)
  if (!s.redistribution) problems.push(`${b}: 来源 ${sid} 不允许再分发`)
}
for (const b of Object.keys(reg.banks)) if (!man.banks[b]) problems.push(`SOURCES.json 登记了不存在的 bank ${b}`)
if (problems.length) {
  console.error('✗ 授权登记校验失败：')
  for (const p of problems) console.error('  - ' + p)
  process.exit(1)
}
console.log(`✓ 授权登记校验通过：${bankIds.length} 个 bank 全部映射到可商用、可再分发的来源`)
for (const [id, s] of Object.entries(reg.sources)) {
  const n = Object.values(reg.banks).filter(v => v === id).length
  console.log(`  ${String(id).padEnd(12)} ${String(n).padStart(2)} banks  ${s.license}`)
}
