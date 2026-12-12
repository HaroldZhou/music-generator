# music-generator

真实乐器采样驱动的音乐生成引擎。从 RuneSurvivor 里把音乐生成部分整块抽出、**推倒重写**：
旧版的"21 个合成音色 + 少量 one-shot 采样点缀"方案全部废弃，不留兼容层。

**v1.1 的重点不是加功能，而是解决"像新手"**：旋律从"逐小节循环动机"改成有句法的发展，
演奏法（连奏/颤音/滑音/力度弧线）从手写谱抽成按乐器族自动执行的规则，母带从"软削波"换成
真压缩 + 前视限幅 + 响度目标。四首曲子的指标见下方验收表。

**v1.17 补上了 O11 剩下的一半：高频连续性。**

v1.15 把占空比追到 82%（参照 90%）之后卡住，当时的结论是"主歌比副歌高频低 5.6dB，
是编曲风格 + close-mic 采样没有 overhead，混音修不了"。这个判断只对了一半——
主歌缺的不是**响度**，是**持续高频**：八分闭镲 357ms 一击、闭镲 90ms 就衰完，
中间 267ms 是空的，房间声只填了一半。

两刀，都**不加音符、不改配器表**：

1. **主歌/预副歌的开镲落点从"第 3 拍"改成"第 2、4 拍的反拍"**（1.5 / 3.5）。
   开镲自然衰减 0.5s 以上，落在反拍上正好把"闭镲尾巴 → 下一击"的缝接起来。
   这是摇滚鼓手最标准的反拍开镲（军鼓落 2、4 之后抬一下），不是为了指标硬塞的。
2. **副歌的反 16 分闭镲改 ghost note**（0.346 → 0.294）。副歌是 16 分闭镲（11.2 击/秒），
   全部同力度就是"机关枪"；真实鼓手是 8 分重音 + 中间 16 分虚打。

结果（参照括号内）：

| 指标 | v1.16 | v1.17 | 参照 |
|---|---|---|---|
| 高频 200ms 抖动 | 9.2 dB | **8.0** | 7.8 |
| 高频占空比 | 82% | **92%** | 90% |
| 高频斜率 | −6.4 dB/oct | **−7.0** | −8.5 |
| 起音/秒 | 7.61 | **7.51** | 5.71 |
| 谱质心 | 275 | 273 | 260 |
| 4kHz / 8kHz 带 | 0.5 / 0.3 | **0.5 / 0.3** | 0.5 / 0.3 |

代价：LRA 14.8 → 15.5（副歌 16 分变轻，段落落差反而更大），crash 推子 6.0 → 7.0
（ghost 让 4kHz 带掉回 0.4，补 1dB 才回到参照的 0.5）。

**一项试过之后确认走不通**：`厚织体占比` 0.85 vs 参照 0.95。消融显示"去掉鼓 → 0.98"，
"底鼓 sub 降到 0.40 → 0.93"，但两条路都撞墙——降 sub 会让 20–63Hz 从 36% 掉到 24%
（v1.11 花了很大力气才对上参照的 37.6%），而延长 sub 衰减更糟（0.84 → 0.68）。
这个指标在我们的编制下本质是"1 − 低频主导度"，而低频主导度是刻意对齐参照的。
**不动，如实记录。**

**v1.16 做了两件事：分轨导出闭环（O19）、换掉 crash 采样源（O14）。**

**分轨导出**：`renderScore({ stems: true })` 现在一遍过就把每条 bus 都留下来——
每件乐器一条（套鼓按件拆：kick/snare/hat/openhat/tom×2/crash）、加 `_reverb`/`_drumroom`
两条湿声 return、加 `_premaster` 母带前整轨，写 32bit float WAV，另出一份 `levels.csv` 和 MIDI。
验收方式是**抵消**：`sum(stems) − _premaster = −153.5 dBFS`（jrock，有侧链+自动化+房间声），
其余三首 −240dB（逐位相同）。
过程中踩到一个必须记下来的坑：最初的做法是"每轨单独渲一遍再相加"（省内存），残差却只有
**−53dB RMS / 峰值 −1.2dBFS，能量全落在 4k/8k**——采样库的 RR 轮播游标键是 `bank|root|vel`，
踩镲与开镲共用 hihat bank、三个通鼓共用 tom bank，整轨渲染时它们**交错推进**，
逐轨渲染时各推各的，于是"每一片镲都换成了另一个采样"。电平表上看不出任何异常。

