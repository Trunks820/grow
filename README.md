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

## 参与开发

开发和反馈集中在这个仓库。请用虚构示例描述问题，隐藏账号、私有路径、原始对话和项目内容。

- [本机 AI 接入](packages/agent-core/README.md) 是三个产品共用的源码。修改后运行 `npm run sync`，将生成的文件和源文件一起提交。用户安装后无需执行同步。
- 在根目录使用 Node.js 24，执行 `npm run check` 检查同步，`npm test` 运行两套 Skill 的 Node 回归。可用 `npm run test:me` 或 `npm run test:loop` 单独运行。
- [发布和兼容方案](docs/distribution.md) 说明独立分发、升级演练及回退。Daysill 使用自己的构建流程。

## 许可

[MIT](LICENSE)。各组件保留自己的许可证和署名。打包 Daysill 时另请查看[第三方声明](apps/daysill/THIRD_PARTY_NOTICES.md)。
