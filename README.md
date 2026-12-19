<p align="center">
  <img src="src/assets/mdread-mark.svg" width="88" height="88" alt="mdread 标志" />
</p>

<h1 align="center">mdread</h1>

<p align="center"><strong>Markdown，随手就能读。</strong></p>

<p align="center">轻量、只读、本地优先的 Markdown 桌面阅读器 · Tauri 2 / Rust</p>

---

mdread 用来读本机上的 Markdown：文件、文件夹、剪贴板、终端输出，或者别的工具刚生成的长报告。
它不编辑、不上传、不建索引，也不在后台联网；打开就直接进入阅读。

完整产品定位见 [docs/PRODUCT.md](docs/PRODUCT.md)，版本变化见 [CHANGELOG.md](CHANGELOG.md)。

## 为什么是 mdread

- **只想读的时候，不必先打开编辑器。** 编辑器为写作准备，项目、光标和保存按钮都不是阅读需要的东西。
- **大文档不是负担。** 分块解析、视口虚拟化与 DOM 复用，让 100 MiB 文档只保留几百个节点。
- **系统级入口。** macOS Finder 按空格 Quick Look、双击文件关联、剪贴板全局热键、目录启动和命令行参数都能直接进入阅读。
- **管道和脚本也能接。** `cat report.md | mdread -` 不落盘；`mdread --watch report.md` 在文件被持续写入时刷新并保留阅读位置。
- **只读且本地优先。** 没有写权限、账号、遥测与默认网络请求；文档内容只留在这台电脑上。

## 界面

![暖纸主题下的 mdread 阅读界面](screenshots/reader-light.png)

| 深色主题 | 命令面板 |
| --- | --- |
| ![深色主题](screenshots/reader-dark.png) | ![命令面板](screenshots/command-palette.png) |

## v2.1 主要更新

- **分块虚拟化渲染**：Worker 内解析、分块并按需挂载，overscan、LRU 缓存与 DOM 复用；大纲也做窗口化渲染。
- **大文档基准门禁**：覆盖 64 KiB、10 MiB、100 MiB 与百万行文档；CI 运行 Chromium 性能门禁。
- **macOS Quick Look**：现代 App Extension，可在应用内安装、移除和查看状态，Finder 按空格即可预览。
- **剪贴板全局热键**：默认 `CommandOrControl+Alt+Shift+M`，可将剪贴板文本直接读成内存文档，不写入磁盘。
- **命令行**：支持 `stdin`（`-` / `--stdin`）、目录工作区、`--watch`（可等待尚未出现的文件）与第二次启动请求转交。
- **品牌与界面收敛**：采用新版「展开书页 × M × 朱砂书签」标志；应用、图标与官网统一到暖纸、炭墨与朱砂色系。

### 性能

以下为本机最终发布候选版本的基准结果（Apple M4 / 16 GB / Chrome 159 headless，1280 × 900）：

| 文档 | 首屏渲染 | 跳到 65% | 全文查找 | 滚动 p95 | GC 后 JS 堆 | DOM 节点 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 64 KiB | 119 ms | 28 ms | 1.0 ms | 17.5 ms | 2.3 MB | 597 |
| 10 MiB | 747 ms | 28 ms | 38.2 ms | 17.6 ms | 6.1 MB | 597 |
| 100 MiB | 7,863 ms | 29 ms | 252.5 ms | 17.2 ms | 41.2 MB | 597 |
| 100 万行 | 2,579 ms | 36 ms | 104.4 ms | 17.4 ms | 17.3 MB | 426 |

以上为单次测量；100 MiB 文档首屏在多次复跑中约为 6.2–7.9 秒，差异主要来自浏览器垃圾回收与后台负载。完整方法、预算与复现命令见 [bench/RESULTS.md](bench/RESULTS.md)。

## 功能

### 打开方式

