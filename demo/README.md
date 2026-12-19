# mdread 示例文档

这是随仓库提供的一组示例文档，用来演示 mdread 的阅读体验。你可以从左侧文件树打开其他文档，也可以直接把整个 `demo` 文件夹加进工作区。

![mdread 标志](assets/mdread-mark.png)

## 随手打开

mdread 不要求先导入知识库。Markdown 出现在哪里，就从哪里开始读：

| 入口 | 适合的场景 |
| --- | --- |
| 文件或文件夹 | 项目文档、手册、通知与笔记 |
| 剪贴板 | 从聊天窗口或编辑器里复制出来的一段内容 |
| 标准输入 | 命令或脚本生成的临时报告 |
| 实时监听 | 还在被其他程序写入的长文档 |
| Quick Look | 在 Finder 里按空格快速确认一份 Markdown |

## 阅读时的几件小事

- [x] 表格、任务列表和代码块按 GitHub Flavored Markdown 渲染
- [x] 代码块可以一键复制
- [x] 右侧大纲随滚动定位当前章节
- [x] 切走再回来，回到上次读到的位置
- [ ] 在一个安静的下午，把一篇长文读完

> 界面应该退后，文档留在前面。

## 代码块

```ts
type Reading = {
  source: "file" | "clipboard" | "stdin";
  local: true;
};

export function read(reading: Reading): string {
  return reading.local ? "安静阅读" : "检查设置";
}
```

## 继续阅读

- `docs/large-documents.md`：大文档如何保持从容
- `docs/keyboard.md`：常用快捷键

外部链接会在系统浏览器中打开：[mdread on GitHub](https://github.com/yb0554/mdread)。