**换 crash 采样源**：原来 crash 借的是 `susCymb1` 的 `plain` 单次击打，实测质心 **654Hz**、
41% 能量在 500Hz、52% 在 1k、4k 只有 3.3%、衰减 6 秒——**那是一面大吊镲/铜锣，不是 crash**。
换成 VCSL Clash Cymbals 1（两片对击，质心 8217、2k/4k/8k/16k = 5.3/11.8/24.2/43.6%），
ride 一并换成 susCymb2 的 bell（质心 5186、衰减 0.18s）。重标了推子（6.0，绑编曲层 vel 0.44）。
结果：jrock 的 **4kHz 带 0.4% → 0.5%（参照 0.5）、8kHz 带 0.2% → 0.3%（参照 0.3）**，
两条八度带第一次同时命中参照。

**顺带纠正了 roadmap 里的一个错误前提**：O14 原判"平坦度 10 倍（0.00464 vs 0.00045）
只能换采样源"，实测是**参照曲的编码低通**造成的。三首参照曲在 16.5–17kHz 都有断崖
（Sun-Also-Rises 从 −7.7dB 直落 −60.5dB）。把我们的 jrock 在 16.5kHz 低通一刀，
平坦度从 0.00492 掉到 **0.0002**（比参照的 0.00045 还低）、质心从 275 掉到 248（参照 260）——
两个"差距"同时消失。也就是说这项指标量的是**对方的有损编码**，不是我们的采样质量；
继续追它只会把合法的 16k 以上能量削掉。同理，换 crash 后质心 261 → 275 也不是"变亮错了"：
去掉 crash 就回到 260，多出来的 15Hz 全部来自 16–20kHz。判高频要看**八度带**，不要看质心。

**v1.15 的重点是"给鼓单开一条总线"**（第三批的第一块）：鼓原来和其它声部挤在同一条总线里，
唯一例外是 sidechain 的 duck 支路。现在 `renderer.mjs` 按 `kind === 'drumkit'` 把鼓路由到
独立总线，干声原样回主输出、**房间湿声单独一条**（RT60 0.34s、wetHp 420、只填 267ms 的空隙）。
结果：高频 200ms 抖动 **9.8 → 9.1 dB**、占空比 **80% → 82%**、高频 p10 **−42.8 → −41.3**。
过程中查出一个藏了很久的偏差：**Freeverb 的湿声比干声低 12.4dB**（`x * 0.015` 没补偿），
所以历史上所有 `reverb.mix` 配的 0.12–0.30 实际是"湿声低 24–30dB"、几乎听不见。
另外确认了一件事：占空比追不到参照的 90%，**根因不在鼓的空隙，而在主歌比副歌的高频低 5.6dB**
（副歌 0% 低谷、主歌 36%）——那是"主歌 8 分闭镲 + 闷音吉他"的风格选择 + close-mic 采样
没有 overhead 串音，混音修不了。见第 23 节。

**v1.14 的重点是"整条链第一次有 EQ"**：全链路原来只有 28Hz 一阶高通 + 逐音符低切，
没有任何 peaking/shelf——真实混音里 80% 的塑形工作一个都没做。补了总线四段 EQ 之后，
jrock 的三个核心八度带同时命中参照：**250Hz 7.6% → 4.6%（参照 4.6）、
500Hz 7.9% → 5.4%（4.8）、1kHz 2.1% → 3.5%（3.6）**，谱质心 **261**（260）。
立体声三项全部精确命中：**Side/Mid −11.0（−10.8）、相关度 0.85（0.85）、单声道损失 −0.3（−0.4）**。
高频三项也一起改善：中位 −31.5 → **−32.7 dB**、200ms 抖动 10.0 → **9.8**、占空比 77% → **80%**。
另外做了**吉他双轨**（替换"单轨 + M/S 硬拉"）、**混响湿声低切**、**bridge 撤鼓留白**。
两项试过之后回退：**力度层交叉淡化**（层间距 0.4 的库上等于把 mp 和 f 平均成"不存在的 mf"，
1kHz 从 2.6 掉到 2.2）、**chorus3 加 ride bell**（采样电平比军鼓低 14dB，要 4–6 倍增益才可闻，
代价是抖动 +1dB）。见第 22 节。

