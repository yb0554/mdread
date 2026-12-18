# Changelog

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
