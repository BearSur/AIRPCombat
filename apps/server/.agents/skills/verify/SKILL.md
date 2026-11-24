---
name: verify
description: 通过 AIRPCombat 后端的战斗 CLI 验证遭遇预览、交互命令、行动结算、回合调度和会话日志。用于后端改动后的场景验证，或采集可复查的 CLI 证据。
---

# AIRPCombat 后端验证

先读[验证地图](features/README.md)，再选与改动有关的路径。命令从仓库根目录执行。后端由战斗 CLI 驱动。每个进程创建一场新的「营地高台：哥布林伏击」，初始数据由程序生成，无需数据库或迁移。

## Launch

按[项目 README](../../../../../README.md)准备依赖，使用 Node.js 22.19.0 或更新版本。项目入口是 `npm run battle:preview` 和 `npm run battle`。根目录的 `agent:demo` 和 `agent:live` 分别转发到这两个入口。

离线预览使用下方的脚本。它把后端编译到独立临时目录，再运行同一个 CLI 的 `--preview`。终端出现遭遇标题、地图、四名角色和技能清单后，进程正常退出。

需要交互验证时，使用已配置的 DeepSeek 密钥或仓库的 `apps/server/.env`。构建后在独立终端启动。以下 macOS 命令通过 `script` 记录终端输入和输出。空的 Raindrop 环境变量会覆盖 `.env` 里的追踪配置。

```sh
umask 077
proof="$(mktemp -d "${TMPDIR:-/tmp}/airpcombat-live-proof.XXXXXX")"
printf 'Evidence: %s\n' "$proof"
npm run build --workspace @airpcombat/server >"$proof/build.log" 2>&1
```

构建成功并执行下方 Doctor 后，在同一终端启动。

```sh
script -eq "$proof/terminal.txt" env RAINDROP_WRITE_KEY= RAINDROP_LOCAL_DEBUGGER= \
  node --env-file-if-exists=apps/server/.env apps/server/dist/cli/main.js
printf '%s\n' "$?" >"$proof/exit-code.txt"
```

需要启动即开启详细输出时，在 `main.js` 后加 `--debug`。可以同时运行独立的战斗进程。世界状态在进程内，日志文件名含各自的会话 ID。共用同一检出目录时，先完成构建，再并行启动进程。

## Doctor

对本次构建运行只读检查。预览脚本也执行同一个检查。

```sh
node apps/server/dist/cli/main.js --help >"$proof/help.txt" 2>"$proof/help.stderr"
grep -F '/state 查看地图和状态' "$proof/help.txt"
```

要求两条命令均返回 0。交互版还要等到第一个 `你 >`，输入 `/state` 确认第 1 轮、`acting`、当前角色 `unit_1`。启动会自动请求模型，首个玩家提示符和这份状态才证明交互版可用。出现 `已暂停 >` 或认证错误时，保存原始输出和本场日志，按实际失败报告。

## Drive

按地图逐条发送输入，每次等到下一个提示符、战斗结束或暂停再继续。准备、NPC 行动和回合结算期间没有玩家提示符。预览与交互使用同一个 CLI，但两个模式的入口和通过条件分别见地图。

## Evidence

每次验证记录路径、构建来源、输入、输出和退出码。有世界变更时，在动作前后执行 `/state`，再用本场 JSONL 核对对应的操作。交互时从 `日志：` 行取得本进程生成的文件，退出后复制到 `$proof/session.jsonl`。用文件里的事件关联证实模型往返和提交情况。只使用专为验证编写的玩家输入，原始日志可能包含模型上下文和对话。

测试中注入的模型响应仅用于确定性地复现阶段边界、回滚和超时。记录它覆盖的行为和入口。需要验证 DeepSeek 对自然语言或规则的理解时，走真实交互 CLI。

## Cleanup

等待玩家输入时发送 `/quit`。请求卡住时在本次验证终端按 Ctrl+C，再检查进程是否退出及日志是否有 `session_end`。保留 `$proof` 和正常生成的会话日志。离线预览脚本自行删除临时构建，保留指定的证据目录。

## Helpers

```sh
proof_parent="$(mktemp -d "${TMPDIR:-/tmp}/airpcombat-preview-proof.XXXXXX")"
apps/server/.agents/skills/verify/scripts/preview.sh "$proof_parent/preview"
```

脚本要求目标证据目录尚未创建。它保存构建、Doctor、预览、启动参数检查和清理记录。用 [`pstack:maintain-verification-skill`](features/README.md#维护) 复查入口与地图。
