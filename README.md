# music-generator

真实乐器采样驱动的音乐生成引擎。从 RuneSurvivor 里把音乐生成部分整块抽出、**推倒重写**：
旧版的"21 个合成音色 + 少量 one-shot 采样点缀"方案全部废弃，不留兼容层。

## 与旧实现的区别

| 维度 | 旧实现（已废弃） | 本实现 |
|---|---|---|
| 音色来源 | 4 种振荡器合成，采样只做点缀 | **真实乐器采样为主**，合成只做补层 |
| 乐器语义 | `pluck/arp/bell` 这类音色代号 | 真实乐器/乐团声部（`piano/vln1/fl/hn`） |
| 音高处理 | 单采样 playbackRate 硬拉，±2 半音就失真 | **多根音就近选择**，变调 ≤1.5 半音 |
| 力度 | 全局缩放音量 | **多力度层采样**，按 velocity 选层并折算增益 |
| 重复音 | 同一采样反复触发（机关枪） | **RR 轮播**，同音多次录制轮流用 |
| 短音 | 长采样硬砍 | **技法自动切换**（长音/断奏/拨弦） |
| 乐团 | 无 | 弦乐五部 + 木管四部 + 铜管四部 + 打击，按音域分区 |
| 运行环境 | 依赖 Web Audio / 浏览器 | 纯 TS/JS 数值 DSP，**Node 直接渲 WAV**，浏览器可复用同一份引擎 |

## 目录

```
src/
  config/instruments.mjs   乐器注册表（音域/技法/分区/电平/声像/混响发送）
  config/manifest.json     采样清单（由 tools/build_manifest.py 生成）
  core/wav.mjs             WAV 解码（8/16/24/32bit）
  core/sample-library.mjs  就近根音 + 力度层 + RR 轮播
  core/voice.mjs           单音发声（采样重采样 / 合成兜底 / 技法选择）
  core/reverb.mjs          Freeverb 立体声混响
  core/master.mjs          高通 → M/S 加宽 → 软限幅
  core/renderer.mjs        离线渲染总线
  composer/theory.mjs      音阶/和弦/可复现随机
  composer/pop.mjs         流行编曲（32 小节五段式）
  composer/orchestra.mjs   交响编曲（24 小节 A-B-C 配器递进）
  index.mjs                CLI 入口
tools/
  import_vcsl.py           从 VCSL 抽取并规范化（裁尾/转 16bit）
  fetch_samples.py         从 VSCO-2-CE 下载管弦采样
  build_manifest.py        扫描采样目录生成 manifest（含八度修正规则）
  calibrate.mjs            根音自校准：实测每个 bank 的八度偏差
  probe.mjs                音高校验：每件乐器渲一个音，测基频偏差
  gen_doc.py               从 manifest 生成 docs/sample-library.md
  verify.mjs               渲染结果验收（频段/动态/立体声/静音率）
docs/
  instrument-usage.md      乐器使用率与乐团配比统计
  sample-library.md        采样库清单与覆盖说明
samples/                   实际采样（vcsl/ 与 vsco/）
out/                       渲染产物
```

## 用法

```bash
node src/index.mjs              # 渲染流行 + 交响
node src/index.mjs pop          # 只渲流行
node src/index.mjs orch --seed 3
node tools/verify.mjs out/pop.wav out/orchestra.wav
```

无需 `npm install`——引擎零依赖，Node 18+ 直接跑。

## 采样库

全部为 **CC0 / 可商用**的真实乐器录音，多根音、多音区、多力度层：

| 来源 | 授权 | 内容 |
|---|---|---|
| [VSCO-2-CE](https://github.com/sgossner/VSCO-2-CE) | CC0 | 弦乐（第一/第二小提琴、中提琴、大提琴、低音提琴、独奏小提琴）、木管（长笛、双簧管、单簧管、巴松、短笛）、铜管（小号、圆号、长号、大号） |
| [VCSL](https://github.com/sgossner/VCSL) | CC0 | 三角钢琴（Steinway B）、FM 电钢、竖琴、拨弦、定音鼓、鼓组、钟琴、木琴、管钟、钹、三角铁、铃鼓、沙锤、响板 |

采样规格与覆盖详见 `docs/sample-library.md`。

采样来源与授权逐项登记见 `docs/sample-provenance.md`（配套机器可读 `samples/SOURCES.json`，用 `node tools/check_provenance.mjs` 校验）；选型与替换标准见 `docs/sample-sourcing-policy.md`。当前采样来自 CC0（VCSL / VSCO-2-CE / Karoryfer）与 University of Iowa MIS（站点无限制声明）。

## 验收

三层检查，全部可复现：

**1. 音高**（`node tools/probe.mjs`）—— 每件乐器渲一个目标音，用最低显著谱峰测基频。
这一步抓到过两个真问题：VSCO 全库八度记法比标准低一个八度（整库跑调），
以及低音提琴独奏采样揉音导致基频漂移 15%（已改用大提琴采样顶替）。

**2. 渲染指标**（`node tools/verify.mjs out/*.wav`）：

| 指标 | 流行 | 交响 | 含义 |
|---|---|---|---|
| 峰值 | 0.96 | 0.80 | 未削顶 |
| RMS | −9.0 dB | −16.7 dB | 商业流行电平 / 古典留动态 |
| Crest | 8.7 dB | 14.7 dB | 动态没被压平 |
| 低频/中频/高频 | 43/41/16 % | 40/36/24 % | 平衡 |
| 立体声相关度 | 0.83 | 0.34 | 有宽度，非单声道 |
| 静音比例 | 0% | 3% | 没有乐器漏音 |

**3. 采样清单一致性**（`python tools/gen_doc.py`）—— 文档从 manifest 生成，不会和实际文件脱节。

## 采样库体积

| 目录 | 体积 | 说明 |
|---|---|---|
| `samples/vcsl` | 494 MB | 原始 1064 MB，裁尾 + 转 16bit 后；含新增 marimba/vibraphone/gong |
| `samples/vsco` | 890 MB | 按编制筛选下载，未拉全库 3 GB |
| `samples/iowa` | 307 MB | Iowa MIS：bcl/btbn/afl/bfl/crotales（ff+mf 两层） |
| `samples/karoryfer` | 64 MB | 电吉他 / 电贝斯（CC0，vl1–4 多层） |
| 合计 | 约 1.9 GB | 旧方案曾占用 5.9 GB |
