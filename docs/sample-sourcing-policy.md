# 采样来源与替换标准（Sample Sourcing Policy）

> 适用范围：`samples/` 下所有随仓库分发、并被引擎在运行时解码的采样。
> 机器可读登记：[`samples/SOURCES.json`](../samples/SOURCES.json)；校验命令 `node tools/check_provenance.mjs`。
> 当前状态：49 个 bank / 1654 个文件 / 约 1.3GB，**全部为 CC0-1.0**（VCSL 17 banks + VSCO-2-CE 32 banks）。

## 0. 结论先行（TL;DR）

1. **坚持 CC0 不是偏好，而是本项目的分发架构决定的**：采样随仓库/安装包一起分发，引擎运行时读取并修改（裁尾、转码、八度修正、循环），生成物还要商用。只有 CC0 能同时满足「可商用 + 可修改 + 可再分发 + 无 copyleft 传染」四项。
2. **CC-BY 可作为第二档接受**（需落 NOTICE 署名）；**CC-BY-SA 不接受**（会传染整个引擎）；**仅允许创作音乐、禁止再分发采样**的库（Philharmonia、Piano in 162、Pianobook、Spitfire LABS 等）**不得入库**。
3. **他人上传的真实采样（Freesound / Pianobook / Archive.org）适合补「色彩乐器」，不适合当管弦主体**：多为单层、无 RR、音域残缺、底噪与命名不统一、逐文件授权混杂。
4. 已给出可执行的**替换硬门槛 + 100 分技术评分 + A/B 验收流程**（第 4 节）；只有严格更好且不引入授权/覆盖回退时才替换。
5. 已按数据盘点出**完全缺失 / 覆盖过薄 / 技法缺失**三类缺口（第 5 节），并给出每个缺口的推荐来源与下载方式（第 6 节）。

## 1. 为什么执着于 CC0

### 1.1 本项目对采样需要四项权利，缺一不可

| 权利 | 为什么需要 | 典型不满足的情况 |
|---|---|---|
| 商用（Commercial） | 生成的音乐要能商用发行 | CC-BY-NC / 标注 non-commercial 的库 |
| 修改（Modify） | `import_vcsl.py` 裁尾、24→16bit、`build_manifest.py` 八度修正、循环点 | CC-BY-ND（禁止演绎） |
| 再分发（Redistribute） | `samples/` 随仓库或安装包交付，渲染服务也需持有原始采样 | 「仅限创作音乐，不得再分发采样/采样乐器」的 EULA |
| 无 copyleft 传染（No Share-Alike） | 避免整个引擎被迫按 GPL/CC-BY-SA 开源 | CC-BY-SA、GPL 素材 |

CC0 一次性满足四项；CC-BY 满足四项但附加署名义务；其余许可证至少缺一项。

### 1.2 为什么「能商用」还不够

「可商用」有两种完全不同的含义，很多库只给第一种：
- **作品商用**：我用你的采样做了一首歌，歌可以卖钱 —— Philharmonia、Piano in 162、Pianobook、Spitfire LABS 都允许。
- **产品再分发**：我把采样文件打进我的软件/仓库，用户机器上解码 —— 上述库**基本都禁止**。
本项目的引擎必须在运行时拿到采样（离线渲染 + 可复现验收），所以真正需要的是**第二种**。这就是不能直接使用大量「免费但仅限音乐」库的根本原因。

### 1.3 其他现实理由
- **可离线、无账号、可审计、可归档**：CC0 库可完整镜像进仓库，vendor 下架也不影响复现；多数商业/社区库需要登录或随时可能下架。
- **法务成本最低**：CC0 不要求署名、不要求相同方式共享，减少 NOTICE 维护与合规风险。
- **代价**：CC0 库往往录音层数少、音域窄、RR 少、技法单一 —— 这正是需要「替换标准」来逐步升级的原因，而不是否定 CC0。

## 2. 授权分层模型