**v1.13 的重点是"先证明改动可复现，再改声音"**：开工第一件事是验证
`node src/index.mjs jrock --seed 42` 跑两次是否一致——结果**不一致**，
逐样本最大差 **−14.3 dBFS**、差异能量 **−19.5 dB**。根因是 `renderSynth()` 用
`Math.random()` 初始化振荡器相位；改成由音符自身派生后降到 **−90.3 dBFS**（只剩 16bit dither）。
在此之上修了四件事：**四个僵尸声部复活**（strings −67.9 → **−45.3 dB**、glock −100.9 → **−59.4 dB**，
根因是 v1.10 改 velocity 语义后编曲层 vel 没重标定）；**`master.drive` 与 `reverb.preDelay`
两个死参数落地**（并联饱和，第一版把 Crest 拉掉 1.2dB，第二版压到 0.1dB）；
**trap 母带松绑**（压缩 GR 13.1 → **6.5 dB**、Crest 12.3 → **13.3**）；
新增 **`tools/regress.mjs`** 相对基线门禁（`verify` 只查绝对阈值，查不出"改 A 坏 B"）。
鼓组力度人性化试过三版后**主动回退**：抖动不跨采样层，力度-音色相关从 0.05 掉到 0.01，
是假人性化。见第 21 节。

**v1.12 的重点是"把参照的每个指标拆开"**：用户问"还有没有优化空间"，这一轮没先改代码，
而是先逐项归因。找到 3 个真问题：**v1.11 加的副歌吊镲铺底是死代码**（192 个音符删掉，
指标一个不动——`cymbal` bank 的 `plain` 变体取到的是软槌层，8k 以上 0.0%，根本没有高频可填）；
**踩镲是全曲谱质心的唯一主导**（只占 1.1% 能量，vel ×0.96 就把质心从 266 拉到 **261**，参照 260）；
**声场窄 3dB 但和 pan 无关**（`master.width` 从 1.0 改到 **1.45**，Side/Mid −13.8 → **−10.6**、
相关度 0.92 → **0.84**、单声道损失 −0.18 → **−0.37**，三项同时命中参照）。
还试过把踩镲换成 `loose` 采样（抖动 9.8 → 6.5、占空比 77% → 93%，两项反超参照），
但高频斜率从 −5.9 掉到 −4.2（参照 −8.5），听感会"沙"——**主动放弃**。
剩下的高频偏差（偏响 4.2dB、占空比 78% vs 90%、平坦度 10 倍）确认是同一个原因：
**没有鼓组房间声**，见第 20 节。

**v1.11 的重点是"段内抖动"**：v1.10 留下的段内 200ms 极差 9.7dB（参照 6.1）这一轮挖到了底。
新工具 `tools/pulse_dip.mjs` 把包络按拍折叠、按频段拆开、逐轨消融，测出的根因和之前的猜测完全不同：
**底鼓一个人占了全曲 77.5% 的能量，贝斯只有 6.4%**——底鼓的每拍包络就是整首的包络，
所以填低谷的手段全被它盖住。把能量从底鼓挪到贝斯（贝斯 +4.6dB、低通 1.5kHz 防中频变亮）、
踩镲改用开镲、副歌叠吊镲铺底之后：全频抖动 12.1 → **10.5dB**、低频 19.6 → **14.9**、
高频 12.5 → **9.7**，63–125Hz 从 38.0% 修到 **32.3%**（参照 32.5），谱质心 265（参照 260）。
代价是 Crest 15.0 → 14.3，见第 19 节。

**v1.10 的重点是"音量平衡"**：用户反馈"忽高忽低、低音发闷、高音切换突兀"。先调研了渐强渐弱的
四种常见实现（线性 ramp / concave-convex / S 曲线 / 测量式 gain riding），选定 **S 曲线 + 测量式
gain riding**：控制点不手画，而是"目标响度 − 实测响度"反推，编曲一改曲线自动跟随。段落响度跨度
**20 LU → 8.4 LU**，交界最大跳变 **+9.6 → +5.9dB**。velocity 退回只做音色（段落力度系数 1.0 → 0.22
并排除鼓），低频遮蔽改用 **sidechain**（底鼓落贝斯退 2.5dB）而非高通削薄，压缩器 release 从 160ms
改到 280ms（原值比 168BPM 下底鼓最短间隔 89ms 还长，必然 pumping）。数据见
`docs/optimization-backlog.md` 第 18 节。

**v1.9 的重点是"一套鼓"**：v1.8 之前四首曲子一起改，问题不收敛，这一轮收窄到 jrock 一首。
分轨一量才发现**套鼓各件差 49dB**（底鼓 −22dB、军鼓 −52dB、踩镲 −71dB），
根因是 VCSL 鼓采样的力度层从来没校准过——标称力度差 0.23，录音电平差 23dB，顺序还是乱的。
补上电平校准后，低频又从"落点太高"（我们 59Hz、参照 43Hz）修到 44Hz：
20–63Hz 从 9.4% 提到 **36.4%**（参照 37.6%），500Hz 从 12.1% 压到 **9.1%**（参照 4.8%），
Crest 12.9 → **15.1**。顺带修掉三个真 bug：开镲从来没响过、通鼓变调方向反了、
底鼓每一下播完 3 秒静音。数据见 `docs/optimization-backlog.md` 第 17 节。

