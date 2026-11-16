# 项目目标
这是一个CRPG跑团游戏，与传统游戏不同的是，我们会**使用Agent来充当游戏的运行时**，而不是程序；比如：传统游戏中玩家发射一个火球术时，后台可能会进行一系列的可行性检测，比如是否是当前回合，是否有沉默，法术位是否足够等等，这些检测单看没什么，融合起来就会异常复杂，而AI，则可以用自然语言理解，十分方便。

与传统游戏相比，不需要写极其复杂的运行时，且战斗灵活性及高；与纯AI口胡相比，我们有更多底层依据，更有战术性，且速度一般会快一点。



# 实现计划

首先是实现Agent的核心原型，通过CLI的方式测试;
然后会加入前端；
接着测试发布。


技术架构
前端： React、TypeScript、Vite、HTML/CSS/SVG
界面与状态： Tailwind CSS、Zustand、shadcn/ui（按需）
后端： Node.js、Fastify
Agent Core： Pi Agent Core + Pi AI
数据协议与校验： TypeScript、Zod
持久化： SQLite
平台集成： SillyTavern Extension