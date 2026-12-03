import { compile, type Schema } from '@earendil-works/pi-schema';
import type { ModEntryRecord, ResolvedModBundle } from '../../mods/types.js';
import { propSchema, surfaceSchema, terrainSchema, type Terrain, type SurfacePreset, type PropPreset } from './types.js';

export const DEFAULT_TERRAINS: Terrain[] = [
    { id: 'normal', symbol: '.', name: '普通地面', rules: '正常通行', passable: true, visual: {} },
    { id: 'difficult', symbol: 'm', name: '崎岖泥地', rules: '困难地形，每格额外消耗 1 MOVE', passable: true, extraMoveCost: 1, visual: { color: '#9c7848', opacity: 0.42 } },
    { id: 'shallow_water', symbol: 'w', name: '浅水', rules: '潮湿，易导电、可冻结', passable: true, hazardLabel: '潮湿浅水', visual: { color: '#4ea8de', opacity: 0.44 } },
    { id: 'deep_water', symbol: 'W', name: '深水', rules: '无法步行通过', passable: false, visual: { color: '#1e4f8a', opacity: 0.56 } },
    { id: 'foliage', symbol: 'g', name: '草丛', rules: '提供轻度隐蔽，可点燃', passable: true, visual: { color: '#589448', opacity: 0.42 } },
    { id: 'wood', symbol: 'b', name: '木质地面', rules: '可被点燃', passable: true, visual: { color: '#a87d51', opacity: 0.4 } },
    { id: 'lava', symbol: 'l', name: '岩浆', rules: '踏入或停留时受到火焰伤害', passable: true, hazardLabel: '炽热岩浆', visual: { color: '#e85d2a', opacity: 0.62 } },
    { id: 'chasm', symbol: 'x', name: '裂谷', rules: '无法步行通过，落入可能坠伤', passable: false, visual: { color: '#2b1e3d', opacity: 0.68 } },
];

export const DEFAULT_SURFACE_EFFECTS: SurfacePreset[] = [
    { id: 'fire', name: '燃烧', rules: '踏入时结算火焰伤害', hazardLabel: '火焰灼烧',
        visual: { color: '#ed672c', opacity: 0.5, iconKey: 'fire' } },
    { id: 'ice', name: '冰面', rules: '移动时可能滑倒', hazardLabel: '湿滑冰面',
        visual: { color: '#93d9ed', opacity: 0.5, iconKey: 'ice' } },
    { id: 'oil', name: '油渍', rules: '遇火点燃', hazardLabel: '易燃油渍',
        visual: { color: '#645238', opacity: 0.5, iconKey: 'oil' } },
    { id: 'poison', name: '毒雾', rules: '吸入时结算毒素', hazardLabel: '剧毒迷雾',
        visual: { color: '#895cac', opacity: 0.5, iconKey: 'poison' } },
    { id: 'acid', name: '酸液', rules: '接触时受到腐蚀', hazardLabel: '腐蚀酸液',
        visual: { color: '#9dbf35', opacity: 0.5, iconKey: 'acid' } },
    { id: 'electric', name: '感电', rules: '进入时结算电击', hazardLabel: '感电水面',
        visual: { color: '#e5d65c', opacity: 0.5, iconKey: 'electric' } },
    { id: 'rubble', name: '瓦砾', rules: '困难地形，额外消耗 1 MOVE', extraMoveCost: 1,
        visual: { color: '#938777', opacity: 0.5, iconKey: 'rubble' } },
    { id: 'web', name: '蛛网', rules: '困难地形，可能缠绕', hazardLabel: '藤蔓缠绕', extraMoveCost: 1,
        visual: { color: '#adc49a', opacity: 0.5, iconKey: 'web' } },
    { id: 'smoke', name: '烟雾', rules: '遮蔽视野',
        visual: { color: '#80828a', opacity: 0.5, iconKey: 'smoke' } },
    { id: 'custom', name: '自定义地表', rules: '按自定义规则结算',
        visual: { color: '#ae8ed4', opacity: 0.5, iconKey: 'custom' } },
];