| 层级 | 许可类型 | 可商用 | 可修改 | 可再分发 | 本项目处置 |
|---|---|---|---|---|---|
| L0 | CC0 / Public Domain | ✅ | ✅ | ✅ | **首选，直接入库** |
| L1 | CC-BY 3.0/4.0 | ✅ | ✅ | ✅（需署名） | **可接受**，写入 `NOTICE` 与 `SOURCES.json` |
| L2 | 仅音乐可用 / 禁止再分发（Philharmonia、Piano in 162、Pianobook、Spitfire LABS） | ✅（仅作品） | 视条款 | ❌ | **不得入库**；只能作为离线参考/试听，或仅在「产品只交付音频、不交付采样」的替代架构下使用 |
| L3 | CC-BY-SA / GPL 素材 | ✅ | ✅ | ✅（传染） | **不接受**（会迫使引擎整体同协议） |
| L4 | CC-BY-NC / ND / 商业 EULA / 订阅制 | ❌ 或受限 | ❌ | ❌ | **禁止** |

## 3. 候选库对比（音质 / 授权 / 可用性）

> 结论列按本项目「入库可用性」判定。音质为工程判断，需以第 4 节 A/B 实测为准。

| 库 | 授权 | 入库 | 音质与规格要点 | 覆盖/可用性 | 体积 | 结论 |
|---|---|---|---|---|---|---|
| **VCSL**（Versilian） | CC0-1.0 | ✅ | 16bit/44.1k，多根音、多力度、多 RR；钢琴/打击乐质量好 | 键盘、竖琴、拨弦、全套打击 | 约 424MB（裁尾后） | 现用基底，保留 |
| **VSCO-2-CE**（Versilian） | CC0-1.0 | ✅ | 16bit/44.1k，管弦分声部，1–4 力度层；部分长音无 RR | 弦乐五部、木管四部、铜管四部 | 约 890MB（筛选后） | 现用基底，保留并升级薄 bank |
| **University of Iowa MIS** | 站点声明「可下载用于任何项目，无限制」 | ✅（建议署名） | **pp/mf/ff 三层**、半音阶、无回声室录制（极干，适合引擎）；前 2011 为 16/44.1 单声道，后 2012 为 24/96 立体声 | 木管含中/低音长笛、降E单簧管、低音单簧管、萨克斯；铜管含低音长号；打击含马林巴、颤音琴、钟、crotales、锣/ tam-tam；含钢琴 | 按需下载 | **最佳补缺来源**（授权最宽松且有多力度） |
| **Philharmonia Orchestra** | 免费，可商用作品，**禁止再分发采样** | ❌ | 专业乐团录音，音色好，多为单层 | 管弦全覆盖 | 按需 | 只能试听/参考，不能入库 |
| **Sonatina Symphonic Orchestra** | CC Sampling Plus 1.0（已废弃，限制商业再分发） | ❌ | 老库，质量一般 | 管弦 | 约 500MB | 不采用（授权不清且老） |
| **Virtual Playing Orchestra** | 混合：CC0/CC-BY 汇编，允许带署名再分发 | ⚠️ | 由 SSO/Philharmonia/Iowa 等拼装，质量参差 | 管弦 | 约 1GB | 需逐个回溯上游授权，风险高，不优先 |
| **Salamander Grand Piano** | CC-BY 3.0（需署名） | ✅（署名） | 48k/16bit 多层、多麦克风、音质优秀 | 仅钢琴 | 约 3GB | 钢琴 A/B 替换候选 |
| **Ivy Audio Piano in 162** | 免费，**禁止再分发采样内容** | ❌ | 音质很好，4.7GB | 仅钢琴 | 4.7GB | 不能入库 |
| **Karoryfer Samples** | 多数 CC0 / 部分 CC-BY（逐库确认） | ✅（逐库确认） | 真实录音、有性格；多为电贝斯/吉他/特色乐器 | 电贝斯、电吉他、特色音色 | 中 | 电声乐器补缺首选 |
| **FreePats** | 逐页标注 CC0/CC-BY（多为 VCSL 派生） | ✅（逐页确认） | 与 VCSL 同源，编辑过的 SFZ/WAV | 打击、色彩、部分管弦 | 小 | 快速补缺，音质不超 VCSL |
| **Pianobook（社区上传）** | 允许商用作品，**禁止再分发库** | ❌ | 音色有个性、房间感强；多单层、无 RR、质量方差大 | 钢琴、氛围、特色 | 中 | 只能试听/参考 |
| **Freesound（用户上传）** | 逐文件 CC0 / CC-BY / CC-BY-NC | ⚠️ 仅 CC0/BY 文件 | 单条 one-shot 为主，无多力度/RR，底噪与相位不一 | 拟音、色彩、环境 | 零散 | 只做点缀，须逐文件核授权 |
| **Spitfire LABS / 商业管弦** | 商业 EULA，仅作品可用，禁止再分发采样 | ❌ | 音质顶尖 | 全覆盖 | 大 | 不能入库 |
| **Splice / Cymatics / Loopcloud 等** | 订阅/免版税，但**禁止作为采样库再分发** | ❌ | 音质好但为 loop/单发 | 流行元素 | — | 不能入库 |

