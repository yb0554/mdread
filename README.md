# mdread

> 轻量、本地优先、**只读**的 Markdown 桌面阅读器。基于 Tauri 2 构建。

mdread 把本机的 Markdown 读成一本书：打开即读，界面退后，文档留下。
不编辑、不联网、不上传、不装插件——文档内容、工作区和阅读偏好全部留在本机。

产品定义见 [docs/PRODUCT.md](docs/PRODUCT.md)。

## 界面

![深色主题下的阅读界面](screenshots/02-reader-dark.png)

| 浅色主题 | 命令面板 |
| --- | --- |
| ![浅色主题](screenshots/01-reader-light.png) | ![命令面板](screenshots/03-command-palette.png) |

## 核心原则

| 原则 | 含义 |
| --- | --- |
| 只读 | 不写、不改、不删任何用户文件，因此也没有误操作风险 |
| 本地优先 | 默认零网络请求；远程图片必须显式允许 |
| 安静 | 阅读时没有弹窗与角标；低频功能收进命令面板 |
| 安全边界 | 前端只能用"工作区 ID / 文档 ID / 相对路径"访问文件，后端逐次校验 |
| 轻量 | 依赖少、启动快；主包约 93 KB，样式约 19 KB |

## 功能

### 阅读

- GitHub Flavored Markdown：表格、任务列表、删除线、代码高亮、相对路径图片。
- 每个代码块都有"复制"按钮；右侧大纲自动高亮当前章节。
- 主题（跟随系统 / 浅色 / 深色 / 护眼）、字体（无衬线 / 衬线 / 等宽 / 紧凑）、字号 70%–180%、阅读宽度（窄 / 标准 / 宽）。
- 阅读位置记忆：切走再回来，回到上次读到的位置；文件被外部修改时自动刷新且不跳回顶部。
- 专注模式：一键隐藏侧栏、大纲、进度条，只留正文。
- 文内查找：计数、上下跳转、高亮。
- 打印 / 导出 PDF：自动隐藏界面，代码块不跨页截断，外链附带 URL。

### 打开与导航

- 打开方式：添加文件夹、打开单个文件、拖放 `.md` / `.markdown`、系统文件关联、命令行参数、第二次启动转交。
- 文件树：多工作区、按需加载、刷新、失败重试；键盘方向键可完整导航。
- 搜索：文件名搜索；`content: 关键词` 按需扫描正文（可取消，不改变目录折叠状态）。
- 命令面板：一个入口完成打开文档与执行命令。
- 最近文件、收藏、前进 / 后退历史、会话恢复。

### 安全

- Rust 后端维护工作区注册表与单文件授权表；读取、列目录、搜索、监听只接受授权引用，不接受任意绝对路径。
- 每次路径解析都 canonicalize，拒绝路径穿越、工作区外符号链接与非 Markdown 扩展名（仅 `.md` / `.markdown`）。
- 渲染结果在主线程经 DOMPurify 净化；远程图片默认阻止；外链仅允许 `http` / `https` / `mailto` 并交给系统浏览器。
- 能力清单只授予对话框选择、打开外链、打印与改标题，**不授予任何文件写入**。
- 文档编码顺序：UTF-8 BOM → 严格 UTF-8 → GBK（回退时在文档信息中提示）。
- 超过 25 MiB 的文档需要确认后才读取；正文搜索跳过超过 5 MiB 的文件。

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
| `Esc` | 关闭面板、清空搜索 |

## 从源码构建

前置条件：Node.js 20+、Rust stable（含 `rustfmt`、`clippy`）、Tauri 2 平台依赖
（Windows 需 Microsoft C++ Build Tools；macOS 用系统 WebKit；Linux 需 WebKitGTK 4.1、libappindicator3、librsvg2、patchelf）。

```bash
npm ci
npm run check          # 版本一致性 + TypeScript + Vite 生产构建
npm run test:coverage  # Vitest + jsdom 覆盖率门禁

cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

开发与打包：

```bash
npm run tauri dev
npm run tauri build
```

## 项目结构

```text
src/
  main.ts                  应用装配、命令注册、会话恢复
  core/                    设置存储、路径、类型、IPC、图标、DOM 与文本工具
  features/
    document.ts            读取 → Worker 解析 → 净化 → 渲染，latest-wins 与文件监听
    markdown.worker.ts     Worker 内的 Markdown 解析与语法高亮
    markdown-sanitize.ts   DOMPurify 净化与链接 / 图片策略
    workspace.ts           工作区树、搜索、文档清单
    outline.ts             大纲与阅读进度
    find.ts                文内查找
    palette.ts             命令面板
    appearance.ts          主题、字体、宽度、字号
    shell.ts               侧栏、专注模式、快捷键、提示条
    lists.ts               收藏与最近文件
    history.ts             前进 / 后退
    system-open.ts         系统文件关联与第二实例
    dragdrop.ts            拖放打开
    print.ts               打印 / 导出入口
  styles/                  设计令牌、应用界面、Markdown、高亮、打印
src-tauri/src/
  lib.rs                   应用装配
  commands.rs              Tauri 命令
  registry.rs              工作区注册表与单文件授权（唯一授权边界）
  paths.rs                 路径校验、编码解码、启动参数
  search.rs                文件名 / 正文搜索与文档清单
  watch.rs                 单活动文件监听（220 ms 去抖）
  error.rs / model.rs      结构化错误与数据传输对象
```

## 从 v1 升级

- 首次启动会自动迁移 v1 的工作区、最近文件、收藏、主题、字体与缩放设置。
- 主题精简为 4 种（跟随系统 / 浅色 / 深色 / 护眼）；Dracula 与 One Dark 迁移为深色。
- 命令面板、文内查找、专注模式、阅读位置记忆为新增能力；原"更多"菜单中的功能都已进入命令面板。

## 已知边界

- 不包含编辑、云同步、账户、协作、遥测与持久化全文索引。
- `content:` 搜索是可丢弃的按需扫描，不是搜索数据库；只覆盖 Markdown，跳过隐藏目录、`node_modules` 与超大文件。
- Windows 安装包未签名（尚无签名证书）；下载后请用 Release 附带的 `SHA256SUMS.txt` 校验。
- v2 移除了仅用于 Windows 的 WebdriverIO 桌面 E2E（依赖重、无法在 macOS / Linux 运行），改为前端单元测试 + Rust 单元测试 + 三平台 CI 构建；桌面交互需按 [docs/PRODUCT.md](docs/PRODUCT.md) 的体验标准人工验收。

## 许可证

[MIT](LICENSE)
