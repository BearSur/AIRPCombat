import type { World } from '../World/World.js';

export interface Encounter {
    title: string;
    world: World;
    playerUnitIds: string[];
    turnOrder: string[];
    map: { id: string; image: string; imageAspectRatio: number };
    scene?: string;
    portraits?: ReadonlyMap<string, string>;
    portraitUrls?: ReadonlyMap<string, string>;
    skillIcons?: ReadonlyMap<string, string>;
}
