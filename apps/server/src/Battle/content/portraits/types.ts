import type { MonsterTier } from './monsterTaxonomy.js';

export type PortraitFraming = 'full' | 'bust' | 'large';

export interface Pf2eHumanRecord {
    readonly id: string;
    readonly name: string;
    readonly framing: PortraitFraming;
    readonly race?: string;
    readonly gender?: string;
    readonly age?: string;
    readonly temperament?: string;
    readonly hairstyle?: readonly string[];
    readonly hairColor?: string;
    readonly clothing?: readonly string[];
    readonly roles?: readonly string[];
    readonly features?: readonly string[];
}

export interface Pf2eMonsterRecord {
    readonly id: string;
    readonly name: string;
    readonly nameEn?: string;
    readonly framing: PortraitFraming;
    readonly monsterType: string;
    readonly tier: MonsterTier;
    readonly buckets: readonly string[];
    readonly nearGroups?: readonly string[];
    readonly bodyForm: string;
    readonly size?: string;
    readonly exactNames?: readonly string[];
    readonly elements?: readonly string[];
    readonly roles?: readonly string[];
    readonly skinColor?: string;
    readonly temperament?: string;
    readonly keywords?: readonly string[];
}

export interface Pf2ePortraitIndex {
    readonly version: number;
    readonly origin: string;
    readonly humans: readonly Pf2eHumanRecord[];
    readonly monsters: readonly Pf2eMonsterRecord[];
}

export interface PortraitTags {
    readonly 对象类型?: string;
    readonly 外表种族?: string;
    readonly 外表性别?: string;
    readonly 外表年龄?: string;
    readonly 外表气质?: string;
    readonly 发型?: readonly string[];
    readonly 发色?: string;
    readonly 衣服着装?: readonly string[];
    readonly 战斗定位?: readonly string[];
    readonly 怪物大类?: string;
    readonly 身体形态?: string;
    readonly 具体物种?: readonly string[];
    readonly 属性元素?: readonly string[];
    readonly 体型?: string;
    readonly 其他外貌?: readonly string[];
}

export function buildPf2ePortraitUrl(origin: string, id: string, framing: PortraitFraming): string {
    const base = origin.replace(/\/+$/, '');
    const encoded = id.split('/').map(encodeURIComponent).join('/');
    return `${base}/token2/portraits/${encoded}.webp#framing=${framing}`;
}