**v1.8 的重点是"演奏"**：拿用户提供的参照曲（《太阳照常升起》，3:44）做同口径的演奏细节对比。
测出最大的差距不是音色而是**层次**——参照曲段落之间的音符疏密差 4 倍（密度对比 30%），
我们只有 9–16%，因为我们的强弱是靠"加乐器+加音量"做的，参照是靠"减音符+加持续"。
另外补了句尾延长（`phrasing.rubato`），修掉"每个乐句被刀切平"。
数据见 `docs/performance-analysis.md`。

**v1.7 的重点是"薄"**：拿公开发布的 CC BY 曲目做同口径对比，测出低频缺口 10.7dB、
假立体声（单声道掉 1.3dB）、母带压过头（Crest 12.9 vs 16.2）。
三条都修了：底鼓叠 55Hz 正弦 sub、M/S 加宽关掉、压缩从 5:1 放到 1.7:1。
jrock 低/中能量比 −2.8dB → **+4.2dB**（参照 +7.9），Crest 12.9 → 14.5，
单声道损失 −1.3 → −0.4dB（与参照完全一致）。数据见 `docs/reference-benchmark.md` 第六节。

## 与旧实现的区别

| 维度 | 旧实现（已废弃） | 本实现 |
|---|---|---|
| 音色来源 | 4 种振荡器合成，采样只做点缀 | **真实乐器采样为主**，合成只做补层 |
| 乐器语义 | `pluck/arp/bell` 这类音色代号 | 真实乐器/乐团声部（`piano/vln1/fl/hn`） |
| 音高处理 | 单采样 playbackRate 硬拉，±2 半音就失真 | **多根音就近选择**，变调 ≤1.5 半音 |
| 力度 | 全局缩放音量 | **多力度层采样**，按 velocity 选层并折算增益 |
| 重复音 | 同一采样反复触发（机关枪） | **RR 轮播**，同音多次录制轮流用 |
| 短音 | 长采样硬砍 | **技法自动切换**（长音/断奏/拨弦） |
| 旋律 | 动机按小节序号循环 | **动机变形 + 4 小节句法**（模进/倒影/逆行/气口） |
| 演奏 | 每个音都重新起音 | **乐句连奏 + 延迟颤音 + 滑音 + 力度弧线** |
| 母带 | 整段 tanh 波形整形 | **软拐点压缩 + 前视限幅 + 响度目标** |
| 乐团 | 无 | 弦乐五部 + 木管四部 + 铜管四部 + 打击，按音域分区 |
| 运行环境 | 依赖 Web Audio / 浏览器 | 纯 TS/JS 数值 DSP，**Node 直接渲 WAV**，浏览器可复用同一份引擎 |

## 目录

