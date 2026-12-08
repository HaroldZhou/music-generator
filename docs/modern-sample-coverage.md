# 现代采样覆盖评估（对照 2026 原则）

> 结论：**不够。** 现有库在「原声/管弦/影视」上很强，但在「现代流行/电子/短视频/国风」的核心音色上缺口明显。
> 依据：45 件乐器、59 banks、2154 文件；实际检索 VCSL/VSCO 仓库确认无 Vocal/808/国风。

## 1. 现有资产概览

| 项 | 数量 |
|---|---|
| 乐器 | 45（sample 41 / synth 3 / drumkit 1） |
| 分组 | pop 15 / orch 30 |
| banks | 59（VCSL 20、VSCO 32、Iowa 5、Karoryfer 2） |
| 采样文件 | 2154 |
| 体积 | 约 1.7GB |

**强项**：钢琴/电钢/原声与电吉他/电贝斯/套鼓/弦乐全声部/木管/铜管/马林巴/颤音琴/竖琴/打击。
**弱项**：现代流行的核心音色与制作层几乎空白。

## 2. 覆盖矩阵（按场景）

| 场景 | 评分 | 缺什么 |
|---|---:|---|
| 管弦/影视配乐 | 8/10 | 缺 sound design、riser/impact/braam、混合电子层 |
| 原声/唱作人 | 8/10 | 缺 felt piano、更多木吉他技法、RR 不足 |
| 摇滚/乐队 | 7/10 | 电吉他/贝斯 RR 只有 1，缺 palm mute/泛音/amp 变体 |
| 现代流行/R&B | 5/10 | **无人声/vocal chop**；鼓机/808 缺；合成器很基础 |
| 电子/trap/drill/amapiano | 2/10 | 无 808、无鼓机、无 log drum、无 clap/snap/rim/cowbell |
| 国风/民乐+电子 | 0/10 | 无笛/古筝/二胡/琵琶/箫/笙/唢呐 |
| 影视/游戏 hybrid | 5/10 | 管弦可用，但无 FX/纹理/braam/自适应层 |
| 短视频流行 | 4/10 | 无人声 hook/chop；结构可做，音色不够“当下” |

## 3. P0 缺口（不做就无法做现代类型）

### 3.1 808 / sub / 鼓机 / 现代打击
- 现状：只有 VCSL 原声套鼓；无 808、无 909/707、无 trap hats/clap/snap/rim/cowbell。
- 影响：trap/drill/amapiano/hyperpop/现代 R&B 的低频与律动无法成立。
- 方案：①在引擎内合成 808（正弦+音高下滑+饱和）成本低；②下载 CC0 鼓机 one-shots。

### 3.2 人声 / vocal chops
- 现状：**0 条人声采样**。
- 影响：现代流行 hook 常由人声/切片完成；没有人声就只能做器乐。
- 方案：epic-choir（CC BY 4.0，真实 SATB，见 `docs/free-choir-sources.md`）；Freesound CC0 人声 one-shots 做 chop；或自录。

### 3.3 国风/民乐
- 事实：我在 VCSL/VSCO 仓库检索 Guzheng/Erhu/Pipa/Dizi/Xiao/Sheng/Suona/Yangqin，**均无结果**；只有 Pipe Organ。
- 影响：华语国风/国风游戏（2025 国风乐迷约 2 亿，70% 来自游戏 OST）无法做。
- 方案：寻找 CC0/CC-BY 民乐库（逐库核授权），或自录/委托；不要把商业音源直接入库。

### 3.4 FX / sound design
- 现状：0。无 riser、impact、braam、reverse、颗粒纹理、环境声。
- 影响：影视/游戏 hybrid、预告片、短视频转场做不了。
- 方案：Freesound CC0 / 自录 / 合成（噪声+滤波+包络）。

### 3.5 合成器样本/合成引擎
- 现状：3 个程序化合成器（pad/lead/synthbass），只有 sine/saw/square/triangle、一阶滤波、drive。
- 影响：现代电子需要 wavetable、FM、noise、granular、supersaw、Reese 等；当前太薄。
- 方案：优先扩展引擎（FM/noise/wavetable），比下载更灵活。

## 4. P1 缺口（提升质感）

- **Organ**：VCSL/VSCO 仓库里其实有 Pipe Organ（Loud/Quiet），只是没下载；可补。
- **Felt/Prepared Piano、Rhodes/Wurli 变体**：现代流行/R&B 常用，当前只有三角钢琴与 FM 电钢。
- **吉他技法**：Karoryfer 源有 rr2–5，我们只下了 rr1；可先补 RR，再补 palm mute/泛音。
- **现代打击**：shaker/clap/tamb 有，但缺 snap/rim/click/低鼓变体。
- **弦乐短音/现代纹理**：有 spic/pizz，但缺 sul pont/tremolo/harmonics。

