# 音源升级路径（v1.39 全网调研）

本文件回答一个问题：**在不改动引擎架构的前提下，怎样把"音源真实度"这一项从 50 分往上抬。**
结论按"投入产出比"排序，所有条目都写明授权方式与实际限制。

> 调研时间 2026-12-16。所有链接为外部资源，转载/商用前请自行复核当时的授权条款。

## 现状（v1.39 实测）

| 指标 | 我们（jrock） | 商业参照（RADWIMPS《前前前世》） | 差距 |
|---|---|---|---|
| 2kHz 八度带能量占比 | 3.4% | 9.7% | **2.9×** |
| 4kHz 八度带 | 1.3% | 4.4% | **3.4×** |
| 谱平坦度 | 0.0138 | 0.0050 | 2.7×（我们"噪声多、谐波少"） |
| 20ms 帧最低 1%（静音段） | 工程源 −240dBFS → v1.39 加房间底噪后 −82dBFS | −65.7dBFS | 已从 174dB 收到 ~16dB |
| 钢琴力度层 | 3 层（0.2 / 0.6 / 1.0） | 商业音源 12–18 层 + 连奏 | 层间距 0.4，中间力度只能靠增益插值 |

根因不是混音，是**采样本身**：CC0 素材多为 1–3 层、单话筒、无连奏/释放采样。
`v1.36` 已经证明"用 EQ 补 2–8k 补不出来"（+9dB @2.4k 只让 2k 带从 0.7 涨到 0.8）。

## 候选音源（按优先级）

### 1. Salamander Grand Piano V3（钢琴，最优先）
- 内容：Yamaha C5，**16 个力度层**，自带**琴键释放噪声**，噪声底 −55～−74dB（相对音符峰值），
  文件已裁掉多余前置静音（约 10ms）。
- 授权：**CC-BY 3.0**（署名即可商用）。
- 为什么优先：钢琴在 pop / tide / ember / jrock 里都是主奏，且是最"露馅"的乐器；
  16 层能直接消灭"中弱力度只能音量插值"的塑料感。
- 入口：<https://archive.org/details/SalamanderGrandPianoV3> ·
  说明性测评：<https://github.com/genkigenki/erik37/blob/main/SOURCES.md>
- 注意：官方分发以 **FLAC/OGG** 为主，而本项目零依赖、只解码 PCM WAV。
  需要先用 `ffmpeg` 转成 44.1k/16bit WAV（或找 WAV 分发包），再按下方"接入步骤"建 manifest。

### 2. VSCO 2 Community Edition（管弦，已部分在用）
- 内容：完整的管弦采样（弦/木管/铜管/打击），带 sus/stac 两套演奏法与多力度层。
- 授权：**CC0**。
- 我们已在用其中一部分（`samples/vsco/...`，见 manifest 里的 `hnSus`/`tbnStac` 等 bank）。
- 可扩展方向：把**弦乐**从当前的短促发音换成 `sus`（长音）+ `stac`（断奏）双 bank，
  直接补"弦乐连奏"这一块（当前 jrock 的 strings 仍偏"垫子"）。
- 入口：<https://github.com/sgossner/VSCO-2-CE>

### 3. XSXB（民族乐器，已在用）
- 内容：32 件民族乐器、约 1702 文件，含古筝/箫/唢呐等；我们已用 `guzheng`/`xiao`/`suona`。
- 授权：**CC0**。
- 可扩展方向：给 `guofengTrap` 补 **琵琶/二胡的揉弦与滑音**（当前 guzheng 只有单层 0.8 力度）。

### 4. Karoryfer / Pianobook 免费库（电钢/贝斯/吉他）
- Karoryfer 的 `egtr`/`ebass` 我们已在用（4 力度层）。
- Pianobook 上的社区采样多为 CC0/CC-BY，但格式是 Decent Sampler 的 `.dspreset`，
  需要自己导出 WAV 再建 manifest。
- 入口：<https://pianobook.co.uk> · <https://github.com/sgossner/VSCO-2-CE>（同上）

