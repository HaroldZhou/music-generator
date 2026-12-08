# 优化剩余空间评估与下一轮路线（2026-12-07）

> 结论：还有，而且空间不小。但已经不是「补功能」，而是「把已有能力用起来 + 补声音质感 + 补生产链」。
> 以下全部基于实测数据，不用感觉判断。

## 1. 已经封顶、不必再折腾的部分
| 项 | 状态 |
|---|---|
| 采样授权与来源登记 | 59 banks 全部可商用/可再分发，`check_provenance` 通过 |
| 乐理底层 | 292 项断言全过（音名/音阶/和弦/转位/功能/次级属/转调/声部检查/节奏） |
| 编曲审计 | 10 项检查；流行编曲与大师级基准 final 均 failCount=0 |
| 结构模板 | `arrangement-templates.json` 已有抒情/R&B/电影三套 |

**这些不是瓶颈了。** 再写更多文档、再加更多采样而不使用，收益很低。

## 2. 实测出的真实缺口

| 维度 | 实测 | 缺口 |
|---|---|---|
| 乐器使用率 | 45 件注册，编曲器实际调用 **25 件** | **20 件闲置**（含新加的 bcl/btbn/afl/bfl/marimba/vibes/gong/crotales/egtr/ebass 与 epiano/harp/glock/brass 等） |
| bank 重复音 | 59 banks 中 **26 个无 RR**（44%）；5 个单力度层 | 已使用的 bank 里 **14 个无 RR**：piano、cymbal、vlaSus、flSus、obSus、clSus、bsnSus、hnSus、tptSus、piccSus、piccStac、tbnSus、tubaSus、shaker |
| 编曲器 | 仍是固定 sections + 固定层 | 手册/模板尚未数据化进 composer |
| 乐理工具 | 292 断言可用，但编曲器未调用 | 生成后没有自动跑声部检查/功能分析 |
| 母带 | 只有软限幅 | 无压缩/响度链；流行 RMS −11.8dB，基准 −16.2dB（偏动态） |
| 输入输出 | 只能 CLI 渲固定两首 | 无 MIDI/乐谱导入、无分轨导出 |
| 音频层验证 | 符号层审计 | 不能测掩蔽/相位/响度 |
| 工程化 | 无 git、无 CI、无代码 LICENSE；采样重建依赖外部路径 | 协作与复现风险 |

## 3. 优先级清单（P0/P1/P2）

| 优先级 | 任务 | 为什么 | 验收标准 | 工作量 |
|---|---|---|---|---|
| **P0-1** | 把 10 件已入库新乐器接进 pop/orchestra 编曲器（bcl/btbn/afl/bfl/marimba/vibes/gong/crotales/egtr/ebass） | 20/45 闲置 = 之前所有采样投入没变现 | 编曲器实际使用 ≥35 件；审计 failCount=0 | 中 |
| **P0-2** | 优先补 14 个已用无 RR bank：先做 5 个（piano、vlaSus、flSus、tptSus、hnSus） | 无 RR = 重复音机关枪，是「不像大师」的最直接原因之一 | 5 个 bank RR ≥2（真 RR 或明确标注的伪 RR） | 中 |
| **P0-3** | 把 `arrangement-templates.json` 接进 composer（sections→roles 数据驱动） | 手册规则目前只在文档里，代码还是硬的 | 用模板渲 3 首（抒情/R&B/电影）并审计通过 | 中 |
| **P1-1** | 母带加轻压缩 + 响度目标 | 现在动态偏大、响度偏小，听感不够「成品」 | 流行 RMS −12～−14dB、峰值 <0.99、无泵感 | 低 |
| **P1-2** | 编曲后自动跑 `checkVoiceLeading` + 功能分析 | 工具已写好，但没人调用 | 每次渲染输出声部问题报告 | 低 |
| **P1-3** | 加入 MIDI/乐谱导入 + 分轨导出 | 没有外部输入就无法「按别人的谱测试」 | 能读一个标准 MIDI 并分轨 | 中 |
| **P2-1** | 和弦-音阶张力评分、七和弦共同和弦、转调 pivot 自动选取 | 乐理工具的下一个层级 | 新增 ≥30 断言 + 1 个示例 | 中 |
| **P2-2** | 音频层掩蔽/相位/响度检查 | 符号层审计不够 | 与 A/B 听感至少 1 次一致 | 高 |
| **P2-3** | git/CI/LICENSE、采样重建脚本修复 | 工程可复现 | 新机器可 `npm run` 全链 | 中 |

## 4. 建议的三天冲刺

| 天 | 动作 | 交付 |
|---|---|---|
| Day 1 | P0-1：先接 6 件（bcl/afl/egtr/ebass/marimba/vibes）进编曲器 | 新版流行曲 + 审计 failCount=0 |
| Day 2 | P0-2：做 piano/vlaSus/flSus/tptSus/hnSus 的 RR 或伪 RR；A/B 听 | 5 个 bank 的 RR 报告 |
| Day 3 | P1-1 + P0-3：母带压缩 + 模板进作曲家 | 3 模板各 1 首，RMS 达标 |

## 5. 不建议现在做的
- 继续下载更多采样（已有 59 banks/2154 文件，20 件没用）；
- 继续扩充乐理函数（292 断言够用，先把工具接进编曲）；
- 继续写文档（手册/API/报告已齐）。

## 6. 实测依据
- `node tools/audit_arrangement.mjs`：两首 final failCount=0；
- `node tools/verify_theory.mjs`：292/292；
- 乐器使用率与 bank RR：脚本读取 `instruments.mjs` + `manifest.json` 实测；
- 采样体积约 1.7GB，59 banks / 2154 files。


## 7. P0-1 进度（2026-12-07 已完成）

- 流行编曲器：8 件 → **15 件**（新增 harp/epiano/egtr/ebass/marimba/vibes/glock/bcl/afl/perc；移除合成器 pad/lead）。
- 交响编曲器：17 件 → **25 件**（新增 bcl/afl/marimba/vibes/gong/crotales/xyl/tubbell）。
- 两套编曲器合并使用 **36/45** 件乐器（原 25/45）。
- 流行曲 117.5s，审计 failCount=0（同带同拍 2.6%、单八度超载 12.8%、密度对比 4.33 倍）。
- 仍未使用 9 件：pad/lead/synthbass（合成器）、brass、svln、btbn、bfl、bd、snare。
