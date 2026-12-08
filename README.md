# music-generator

真实乐器采样驱动的音乐生成引擎。从 RuneSurvivor 里把音乐生成部分整块抽出、**推倒重写**：
旧版的"21 个合成音色 + 少量 one-shot 采样点缀"方案全部废弃，不留兼容层。

**v1.1 的重点不是加功能，而是解决"像新手"**：旋律从"逐小节循环动机"改成有句法的发展，
演奏法（连奏/颤音/滑音/力度弧线）从手写谱抽成按乐器族自动执行的规则，母带从"软削波"换成
真压缩 + 前视限幅 + 响度目标。三首曲子的指标见下方验收表。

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
  core/renderer.mjs        离线渲染总线（默认套用演奏法）
  composer/theory.mjs      音阶/和弦/可复现随机
  composer/melody.mjs      动机变形 + 乐句生成（v1.1 新增）
  composer/phrasing.mjs    演奏法引擎：按乐器族自动标连奏/颤音/滑音/人性化（v1.1 新增）
  composer/pop.mjs         流行编曲（46 小节八段式）
  composer/orchestra.mjs   交响编曲（24 小节 A-B-C 配器递进 + 力度弧线）
  composer/trap.mjs        国风 Trap 编曲（60 小节，古筝/箫/唢呐/二胡/808）（v1.1 新增）
  index.mjs                CLI 入口
tools/
  export_midi.mjs          乐谱 → 标准 MIDI（分轨 + CC1/CC11，供 DAW 试听）（v1.1 新增）
  audit_arrangement.mjs    编曲审计（按 pop / orch 区分口径）
  analyze_roles.mjs        角色冲突分析：找出音区+节奏重叠、在"打架"的乐器对（v1.2 新增）
  analyze_scale.mjs        调式归属分析：音级直方图 + 19 调式拟合 + 反证表（v1.3 新增）
  audit_genre.mjs          曲风合规校验：BPM/乐器白名单/调式覆盖/增二度/动态（v1.3 新增）
  verify.mjs               渲染结果验收（频段/动态/立体声/静音率）
  verify_theory.mjs        乐理断言（292 项）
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
node src/index.mjs              # 渲染全部三首
node src/index.mjs pop          # 只渲流行
node src/index.mjs orch --seed 3
node src/index.mjs trap
node tools/verify.mjs out/pop.wav out/orchestra.wav out/trap.wav
node tools/audit_arrangement.mjs out/pop.score.json
node tools/export_midi.mjs out/trap.score.json out/trap.mid --from 28 --bars 8
node tools/analyze_roles.mjs out/pop.score.json --top 6
```

**零依赖**：不需要 `npm install`，Node 18+ 直接跑。（v1.1 移除了从未被引用的 `ffmpeg-static`。）

## 三首曲目

| 曲目 | 调性/速度 | 长度 | 编制 | 说明 |
|---|---|---|---|---|
| `pop` | d 小调 / 96 | 1:57 | 9 件 | 一层一件：贝斯 / 钢琴和声 / 长笛旋律 / 鼓 / 弦乐铺底 / 吉他 / 钟琴，46 小节八段式 |
| `orchestra` | d 小调 / 72 | 1:23 | 25 件 | A 弦乐 → B 加木管 → C 全奏，全曲 0.38→0.82 渐强 |
| `trap` | d 小调 / 88 | 2:46 | 12 件 | 808 / 管风琴铺底 / 唢呐节奏 / 古筝与箫分任旋律 / 鼓，60 小节 |

三首共用同一套**万能和弦**：主歌卡农进行（1-5-6-3-4-1-4-5）、副歌 4536251、过渡 1645，
和弦性质按调式自动推导（小调的 v 级在终止前自动升为大三/属七）。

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

**2. 乐理断言**（`node tools/verify_theory.mjs`）—— **292/292 通过**。

**3. 编曲审计**（`node tools/audit_arrangement.mjs out/*.score.json`）—— 三首全部 **failCount=0**。

| 指标 | 流行 | 交响 | 国风 Trap | 口径说明 |
|---|---|---|---|---|
| 段落数 | 8 | 3 | 10 | 交响按 A-B-C 三段，不套流行八段式 |
| 乐器数 | 9 | 25 | 12 | |
| 同带同拍拥挤率 | 0% | 21.2% | 0.1% | 交响的同度齐奏是配器手法，阈值 25% |
| 单八度超载窗 | 0% | 0%（仅低音区） | 11.5% | 交响只统计八度 ≤3，防低音糊 |
| 密度对比 | 8.15× | 5.07× | 3.75× | |
| 角色冲突分 | 7.5 | 268 | 19.9 | 音区相似 × 节奏同构 × 共存时长，见 `tools/analyze_roles.mjs` |
| 平均同时发声 | 3.2 | 10.2 | 3.9 | |

**4. 渲染指标**（`node tools/verify.mjs out/*.wav`）：

| 指标 | 流行 | 交响 | 国风 Trap | 含义 |
|---|---|---|---|---|
| 峰值 | 0.94 | 0.83 | 0.91 | 未削顶 |
| RMS | −14.6 dB | −16.0 dB | −13.9 dB | 流行/国风按发行电平，交响留动态 |
| Crest | 14.1 dB | 14.3 dB | 13.0 dB | 动态没被压平 |
| 低/中/高频 | 42/41/17 % | 38/32/30 % | 44/42/14 % | 平衡（trap 低频偏重是体裁特征） |
| 立体声相关度 | 0.44 | 0.36 | 0.87 | 有宽度；国风用单声道民乐采样，天然偏窄 |
| 静音比例 | 2% | 3% | 2% | 没有乐器漏音 |

**5. 曲风合规**（`node tools/audit_genre.mjs <score.json> <genreId>`）：

| 曲子 | 对应曲风 | 结果 |
|---|---|---|
| `pop` | 华语流行 `cpop` | 通过（动态差 0.26） |
| `trap` | 国风 Trap `guofengTrap` | **2 项不通过**：调式覆盖率 73.8%（要求 85%）、b6 与自然 7 构成增二度 |
| `orchestra` | 影视交响 `cinematic` | 通过（动态差 0.25） |

trap 的两项正是 `docs/optimization-backlog.md` §10 诊断出的"不是国风"问题，
现在由校验器自动抓到。要真正通过，需要在 `SCALES` 里加五声音阶并限制偏音——
见 backlog §10 的"还差三件事"。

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
3. **民乐采样全为单声道**，国风曲的立体声相关度只能做到 0.80；
4. **无 MIDI/乐谱导入**（导出已有，导入未做）；
5. 商业级音源（Spitfire / Orchestral Tools 等）未接入——不是技术限制，是授权与性价比问题，
   详见 `docs/optimization-backlog.md`。