```
src/
  config/instruments.mjs   乐器注册表（音域/技法/分区/电平/声像/混响发送/混音预设）
  config/genres.mjs        曲风规格（13 种：BPM/调式/和声节奏/乐器白名单/必做/禁做/代表作）（v1.3 新增）
  config/manifest.json     采样清单（由 tools/build_manifest.py 生成）
  core/wav.mjs             WAV 解码（8/16/24/32bit）+ 编码（16/24bit 定点、32bit float）
  core/sample-library.mjs  就近根音 + 力度层 + RR 轮播
  core/voice.mjs           单音发声（采样重采样 / 合成兜底 / 技法选择 / 808 / FX）
  core/reverb.mjs          Freeverb 立体声混响
  core/master.mjs          高通 → 压缩 → M/S 加宽 → 前视限幅 → 响度目标
  core/automation.mjs      音量自动化：K 加权测量 → 反推增益曲线 → smoothstep 应用（v1.10 新增）
  core/renderer.mjs        离线渲染总线（演奏法 + 侧链让路 + 增益自动化 + 分轨捕获）
  composer/theory.mjs      音阶/和弦/可复现随机
  composer/melody.mjs      动机变形 + 乐句生成（v1.1 新增）
  composer/phrasing.mjs    演奏法引擎：按乐器族自动标连奏/颤音/滑音/人性化（v1.1 新增）
  composer/pop.mjs         流行编曲（46 小节八段式）
  composer/orchestra.mjs   交响编曲（24 小节 A-B-C 配器递进 + 力度弧线）
  composer/trap.mjs        国风 Trap 编曲（60 小节，古筝/箫/唢呐/二胡/808）（v1.1 新增）
  composer/jrock.mjs       日式轻摇滚编曲（64 小节，切分底鼓 + 走旋律线的贝斯）（v1.4 新增）
  index.mjs                CLI 入口
tools/
  export_midi.mjs          乐谱 → 标准 MIDI（分轨 + CC1/CC11，供 DAW 试听）（v1.1 新增）
  audit_arrangement.mjs    编曲审计（按 pop / orch 区分口径）
  analyze_roles.mjs        角色冲突分析：找出音区+节奏重叠、在"打架"的乐器对（v1.2 新增）
  analyze_scale.mjs        调式归属分析：音级直方图 + 19 调式拟合 + 反证表（v1.3 新增）
  audit_genre.mjs          曲风合规校验：BPM/乐器白名单/调式覆盖/增二度/动态（v1.3 新增）
  analyze_continuity.mjs   接缝连贯性分析：测"下一音起音时前一音还剩多少电平"（v1.5 新增）
  compare_reference.mjs    与参照曲同口径对比：FFT 频谱/动态/声场/密度（v1.6 新增）
  analyze_continuity.mjs   接缝连贯性：连奏缝断裂率 / tail 中位数（v1.5 新增）
  analyze_performance.mjs  演奏细节：连奏/断奏/踏板/触键/力度/琶音/颤音（v1.8 新增）
  stem_report.mjs          分轨诊断：每件乐器独立的 RMS/八度带/8k 以上贡献（v1.9 新增）
  drum_balance.mjs         套鼓平衡：每一下击打的 150ms 能量（v1.9 新增）
  probe_kit.mjs            鼓件体检：起音窗 RMS/峰值/有效能量占比（v1.9 新增）
  probe_layers.mjs         力度层体检：各层电平是否单调、是否等距（v1.9 新增）
  probe_sub.mjs            低频落点：20–70Hz 的能量究竟在哪个频率（v1.9 新增）
  loudness_curve.mjs       逐段短时响度曲线 + 交界跳变 + ASCII 图（v1.10 新增）
  pulse_dip.mjs            拍内包络：折叠/分频段/消融/时间窗，定位节拍级抖动（v1.11 新增）
  probe_cym.mjs            镲片采样体检：质心/八度带/衰减到 −20dB 的时间（v1.12 新增）
  probe_hf.mjs             高频段（>2k）：电平/抖动/占空比，判断"偏响还是偏断"（v1.12 新增）
  probe_flat.mjs           分段平坦度：0.5–20k 每段单独算，区分"金属感"与"沙沙声"（v1.16 新增）
  export_stems.mjs         分轨导出：每 bus 一条 float32 WAV + levels.csv + MIDI + 抵消验证（v1.16 新增）
  lib/spectrum.mjs         FFT 与分段电平测量（export_stems / stem_report 共用口径）（v1.16 新增）
  verify.mjs               渲染结果验收（频段/动态/立体声/静音率）
  verify_theory.mjs        乐理断言（355 项，含五声同宫系统与偏音集合）
  import_vcsl.py           从 VCSL 抽取并规范化（裁尾/转 16bit）
  fetch_samples.py         从 VSCO-2-CE 下载管弦采样
  build_manifest.py        扫描采样目录生成 manifest（含八度修正规则）
  calibrate.mjs            根音自校准：实测每个 bank 的八度偏差
  probe.mjs                音高校验：每件乐器渲一个音，测基频偏差
  gen_doc.py               从 manifest 生成 docs/sample-library.md
docs/                      手册、采样来源登记、覆盖评估、优化路线
docs/genre-catalog.md      曲风参考手册：13 种曲风的定义/规格/代表作/必做/禁做（v1.3 新增）
samples/                   实际采样（vcsl/ vsco/ iowa/ karoryfer/ xsxb/ boochi/ cc0/）
out/                       渲染产物（wav / score.json / mid）
```

## 用法

```bash
node src/index.mjs              # 渲染全部四首
node src/index.mjs pop          # 只渲流行
node src/index.mjs orch --seed 3
node src/index.mjs trap
node src/index.mjs jrock        # 日式轻摇滚
node tools/verify.mjs out/pop.wav out/orchestra.wav out/trap.wav out/jrock.wav
node tools/audit_arrangement.mjs out/pop.score.json
node tools/export_midi.mjs out/trap.score.json out/trap.mid --from 28 --bars 8
node tools/analyze_roles.mjs out/pop.score.json --top 6
node tools/analyze_continuity.mjs out/jrock.score.json --top 8
node tools/compare_reference.mjs out/jrock.wav out/refs/Emotions-Run-High.wav --labels 自研,参照
node tools/loudness_curve.mjs out/jrock.wav          # 逐段响度 + 交界跳变
node tools/pulse_dip.mjs out/jrock.wav --bpm 168     # 拍内包络折叠
node tools/pulse_dip.mjs out/jrock.score.json --stems --band low   # 低频段消融
node tools/probe_hf.mjs out/jrock.wav out/refs/Emotions-Run-High.wav  # 高频段：偏响还是偏断
node tools/probe_cym.mjs samples/vcsl/cymbal/*.wav   # 镲片采样：质心/衰减
node tools/probe_flat.mjs out/jrock.wav out/refs/Emotions-Run-High.wav  # 分段平坦度
node tools/export_stems.mjs out/jrock.score.json     # 分轨导出（out/stems/jrock/）
node tools/export_stems.mjs out/jrock.score.json --out D:/stems --no-midi
```

