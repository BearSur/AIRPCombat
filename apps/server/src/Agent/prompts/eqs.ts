import { arr, bool, int, obj, oneOf, opt, type Static, union } from '@earendil-works/pi-schema';
import { cellSchema as cell, text } from '../../Battle/World/mapCatalogSchema.js';
import { areaShapes } from '../../Battle/Unit/targeting.js';

const ids = arr(text, { minItems: 1, maxItems: 32 });
const cells = arr(cell, { minItems: 1, maxItems: 64 });
const distance = int({ minimum: 0 });
const relation = obj({
    to: union([text, cell], { description: '单位 ID 或坐标。默认 3D 格距，区间含两端。' }),
    min: opt(distance), max: opt(distance), planar: opt(bool()),
    minHeightAbove: opt(int()),
});
const area = obj({
    shape: oneOf([...areaShapes, 'aura']), radius: int({ minimum: 0, maximum: 20 }),
    range: int({ minimum: 0, maximum: 40, description: '中心或方向格最大 3D 距离，aura 填 0。' }),
    directionBox: opt(bool({ description: '方向格按两轴偏移各不超过 range 选取，仅用于题目明确要求的方框。' })),
    minRange: opt(distance), angleDegrees: opt(int({ minimum: 1, maximum: 360 })),
    width: opt(int({ minimum: 1 })), innerRadius: opt(distance),
    aimAt: opt(cell), include: opt(ids), exclude: opt(ids),
    avoidAllies: opt(bool({ description: '排除自身和所有友军，默认 false。' })),
    requireProps: opt(ids), excludeProps: opt(ids), avoidCells: opt(cells),
    minEnemies: opt(distance),
}, { description: '联合求站位和释放点。include/exclude 为单位 ID，物件按名称。原地释放指定 movement=stay。' });
const approach = obj({
    enemyId: text, targetId: text, budget: int({ minimum: 0, maximum: 24 }),
    range: distance, require: opt(oneOf(['blocked', 'forcesMyOA'])),
}, { description: '假设自己到位后，敌人从新回合步行进入目标射程的代价。targetId 可为自己；blocked 只在预算内成立，forcesMyOA 只看自己。' });
const shove = obj({
    targetId: text, steps: int({ minimum: 1, maximum: 12 }),
    minDrop: opt(distance), hitHazard: opt(text), minEnemyDistance: opt(distance),
    safeLanding: opt(bool()), endAt: opt(cell),
}, { description: '假定相邻推挤成功。safeLanding 排除碰撞、坠落、危险和不可落脚格。' });

export const eqsParameters = obj({
    unitId: text,
    destinations: opt(arr(cell, { minItems: 1, maxItems: 64, description: '终点白名单，任一个即可。' })),
    distances: opt(arr(relation, { minItems: 1, maxItems: 8 })),
    minHeight: opt(int()), avoidSteps: opt(cells),
    movement: opt(oneOf(['walk', 'stay', 'walkJump'], { description: '默认步行。walkJump 允许穿插一次无伤跳跃。' })),
    maxMove: opt(int({ minimum: 0, maximum: 32 })),
    risk: opt(oneOf(['safe', 'fast', 'compare', 'avoidTerrain'], {
        description: '默认 safe 避危险和借机；fast 只求最省；compare 同时比较两者；avoidTerrain 允许借机。',
    })),
    area: opt(area), approach: opt(approach), shove: opt(shove),
    orderBy: opt(arr(oneOf(['move', 'height', 'enemies', 'allies', 'castDistance', 'farther', 'closer', 'delay']), {
        minItems: 1, maxItems: 4, description: '按顺序比较。move 和 castDistance 越小越好；远近看首条 distances，delay 尽量推迟接敌。',
    })),
    limit: opt(int({ minimum: 1, maximum: 12 })),
});

export type EqsQuery = Static<typeof eqsParameters>;

export const eqsDescription = '搜索己方路线和站位，按条件联合瞄准或推演卡位、推挤。可单选 area、approach、shove 之一。默认当前 MOVE 内安全步行，允许原地。只核算空间条件，不判技能、动作资源或伤害。返回少量代表解，预算内无解不代表永久不可达。';
export const briefNotice = '概览只列部分空间特征。相邻落差、疑似窄口和聚集关系仅供观察，未验证可达性或战术价值。可用工具核对细节。';

const pursuit = { enemyId: text, budget: int({ minimum: 0, maximum: 24 }), range: distance };
export const tacticParameters = obj({
    unitId: text,
    intent: union([
        obj({ kind: oneOf(['close']), targetId: text, within: distance }),
        obj({ kind: oneOf(['retreat']), enemyId: text, atLeast: distance }),
        obj({ kind: oneOf(['kite']), ...pursuit, myRange: distance }),
        obj({ kind: oneOf(['guard']), ...pursuit, protectId: text }),
        obj({ kind: oneOf(['blast']), targetId: text, radius: int({ minimum: 1, maximum: 20 }),
            range: int({ minimum: 0, maximum: 40 }) }),
    ]),
});
export type Tactic = Static<typeof tacticParameters>;
export const tacticDescription = '安全步行预设。close 进入距离，retreat 退到至少指定距离，kite 能打到敌人又躲开反击，guard 保护队友，blast 圆形覆盖指定敌人并避开自己和友军。kite/guard 的 budget 和 range 是敌方下回合步行预算和攻击距离假设。可调整展开条件后再用 eqs_search。';
