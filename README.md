# music-generator

真实乐器采样驱动的音乐生成引擎。从 RuneSurvivor 里把音乐生成部分整块抽出、**推倒重写**：
旧版的"21 个合成音色 + 少量 one-shot 采样点缀"方案全部废弃，不留兼容层。

**v1.1 的重点不是加功能，而是解决"像新手"**：旋律从"逐小节循环动机"改成有句法的发展，
演奏法（连奏/颤音/滑音/力度弧线）从手写谱抽成按乐器族自动执行的规则，母带从"软削波"换成
真压缩 + 前视限幅 + 响度目标。四首曲子的指标见下方验收表。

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
  core/wav.mjs             WAV 解码（8/16/24/32bit）
  core/sample-library.mjs  就近根音 + 力度层 + RR 轮播
  core/voice.mjs           单音发声（采样重采样 / 合成兜底 / 技法选择 / 808 / FX）
  core/reverb.mjs          Freeverb 立体声混响
  core/master.mjs          高通 → 压缩 → M/S 加宽 → 前视限幅 → 响度目标
  core/automation.mjs      音量自动化：K 加权测量 → 反推增益曲线 → smoothstep 应用（v1.10 新增）
  core/renderer.mjs        离线渲染总线（默认套用演奏法 + 侧链让路 + 增益自动化）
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
```

**零依赖**：不需要 `npm install`，Node 18+ 直接跑。（v1.1 移除了从未被引用的 `ffmpeg-static`。）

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
| 峰值 | 0.94 | 0.88 | 0.91 | 0.85 | 未削顶 |
| RMS | −15.8 dB | −16.0 dB | −13.2 dB | −16.5 dB | 流行/摇滚按发行电平，交响留动态 |
| Crest | 15.2 dB | 14.9 dB | 12.3 dB | 14.3 dB | 动态没被压平（v1.11 摇滚 15.0→14.3，是平滑低频的代价） |
| 低/中/高频 | 41/38/21 % | 38/32/30 % | 41/37/22 % | 44/42/14 % | 平衡（trap 低频偏重是体裁特征） |
| 立体声相关度 | 0.86 | 0.52 | 0.85 | 0.92 | 声场靠声像摆位而非 M/S 加宽，转单声道不塌 |
| 静音比例 | 2% | 3% | 2% | 3% | 没有乐器漏音 |

jrock 与参照曲 `Emotions-Run-High` 的同口径对比（v1.11 后）：

| 指标 | jrock | 参照 | 说明 |
|---|---|---|---|
| **段内 200ms 极差（全频）** | **10.5 dB** | 9.1 dB | v1.11 前 12.1 |
| 低频 <150Hz 抖动 | 14.9 dB | 11.8 dB | v1.11 前 19.6 |
| 高频 >2kHz 抖动 | 9.7 dB | 7.4 dB | v1.11 前 12.5；没有 ride 采样是硬限制 |
| 包络 p5–p95 跨度 | 14.0 dB | 14.3 dB | v1.11 前 19.4 |
| Crest | 14.3 dB | 16.2 dB | 把能量从脉冲型底鼓挪到连续型贝斯，必然变密 |
| LRA | 13.3 LU | 9.4 LU | J-Rock"开闸"手法的代价 |
| 谱质心 | 265 Hz | 260 Hz | 贝斯低通 1.5kHz 之后回到位 |
| 20–63 Hz | 36.1 % | 37.6 % | |
| 63–125 Hz | 32.3 % | 32.5 % | v1.11 前 38.0：一半是底鼓中段挤的 |
| 125–250 Hz | 13.0 % | 15.3 % | v1.11 前 9.3：贝斯顶上来之后补上的 |
| 250–500 Hz | 7.5 % | 4.6 % | |
| 500–1k | 7.6 % | 4.8 % | 再压贝斯低通会削掉指板声 |
| 8k 以上 | 0.3 % | 0.3 % | |

能量配比：底鼓占全曲 77.5% → **66.2%**，贝斯 6.4% → **17.1%**（两者差 10.8 → 5.9dB）。

**5. 曲风合规**（`node tools/audit_genre.mjs <score.json> <genreId>`）：

| 曲子 | 对应曲风 | 结果 |
|---|---|---|
| `pop` | 华语流行 `cpop` | **1 项不通过**：`lead`（合成主音）不在白名单内 |
| `pop` | 欧美流行 `westernPop` | 全部通过（动态差 0.25） |
| `orchestra` | 影视交响 `cinematic` | 全部通过（动态差 0.25），1 项软提醒 |
| `trap` | 国风 Trap `guofengTrap` | 全部通过：旋律调式覆盖 **100%**、偏音 **0%**、全谱含和声 4.8% |
| `jrock` | 日式轻摇滚 `jRock` | 全部通过：调式覆盖 95.4%、旋律密度 1.40 音/拍、段落动态差 **11.5dB** |

`jrock` 的"段落动态差"从 v1.10 起读的是 `score.dynamics.targets`（增益自动化目标，
判据 ≥3dB），不再读 velocity——动态搬到曲线上了，检查口径也得跟着搬。
`pop`/`orchestra` 仍按 velocity 口径（它们没有配 `dynamics`）。

`pop` 对 `cpop` 的那一项是 v1.7 换主奏时留下的：副歌旋律从长笛（`afl`/`fl`）改成
`epiano`/`lead`，解决了原来 `afl`/`fl` 不在白名单的问题，但 `lead` 同样不在 `cpop`
白名单里。按 `westernPop` 口径是全部通过的。是"换曲风规格"还是"换主奏音色"，
属于编曲决策，尚未定；见 `docs/optimization-backlog.md` §17 末尾。

trap 之前"2 项不通过"（调式覆盖 73.8%、b6 与自然 7 构成增二度）已解决：
`SCALES` 补了五声音阶，旋律改用羽调式并禁掉导音，和声改空五度排列。
详见 `docs/optimization-backlog.md` §10（诊断）与 §12（修复）。

**6. 接缝连贯性**（`node tools/analyze_continuity.mjs <score.json>`）：

判据是"后一音起音瞬间，前一音还剩多少电平"（相对音身 RMS），`tail < 0.15` 记为断裂。
连奏缝（同声部、间隙 < 70ms、音高不同）按定义必须无缝，其断裂率才是缺陷指标。

| 指标 | pop | orchestra | trap | jrock |
|---|---:|---:|---:|---:|
| 连奏缝断裂率（v1.5 前） | 98% | 100% | 97% | 0% |
| 连奏缝断裂率（v1.5 后） | **1%** | **1%** | **2%** | **0%** |
| 贝斯中位 tail | 0 → **0.77** | — | 0 → **0.92** | 0.40 → **0.68** |
| 总断裂率 | 72% → **22%** | 85% → **8%** | 38% → **15%** | 3% → **2%** |

剩余断裂全部是刻意的断奏（电吉他反拍 0.32 占空比、唢呐短句、定音鼓击打），
这些不该连起来。响度指标未受影响。详见 `docs/optimization-backlog.md` §13。

## 采样库体积

| 目录 | 体积 | 说明 |
|---|---|---|
| `samples/vsco` | 890 MB | 按编制筛选下载，未拉全库 3 GB |
| `samples/vcsl` | 537 MB | 原始 1064 MB，裁尾 + 转 16bit 后 |
| `samples/iowa` | 318 MB | bcl/btbn/afl/bfl/crotales（ff+mf 两层） |
| `samples/cc0` | 90 MB | Scarypiano / Greg Sullivan 电钢 |
| `samples/karoryfer` | 65 MB | 电吉他 / 电贝斯（vl1–4 多层） |
| `samples/xsxb` | 40 MB | 古筝 / 箫 / 唢呐 / 二胡 |
| `samples/boochi` | 1.8 MB | Trap 鼓机 |
| 合计 | 约 1.9 GB | 旧方案曾占用 5.9 GB |

## 已知短板

1. **唢呐只有长音采样**，短句靠硬切，不够地道；
2. **二胡的换弓/滑音**尚未做成自动规则（目前靠 phrasing 的通用弓弦规则近似）；
3. **民乐采样全为单声道**，国风曲的立体声相关度只能做到 0.85；
4. **电吉他只有干净采样**（Karoryfer ShinyGuitar），没有失真音色。日式轻摇滚靠
   强力和弦 + 高力度 + 母带 drive 模拟，缺真正的失真谐波，听感比真吉他要"薄"；
5. **国风和声是"无根音排列"**：遇到偏音（B♭/E）就把三音省掉，靠贝斯补根音。
   这保住了五声骨架，但也让和弦性质变得模糊——是取舍，不是缺陷。
4. **无 MIDI/乐谱导入**（导出已有，导入未做）；
5. 商业级音源（Spitfire / Orchestral Tools 等）未接入——不是技术限制，是授权与性价比问题，
   详见 `docs/optimization-backlog.md`。
