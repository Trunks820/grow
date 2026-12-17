# 两个 Skill 的发布和兼容方案

## 用户入口

| 用途 | 开发目录 | 发布标签 | 老用户继续拉取的地址 |
|---|---|---|---|
| 需求澄清 | `skills/grow-me/` | `grow-me-v<版本>` | https://github.com/Trunks820/grow-me.git |
| 工作包交付 | `skills/grow-loop/` | `grow-loop-v<版本>` | https://github.com/Trunks820/grow-loop.git |

已经克隆的用户在原目录执行 `git pull` 即可。原仓的默认分支和目录结构不变。用目录链接或 npm link 的用户无需重新链接。已有本地提交或修改时，Git 仍按用户自己的合并策略处理，先保护本地改动。无需安装整个 grow 或单独安装公共库。

## 维护方式

1. 在 grow 修改源码。共享模块只改 `packages/agent-core/`，执行 `npm run sync`，把两个 Skill 和 Daysill 需要的副本一并提交。CI 检查副本和源码一致。普通提交、合并或打标签都不会向分发仓写入。
2. 发布某个产品时，在对应 Skill 的 `package.json` 更新版本，在 grow 的 main 上创建匹配的正式 GitHub Release。每次只发布一个产品。Daysill 独立构建，永不通过这条流程发布。
3. Actions 核对来源、版本、公共模块和目标仓 main。只提取该标签下的一个 Skill，把该目录的内容放在目标根目录，沿用目标原有的 `.github/`。不复制整个开发仓、其他产品、Git 元数据或运行目录。
4. 用分发仓当前 main 作唯一父提交，生成一个普通提交，标明源提交和标签。先让目标仓旧版本的副本快进，单独运行该产品的测试。通过后只对约定的原仓 main 做普通推送。原仓的工作流继续生效。
5. 首发仅接受下列基线。后续发布核对上次分发提交对应的源码树和来源顺序。目标有独立提交、版本滞后、主分支保护拒绝或推送期间分支变化就停止。相同发布重试不重复提交。不允许强推、重写历史或静默覆盖分发仓修复。

| 首发目标 | 原 main |
|---|---|
| grow-me | `6c83c35f03725701d6762dd643bbda23309d7be5` |
| grow-loop | `cf21bede9f0954090f2b67f47b6be31e10eacf7f` |

## 首次启用

先用无写权限的预演核对两仓的提交关系、文件清单和独立测试。两个分发仓各用一把只绑定本仓的可写部署密钥。每把密钥单独存放在 grow 的对应发布环境，只允许产品标签进入。禁止把凭据提交到任何仓库。普通 CI 和测试进程不接触写入令牌。首发前将未合并的原仓修改先合入 grow，人工核对后再更新基线。

## 异常与回退

如果任一目标仓向前移动，先核对差异，把需要保留的变化带回 grow。修正后重新预演。已经发布的版本有问题时，在 grow 做修复或恢复旧内容，更新补丁版本并发布，保留完整提交链。禁止把旧标签重新指向别的提交。

## 预演和启用开关

在 Actions 的 Skill distribution 中点 Run workflow，选择产品，即可只读演练。在本机 grow 仓库也可执行下面的命令。工作目录必须尚不存在。演练会克隆公开仓、在本地临时仓生成候选提交，并让旧副本执行快进拉取。

    node tools/distribution.mjs grow-me ../try-grow-me
    npm --prefix ../try-grow-me/old-user test
    node tools/distribution.mjs grow-loop ../try-grow-loop
    npm --prefix ../try-grow-loop/old-user test

分别在 `skill-release-grow-me` 和 `skill-release-grow-loop` 环境设置 `DISTRIBUTION_SSH_KEY`，限制部署标签为 `grow-me-v*` 和 `grow-loop-v*`。两个原仓各自登记对应的公钥。私钥在发布任务最后一步才交给临时 SSH agent，工作流固定 GitHub 的 Ed25519 主机公钥。主机密钥变更时先向 GitHub 核实再更新。

将 grow 的仓库变量 `GROW_DISTRIBUTE_ENABLED` 设为 `true` 才允许正式分发。手动预演始终不推送。将开关改为 `false` 可暂停后续分发。部署密钥不会自动到期，需定期轮换。撤销某个产品的写权限时，移除原仓对应公钥并清除对应环境密钥。
