// 底部页签的顺序。
export const tabs = ["技能", "物品", "效果", "状态"] as const;

// 可查看的底部面板。
export type Panel = typeof tabs[number];

// 参考图中的页数与每页的条目。
export const pageCount = 5;

// 用图标、标题、分类及说明展示的一个条目。
export type Entry = {
  // 方形饰标中的符号。
  icon: string;
  // HUD 中的名称。
  name: string;
  // 数量或分类。
  tag: string;
  // 条目的说明。
  detail: string;
  // 饰标的主题色。
  color: string;
};

// 演示内容，每页对应参考图上的一个分页按钮。
export const entries: Record<Exclude<Panel, "状态">, Entry[][]> = {
  技能: [
    [
      { icon: "✦", name: "烈焰冲击", tag: "主动 · 范围伤害", detail: "向前释放火焰冲击，灼烧路径上的敌人。", color: "#ff633b" },
      { icon: "❄", name: "寒冰箭", tag: "主动 · 单体控制", detail: "射出一枚寒冰箭，造成冰霜伤害并减速。", color: "#53d7ff" },
      { icon: "➶", name: "疾风步", tag: "主动 · 位移", detail: "向指定方向疾行，并短暂提高移动速度。", color: "#4a9bff" },
      { icon: "ϟ", name: "雷霆连击", tag: "主动 · 连击", detail: "连续发动雷击，对一个目标造成多段伤害。", color: "#c55cff" },
      { icon: "◈", name: "坚韧护盾", tag: "主动 · 防御", detail: "获得一面短暂吸收伤害的护盾。", color: "#ffcd48" },
      { icon: "✚", name: "治愈术", tag: "主动 · 恢复", detail: "恢复一名友方的生命值，并清除一个负面状态。", color: "#6ff88b" },
    ],
    [{ icon: "✦", name: "引燃", tag: "主动", detail: "点燃目标脚下的枯叶。", color: "#ff633b" }],
    [{ icon: "◈", name: "缴械", tag: "主动", detail: "敲落目标手中的武器。", color: "#ffcd48" }],
    [{ icon: "➶", name: "突进", tag: "主动", detail: "迅速接近选中的目标。", color: "#4a9bff" }],
    [{ icon: "✚", name: "振奋", tag: "主动", detail: "鼓舞附近的友方。", color: "#6ff88b" }],
  ],
  物品: [
    [
      { icon: "✚", name: "治疗药水", tag: "× 2", detail: "一瓶散发草药气味的鲜红药剂。", color: "#fc6f59" },
      { icon: "✦", name: "烟雾弹", tag: "× 1", detail: "一枚用布包裹的灰色球体，内部装有烟粉。", color: "#c7b6dd" },
      { icon: "◆", name: "法力药水", tag: "× 1", detail: "玻璃瓶里有一小团缓慢旋转的蓝色液体。", color: "#56bbff" },
      { icon: "✥", name: "解毒剂", tag: "× 2", detail: "用林地的苦根和薄荷调制而成。", color: "#8de387" },
      { icon: "✷", name: "火油瓶", tag: "× 1", detail: "瓶口塞着一截浸过油的布条。", color: "#ffae54" },
      { icon: "▣", name: "护身卷轴", tag: "× 1", detail: "羊皮纸上写着一段守护咒文。", color: "#f1c37b" },
    ],
    [{ icon: "▣", name: "林地地图", tag: "× 1", detail: "标出岩壁和林间小路。", color: "#f1c37b" }],
    [{ icon: "✦", name: "信号弹", tag: "× 2", detail: "在夜间发出明亮的红色信号。", color: "#ffae54" }],
    [{ icon: "✚", name: "绷带", tag: "× 3", detail: "一卷洗净并晒干的亚麻布。", color: "#f1c37b" }],
    [{ icon: "◈", name: "磨刀石", tag: "× 1", detail: "细密光滑的黑色石片。", color: "#c7b6dd" }],
  ],
  效果: [
    [
      { icon: "⚔", name: "战斗专注", tag: "增益", detail: "武器攻击获得加值，剩余 3 回合。", color: "#ffc565" },
      { icon: "◈", name: "寒冷抗性", tag: "增益", detail: "受到的寒冷伤害减少，剩余 5 回合。", color: "#68caff" },
      { icon: "↟", name: "鼓舞", tag: "增益", detail: "攻击和豁免获得加值，剩余 2 回合。", color: "#c594ff" },
    ],
    [{ icon: "✦", name: "林地警戒", tag: "姿态", detail: "留意树丛和岩壁附近的动静。", color: "#ffc565" }],
    [{ icon: "◈", name: "坚守", tag: "增益", detail: "维持防御架势。", color: "#68caff" }],
    [{ icon: "ϟ", name: "迟缓", tag: "减益", detail: "移动速度暂时降低。", color: "#c594ff" }],
    [{ icon: "✚", name: "振作", tag: "增益", detail: "逐步恢复体力。", color: "#8de387" }],
  ],
};
