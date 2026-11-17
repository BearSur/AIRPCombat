# Operation Benchmark 归档

本目录保存 2026-11-17 的三种 Operation 协议对照实验：源码、实验依赖的代码快照、剧本、实施计划和实验报告。它不在主项目的 workspace 中，主项目的构建和测试不包含本实验。`src/Battle` 和 `src/Agent` 是实验当时所需的依赖快照，包含实验专用的 `IdGenerator.restore()`；实验源码不再引用主项目源码。

从仓库根目录运行（使用根目录已安装的依赖）：

```sh
npm ci
npm --prefix legacy/operation-benchmark run benchmark -- list
npm --prefix legacy/operation-benchmark run benchmark -- validate-fixtures
npm --prefix legacy/operation-benchmark run benchmark -- dry-run --scene G1 --protocol all
npm --prefix legacy/operation-benchmark run typecheck
npm --prefix legacy/operation-benchmark test
```

真实模型调用仍读取 `apps/server/.env`，也可通过环境变量配置；不复制或提交密钥。详细命令见 [使用说明](docs/使用说明.md)，结果见 [实验报告](docs/OperationBenchmark实验报告.md)。

历史及新生成的原始日志位于本目录 `logs/benchmark/`，保持 Git 忽略。已有日志内的提交哈希、工作区指纹与历史路径保留原值，不改写实验记录。

## 提交边界与恢复

保留基线 `cdf14f4`；其后从 `bd58946` 到 `fbccc61` 的 8 个 benchmark 提交合并为本次归档提交，并收录此前全部未提交改动。`working-tree/` 按原路径保存未提交文件的完整内容，`staged.patch`、`unstaged.patch` 和 `status.txt` 保留当时的差异和暂存状态。主项目的已提交文件恢复到基线版本。原来未提交的 `AGENTS.md` 更新、`RollDiceTool.ts` 实现及 `createBattleTools.ts` 中的投骰工具注册继续保留在工作区，不纳入本次归档提交；本目录仍留有整理前的快照。原始提交保存在本地 `refs/archive/operation-benchmark-before-squash`；可用 `git log refs/archive/operation-benchmark-before-squash` 查看，用 `git branch recover-operation-benchmark refs/archive/operation-benchmark-before-squash` 创建恢复分支。该引用不会随普通推送上传。
