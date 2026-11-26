# 港澳票发布版式 / Feishu Workflow

> 透明贴纸 + 主图合成 + 飞书工单的设计与素材。模板固定三行卖点，员工只选文案 A/B/C，不自由改字。

## 目录

```
feishu-workflow/
├─ 港澳票发布版式/
│  ├─ template.json          # A/B/C 文案、字效、版式、默认值
│  ├─ README.md
│  ├─ assets/                # 6 张透明贴纸（3 套文案 × 2 字效）
│  └─ samples/               # band / bottom 主图样例
├─ 主图模板/卖点三行/
│  ├─ render-sticker.mjs     # 透明贴纸生成器
│  ├─ compose-main.mjs       # 底图 + 贴纸 + 版式合成
│  ├─ README.md
│  └─ fonts/                 # 站酷快乐体（OFL，免费商用）
└─ docs/员工对接说明.md
```

## 发布版式（hkmo-ticket-v1）

- **文案**
  - A 承诺版（默认）：被跑票找我 / 包出票 / 秒出无票立赔
  - B 低价版：全网最低 / 包出票 / 信誉可查
  - C 保障版：包出票 / 不跑票 / 无票立赔
- **字效**：`toon` 卡通描边 / `solid` 实心朱红
- **版式**：`band` 深色横幅 / `bottom` 直接叠图（默认）/ `center` 居中遮罩 / `top` 顶部
- **画布**：3:4，1440×1920，透明贴纸叠在底图上

## 依赖

需要 `xianyu-playwright-service` 里的 `playwright` 和 `sharp`：

```powershell
$env:XIANYU_PLAYWRIGHT_SERVICE = "D:\path\to\xianyu-playwright-service"
```

## 用法

```powershell
# 生成透明贴纸
node render-sticker.mjs --style=toon --lines='["被跑票找我","包出票","秒出无票立赔"]' --out=out/sticker.png

# 底图 + 贴纸 + 版式
node compose-main.mjs --base=底图.jpg --style=toon --layout=bottom --scale=0.82 --ratio=3:4 --fit=cover --out=out/main.jpg
```

- `--lines` 必须正好 3 行；长行会自动缩小字号
- `--layout=band|bottom|center|top`
- `--scale` 0.2–0.9（贴纸占画布宽度）
- 输出 JPEG + json（比例/贴纸尺寸/位置）

## 飞书工单（设计说明）

员工在飞书群：

1. @机器人 发底图
2. @机器人 发场次信息（城市/明星/票价；日期、场馆可选；`文案=B` 可选）
3. 机器人回预览 + 任务号
4. 员工回复「确认」→ 自动发布；回复「换band/换bottom/换文案B/放大」调整

> 运行时脚本（job-intake / publish-job / instant-reply）未放进本仓库：它们绑定本机 Feishu 凭证、收件箱和 DSH 会话路径。本目录只放可复用的版式、素材、渲染器和设计文档。

## 安全

- 不入库：`creds.json`、`access.json`、`inbox.ndjson`、`jobs/`、`rejected.ndjson`、日志、缓存
- 本目录已带 `.gitignore` 兜底
- 字体：站酷快乐体（ZCOOL KuaiLe，Google Fonts / OFL），免费商用；如再分发请保留许可说明