**零依赖**：不需要 `npm install`，Node 18+ 直接跑。（v1.1 移除了从未被引用的 `ffmpeg-static`。）

## 分轨导出（进 DAW 精修）

引擎负责"编排 + 初混"，DAW 负责"精修"——这是现实的工作流，所以分轨必须**能相加回整轨**，
否则你在 DAW 里听到的永远不是引擎里那个东西。

```bash
node tools/export_stems.mjs out/jrock.score.json          # → out/stems/jrock/
```

产物（等长、对齐、0 秒起点、44.1k、32bit float）：

| 文件 | 内容 |
|---|---|
| `<声部>.wav` | 每件乐器一条；套鼓按件拆成 `drums_kick` / `drums_snare` / `drums_hat` / `drums_openhat` / `drums_tomHigh` / `drums_tomMid` / `drums_crash` |
| `_reverb.wav` | 主混响 return（已乘 mix），DAW 里当一条 aux 用 |
| `_drumroom.wav` | 鼓组房间声 return（只有配了 `drumRoom` 的曲风才有） |
| `_premaster.wav` | 母带前整轨，做抵消验证 / A-B 对照 |
| `levels.csv` | 每轨峰值、RMS、占比、八度带、8k+，和推子位置对得上 |
| `<曲名>.mid` | 同一份谱的 MIDI（分轨 + CC1/CC11），替换音源试听 |

**为什么是 32bit float 而不是 24bit**：分轨是母带前的素材，限幅器还没介入。
jrock 的底鼓分轨峰值 **+8.2dBFS**、贝斯 **+7.0dBFS**，写 24bit 定点会直接削平——
落盘再求和的残差从 −153dB 变成 **−36dB**、峰值差 +3.9dB。

**抵消验证**（导出时自动跑）：`sum(stems) − _premaster`。jrock −153.5dBFS（有侧链 + 段落自动化
+ 房间声），pop/orchestra/trap −240dBFS（逐位相同）。残差一旦到 −20dB 级，就是有轨没对齐，
或者湿声被重复计了一次。

## 四首曲目

| 曲目 | 调性/速度 | 长度 | 编制 | 说明 |
|---|---|---|---|---|
| `pop` | d 小调 / 96 | 1:57 | 9 件 | 一层一件：贝斯 / 钢琴和声 / 长笛旋律 / 鼓 / 弦乐铺底 / 吉他 / 钟琴，46 小节八段式 |
| `orchestra` | d 小调 / 72 | 1:23 | 25 件 | A 弦乐 → B 加木管 → C 全奏，全曲 0.32→0.96 渐强 |
| `trap` | D 羽调式 / 88 | 2:46 | 12 件 | 808 / 管风琴铺底 / 唢呐节奏 / 古筝与箫分任旋律 / 鼓，60 小节；**旋律严格五声，和声用空五度** |
| `jrock` | D 大调 / 168 | 1:34 | 8 件 | 钢琴旋律 / 电吉他切分 riff / 八分音符旋律贝斯 / 套鼓，64 小节；王道进行 IV-V-iii-vi，末段升两个半音 |

四首共用同一套**万能和弦**：主歌卡农进行（1-5-6-3-4-1-4-5）、副歌 4536251、过渡 1645，
和弦性质按调式自动推导（小调的 v 级在终止前自动升为大三/属七）。
日式轻摇滚用的是另一套：王道进行 IV-V-iii-vi（`UNIVERSAL.p4536` 在大调下自动得到）。

**两套调式体系**：西方七声（major/minor/dorian/mixolydian/harmonicMinor）与中国调式
（五声宫/商/角/徵/羽 + 七声清乐/雅乐/燕乐）。国风那首的旋律走五声羽调式，和声走自然小调——
"五声为骨、偏音为饰"。偏音按**宫音**计算（D 羽调式的宫音是 F，所以偏音是 B♭/B/E♭/E），
不是按主音算。

## 采样库

全部为 **CC0 / 可商用**的真实乐器录音，多根音、多音区、多力度层：

