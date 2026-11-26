# 卖点三行·透明贴纸渲染器

固定三行卖点做成透明 PNG，叠到员工底图上。三行文案由 `../港澳票发布版式/template.json` 管理，员工只能选 A/B/C，不能自由改字。

## 固定文案

- A 承诺版（默认）：被跑票找我 / 包出票 / 秒出无票立赔
- B 低价版：全网最低 / 包出票 / 信誉可查
- C 保障版：包出票 / 不跑票 / 无票立赔

## 字效

- `toon`：奶油字面 + 红内描边 + 黑外描边，-8° 倾斜
- `solid`：实心朱红，-2° 倾斜

## 生成贴纸

```powershell
node render-sticker.mjs --style=toon --lines='["被跑票找我","包出票","秒出无票立赔"]' --out=out/sticker.png
```

- 长句自动缩小字号，不会被画布裁掉
- 输出透明 PNG + 白底预览图 + json 元数据

## 合成主图

```powershell
node compose-main.mjs --base=底图.jpg --style=toon --layout=bottom --scale=0.82 --ratio=3:4 --fit=cover --out=out/main.jpg
```

- `--layout=band|bottom|center|top`；默认 bottom（无黑底条）
- `--scale` 是贴纸占画布宽度（0.2–0.9）
- 输出 JPEG + json

## 依赖

需要 `xianyu-playwright-service` 里的 `playwright` 和 `sharp`：

```powershell
$env:XIANYU_PLAYWRIGHT_SERVICE = "D:\path\to\xianyu-playwright-service"
```

## 字体

站酷快乐体（ZCOOL KuaiLe，Google Fonts / OFL，免费商用），在 `fonts/` 下。
