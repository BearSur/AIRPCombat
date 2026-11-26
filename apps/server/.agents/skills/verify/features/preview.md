# 离线预览与启动参数

在终端查看哥布林伏击的初始布局及规则。没有 DeepSeek 配置时也能预览和查帮助。

## Sub-features

- `preview-scenario` 显示地图高度、四名角色、资源、技能和规则。
- `preview-help` 显示 CLI 模式及交互命令。
- `preview-startup-errors` 拒绝未知参数，交互启动缺密钥时明确报错。

## How to get to it (user POV)

- 在仓库根目录执行 `npm run battle:preview` 或其别名 `npm run agent:demo`。
- 执行 `npm run battle --workspace @airpcombat/server -- --help` 查看帮助。
- 执行 `npm run battle` 启动交互模式。未提供密钥的用户会看到配置错误。

## Driving it with CLI

前置条件为已安装仓库依赖，当前目录为仓库根目录。启动命令从空临时目录构建并加载同一个 CLI 入口。

```sh
proof_parent="$(mktemp -d "${TMPDIR:-/tmp}/airpcombat-preview-proof.XXXXXX")"
apps/server/.agents/skills/verify/scripts/preview.sh "$proof_parent/preview"
```

- **预览。** `preview.exit` 为 `0`。核对 `preview.stdout` 中的 18×27 地图和第 0 轮 `preparing`。四名角色的坐标是战士 `(3,4)`、法师 `(2,5)`、打手 `(5,4)`、弓手 `(8,2)`。弓手占据的格子高度为 1。初始资源、技能清单和行动顺序应与场景一致。
- **启动分支。** `doctor.exit` 为 `0`，帮助列出 `/state` 等指令。`missing-key.exit` 和 `bad-flag.exit` 为 `1`，各自的标准错误应指明密钥缺失和参数不受支持。
- **流程证据。** `checks.txt` 记录预览和启动检查未创建会话日志。脚本退出后检查 `cleanup.txt`，确认临时构建已删除且输出文件仍在。
- **npm 转发。** 如果本次改动涉及 npm 脚本，从仓库根目录分别执行 `npm run battle:preview` 和 `npm run agent:demo`。记录各自的退出码和 stdout，核对两条命令打印相同的遭遇内容。涉及帮助参数转发时，执行上述带 `--help` 的 npm 命令并核对帮助文本。

## Gotchas

- 地图用 `A` 覆盖弓手所在格子的数字高度。用弓手状态行确认该格高度。
- 预览在 `preparing` 就退出。交互版会自动进入第一位玩家的回合。
- 验证缺密钥分支时，脚本直接启动 CLI 并且不加载本机 `.env`。清除父进程密钥后再用正常 npm 入口，仍可能从 `.env` 读入密钥。