| 来源 | 授权 | 内容 |
|---|---|---|
| [VSCO-2-CE](https://github.com/sgossner/VSCO-2-CE) | CC0 | 弦乐、木管、铜管全声部 |
| [VCSL](https://github.com/sgossner/VCSL) | CC0 | 三角钢琴、FM 电钢、竖琴、拨弦、定音鼓、鼓组、钟琴、木琴、管钟、钹、三角铁、铃鼓 |
| University of Iowa MIS | 站点无限制声明 | 低音单簧管、低音长号、中音/低音长笛、响板 |
| Karoryfer | CC0 | 电吉他 / 电贝斯（多层） |
| XSXB | CC0 | 古筝、箫、唢呐、二胡 |
| BOOCHI | CC0 | Trap 鼓机 10 件（kick/snare/clap/hat/rim/cowbell/tom/crash/808） |
| Scarypiano / Greg Sullivan | CC0 / CC BY 3.0 | Prepared Piano、Wurlitzer EP200、CP80 |

当前 **77 banks / 2422 文件 / 约 1.9 GB**。规格与覆盖详见 `docs/sample-library.md`。
来源与授权逐项登记见 `docs/sample-provenance.md`（配套 `samples/SOURCES.json`，用 `node tools/check_provenance.mjs` 校验）。

## 曲风规格

`src/config/genres.mjs` 定义了 13 种曲风的机器可读规格，配套手册见 `docs/genre-catalog.md`。

**为什么需要**：绝大多数"听感怪异"不是写得不好，而是混用了两个曲风的排他性元素。
所以每个曲风都写了 `instruments`（白名单）和 `forbidden`（黑名单），
以及调式覆盖率下限、和声节奏区间、旋律密度区间。

```bash
npm run genres                                        # 列出 13 种曲风
npm run genre -- out/trap.score.json guofengTrap      # 校验单首
```

| id | 曲风 | BPM | 代表作 |
|---|---|---|---|
| `westernPop` | 欧美流行 | 90–120 | Blinding Lights / Shape of You |
| `popRock` | 流行摇滚 | 100–140 | 海阔天空 / Yellow |
| `jRock` | 日式轻摇滚 | 130–180 | 前前前世 / くるみ |
| `ballad` | 芭乐 | 60–80 | 安静 / 江南 / 十年 |
| `cpop` | 华语流行 | 70–130 | 七里香 / 红豆 / 遇见 |
| `folk` | 华语民谣 | 70–110 | 成都 / 董小姐 |
| `rnb` | R&B | 60–100 | Thinkin Bout You / 爱很简单 |
| `soul` | 灵魂乐 | 60–110 | Respect / What's Going On |
| `cityPop` | 城市流行 | 95–125 | Ride On Time / Plastic Love |
| `guofengTrap` | 电子国风 | 70–90 | 芒种 / 青花瓷 |
| `lofi` | Lo-fi Hip-hop | 70–90 | Feather / Affection |
| `bossaNova` | 巴萨诺瓦 | 120–140 | The Girl from Ipanema |
| `cinematic` | 影视交响 | 60–140 | Time / Hedwig's Theme |

## 验收

四层检查，全部可复现（固定 `--seed 42`）：

**1. 音高**（`node tools/probe.mjs`）—— 每件乐器渲一个目标音，用最低显著谱峰测基频。
这一步抓到过两个真问题：VSCO 全库八度记法比标准低一个八度（整库跑调），
以及低音提琴独奏采样揉音导致基频漂移 15%（已改用大提琴采样顶替）。

**2. 乐理断言**（`node tools/verify_theory.mjs`）—— **355/355 通过**（含五声同宫系统、偏音集合断言）。

**3. 编曲审计**（`node tools/audit_arrangement.mjs out/*.score.json`）—— 四首全部 **failCount=0**。

口径按体裁分三套：流行（段落 ≥6、拥挤 ≤5%、乐器 ≥8）、交响（段落 ≥3、拥挤 ≤25%、只统计低音区）、
摇滚（五件套即为完整编制，乐器 ≥5、拥挤 ≤8%）。用流行的"8 件乐器"标准要求一支乐队，
只会逼人堆乐器——这正是要避免的。

| 指标 | 流行 | 交响 | 国风 Trap | 日式轻摇滚 | 口径说明 |
|---|---|---|---|---|---|
| 段落数 | 8 | 3 | 10 | 11 | 交响按 A-B-C 三段，不套流行八段式 |
| 乐器数 | 9 | 25 | 12 | 8 | |
| 同带同拍拥挤率 | 0% | 13.3% | 0.9% | 0.5% | 交响的同度齐奏是配器手法，阈值 25% |
| 单八度超载窗 | 0% | 0%（仅低音区） | 0% | 1.6% | 交响只统计八度 ≤3，防低音糊 |
| 密度对比 | 8.15× | 4.55× | 3.60× | 3.36× | |
| 角色冲突分 | 7.6 | 268 | 18.9 | 38.6 | 音区相似 × 节奏同构 × 共存时长，见 `tools/analyze_roles.mjs` |
| 平均同时发声 | 3.2 | 10.2 | 3.9 | 3.4 | |

摇滚的冲突分偏高是体裁特征：吉他、贝斯、鼓本来就锁在同一条律动上，
真正需要分开的只有旋律与节奏吉他（13 分，靠切分 riff 把节奏相似度从 0.73 压到 0.46）。

**4. 渲染指标**（`node tools/verify.mjs out/*.wav`）：

| 指标 | 流行 | 交响 | 国风 Trap | 日式轻摇滚 | 含义 |
|---|---|---|---|---|---|
| 峰值 | 0.94 | 0.88 | 0.91 | 0.79 | 未削顶 |
| RMS | −15.8 dB | −16.0 dB | −14.1 dB | −16.5 dB | 流行/摇滚按发行电平，交响留动态 |
| Crest | 15.2 dB | 14.9 dB | **13.3 dB** | 14.5 dB | 动态没被压平。trap v1.13 从 12.3 修到 13.3（压缩 GR 13.1→6.5dB） |
| 低/中/高频 | 41/38/21 % | 38/32/30 % | 46/31/23 % | 44/42/14 % | 平衡（trap 低频偏重是体裁特征） |
| 立体声相关度 | 0.88 | 0.52 | 0.83 | **0.85** | v1.12 摇滚 0.92→0.84；v1.14 双轨吉他 + EQ 后 0.85，与参照一致 |
| 静音比例 | 2% | 3% | 2% | 3% | 没有乐器漏音 |

jrock 与参照曲 `Emotions-Run-High` 的同口径对比（v1.14 后）：

| 指标 | jrock | 参照 | 说明 |
|---|---|---|---|
| **谱质心** | **261 Hz** | 260 Hz | v1.14 总线 EQ 后回到 261（v1.13 是 265） |
| **Side/Mid** | **−11.0 dB** | −10.8 dB | v1.12 前 −13.8；v1.14 双轨吉他后再宽 0.7dB |
| **相关度** | **0.85** | 0.85 | v1.12 前 0.92；v1.14 精确命中 |
| **单声道损失** | **−0.3 dB** | −0.4 dB | v1.12 前 −0.18；双轨后损失更小 |
| 段内 200ms 极差（全频） | 10.2 dB | 9.1 dB | |
| 250/500/1k 八度带 | 4.5 / 5.4 / 3.5 % | 4.6 / 4.8 / 3.6 % | v1.14 总线 EQ 后三个核心带同时命中 |
| 低频 <150Hz 抖动 | 14.7 dB | 11.8 dB | |
| 高频 >2kHz 抖动 | **9.1 dB** | 7.8 dB | v1.14 是 9.8；v1.15 鼓组房间声后 9.1（v1.11 时是 12.5） |
| 高频中位电平 | −32.2 dB | −36.7 dB | 偏响 4.5dB；占空比 82%（参照 90%）。房间声同时抬了峰值侧，见 §23.6 |
| Crest | 14.5 dB | 16.2 dB | 把能量从脉冲型底鼓挪到连续型贝斯，必然变密 |
| LRA | 14.7 LU | 9.4 LU | J-Rock"开闸"手法的代价；v1.14 bridge 撤鼓后 +1.5（留白的必然结果） |
| 谱平坦度 | 0.00464 | 0.00045 | 镲片采样是噪声型，参照有金属谐波结构 |
| 高频斜率 | −5.9 dB/oct | −8.5 dB/oct | 同上，采样上限 |
| 20–63 Hz | 36.2 % | 37.6 % | |
| 63–125 Hz | 32.3 % | 32.5 % | v1.11 前 38.0：一半是底鼓中段挤的 |
| 125–250 Hz | 13.2 % | 15.3 % | v1.11 前 9.3：贝斯顶上来之后补上的 |
| 250–500 Hz | 7.4 % | 4.6 % | |
| 500–1k | 7.5 % | 4.8 % | 再压贝斯低通会削掉指板声 |
| 8k 以上 | 0.2 % | 0.3 % | |

能量配比：底鼓占全曲 77.5% → **66.2%**，贝斯 6.4% → **17.1%**（两者差 10.8 → 5.9dB）。
