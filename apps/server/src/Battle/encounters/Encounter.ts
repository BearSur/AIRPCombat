import type { World } from '../World/World.js';

export interface DecisionAgentProfile {
    persona?: string;
    battleGoal?: string;
    relationships?: string[];
    catchphrases?: string[];
}

export interface DecisionAgentSpec {
    id: string;
    name: string;
    unitIds: string[];
    profile?: DecisionAgentProfile;
}

export interface Encounter {
    decisionAgents?: readonly DecisionAgentSpec[];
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
