// 汇总场景，并提供模型可见视图；裁判字段不会出现在这个视图里。
import { createHash } from 'node:crypto';
import type { DiceEvent } from '../dice/fixedDice.js';
import type { Instruction, Operation } from '../types.js';
import type { StateView } from '../stateView.js';
import { GOBLIN_SCENES, GOBLIN_VERSION, createGoblinWorld, type GoblinScene } from './goblin.js';
import { TACTICAL_SCENES, TACTICAL_VERSION, auditTactical, createTacticalWorld, type TacticalScene } from './tactical.js';

// 只发给模型的骰子规格。
export interface PublicDice {
    // 事件用途。
    eventId: string;
    // 所属操作。
    operationId: string;
    // 用途说明。
    purpose: string;
    // 个数。
    count: number;
    // 面数。
    sides: number;
    // 加值。
    modifier: number;
}

// 模型可见剧本。
export interface PublicScript {
    // 场景编号。
    sceneId: string;
    // 剧本版本。
    sceneVersion: string;
    // 不含结果暗示的标题。
    title: string;
    // 公共规则。
    rules: string;
    // 指令。
    instructions: Instruction[];
    // 投骰规格，没有点数。
    dice: PublicDice[];
    // 初始单位摘要。
    units: { id: string; name: string; teamId: string; x: number; y: number; resources: Record<string, { current: number; max: number }> }[];
}

// 可加载场景。
export interface LoadedScene {
    // 场景编号。
    sceneId: string;
    // 剧本版本。
    sceneVersion: string;
    // 公共标题。
    publicTitle: string;
    // 规则。
    rules: string;
    // 指令。
    instructions: Instruction[];
    // 完整骰表。
    dice: DiceEvent[];
    // 人工轨迹，不属于模型成绩。
    operations: Operation[];
    // 裁判状态。
    expectations: Record<string, StateView>;
    // 来源或剧本标记。
    provenance: string;
    // 创建初始世界。
    createWorld: () => ReturnType<typeof createGoblinWorld>;
}

// 裁判信封，禁止进入模型提示词。
export interface OracleEnvelope {
    // 隔离标记。
    marker: 'ORACLE_DO_NOT_SEND';
    // 场景。
    sceneId: string;
    // 来源。
    provenance: string;
    // 完整骰表。
    dice: DiceEvent[];
    // 期望状态。
    expectations: Record<string, StateView>;
    // 人工操作。
    operations: Operation[];
}

// 全部可运行场景。
export function listScenes(): LoadedScene[] {
    auditTactical();
    return [
        ...TACTICAL_SCENES.map(loadTactical),
        ...GOBLIN_SCENES.map(loadGoblin),
    ];
}

// 按编号取场景。
export function loadScene(sceneId: string): LoadedScene {
    const scene = listScenes().find(item => item.sceneId === sceneId);
    if (!scene) throw new Error('未知场景：' + sceneId);
    return scene;
}

// 抽出模型可见内容。
export function publicScript(scene: LoadedScene): PublicScript {
    const world = scene.createWorld();
    return {
        sceneId: scene.sceneId,
        sceneVersion: scene.sceneVersion,
        title: scene.publicTitle,
        rules: scene.rules,
        instructions: scene.instructions,
        dice: scene.dice.map(({ eventId, operationId, purpose, count, sides, modifier }) => ({ eventId, operationId, purpose, count, sides, modifier })),
        units: world.units.map(unit => ({
            id: unit.id, name: unit.name, teamId: unit.teamId, x: unit.gridPosition.x, y: unit.gridPosition.y,
            resources: Object.fromEntries(Object.entries(unit.resources).map(([key, resource]) => [key, { current: resource.current, max: resource.max }])),
        })),
    };
}

// 抽出裁判内容。
export function oracleEnvelope(scene: LoadedScene): OracleEnvelope {
    return { marker: 'ORACLE_DO_NOT_SEND', sceneId: scene.sceneId, provenance: scene.provenance, dice: scene.dice, expectations: scene.expectations, operations: scene.operations };
}

// 稳定哈希，用于 manifest。
export function hashJson(value: unknown): string {
    return createHash('sha256').update(stable(value)).digest('hex');
}

// 按键排序后序列化。
function stable(value: unknown): string {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable((value as Record<string, unknown>)[key])).join(',') + '}';
    }
    return JSON.stringify(value);
}

// 战术场景装成统一入口。
function loadTactical(scene: TacticalScene): LoadedScene {
    return {
        sceneId: scene.sceneId, sceneVersion: TACTICAL_VERSION, publicTitle: scene.publicTitle, rules: scene.rules,
        instructions: [scene.instruction], dice: scene.dice, operations: scene.operations, expectations: scene.expectations,
        provenance: 'T 场景手写剧本', createWorld: () => createTacticalWorld(scene),
    };
}

// 完整战斗装成统一入口。
function loadGoblin(scene: GoblinScene): LoadedScene {
    return {
        sceneId: scene.sceneId, sceneVersion: GOBLIN_VERSION, publicTitle: scene.publicTitle, rules: scene.rules,
        instructions: scene.instructions, dice: scene.dice, operations: scene.operations, expectations: scene.expectations,
        provenance: scene.provenance, createWorld: createGoblinWorld,
    };
}
