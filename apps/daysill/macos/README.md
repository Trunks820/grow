# 在 Mac 上试用晓暮

适用于 **macOS 14 或更高版本**。先点屏幕左上角  →「关于本机」，按芯片选包。

| 关于本机 | 文件名结尾 |
| --- | --- |
| Apple M 系列 | `-macos-arm64.zip` |
| Intel | `-macos-x64.zip` |

## 已经有 ZIP

1. 确认压缩包来自你信任的人。若收到校验清单，可在终端输入 `shasum -a 256 ` 后拖入 ZIP，再按回车核对。
2. 双击解压，将 `Daysill.app` 拖入「应用程序」再打开。内置 Node.js，查看 Git 变更需要本机能运行 Git。
3. 菜单栏的日出图标可以显示或隐藏窗口。快捷键是 `⌃⌥W`，被占用时改用 `⌃⌥⇧W`。关闭窗口后仍在后台运行。右键图标可退出或设置登录时启动。

**这是试用版。** 应用使用临时签名，未做 Developer ID 签名或 Apple 公证。系统可能阻止首次打开。请先确认来源和校验值，参阅 [Apple 关于安全打开应用的说明](https://support.apple.com/zh-cn/102445)。如果系统提示恶意软件、文件损坏或来源不明，请停止并反馈。无需关闭系统安全防护。

## 第一次试用

- 在「项目与来源」中手动添加一个不含敏感信息的 Git 项目，先保持「仅本地」。切换开工和收工，看看能否找到上次的任务和未提交的改动。
- 想接入对话时，只勾选正在使用的助手，点「查找会话项目」并确认目录。模型整理需另行授权。续聊命令复制到剪贴板，由你在自己的 zsh 终端决定是否执行。
- 数据保存在 `~/Library/Application Support/Daysill`。移除应用会保留本机记录。详情见源码中的 `PRIVACY.md`。
- 反馈时请说明系统版本、芯片、操作步骤和看到的现象。请遮住文件路径和对话内容，不要发送数据目录、密钥或真实项目记录。

## 仅在需要从源码构建时

先安装 [Apple 命令行工具](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools/)。若未安装，可在终端运行 `xcode-select --install`。此步骤可能需要联网。

解压完整源码或离线构建包，在根目录打开 `Build Daysill.command`。也可以在终端切到该目录后执行下面的命令。

```sh
/bin/bash "Build Daysill.command"
```

构建成功后 Finder 会选中 `dist/Daysill.*/Daysill.app`。脚本自动选择本机架构，先从 `runtimes/` 查找对应的 Node.js 24.19.0 官方原包，缺少时从 nodejs.org 下载。两种方式都核对 SHA-256。不会全局安装 Node.js。

直接运行 `/bin/bash macos/build.sh` 会将应用、ZIP 和校验文件放在 `dist/` 下。再次构建请传入新的输出目录，例如 `/bin/bash macos/build.sh dist/second`。开发时可为进程单独设置绝对路径 `DAYSILL_DATA_DIR`。

## English

On macOS 14 or later, choose arm64 for Apple Silicon or x64 for Intel. Verify the source and checksum, unzip the app and move it to Applications. The preview has an ad hoc signature without Apple notarization. The menu bar icon toggles the window. Right-click it to quit. Start with a non-sensitive project in local mode. To build from source, install Apple Command Line Tools and run `/bin/bash macos/build.sh`.