### 5. 商业深度采样（如果预算允许）
Spitfire Audio、Orchestral Tools、Toontrack EZ 系列、Native Instruments Kontakt 工厂库。
它们解决的是"多话筒位 + 连奏过渡 + 释音采样"，但**授权禁止把采样重新分发**，
只能本地使用；接入方式仍是"转 WAV + 建 manifest"，工作量与免费库相同。

## 接入步骤（不改引擎代码）

1. 下载并转码到引擎可读格式：`ffmpeg -i in.flac -ar 44100 -sample_fmt s16 out.wav`。
2. 放到 `samples/<vendor>/<instrument>/<articulation>/`。
3. 在 `src/config/manifest.json` 里加一个 bank：
   ```json
   "piano16": {
     "dir": "salamander/piano",
     "mode": "note",
     "samples": [
       { "f": "C4_v16.wav", "midi": 60, "rr": 1, "vel": 1.0 },
       { "f": "C4_v01.wav", "midi": 60, "rr": 1, "vel": 0.067 }
     ]
   }
   ```
   `mode` 用 `note`（有音高）或 `fixed`（鼓/音效）。`vel` 是 0–1 的归一化力度。
4. 在 `src/config/instruments.mjs` 的对应乐器定义里把 `bank` 指过去，并调 `velCurve`。
5. 跑 `npm run check:samples`（逐文件 stat）→ `npm test`。
6. 用 `npm run ref` / `npm run hf` 对比 2k/4k 八度带，确认真的补上了再提交。

## v1.40 已接入：Salamander Grand Piano V3（16 层）

已按上面的步骤落地：`samples/salamander/piano/` 下 256 个样本（16 根音 × **16 力度层**，
48kHz/24bit FLAC 源 → 转 44.1kHz/16bit WAV），manifest 新增 `pianoSalamander` bank，
`POP.piano` 已切换到它。

| 指标（jrock vs RADWIMPS） | VCSL Steinway B（3 层） | Salamander（16 层，calib + gain 0.46） | 参照 |
|---|---|---|---|
| 相关度 | 0.62 | 0.62 | 0.68 |
| 1kHz 带 | 11.3% | **10.0%** | 9.9% |
| 500Hz 带 | 17.2% | **15.7%** | 14.6% |
| 2kHz 带 | 3.3% | 3.2% | 9.7% |
| 4kHz 带 | 1.3% | 1.3% | 4.4% |
| Crest | 15.0 | **15.6** | 10.2 |

结论：**中频平衡更贴近参照**（500Hz 17.2→15.7、1kHz 11.3→10.0），力度层 3→16
的收益主要在“中弱奏不再靠增益插值”（听感，静态频段指标看不出来）。
2–4kHz 缺口**没有被钢琴补上**——说明那块缺口来自吉他/镲片/房间声，不是钢琴。
调参教训：新样本必须先 `calib: true`（把各层录音电平拉平），否则稀疏段落会
因为钢琴电平偏低而把 LRA 从 16 拉到 28.9；校准后再用 `gain` 配合参照相关度定档。

**授权（CC-BY 3.0，必须署名）**：
> Piano samples: "Salamander Grand Piano V3" by Alexander Holm, CC BY 3.0
> (https://creativecommons.org/licenses/by/3.0/)

重新获取方法：`node tools/import_salamander.mjs samples/salamander/piano`
（先按 sfzinstruments 页面下载、用 ffmpeg 转 44.1k/16bit；`samples/` 不入库，
所以新克隆需要重跑一次）。

## 为什么这次没有直接换音源

本机 shell 在调研时段只有部分外网可达（GitHub/Archive 的 HEAD 请求成功，但大文件下载
在 `curl`/`node fetch` 路径上被断开），且这些库普遍 500MB–2GB。**换音源必须走
"下载 → 转码 → 建 manifest → 逐首对照"四步，不能盲换**——盲目替换会让 regress 的
七首指标整体漂移，反而破坏已经稳定的基线。所以 v1.39 先把"能靠代码补的"补完，
音源升级留成一条可执行、可验收的独立任务（就是上面这份清单）。