## 5. 质量缺口（不只是数量）
- 59 banks 中 **26 个无 RR**（44%）；已使用的 14 个 bank 无 RR（piano、vlaSus、flSus、obSus、clSus、bsnSus、hnSus、tptSus、picc、tbnSus、tubaSus、cymbal、shaker）。
- 5 个单力度层 bank。
- 现代流行对**鼓/吉他/人声**的 RR 与人性化最敏感；这三类恰好是弱项。
- 体积 1.7GB 不是问题；**覆盖率**和**RR/处理**才是。

## 6. 建议补充优先级

| 优先级 | 补什么 | 怎么补 | 验收 |
|---|---|---|---|
| P0 | 808/sub + 鼓机 one-shots | 引擎合成 808 + CC0 鼓机包 | 能做 1 首 trap/drill 8 小节 |
| P0 | 人声/vocal chop | epic-choir CC BY + Freesound CC0 | 1 个 hook 用 chop 完成 |
| P0 | 国风 4 件（笛/古筝/二胡/琵琶） | CC0/CC-BY 民乐库，逐库核授权 | 1 段国风 8 小节 |
| P0 | FX（riser/impact/braam） | Freesound CC0/合成 | 1 个 15 秒短视频转场 |
| P1 | Organ | 从 VCSL/VSCO 下载 | 1 个 pad 层 |
| P1 | Felt piano / Rhodes 变体 | 找 CC0/CC-BY | A/B 对比 |
| P1 | Karoryfer rr2–5 | 源仓库已有 | 吉他/贝斯 RR≥2 |
| P1 | 合成引擎扩展（FM/noise） | 改 `voice.mjs` | 1 个现代 supersaw/FM 音色 |

## 7. 一句话

**做管弦/影视/唱作人：够用；做 2026 的流行/电子/短视频/国风：不够。** 最缺的不是第 2155 个采样，而是 **808、鼓机、人声/chop、国风、FX** 这五类“类型音色”。


## 8. 执行结果（2026-12-07）

- banks：59 → **74**；采样文件：2154 → **2308**。
- 已补：古筝 gz、箫 xiao、唢呐 suona、二胡 erhu；管风琴 organ；Trap/808 鼓机 10 banks（kick/snare/clap/hat/openhat/rim/cowbell/tom/crash/808）。
- 引擎新增：808 低音、supersaw、riser、impact、braam（程序化，无采样）。
- 试听：[out/modern_full_demo.wav](../out/modern_full_demo.wav)（trapkit + 民乐 + organ + 808 + FX）。

### 仍未补
- **人声**（按用户要求排除）；
- **Prepared/Felt Piano、Wurlitzer/Rhodes**：候选源已找到（scarypiano CC0、GregSullivan CC BY 3.0），尚未下载入库；
- **琵琶/笛子**：XSXB 仓库只有古筝/箫/唢呐/二胡，无琵琶/笛子；需另找 CC0/CC-BY 源；
- 909/707 鼓机、音频层 riser/impact 采样（目前 FX 为合成）。

## 9. keys 与最终状态（2026-12-07）

- banks：74 → **77**；文件：2308 → **2422**。
- 已补 **Prepared Piano**（Scarypiano CC0，31 音）、**Wurlitzer EP200**（CC BY 3.0，42 文件 20 根音 4 力度）、**CP80**（CC BY 3.0，41 文件 23 根音 4 力度）。
- 全库授权校验通过：VCSL 21、VSCO 32、Iowa 5、Karoryfer 2、XSXB 3、ERHU 1、BOOCHI 10、SCARYPIANO 1、GREG-EPIANO 2。

### 仍不可补（无明确可再分发源）
- **琵琶 / 笛子**：XSXB 仅古筝/箫/唢呐/二胡；公开 CC0/CC-BY 多采样源未找到。
- **TR-909 / TR-707**：找到 Referrum 909（CC0 声明）与 samplivor TR-707（许可未明），但格式/许可证据不足，宁缺不假。
- **人声**：按用户要求排除。

### 试作
- `out/modern_full_demo.wav`：音色抽查片段。
- `out/china_trap.wav`：全音色重编（2:46）。已修：RMS −10.6dB、高频 21.2%、Crest 10.1、审计 failCount=0；**仍偏窄（stereoCorr=0.98）**，下一轮可继续加宽。
