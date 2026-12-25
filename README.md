<div align="center">

<img src="public/favicon.svg" width="72" alt="" />

# Tevin Mind

**一款支持智能体的本地优先思维导图工具。**

[简体中文](README.md) · [English](README.en.md)

[项目主页](https://pages.xiaotangtevin.top/tevin-mind/) · [打开网页版](https://pages.xiaotangtevin.top/tevin-mind/app/?lang=zh) · [下载桌面版](https://github.com/Tangwei227/tevin-mind/releases) · [连接智能体](docs/mcp.md) · [从源码构建](#从源码构建)

</div>

用键盘整理思路，在画布和大纲之间切换。桌面版内置 MCP 服务，授权后可以让 Codex、Claude Code 或 Cursor 直接读取选区、整理分支、创建任务和导出图片。

[![用 Tevin Mind 规划城市声音采集，从街头访谈到播客发布](docs/screenshots/canvas-zh.png)](https://pages.xiaotangtevin.top/tevin-mind/app/?lang=zh)

## 先试一张图

打开[网页版](https://pages.xiaotangtevin.top/tevin-mind/app/?lang=zh)，点击「新建导图」，或下载[城市声音采集计划](https://pages.xiaotangtevin.top/tevin-mind/sound-walk-zh.json)后点击「导入」。无需注册。网页默认将导图保存在当前浏览器，清除站点数据前请导出备份。

选中「出发前检查」，按 `Tab` 添加子节点。在左侧大纲输入 `[] 带上备用存储卡`，该节点会变成可勾选的任务。用 `[x]` 标记已完成。

![在大纲与画布中编辑同一张图](docs/screenshots/outline-zh.png)

## 连接智能体

1. 打开桌面版，进入 **设置 → 智能体与连接**。安装好的应用内置 MCP，日常使用无需 Node.js、终端或源码目录。
2. 选择 Codex、Claude Code 或 Cursor，点击「一键配置」，阅读授权说明后确认。其他 MCP 客户端可以复制配置。
3. 打开导图，在智能体客户端中新建会话。先尝试只读操作。

> 看一下我选中的录音路线，列出每站需要准备的设备。先不要改图。

开启「允许编辑导图」后，可以让它补齐清单。

> 在「出发前检查」下补充缺少的设备，设为待办，跳过重复项。把所有修改合成一次撤销。

服务默认只监听本机。首次授权前不能读取导图，编辑和全库访问分别开启。本机客户端共用授权范围，发送给智能体的内容可能由其模型服务商处理。详见 [20 个 MCP 工具、权限与撤权](docs/mcp.md)。

## 导图存在哪里

| 使用方式 | 存储和同步 |
| --- | --- |
| 公开网页版 | 浏览器本地存储。可以导入和导出文件，不能直接访问桌面导图库。 |
| 桌面端 | 每张导图保存为 JSON Lines 文件，图片和附件单独保存。 |
| 同一台电脑 | 在桌面设置里开启「Web 数据互通」，点击「打开网页版」，确认「配对并合并」。本机网页与桌面端双向合并整个导图库，包括模板、附件和部分显示偏好。离线编辑后自动补传，最近 50 份同步快照可恢复为副本。 |
| 多台设备 | 可选用[私有 Git 仓库](docs/sync.md)、[云同步](docs/sync-cloud.md)或[兼容的自托管服务](docs/sync-protocol.md)。 |

## 常用操作

在 **设置 → 通用** 切换中文和英文，选择同一页的 **自定义快捷键** 修改按键。下表以 macOS 为例，Windows 和 Linux 将 `⌘` 换为 `Ctrl`。

| 操作 | 默认按键 |
| --- | --- |
| 新增子节点 / 同级节点 | `Tab` / `Enter` |
| 从文本末尾编辑 / 添加链接 | `空格` / `⌘ K` |
| 打开命令面板 / 搜索导图 | `⌘ P` / `⌘ F` |
| 显示大纲 / 折叠或展开分支 | `⌘ B` / `⌘ Enter` |
| 按可见大纲顺序连续选择 / 逐个加选或取消 | `Shift + 点击` / `⌘ + 点击` |
| 复制 PNG 到剪贴板 / 导出 | `⌘ Shift C` / `⌘ E` |

切换到箭头工具可以拖动框选，抓手用于平移。支持六种布局、简约单色主题、Markdown 笔记、任务、标签和演示。可导入 XMind、FreeMind、OPML、Markdown 与 Obsidian Canvas，导出 PNG、SVG、PDF 等格式。查看[功能指南](docs/features.md)。

## 从源码构建

从 [GitHub Releases](https://github.com/Tangwei227/tevin-mind/releases) 获取桌面安装包和更新。安装前请核对系统、芯片架构和校验值。

开发环境请准备 Node.js 24、pnpm 和 Git。构建桌面版还需要 Rust 和 [Tauri 系统依赖](https://tauri.app/start/prerequisites/)。

```sh
git clone https://github.com/Tangwei227/tevin-mind.git
cd tevin-mind
pnpm install --frozen-lockfile
pnpm dev
```

| 命令 | 用途 |
| --- | --- |
| `pnpm tauri dev` | 启动桌面开发版 |
| `pnpm tauri build --no-bundle` | 编译当前平台的桌面可执行文件 |
| `pnpm build:pages` | 构建中英文项目主页和网页版编辑器 |
| `pnpm typecheck`、`pnpm test`、`pnpm e2e` | 类型检查、单元测试和浏览器测试 |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 测试桌面存储、本机服务与客户端配置 |

## 项目与致谢

Tevin Mind 基于 [Farhad 的 Mindroot](https://github.com/falhad/mindroot) 二次开发，沿用 [MIT 许可](LICENSE)。为兼容原有导图库，桌面应用名称和 MCP 工具前缀仍保留 Mindroot。

[插件开发](docs/plugins.md) · [实时协作](docs/collab.md) · [AI 助手](docs/ai.md) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md)
