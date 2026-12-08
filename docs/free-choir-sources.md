# 免费人声/合唱采样源（调研）

> 目标：可商用、可修改、可用于本项目「运行时读取采样」的授权。按本仓库采样策略分级。

## 推荐：epic-choir（真实 SATB 人声）
- 仓库：https://github.com/thepok/epic-choir
- 授权：**CC BY 4.0**（仓库 LICENSE/ATTRIBUTION.txt；样本源自 VocalSet 的 20 位真实歌手）
- 内容：SATB 四个声部 × 5 个元音（ah/ee/eh/oh/oo），SFZ + WAV
- 体积：Release 资产按声部分包，各约 170MB（A/B/S/T 共约 690MB）
- 结论：**满足商用+修改+再分发（需署名）**，是当前最合适的真实人声源；使用时需在 NOTICE 注明 epic-choir / VocalSet（CC BY 4.0）。

## 备选
| 源 | 授权 | 说明 |
|---|---|---|
| freepats/synth-pad-choir | CC0-1.0 | 合成人声垫，**非真实人声**，只能当氛围层 |
| sound.shep.bot free choir samples | 页面称 cleared for commercial use | 需逐条核验许可 |
| lotsofsounds choir CC0 | CC0 | 合唱音效/单发，适合点缀 |
| Freesound | 逐文件 CC0/BY/NC | 先按 License=CC0 过滤，逐条核验 |

## 未采用
- EastWest / Spitfire 等商业合唱：EULA 禁止再分发采样。
- 各类影视合唱音效包：多为「仅作品可用」，不能入库。

## 建议接入方式
1. 下载一个声部包（如 Alto），取 ah 元音样本；
2. 按「音名_力度.wav」规范化，加入 manifest bank（mode=note）；
3. 新增 instrument id（如 choir），授权登记到 samples/SOURCES.json（新增 EPIC-CHOIR，attribution 必填）。
