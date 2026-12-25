# 乐理 API 使用说明（扩展版）

`src/composer/theory.mjs` 现为纯函数库，覆盖音名、音阶、和弦转位、和声功能、次级属、转调、共同和弦、声部进行检查、节奏与拍号。以下为编曲时可直接调用的接口。

> **接入状态（v1.41 更新）**：生成链实际调用的是：
> `SCALES / CHORDS / UNIVERSAL / PROGRESSIONS / realizeProgression / spreadProgression /
> degreeToMidi / chordNotes / chordBass / colorChord / triadOf / voiceLeadChord /
> secondaryDominant / borrowedChord / meterSpec / grooveFromMeter / sixteenthsOk / rng / clamp`。
> 其余导出（`secondaryDominantNotes`、`checkVoiceLeading`、`checkParallels`、
> `checkLeadingTone`、`rhythmPattern`、`parseMeter`、`beatSeconds`、`barSeconds`、
> `gridPositions`、`swingPositions`、`harmonicFunction`、`triadQuality`、`transposeKey`、
> `commonChords`、`invertChord` 等）**已实现但未被任何编曲器引用**，
> 读代码时请以"是否被 `src/composer/*` 引用"判断生效与否。

## 1. 音名与音阶
| 函数 | 说明 |
|---|---|
| `midiToName(m)` / `nameToMidi(s)` | MIDI ↔ 音名（C4=60） |
| `SCALES.major/minor/dorian/mixolydian/harmonicMinor` | 音阶音程数组 |
| `degreeToMidi(root, scale, degree)` | 音级 → MIDI，支持负值与跨八度 |

## 2. 和弦与转位
| 函数 | 说明 |
|---|---|
| `CHORDS` | min/maj/dim/aug/min7/maj7/dom7/dim7/sus4/add9/min9/maj9 |
| `chordNotes(root, quality, octave=0, inversion=0)` | 和弦音，第 4 参数为转位次数 |
| `chordBass(root, quality, octave=0, inversion=0)` | 转位后的低音 |
| `invertChord(notes, n)` | 任意音列转位 |

示例：`chordNotes(57, 'min7', 0, 1)` → `[60, 64, 67, 69]`。

## 3. 和声功能与和弦
| 函数 | 说明 |
|---|---|
| `harmonicFunction(degree, mode)` | 返回 T/S/D |
| `triadQuality(scale, degree)` | 由音阶推出三和弦性质 |
| `chordAt(root, scale, degree, octave, mode)` | 根音/性质/音/功能 |
| `secondaryDominant(root, scale, targetDegree, octave)` | 目标音级的 V7 |
| `borrowedChord(rootMidi, kind)` | 同主音借用和弦（`iv` / `bVI` / `bVII` / `IV` / `bII`） |
| `voiceLeadChord(prevNotes, rootMidi, quality, lo, hi)` | 选择与前一和弦半音移动量最小的转位排列 |
| `commonChords(rootA, modeA, rootB, modeB)` | 两调共有的三和弦（转调用） |
| `transposeKey(root, semitones)` | 移调 |

示例：`secondaryDominant(60, SCALES.major, 4)` → D7（C 调里的 V/V）。

## 4. 声部进行自动检查
| 函数 | 说明 |
|---|---|
| `intervalClass(a, b)` | 音程类（0 同度/八度，5 五度） |
| `checkParallels(upper, lower)` | 平行五/八度 |
| `checkLeadingTone(prev, next, root, mode)` | 导音是否解决 |
| `checkVoiceLeading(voices, root, mode, opts)` | 综合检查：平行、交叉、间距、导音 |

`voices` 必须**按高→低排列**，且每个声部是按和弦位置对齐的 MIDI 数组。

示例：
```js
import { checkVoiceLeading } from '../src/composer/theory.mjs';
const voices = [[72, 71], [64, 64], [55, 55]];
const issues = checkVoiceLeading(voices, 60, 'major', { maxSpacing: 24 });
// issues: [{type:'parallel'|'crossing'|'spacing'|'leadingTone', ...}]
```

## 5. 节奏与拍号
| 函数 | 说明 |
|---|---|
| `RHYTHM_PATTERNS` | basic/eighth/syncopated/halfTime/fourOnFloor/tresillo/clave/shuffle |
| `rhythmPattern(name)` | 取节奏型副本 |
| `parseMeter('4/4'|'6/8')` | {beats, unit, barBeats} |
| `beatSeconds(bpm)` / `barSeconds(ts, bpm)` | 时间换算 |
| `gridPositions(beats, step)` | 网格位置 |
| `swingPositions(pattern, amount)` | 摇摆偏移 |

## 6. 可复现随机
`rng(seed)`、`pick(arr, r)`、`clamp(v, lo, hi)`。

## 7. 边界
- 所有检查为**符号层**（MIDI/时间），不做音频掩蔽判断；
- `checkVoiceLeading` 不做节奏对位检查（只按和弦位置对齐）；
- `commonChords` 只比较三和弦 pitch class，不含七和弦/转位；
- 下一步可加：和弦-音阶张力评分、七和弦共同和弦、转调 pivot 自动选取。