### 3.1 关于「他人上传的真实乐器采样」

- **优势**：真实房间感、音色独特、免费、更新快；个别（如 Pianobook 的 felt piano、Karoryfer 的电贝斯）质量可媲美商业库。
- **劣势（对引擎而言是硬伤）**：通常只有 1 个力度层、无 round-robin、音域不齐、不同音之间底噪/相位/话筒不一致、命名不规范（`build_manifest.py` 难以解析）、授权逐文件不同、作者可能删除导致不可复现。
- **使用原则**：可作为「色彩乐器 / 单发音效 / 电声乐器」的补充；**不得**作为弦乐/木管/铜管等需要无缝分层的主体音源。入库前必须逐文件核授权、跑音高/噪声/相位质检。

## 4. 替换标准

### 4.1 硬门槛（任一不满足即拒绝，不再比音质）

| # | 门槛 | 判定方式 |
|---|---|---|
| H1 | 许可允许 **商用 + 修改 + 再分发**，且非 SA/NC/ND | 查授权正文，写入 `SOURCES.json` |
| H2 | 来源与许可可追溯（URL + 许可版本 + 获取日期） | `SOURCES.json` 必填 |
| H3 | 无损格式：WAV PCM 16/24/32bit，≥44.1kHz（不接受 MP3/OGG） | `ffprobe` / 头部检查 |
| H4 | 音域覆盖：声明音域内根音间距 ≤3 半音（理想 ≤2），且根音范围**包住**声明音域 | 用 `manifest` 与 `instruments.mjs` 自动核对 |
| H5 | 力度层 ≥2（理想 ≥3）；重复音类乐器 RR ≥2 | 同上 |
| H6 | 音准：`probe.mjs` 偏差 ≤ ±5 音分（弦乐齐奏可放宽到 ±3.5%）；无明显揉音漂移 | `node tools/probe.mjs` |
| H7 | 噪声/削顶：静音段 ≤ −60dBFS，无削顶，音符间话筒一致 | `verify.mjs` + 抽查 |

### 4.2 技术评分（100 分，用于「都过门槛」时比较）

| 维度 | 分值 | 评分要点 |
|---|---|---|
| 录音质量 | 30 | 位深/采样率、话筒一致性、底噪、相位、动态 |
| 分层与覆盖 | 30 | 根音密度、力度层数、RR 数、音域完整度 |
| 技法覆盖 | 20 | 长/短/拨/弱音/颤音等是否齐全 |
| 一致性/可编辑 | 10 | 循环点、裁尾、命名可被 `build_manifest` 解析 |
| 体积/工程 | 10 | 单乐器体积、解码耗时 |

### 4.3 替换判定规则

**候选通过 H1–H7，且满足以下任一，才替换：**
1. 总分 ≥ 现有 bank + 10 分；或
2. 在「力度层 / 根音密度 / RR / 技法」任一维度提升 ≥2 档，且其他维度不下降；或
3. 修复了现有**硬缺陷**（音域未覆盖导致 >1.5 半音拉伸、无 RR 导致机关枪、单层导致力度死板）。

**禁止替换的情况**：授权降级（CC0→CC-BY 除非音质提升 ≥15 分且可署名）、覆盖变差、体积暴涨（单乐器 >2 倍且无对应音质提升）。

### 4.4 A/B 验收流程

```bash
node src/index.mjs --seed 7              # 旧库渲染基线
# 替换 bank 后重新生成 manifest
node tools/build_manifest.py
node tools/probe.mjs                     # 音高不得变差
node tools/verify.mjs out/pop.wav out/orchestra.wav  # 指标不得变差
```

- 同一 `seed`、同一乐谱做 A/B；对比 峰值/RMS/Crest/三频/相关度/静音率 与音高偏差。
- 主观：至少 1 次盲听，偏好率 ≥60% 才通过。
- **回滚**：替换前把旧 bank 目录与 manifest 备份；失败即恢复，不半途混用。

### 4.5 登记
替换成功后：① 更新 `samples/SOURCES.json`；② 在 `samples/<source>/LICENSE` 放许可原文；③ 跑 `node tools/check_provenance.mjs`；④ `python tools/gen_doc.py` 刷新文档；⑤ 记录变更（第 8 节）。

