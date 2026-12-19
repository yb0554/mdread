# mdread Logo · v2

![mdread Logo v2 全模式总览](preview/brand-sheet.png)

基于 v1 参考稿的「字母 M × 展开书页」概念重绘为纯矢量，并用书签与折页强化阅读器语义。默认品牌色从界面强调色中独立出来，采用暖纸、炭墨与朱砂，避免常见的蓝紫工具感。

## 设计

- 图形：两片展开的书页同时构成字母 M，中央竖线延伸为书签，右上折角暗示 Markdown 文档。
- 主模式 Paper：暖纸底、炭墨字形、朱砂书签，适合浅色桌面、深色页头与常规品牌露出。
- 深色模式 Ink：墨黑底、象牙白书页、朱砂书签。
- 备选模式 Pine：深松绿底、奶油白书页、黄铜书签。
- 单色模式：纯黑、纯白各一套，供单色印刷、刀模、压印和低色数场景使用。
- 字标：小写 `mdread`，使用系统无衬线字体的 700 字重；横版和纵版均提供浅色、深色、松绿与单色版本。

## 色板

| 模式 | 底 / 页面 | 图形 | 强调 |
| --- | --- | --- | --- |
| Paper | `#FBF6EC → #F1E7D6 → #E6D7BF` | `#2A2E29 → #181B18` | `#E06B4B → #C84D34` |
| Ink | `#2B302C → #1B1F1C → #101311` | `#FFFAF0 → #ECE2CF` | `#E27352 → #CB573D` |
| Pine | `#2D5A4D → #21483D → #15372F` | `#FFFAF0 → #EEE4D1` | `#E2BA65 → #C4923E` |
| Mono | 透明 | `#000000` / `#FFFFFF` | 同图形色 |

## 文件

- `svg/`：全套可编辑矢量源文件。
  - `app-icon-paper.svg`、`app-icon-ink.svg`、`app-icon-pine.svg`：1024 画布应用图标，外圈透明。
  - `mark-color.svg`、`mark-reverse.svg`、`mark-pine.svg`、`mark-mono-black.svg`、`mark-mono-white.svg`：独立标志。
  - `lockup-horizontal-*.svg`：横版组合，含浅色、深色、松绿、单色黑、单色白。
  - `lockup-stacked-*.svg`：纵版组合，含浅色、深色、松绿、单色黑、单色白。
  - `favicon.svg`：紧凑圆角方块，适合 favicon、应用侧栏和社交头像。
- `png/`：透明 PNG 导出。
  - 应用图标 1024px 母版：`app-icon-*-1024.png`。
  - 独立标志 1344 × 1076：`mark-*-1344.png`。
  - 横版字标 3000 × 1040：`lockup-horizontal-*-3000.png`。
  - 纵版字标 1800 × 1840：`lockup-stacked-*-1800.png`。
  - Favicon：`favicon-512.png`、`favicon-128.png`、`favicon-32.png`、`favicon-16.png`。
- `platform/paper`、`platform/ink`、`platform/pine`：各模式完整的桌面端图标集，包含 `icon.icns`、`icon.ico`、`icon.png`、32/64/128/128@2x 以及 Windows Store 各尺寸 PNG。
- `preview/brand-sheet.png`：全部模式与字标的总览图，2550 × 3383。
- `preview/sheet.html`、`export-png.cjs`：预览页与 PNG 批量导出脚本。

## 使用

应用当前默认使用 Paper 模式，全套平台图标位于 `src-tauri/icons/`，网页和应用侧栏使用紧凑版 `mdread-mark.svg`。

切换应用图标模式时，将对应目录中的文件复制到 `src-tauri/icons/`：

```bash
cp design/logo/v2/platform/ink/* src-tauri/icons/
```

如需从 SVG 重新生成，可用 `npx tauri icon design/logo/v2/svg/app-icon-<模式>.svg -o <临时目录>`，再只复制顶层的 `icon.icns`、`icon.ico`、`icon.png` 和各尺寸 PNG 到目标目录；完整成品已放在 `platform/` 下。

重新导出所有 PNG 与总览图：

```bash
node design/logo/v2/export-png.cjs
```

脚本需要 `playwright-core` 与已安装的 Chrome/Chromium；可通过 `CHROME_PATH` 指定浏览器路径。字标 SVG 使用系统字体栈，PNG 已在本机栅格化；送印或交付给缺少相同字体的设计软件时，优先使用 PNG 或在设计工具中把文字转曲。

## 使用边界

- 独立标志数字场景不小于 20px；16px 与 favicon 场景使用紧凑方块版。
- 横版组合建议宽度不小于 160px，纵版不小于 96px。
- 为标志四周保留至少一个书签宽度（约图形宽度的 6%）的净空。
- 单色场景直接使用 `mono-black` 或 `mono-white` 文件，不通过滤镜自动去色。
- 不拉伸、不旋转、不改变书签与折角位置，也不在提供的色板外重新着色。