- 添加文件夹作为工作区，按需加载目录树；支持多工作区、刷新、重试与键盘导航。
- 打开单个 `.md` / `.markdown`、拖放到窗口、系统文件关联。
- 目录或文件路径作为启动参数；已运行时由第二实例把请求转交给当前窗口。
- 命令行标准输入（`-` / `--stdin`），超过 200 MiB 会拒绝，内容不落盘。
- `--watch` 监听当前文档；文件尚不存在时先等待，出现后载入，修改后保留阅读位置刷新。
- 剪贴板全局热键与命令面板「读取剪贴板 Markdown」。
- macOS Quick Look 空格预览：`--install-quicklook`、`--uninstall-quicklook`、`--quicklook-status`。

### 阅读

- GitHub Flavored Markdown：表格、任务列表、删除线、引用、代码高亮、相对路径图片。
- 代码块复制按钮；右侧大纲高亮当前章节，标题很多时只渲染可视区域附近的大纲项。
- 主题：跟随系统 / 浅色 / 深色 / 护眼；字体：无衬线 / 衬线 / 等宽 / 紧凑；字号 70%–180%；阅读宽度三档。
- 阅读位置记忆：切走再回来回到上次位置；文件被外部修改时自动刷新且不跳回顶部。
- 专注模式 `Ctrl/Cmd+\`：隐藏侧栏、大纲、进度条与信息行，只留正文。
- 文内查找 `Ctrl/Cmd+F`：计数、上下跳转、高亮当前匹配。
- 打印 / 导出 PDF：自动隐藏界面元素，避免代码块跨页截断，外链附带 URL。

### 查找与导航

- 命令面板 `Ctrl/Cmd+K`：搜索工作区文档并执行全部命令。
- 侧栏搜索：默认按文件名；`content: 关键词` 按需扫描正文（可取消，不改变目录折叠状态）。
- 最近文件、收藏、前进 / 后退历史与会话恢复。

### 安全

- Rust 后端维护工作区注册表与单文件授权表；读取、列目录、搜索、监听只接受工作区 ID、文档 ID 或相对路径，不接受任意绝对路径。
- 每次路径解析都 canonicalize，拒绝路径穿越、工作区外符号链接与非 Markdown 扩展名（仅 `.md` / `.markdown`）。
- 渲染结果在主线程经 DOMPurify 净化；远程图片默认阻止；外链仅允许 `http` / `https` / `mailto` 并交给系统浏览器。
- 能力清单只授予对话框选择、打开外链、打印与改标题，**不授予任何文件写入**。
- 文档编码顺序：UTF-8 BOM → 严格 UTF-8 → GBK（回退时在文档信息中提示）。
- 超过 25 MiB 的文档需要确认后才读取；正文搜索跳过超过 5 MiB 的文件。

## 命令行

打包后的可执行文件位于 `mdread.app/Contents/MacOS/mdread`（macOS）、`mdread.exe`（Windows）或安装目录中的 `mdread`（Linux）。需要直接在终端调用时，可把它加入 `PATH` 或设置别名：

```bash
# macOS 示例
alias mdread="/Applications/mdread.app/Contents/MacOS/mdread"

mdread report.md
mdread ~/docs
cat report.md | mdread -
mdread --watch report.md
mdread --help
```

## 快捷键

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl/Cmd+K` | 命令面板 |
| `Ctrl/Cmd+O` | 添加文件夹 |
| `Ctrl/Cmd+F` | 在文档中查找 |
| `Ctrl/Cmd+P` | 打印 / 导出 PDF |
| `Ctrl/Cmd+B` | 显示 / 隐藏侧栏 |
| `Ctrl/Cmd+Shift+O` | 显示 / 隐藏目录 |
| `Ctrl/Cmd+\` | 专注模式 |
| `Ctrl/Cmd+=` / `Ctrl/Cmd+-` / `Ctrl/Cmd+0` | 放大 / 缩小 / 重置字号 |
| `Alt+←` / `Alt+→` | 后退 / 前进 |
| `CommandOrControl+Alt+Shift+M` | 从剪贴板新建阅读 |
| `Esc` | 关闭面板、查找或退出专注模式 |

## 从源码构建

前置条件：Node.js 20+、Rust stable（含 `rustfmt`、`clippy`）、Tauri 2 平台依赖
（Windows 需 Microsoft C++ Build Tools；macOS 用系统 WebKit 与 Xcode 命令行工具；Linux 需 WebKitGTK 4.1、libappindicator3、librsvg2、patchelf）。

```bash
npm ci
npm run check          # 版本一致性 + Quick Look 构建 + TypeScript + Vite 生产构建
npm run test:coverage  # Vitest + jsdom 覆盖率门禁
npm run bench:local    # Chromium 大文档性能门禁（需要 Chrome/Chromium）