## 5. 当前仍缺失的采样（数据驱动盘点）

> 依据：`instruments.mjs` 35 件乐器 vs `manifest.json` 49 banks 的覆盖核对。

### 5.1 完全缺失（无任何采样）

| 乐器 | 现状 | 优先级 |
|---|---|---|
| 电吉他（clean / 失真） | 未纳入（旧文档已说明） | 高（流行刚需） |
| 电贝斯（真实采样） | 只有提琴拨弦 `cbPizz` 与合成 `synthbass` | 高 |
| 人声 / 合唱 | 无（版权与肖像复杂） | 中 |
| 管风琴 | 无 | 低 |
| 英国管 English Horn | 无（只有双簧管） | 中 |
| 低音单簧管 Bass Clarinet | 无 | 中 |
| 低音巴松 Contrabassoon | 无 | 低 |
| 低音长号 Bass Trombone | 无（只有次中音长号） | 中 |
| 马林巴 Marimba | 无 | 中 |
| 颤音琴 Vibraphone | 无 | 中 |
| 钢片琴 Celesta | 无 | 低 |
| 手风琴 / 曼陀林 / 班卓 / 尤克里里 | 无 | 低（风格化） |
| 锣 / Tam-tam、Crotales、Mark tree、Anvil | 无 | 低（色彩打击） |
| 中国民族乐器（二胡/琵琶/古筝/笛/箫/笙） | 无 | 可选（按曲风） |

### 5.2 已有但覆盖过薄 / 应替换

| bank | 根音 | 力度层 | RR | 问题 |
|---|---|---|---|---|
| `piccSus` / `piccStac` | 5 | 1 | 1 | 力度死板、无 RR、音域仅 79–106 |
| `xyl` | 8 | 1 | 1 | 单层、无 RR、低音缺（67 起） |
| `piano` | 42 | 3 | 1 | 无 RR；根音 22–104 未覆盖声明 21–108 |
| `vlaSus` | 13 | 2 | 1 | 无 RR |
| `tptSus`/`hnSus`/`tbnSus`/`tubaSus`/`flSus`/`obSus`/`clSus`/`bsnSus`/`svlnSus` | 7–13 | 1–4 | 1 | 普遍缺 RR |
| `shaker` | 固定音高 | 1 | 2 | 单层 |
| `vlnSus`/`vlnSpic`/`vlnPizz` | 11 | 2 | 2 | 根音仅到 86，声明到 100/103，高音区被拉伸 |
| `tubbell` | 9 | 5 | 3 | 根音 48–64，声明 55–96，音域严重不匹配 |
| `glock` | 7 | 3 | 3 | 根音 79–108，声明 72–108 |
| `strum`（吉他） | 19 | 3 | 2 | 根音 50–81，声明 38–74，低音区靠拉伸 |
| `cbPizz`（贝斯） | 14 | 2 | 2 | 根音 28–59，声明到 62 |

### 5.3 技法缺失
- 弦乐：颤音（tremolo）、泛音（harmonics）、击弦（col legno）、靠码（sul ponticello）。
- 铜管：弱音器（straight / cup / harmon）、花舌。
- 木管：除长笛外无颤音层（`flVib` 已下载但未被使用）。
- 钢琴：弱音踏板（una corda）、预置钢琴（可选）。
- 竖琴：泛音、刮奏。
- 打击：滚奏（当前 `build_manifest.py` 主动排除 roll）。

## 6. 搜索、筛选与下载建议

### 6.1 来源优先级
1. **Iowa MIS**（授权最宽松 + pp/mf/ff 三层 + 干声）→ 补木管/铜管/打击/钢琴缺口的**第一选择**。
2. **VCSL / FreePats**（CC0）→ 补打击与色彩，音质与现有一致。
3. **Karoryfer**（逐库 CC0/CC-BY）→ 电贝斯、电吉他、特色音色。
4. **Salamander Grand Piano**（CC-BY 3.0）→ 钢琴 A/B 替换（记得署名）。
5. **Freesound**（仅 CC0/BY 文件）→ 单发点缀/拟音，逐文件核授权。
6. 禁止：Philharmonia、Pianobook、Spitfire LABS、商业库、订阅 loop 库直接入库。

