import type { Unit } from '../Unit/Unit.js';
import type { PluginPlayerAction } from './types.js';
import type { ResolvedModBundle } from '../mods/types.js';
import type { World } from '../World/World.js';
import type {
    BattlePlugin, BattleRecordHookInput, MoveStepHookInput, PluginExternalTool, PluginOperationTool,
    RestoreAction, RoundEndHookInput, StepHazard, TurnStartHookInput, UnitMovedHookInput,
} from './types.js';

export function assertUniqueToolNames(toolNames: readonly string[]): void {
    const names = new Set<string>();
    for (const name of toolNames) {
        if (names.has(name)) throw new Error('工具名重复：' + name);
        names.add(name);
    }
}

export class PluginHost {
    readonly #plugins: readonly BattlePlugin[];
    readonly #worldTools = new WeakMap<World, {
        external: PluginExternalTool[];
        operation: PluginOperationTool[];
    }>();

    constructor(plugins: readonly BattlePlugin[] = []) {
        const ids = new Set<string>();
        for (const { id } of plugins) {
            if (ids.has(id)) throw new Error('插件 ID 重复：' + id);
            ids.add(id);
        }
        this.#plugins = [...plugins];
    }

    attachWorld(world: World): void {
        for (const plugin of this.#plugins) {
            if (plugin.createState) world.pluginStates.set(plugin.id, plugin.createState(world));
        }
    }

    get pluginIds(): string[] {
        return this.#plugins.map(plugin => plugin.id);
    }

    applyModBundle(world: World, bundle: ResolvedModBundle): void {
        for (const plugin of this.#plugins) plugin.applyModBundle?.(world.pluginStates.get(plugin.id), bundle);
    }

    getPromptGroups(role: 'setup' | 'battle') {
        return this.#plugins.flatMap(plugin => plugin.getPromptGroups?.(role) ?? []);
    }

    parsePlayerAction(rawAction: unknown): PluginPlayerAction | null {
        for (const plugin of this.#plugins) {
            const action = plugin.parsePlayerAction?.(rawAction);
            if (action?.pluginId === plugin.id) return action;
        }
        return null;
    }

    handlePlayerAction(world: World, actorUnit: Unit, input: PluginPlayerAction): string | undefined {
        const plugin = this.#plugins.find(candidate => candidate.id === input.pluginId);
        return plugin?.handlePlayerAction?.(world.pluginStates.get(plugin.id), {
            world, actorUnit, action: input.action, payload: input.payload,
        });
    }

    getState<T>(world: World, pluginId: string): T | undefined {
        return world.pluginStates.get(pluginId) as T | undefined;
    }

    captureSnapshot(world: World): RestoreAction {
        const slots = new Map(world.pluginStates);
        const restores: RestoreAction[] = [];
        for (const plugin of this.#plugins) {
            if (plugin.captureSnapshot) restores.push(plugin.captureSnapshot(slots.get(plugin.id)));
        }
        return () => {
            world.pluginStates.clear();
            for (const [id, state] of slots) world.pluginStates.set(id, state);
            for (const restore of restores) restore();
        };
    }

    emitTurnStart(input: TurnStartHookInput): void {
        for (const plugin of this.#plugins) plugin.onTurnStart?.(input.world.pluginStates.get(plugin.id), input);
    }

    emitRoundEnd(input: RoundEndHookInput): void {
        for (const plugin of this.#plugins) plugin.onRoundEnd?.(input.world.pluginStates.get(plugin.id), input);
    }

    emitUnitMoved(input: UnitMovedHookInput): void {
        for (const plugin of this.#plugins) plugin.onUnitMoved?.(input.world.pluginStates.get(plugin.id), input);
    }

    evaluateMoveStep(input: MoveStepHookInput) {
        let blocked = false;
        let extraMoveCost = 0;
        const hazards: StepHazard[] = [];
        for (const plugin of this.#plugins) {
            const rule = plugin.evaluateMoveStep?.(input.world.pluginStates.get(plugin.id), input);
            if (!rule) continue;
            const cost = rule.extraMoveCost ?? 0;
            if (!Number.isSafeInteger(cost) || cost < 0) throw new Error(plugin.id + ' 的移动加耗必须为非负整数');
            extraMoveCost += cost;
            if (rule.blocked) blocked = true;
            if (rule.hazards) hazards.push(...rule.hazards);
        }
        return { blocked, extraMoveCost, hazards };
    }

    // 工具实例绑定世界，活动标签和执行入口共享同一份声明。
    private toolsFor(world: World) {
        const registered = this.#worldTools.get(world);
        if (registered) return registered;
        const external = this.#plugins.flatMap(plugin => plugin.getExternalTools?.(world) ?? []);
        const operation = this.#plugins.flatMap(plugin => plugin.getOperationTools?.(world) ?? []);
        assertUniqueToolNames([...external, ...operation].map(entry => entry.tool.name));
        const tools = { external, operation };
        this.#worldTools.set(world, tools);
        return tools;
    }

    collectExternalTools(world: World): readonly PluginExternalTool[] {
        return this.toolsFor(world).external;
    }

    collectOperationTools(world: World): readonly PluginOperationTool[] {
        return this.toolsFor(world).operation;
    }

    findToolActivityLabel(world: World, toolName: string, args: unknown): string | undefined {
        const { external, operation } = this.toolsFor(world);
        const label = [...external, ...operation].find(entry => entry.tool.name === toolName)?.activityLabel;
        return typeof label === 'function' ? label(args) : label;
    }

    contributeWorldView(world: World, view: Record<string, unknown>): void {
        for (const plugin of this.#plugins) plugin.contributeWorldView?.(world, world.pluginStates.get(plugin.id), view);
    }

    private serialize(world: World, hook: 'serializeCatalog' | 'serializeClientState'): Record<string, unknown> {
        const entries = new Map<string, unknown>();
        for (const plugin of this.#plugins) {
            if (plugin[hook]) entries.set(plugin.id, plugin[hook](world, world.pluginStates.get(plugin.id)));
        }
        return Object.fromEntries(entries);
    }

    serializeCatalog(world: World) {
        return this.serialize(world, 'serializeCatalog');
    }

    serializeClientState(world: World) {
        return this.serialize(world, 'serializeClientState');
    }

    emitFormatBattleRecord(world: World, input: BattleRecordHookInput): void {
        for (const plugin of this.#plugins) plugin.onFormatBattleRecord?.(world.pluginStates.get(plugin.id), input);
    }
}