export const DEFAULT_PROP_PRESETS: PropPreset[] = [
    { id: 'evacuation_point', name: '撤离点', category: 'evacuation', blocksMovement: false, interactive: false,
        rules: '站立于此格时可消耗 1 动作与 1 附赠动作使用【撤离】离开战场', visual: { iconKey: 'exit', color: '#3ec97d' } },
    { id: 'barrel_bomb', pushable: true, name: '黑火药桶', category: 'explosive', rules: '被引燃时爆炸', blocksMovement: true, hp: { current: 10, max: 10 },
        visual: { iconKey: 'bomb', color: '#d9534f' } },
    { id: 'boulder', pushable: true, name: '滚石', category: 'obstacle', rules: '占格阻挡移动', blocksMovement: true, hp: { current: 25, max: 25 },
        visual: { iconKey: 'boulder', color: '#8f8b84' } },
    { id: 'ice_wall', name: '冰霜之墙', category: 'structure', rules: '阻挡移动与视线', blocksMovement: true, hp: { current: 20, max: 20 }, blocksLineOfSight: true,
        visual: { iconKey: 'ice_wall', color: '#7ad3f5' } },
    { id: 'barricade', name: '木质路障', category: 'obstacle', rules: '阻挡移动，可摧毁', blocksMovement: true, hp: { current: 15, max: 15 },
        visual: { iconKey: 'barricade', color: '#a87d51' } },
    { id: 'bear_trap', name: '捕兽夹', category: 'trap', rules: '踩踏后触发', blocksMovement: false, hazardLabel: '捕兽夹陷阱',
        visual: { iconKey: 'trap', color: '#c49a6c' } },
    { id: 'lever', name: '机关拉杆', category: 'interactive', rules: '相邻时可拉动', blocksMovement: false, interactive: true, interactLabel: '拉动机关',
        visual: { iconKey: 'lever', color: '#e2bc79' } },
];

function freezeEntry(value: object): void {
    for (const child of Object.values(value)) {
        if (child && typeof child === 'object') freezeEntry(child);
    }
    Object.freeze(value);
}

// 每局只解析一次。MOD 加载器已按启用顺序合并，这里补齐官方默认值并校验业务字段。
function catalog<T extends ModEntryRecord>(defaults: T[], entries: ReadonlyMap<string, ModEntryRecord>, schema: Schema<T>) {
    const records = new Map(defaults.map(entry => [entry.id, structuredClone(entry)]));
    const validator = compile(schema);
    for (const [id, entry] of entries) {
        const base = records.get(id);
        const merged = { ...base, ...entry, visual: { ...base?.visual, ...entry.visual } };
        if (!validator.check(merged)) throw new Error('图鉴条目 ' + id + ' 无效：' + JSON.stringify(validator.errors(merged)));
        records.set(id, structuredClone(merged));
    }
    const dictionary: Record<string, T> = Object.create(null);
    for (const [id, entry] of records) {
        freezeEntry(entry);
        dictionary[id] = entry;
    }
    return Object.freeze(dictionary);
}

export function resolveCatalog(bundle: ResolvedModBundle) {
    const terrains = catalog(DEFAULT_TERRAINS, bundle.merged.terrains, terrainSchema);
    const symbols = new Set<string>();
    for (const terrain of Object.values(terrains)) {
        if (symbols.has(terrain.symbol)) throw new Error('地形符号冲突：' + terrain.symbol);
        symbols.add(terrain.symbol);
    }
    return {
        terrains,
        surfacePresets: catalog(DEFAULT_SURFACE_EFFECTS, bundle.merged.surfaceEffects, surfaceSchema),
        propPresets: catalog(DEFAULT_PROP_PRESETS, bundle.merged.propPresets, propSchema),
    };
}
