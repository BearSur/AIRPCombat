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
