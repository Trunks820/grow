# Grow

两款可以单独安装的 Agent Skill，以及一款桌面工作回顾工具。选择需要的产品即可使用。

| 产品 | 使用场景 | 入口 |
| --- | --- | --- |
| **grow-me** | 用浏览器里的问题树把需求说清楚，生成可交接的方案和验收标准 | [安装和使用](skills/grow-me/README.md) |
| **grow-loop** | 按工作包执行、验证和独立审查，遇到取舍交给人决定 | [安装和使用](skills/grow-loop/README.md) |
| **Daysill · 晓暮** | 在本机汇总编程会话和 Git 变化，早上接续工作，下班前查漏 | [源码和构建说明](apps/daysill/README.md) · [隐私说明](apps/daysill/PRIVACY.md) |

## 选装 Skill

使用支持 Agent Skills 的客户端。在终端选择一条命令。

```sh
npx skills add Trunks820/grow --skill grow-me
npx skills add Trunks820/grow --skill grow-loop
```

也可以直接复制对应的整个 [Skill 目录](skills)，保留其中的脚本、资源和随附模块。grow-me 要求 Node.js 22+，grow-loop 要求 Node.js 18+。两者都可独立运行。Daysill 的桌面构建与 Skill 安装相互独立。

**已安装的用户**可以继续在原目录执行 `git pull`，原仓 [grow-me](https://github.com/Trunks820/grow-me) 和 [grow-loop](https://github.com/Trunks820/grow-loop) 的地址保留，按正式发布更新。开发中的更改先进入这里，两个渠道的版本可能不同。

## 本机 AI 能做什么

**发现新工具无需先在 Grow 登记品牌。** 新装的 Agent 如果提供可识别的本机信息，重新检测即可看到。例如 Pi 的命令只叫 `pi`，Grow 通过全局 npm 安装包的声明识别它。若系统 PATH 刚发生变化，请从更新后的终端重新启动宿主。

| 发现来源 | 检查内容 |
| --- | --- |
| JetBrains、Zed | 本机 ACP 配置中直接指定且仍存在的可执行程序 |
| 全局 npm 包 | 包的 Agent 描述、关键词或 ACP SDK 依赖，以及安装的命令入口 |
| PATH 和桌面应用 | 具有明显特征的命令名、部分 Windows 与 macOS 桌面应用元数据。名称匹配只作为线索 |

只检查本地文件和配置，不向外部注册表报告已安装的软件。通用启动器、没有特征的独立二进制程序和自定义安装目录可能漏检。不会尝试逐个运行未知程序。详见[发现规则](packages/agent-core/README.md)。

用当前对话主持访谈或执行工作包，只需宿主能读取 Skill 和运行命令。要把材料交给另一个 AI，请先检查工具能力和授权范围。

| 本机工具 | Me 保存前查漏 | Loop 工作包 | Daysill 通过本机 CLI 整理 |
| --- | --- | --- | --- |
| Codex、Claude Code | 可用当前工具的新会话查漏 | 内置执行和只读审查 | 支持 |
| Antigravity、Grok、DeepSeek Harness | 按名称选择，使用前检查权限 | 按角色自动选择入口 | 支持 |
| Gemini | 支持受限单次调用 | 需要兼容的 ACP 入口 | 支持 |
| Kimi、OpenCode | 需命令支持并声明只读 | 需兼容入口，审查需只读 | 需命令支持并声明只读 |
| 已登记的 ACP 程序 | 需要独立只读授权 | 可派单，审查需只读授权 | 需要只读授权 |
| 只有桌面安装线索的程序 | 仅发现 | 仅发现 | 仅发现 |

点击 Me 的「新会话查漏」、在 Loop 用 `agents available` 和 `use`、在 Daysill 用「检测整理工具」即可按名称选择。程序按角色核对兼容性，同一任务发出后不会自动换通道重发。登录状态未知时由所选工具报告认证问题。DSH 的隔离文本调用需要启动环境提供 `DEEPSEEK_API_KEY`。

**仅发现**表示检测到安装线索，尚未核实调用方式或权限。不会为了探测而启动这些工具。两个 Skill 在 PATH 中查找命令，也检查 Windows 和 macOS 下 Kimi、ZCode、OpenCode 的部分标准安装位置。显式登记后可以使用 ACP v1 stdio。Daysill 的历史记录来源与模型调用分开授权，可以单独读取支持的 ZCode、OpenCode 历史。

在仓库根目录运行 `node skills/grow-loop/bin/grow-loop.mjs probe --local` 查看命令检测、登录和只读适配状态。检测不发送业务材料，不代表模型额度可用。

## 漏检的程序怎么用

从已安装的 Skill 目录运行一条登记命令。两个 Skill 共用本机登记，不需要在代码中增加品牌。下面的示例只登记位置，不会运行程序。

```sh
# 在 grow-me 目录内
node scripts/agents.mjs add local-tool "/absolute/path/to/program"

# 或在 grow-loop 目录内
node bin/grow-loop.mjs agents add local-tool "/absolute/path/to/program"
```

如果程序提供 ACP v1 stdio 接口，可用 `--acp` 显式登记，用于 Loop 派单。独立审查还需要 `--review`、明确的只读模式和独立身份。查漏只发送经确认的脱敏材料。详见 [Me 查漏设置](skills/grow-me/README.md#漏检与-acp) 和 [Loop 派单设置](skills/grow-loop/README.md#漏检与-acp)。

## 参与开发

开发和反馈集中在这个仓库。请用虚构示例描述问题，隐藏账号、私有路径、原始对话和项目内容。

- [本机 AI 接入](packages/agent-core/README.md) 是三个产品共用的源码。修改后运行 `npm run sync`，将生成的文件和源文件一起提交。用户安装后无需执行同步。
- 在根目录使用 Node.js 24，执行 `npm run check` 检查同步，`npm test` 运行两套 Skill 的 Node 回归。可用 `npm run test:me` 或 `npm run test:loop` 单独运行。
- [发布和兼容方案](docs/distribution.md) 说明独立分发、升级演练及回退。Daysill 使用自己的构建流程。

## 许可

[MIT](LICENSE)。各组件保留自己的许可证和署名。打包 Daysill 时另请查看[第三方声明](apps/daysill/THIRD_PARTY_NOTICES.md)。
