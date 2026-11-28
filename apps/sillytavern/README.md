# 在 SillyTavern 中安装 AIRPCombat

需要 SillyTavern 1.18.0 或更新版本，以及一个支持 DeepSeek 多轮工具调用的 OpenAI 兼容接口。

1. 在酒馆打开 **扩展程序 → 安装扩展程序**，填入 [仓库 URL](https://github.com/BearSur/Agentic-CRPG)。选择包含本扩展 `manifest.json` 的远端分支。
2. 打开要使用的聊天。在 **扩展程序** 面板点 **AIRPCombat**。
3. 展开 **战斗模型设置**。填入 API 地址、模型 ID 和密钥。官方地址是 `https://api.deepseek.com`，默认模型是 `deepseek-flash`。自定义接口需要允许酒馆页面向它发送跨域请求。
4. 如果希望剧情模型提示开战，下载面板中的 **开战世界书**，导入酒馆并绑定到要使用的聊天。也可以直接编辑面板里的开战信息。
5. 检查从角色卡、近期对话和 `<battle_setup>` 预填的开战信息。点 **开战**，在棋盘上移动和使用技能。
6. 战斗结束时点 **确认并生成战斗描述**。酒馆会收到一条包含战斗过程的用户消息，并用当前聊天的模型续写。发送前先处理输入框中的草稿。

刷新、关页或切换聊天会清除当前战斗。API 密钥只在当前页面内使用。

## 重新构建扩展

在仓库根目录运行以下命令。构建脚本复用现有战斗代码和棋盘。酒馆从 Git 安装时直接加载生成文件。

```sh
npm ci
node apps/sillytavern/build.mjs
node_modules/.bin/tsc -p apps/sillytavern/tsconfig.json
```

## 更新本机酒馆里的扩展

首次使用前，在仓库根目录运行 `npm ci`。之后在 macOS Finder 里双击仓库根目录的 `更新酒馆插件.command`。

脚本构建成功后会把 Git 已跟踪的扩展文件同步到 `~/Tavern/SillyTavern/docker/data/default-user/extensions/AIRPCombat/`。同步会覆盖同路径的文件，目标目录里独有的文件会保留。新增资源要先用 `git add` 纳入同步范围。

看到「更新完成」后，等当前战斗结束，再刷新酒馆网页。若扩展装在其他位置，可以在终端设置 `AIRPCOMBAT_TAVERN_EXTENSION_DIR` 为扩展目录的绝对路径后运行脚本。