### 6.2 搜索关键词
- 通用：`<乐器> CC0 sample library`、`public domain multisample`、`sfz multisample`、`velocity layers round robin`。
- 站点限定：`site:github.com sgossner`、`site:freepats.zenvoid.org`、`site:theremin.music.uiowa.edu`、`site:karoryfer.com`、`site:freesound.org`。
- Freesound 内先按 **License = Creative Commons 0** 过滤，再按 `instrument` 标签。

### 6.3 筛选规则
1. 先看授权（H1/H2），不看音质；NC/ND/仅音乐用直接淘汰。
2. `ffprobe` 批量核 位深/采样率/声道；剔除 lossy。
3. 有 SFZ/乐器定义文件的优先（能直接读出 root/velocity/RR）。
4. 抽查 3 个音：音高（`probe` 同法）、底噪、相位；音之间音量/音色跳变过大则淘汰。
5. 命名必须能被 `build_manifest.py` 的 `NOTE_RE/VL_RE` 解析，否则先写导入脚本规范化。

### 6.4 下载与导入工程建议
- 为每个新来源写一个 `tools/import_<source>.py`（仿 [`import_vcsl.py`](../tools/import_vcsl.py)）：裁尾、转 16bit、统一命名、生成 `import-report.json`。
- 在 [`build_manifest.py`](../tools/build_manifest.py) 的 `BANKS` 里新增 bank 与八度规则；先跑 `calibrate.mjs` 确认八度记法。
- 每批下载后立即跑 `check_provenance` + `probe` + `verify`。
- 断点续传/镜像：国内直连 GitHub raw 常超时，参考 [`fetch_samples.py`](../tools/fetch_samples.py) 的镜像回退（gh-proxy）。

### 6.5 各缺口的推荐来源

| 缺口 | 推荐来源 | 授权 | 说明 |
|---|---|---|---|
| 马林巴 / 颤音琴 / Crotales / 钟 / 锣 | Iowa MIS | 站点无限制 | 直接有三层力度与半音阶 |
| 中音长笛 / 低音长笛 / 降E单簧管 / 低音单簧管 / 萨克斯 | Iowa MIS | 站点无限制 | 木管扩充 |
| 低音长号 | Iowa MIS | 站点无限制 | 铜管低音 |
| 钢琴（替换） | Salamander Grand Piano / Iowa Piano | CC-BY 3.0 / 无限制 | A/B 后决定 |
| 电贝斯 / 电吉他 | Karoryfer（Growlybass / Emilyguitar 等 CC0 repack，逐库确认） | CC0/CC-BY | 先核授权再入库 |
| 打击色彩 / 快速补缺 | VCSL / FreePats | CC0 | 与现有同源，风险低 |
| 人声 / 合唱 | 需自录或专门授权；CC0 合唱稀缺 | — | 高成本，暂缓 |
| 管风琴 | 查找 CC0 管风琴库（逐库核授权）或自录 | — | 低频优先级 |
| 中国民族乐器 | Freesound CC0 单发 / 专门授权库 | CC0/授权 | 逐件核授权 |

## 7. 来源与授权登记规范

1. **机器可读**：[`samples/SOURCES.json`](../samples/SOURCES.json) 记录每个来源的 license/licenseUrl/homepage/repo/commercial/redistribution/modification/attribution，以及每个 bank → 来源映射。
2. **强制校验**：[`tools/check_provenance.mjs`](../tools/check_provenance.mjs) 校验 manifest 中每个 bank 都有「可商用 + 可再分发」的来源；新增/替换 bank 后必须通过。
3. **人类可读**：[`docs/sample-provenance.md`](sample-provenance.md) 逐 bank 列出目录/来源/授权/规格。
4. **许可原文**：每个来源在 `samples/<source>/LICENSE` 放许可文本或链接快照。
5. **署名**：CC0 不强制，但建议在 README 致谢；CC-BY 必须署名（写入 `NOTICE`）。

## 8. 变更记录

| 日期 | 变更 | 操作人 |
|---|---|---|
| 2026-12-06 | 建立本策略、`SOURCES.json`、`check_provenance.mjs`、`sample-provenance.md`；确认当前 49 banks 全为 CC0 | lead |


| 2026-12-06 · 扩充 | 新增 VCSL marimba/vibraphone/gong、Iowa crotales、Karoryfer 电吉他/电贝斯；Iowa bcl/btbn/afl/bfl 补 mf 第二力度层；manifests 59 banks / 2154 files | lead |
