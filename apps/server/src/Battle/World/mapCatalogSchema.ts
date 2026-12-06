import { arr, bool, compile, int, map, nullable, num, obj, opt, str, type Static } from '@earendil-works/pi-schema';

export const text = str({ pattern: '\\S' });
export const cellSchema = obj({ x: int({ minimum: 0 }), y: int({ minimum: 0 }) });
const surfaceVisual = obj({ color: opt(str()), opacity: opt(num({ minimum: 0, maximum: 1 })) });
const propVisual = obj({ iconKey: opt(str()), imageUrl: opt(str()), color: opt(str()) });
const hpSchema = obj({ current: int({ minimum: 0 }), max: int({ minimum: 1 }) });
const propFeatures = {
    pushable: opt(bool()), blocksLineOfSight: opt(bool()), hp: opt(hpSchema), tags: opt(arr(text)),
    hazardLabel: opt(text),
};
const entityFields = {
    name: opt(text), description: opt(str()),
    sourceId: opt(text), teamId: opt(text), remainingRounds: opt(nullable(int({ minimum: 1 }))),
    effect: opt(map(str())), specialRules: opt(map(str())), hiddenRules: opt(map(str())),
};
export const surfaceFields = {
    ...entityFields, badge: opt(text), visual: opt(surfaceVisual), passable: opt(bool()), blocksLineOfSight: opt(bool()), extraMoveCost: opt(int({ minimum: 0 })), hazardLabel: opt(text),
};
export const surfaceSeedSchema = obj({
    ...surfaceFields, name: text, description: str(), visual: surfaceVisual, cells: arr(cellSchema, { minItems: 1 }),
});
export type SurfaceSeed = Static<typeof surfaceSeedSchema>;
export const propFields = {
    ...entityFields, visual: opt(propVisual), ...propFeatures, groupId: opt(text), category: opt(text), blocksMovement: opt(bool()),
};
export const propSeedSchema = obj({ ...propFields, name: text, gridPosition: cellSchema });
export type MapPropSeed = Static<typeof propSeedSchema>;

const mapCatalogSchema = arr(obj({
    id: str({ pattern: '^[a-zA-Z0-9_-]+$' }),
    title: str({ pattern: '\\S' }),
    description: str(),
    width: int({ minimum: 1, maximum: 200 }),
    height: int({ minimum: 1, maximum: 200 }),
    image: str({ pattern: '\\S' }),
    imageAspectRatio: num({ minimum: 0.01 }),
    surfaces: opt(arr(surfaceSeedSchema)),
    props: opt(arr(propSeedSchema)),
    elevations: opt(arr(obj({
        x: int({ minimum: 0 }),
        y: int({ minimum: 0 }),
        height: num(),
    }))),
}), { minItems: 1 });

export type MapCatalogEntry = Static<typeof mapCatalogSchema>[number];

export function validateMapCatalog(entries: unknown): asserts entries is MapCatalogEntry[] {
    if (!validator.check(entries)) {
        throw new Error(`地图清单格式无效：${JSON.stringify(validator.errors(entries))}`);
    }
    const ids = new Set<string>();
    for (const entry of entries) {
        if (ids.has(entry.id)) throw new Error(`重复的地图 ID：${entry.id}`);
        ids.add(entry.id);
        const checkCell = ({ x, y }: { x: number; y: number }, label: string) => {
            if (x >= entry.width || y >= entry.height) throw new Error(`${entry.id} ${label} (${x}, ${y}) 越界`);
        };
        for (const cell of entry.elevations ?? []) checkCell(cell, '高度');
        for (const surface of entry.surfaces ?? []) {
            for (const cell of surface.cells) checkCell(cell, surface.name);
        }
        for (const prop of entry.props ?? []) {
            checkCell(prop.gridPosition, prop.name);
            if (prop.hp && prop.hp.current > prop.hp.max) throw new Error(`${entry.id} ${prop.name} 当前 HP 超出上限`);
        }
    }
}

const validator = compile(mapCatalogSchema);
