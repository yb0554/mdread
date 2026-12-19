# Changelog

## v2.1.0

mdread 2.1 把阅读体验推进到真正的大文档与系统级入口：分块虚拟化渲染、性能门禁、macOS Quick Look、剪贴板全局热键、`stdin` 与 `--watch`。界面与品牌统一到新版 Logo 的暖纸、炭墨、朱砂体系。

### Added

- **分块虚拟化渲染**：Worker 内解析并分块，视口按需挂载，支持 overscan、LRU 缓存与 DOM 复用；12,000,000 px 压缩坐标映射保证滚动条、大纲、查找、位置恢复与末尾可达性。
- **窗口化大纲**：标题数量很大时只渲染视口附近约 30 个条目，当前章节通过二分定位，不随标题数量线性变慢。
- **大文档 benchmark 与门禁**：覆盖 64 KiB、10 MiB、100 MiB 与百万行文档；`bench/budgets.json` 定义首屏、跳转、全文查找、滚动 p95 与堆内存预算；CI 新增 Chromium 基准任务，结果记录在 `bench/RESULTS.md`。
- **macOS Quick Look App Extension**：新的 `mdread-quicklook.appex` 使用独立 Rust 渲染核心，支持 GFM、UTF-8 / GBK、本地 raster 图片与安全链接过滤；应用内提供安装、移除与状态检查（`--install-quicklook`、`--uninstall-quicklook`、`--quicklook-status`）。
- **剪贴板全局热键**：默认 `CommandOrControl+Alt+Shift+M`，把剪贴板文本直接读成内存文档；可在命令面板开启或关闭。
- **命令行输入**：`-` / `--stdin` 从标准输入阅读（不落盘，上限 200 MiB）；目录参数直接注册工作区；`--watch` 监听当前文档并等待尚未出现的文件；第二次启动把文件、目录或监听请求转交给已运行窗口。
- **打开单个文件与目录启动**：`mdread report.md`、`mdread ~/docs`、`mdread --watch report.md`、`mdread --help`。
- **`--quicklook-preview`**：独立诊断命令，与 Quick Look 共用渲染核心，可输出完整 HTML（含本地图片）。
- **品牌资源**：`design/logo/v2/` 提供新版「展开书页 × M × 朱砂书签」的 SVG、PNG、`.icns` / `.ico` 与字标组合；应用图标与界面 Logo 同步更新。

### Changed

- 应用视觉改为暖纸 / 炭墨 / 朱砂令牌：浅色（Paper）、深色（Ink）、护眼（Aged paper）三套色板全部重做，语法高亮、选中态、焦点环、命令面板遮罩同步调整。
- 文档信息行在工作区内显示 `工作区 / 相对路径`，悬停可查看完整路径，不再直接展示绝对路径。
- 空状态改用新版 Logo，替代通用书本线稿图标。
- 前端测试扩充到 12 个文件、53 个用例；覆盖率门禁保持开启。
- Rust 工作区加入 `quicklook-core`；`cargo fmt / clippy --workspace --all-targets / test --workspace` 覆盖主应用与 Quick Look 核心。
- 版本、打包配置、Tauri 配置、Quick Look Info.plist 与 Release 工作流统一到 `2.1.0`。

### Fixed

- 单实例转交条件不再漏判 `pending` 监听目标；首屏就绪前收到的文件、目录、监听请求先排队，避免启动竞态丢失。
- Quick Look 2 MiB 截断落在 UTF-8 多字节字符中间时不再误回退 GBK；BOM 截断路径同样安全。
- 剪贴板热键注销失败时不再错误覆盖注册状态；启动注册失败会写回关闭并提示一次，避免每次启动重复报错。
- 空文档显示明确提示而不是整窗空白；专注模式不再跨重启保留导致空白窗口。
- macOS 文件关联通过 `RunEvent::Opened` 接收 AppleEvent，`open -a mdread file.md` 可正确打开文档。
- 升级 RustSec 可修复的传递依赖（`event-listener`、`rustix`、`tokio`、`async-executor`、`pin-project-lite`）。
- 发布校验清单只记录实际下载的分发包、SBOM 与便携版文件名，不再包含 AppImage、`.app` 等包内部文件或目录前缀。

### Release note

- macOS 包为 ad-hoc 签名、未公证；Windows 安装包未签名。请使用 Release 附带的 `SHA256SUMS.txt` 校验下载。
- Quick Look 在系统沙盒中只能读取被选中的文件，Finder 空格预览不会显示同目录相对图片；主应用与 `--quicklook-preview` 可正常显示本地图片。

