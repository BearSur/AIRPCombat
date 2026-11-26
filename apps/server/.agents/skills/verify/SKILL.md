---
name: verify
description: 通过 AIRPCombat 网页和 HTTP 接口验证文本开局、地图、行动结算、回合调度和日志。
---

# AIRPCombat 验证

先读[功能地图](features/README.md)，再按改动选择验证路径。命令从仓库根目录运行。

## 离线回归

```sh
npm run test --workspace @airpcombat/server
```

测试在本地构建后运行。网页用例需要监听回环端口，使用预设模型响应。它们验证完整的 HTTP、工具和回合流程，无需 DeepSeek 密钥。

## 启动与检查

按[项目 README](../../../../../README.md)配置 DeepSeek。启动独立的本地网页服务。

```sh
npm run battle:web
```

另开终端检查接口。

```sh
curl -fsS http://127.0.0.1:8787/api/battle
```

新进程返回 `{"battle":null}`。打开[战斗页](http://127.0.0.1:8787/)，点击 **开始战斗** 进入文本开战页。点击 **填入示例** 再点击 **开战**。成功后应进入 30×40 的 `map2`，显示伊芙和守卫，停在伊芙的首个行动回合。

## 驱动与证据

按功能地图操作。每次结算后记录页面或 `GET /api/battle` 的状态。真实模型的判定用同一场日志里的骰点和工具结果核对。记录命令、开局文本、结果以及服务端打印的开局和战斗 JSONL 路径。验证结束后停止本次启动的服务。