cd src-tauri
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

开发与打包：

```bash
npm run tauri dev
npm run tauri build -- --bundles app   # macOS 本地验证
npm run tauri build                     # 按平台生成安装包
```

## 项目结构

```text
src/
  main.ts                  应用装配、命令注册、会话恢复
  core/                    设置、路径、类型、IPC、图标、DOM 与文本工具
  features/
    document.ts            读取 → Worker 解析 → 净化 → 虚拟渲染，latest-wins 与文件监听
    markdown.worker.ts     Worker 内的 Markdown 解析、分块与语法高亮
    markdown-chunk.ts      分块计划、块级查找与大文档元数据
    markdown-sanitize.ts   DOMPurify 净化与链接 / 图片策略
    virtual-layout.ts      压缩坐标映射与分块定位
    virtual-render.ts      视口挂载、overscan、LRU 与 DOM 复用
    workspace.ts           工作区树、搜索、文档清单与相对路径展示
    outline.ts             窗口化大纲与阅读进度
    find.ts / palette.ts   文内查找与命令面板
    clipboard.ts           剪贴板文档与全局热键
    quicklook.ts           macOS Quick Look 状态与安装入口
    system-open.ts         系统文件关联、启动参数与第二实例
    appearance.ts / shell.ts / lists.ts / history.ts / dragdrop.ts / print.ts
  styles/                  设计令牌、应用界面、Markdown、高亮、打印
src-tauri/
  src/                     lib / commands / registry / paths / search / watch / cli / hotkey / quicklook
  quicklook-core/          独立 Rust 渲染核心（Quick Look 与 --quicklook-preview 共用）
  quicklook/               Swift App Extension 与 Objective-C 桥接
scripts/                   benchmark、夹具生成、Quick Look 构建与发布脚本
bench/                     预算、基准报告与 RESULTS.md
demo/                      可直接打开的公开示例文档
design/logo/v2/            新版标志的 SVG、PNG、平台图标与预览
```

## 演示文档

仓库包含一组可以直接打开的真实文档：[demo/README.md](demo/README.md)。启动时把 `demo` 目录和入口文件一起传入，就能同时看到工作区与正文：

```bash
mdread demo demo/README.md
```

## 已知边界

- 不包含编辑、云同步、账号、协作、遥测与持久化全文索引；也不内置 AI 对话或摘要。
- `content:` 搜索是可丢弃的按需扫描，只覆盖 Markdown，跳过隐藏目录、`node_modules` 与超过 5 MiB 的文件。
- macOS Quick Look 在系统沙盒中运行，只能读取被选中的文件；Finder 空格预览不会加载同目录的相对图片，主应用与 `--quicklook-preview` 不受此限制。
- macOS 安装包为 ad-hoc 签名，未做 Apple 公证；首次打开可能需要在「隐私与安全性」中放行或右键打开。
- Windows 安装包未签名（尚无签名证书）；下载后请用 Release 附带的 `SHA256SUMS.txt` 校验。
- 本轮在 macOS 实机验证了 Quick Look、虚拟渲染、CLI 与热键；Windows / Linux 由三平台 CI 完成构建与单元测试，未做桌面交互实机验收。

## 许可证

[MIT](LICENSE)