## v2.0.0

mdread 2.0 围绕"安静阅读"重做了产品定义、界面与交互，并重构了前后端结构。详见 `docs/PRODUCT.md`。

### Added

- **命令面板**（`Ctrl/Cmd+K`）：模糊搜索所有工作区文档并执行命令，替代原先层层展开的"更多"菜单。
- **文内查找**（`Ctrl/Cmd+F`）：高亮全部匹配、显示计数、Enter / Shift+Enter 上下跳转。
- **专注模式**（`Ctrl/Cmd+\`）：隐藏侧栏、大纲、进度条与文档信息，只留正文。
- **阅读位置记忆**：按文档记住滚动位置，文件未被修改时自动恢复；外部修改触发刷新时不跳回顶部。
- **打开单个文件**命令，以及命令面板的即时文档清单（后端新增 `list_documents`，不读取正文）。
- 侧栏分隔条支持键盘调整宽度；新增提示条（toast）取代部分弹窗反馈。

### Changed

- 界面改为设计令牌驱动：内联 SVG 图标取代 emoji，4 套主题（跟随系统 / 浅色 / 深色 / 护眼），字体与阅读宽度可调。
- 大纲改为按滚动位置计算当前章节（比 IntersectionObserver 更稳定），少于 2 个标题时自动隐藏。
- 语法高亮改为精选 20 种语言（原先约 36 种），并在 Worker 内完成；移除延迟高亮分支，代码更简单。
- 设置统一为单个带版本号的本地对象（`mdread.settings`），首次启动自动迁移 v1 的分散键。
- 远程图片被净化器剥离地址时显示提示，而不是留下破图。
- Rust 后端由单文件拆分为 `commands / registry / paths / search / watch / error / model` 模块，命令与安全边界不变。

### Removed

- 移除仅用于 Windows 的 WebdriverIO 桌面 E2E 及其测试专用插件（`@wdio/*`、`tauri-plugin-wdio`、`cross-env`），显著减轻依赖与 CI 负担。
- 移除 `marked-highlight`（改为自定义代码渲染器）；移除 Dracula / One Dark 主题（迁移为深色）。

### Fixed

- 渲染管线不再为每个文档新建 Worker，改为复用单个 Worker 并在切换文档时中断旧请求。
- 升级 DOMPurify 至 3.5.1，修复上游披露的 HTML 净化器安全漏洞。
- 升级 Rust 传递依赖（`cookie` 0.18.4、`serde_json` 1.0.157、`url` 2.5.9），修复 RustSec 安全公告。
- 侧栏工作区操作按钮在悬停与键盘聚焦时均可见。

### Release note

- Windows 安装包仍未签名（无签名证书）；请用 Release 附带的 `SHA256SUMS.txt` 校验下载。

## v1.2.3

### Improved

- Redesigned the top toolbar: **Add workspace** and **Favorite** are now direct, visible actions, while secondary controls are grouped in a compact “More” menu.
- Refreshed the default light and dark palettes, menus, focus states and responsive toolbar layout for a more consistent, modern reading interface.
- Recent-file entries now show just the file name; hover to view the normalized full path, or right-click / press `Shift+F10` to copy it.
- The release workflow now publishes the Windows portable executable alongside installers and includes it in `SHA256SUMS.txt` automatically.

### Fixed

- Normalize Windows extended-length paths such as `\\?\D:\...` before displaying or copying them from recent-file actions.

### Release note

- Windows v1.2.3 packages are intentionally unsigned because no signing certificate has been supplied. Verify every download with the attached `SHA256SUMS.txt`.

## v1.2.2

### Fixed

- Reclaim standalone-document authorization, resource scope and watcher state when a document is replaced or fails to open.
- Preserve valid nested-workspace resource scopes when a parent workspace is removed.
- Keep a newly requested document active when the remote-image preference changes during loading.
- Make workspace search cancellable and ignore stale scan results.
- Correct file-tree nesting classes, long-name truncation and selected-file synchronization.
- Render the outline once, keep it vertically scrollable, and present it as a keyboard-accessible drawer on narrow windows.

### Changed

- Supported local Markdown extensions are now consistently limited to `.md` and `.markdown`.
- The release workflow publishes a draft only after each platform build succeeds, then publishes it after SBOM and SHA-256 provenance generation succeeds.

### Release note

- Windows v1.2.2 packages are intentionally unsigned because no signing certificate has been supplied. Verify downloads with the attached `SHA256SUMS.txt`.
