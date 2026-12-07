/**
 * 怪物索引三层树状分类体系 + 方案 C 体型先验：
 *   第 1 层：怪物类型（10 大类，最高红线，绝不跨界）
 *   第 2 层：身体形态（定轮廓；龙类专属 有翼龙 / 无翼陆龙 / 长身游龙，不标蛇虫长条）
 *   第 3 层：按怪物类型各自切一刀（野兽切科属、亡灵切骨/尸/灵、元素切属性、构装切材质、亚人切族系与近亲圈、龙切色系、异怪切三类、植物切两类）
 *   第 4 层：桶内软排序（含方案 C 体型：小型 / 中型 / 大型 / null，永不硬过滤）
 */

export type MonsterTier = 'strict' | 'medium' | 'loose';

export interface BucketDefinition {
    readonly id: string;
    readonly monsterType: string;
    readonly tier: MonsterTier;
    readonly label: string;
    readonly aliases: readonly string[];
    readonly enPatterns: readonly RegExp[];
    readonly nearGroup?: string;
    readonly elementKey?: string;
}

export interface MonsterQueryResolution {
    monsterType: string;
    bucketId: string;
    tier: MonsterTier;
    nearGroup: string | null;
    fromTypeFallback: boolean;
    matchedTerm: string;
}

export interface MonsterRecordClassification {
    monsterType: string;
    buckets: string[];
    tier: MonsterTier | null;
    nearGroups: string[];
}

export const MONSTER_TYPES = [
    '野兽魔兽',
    '亚人怪物',
    '亡灵',
    '龙类',
    '恶魔魔鬼',
    '元素',
    '构装体',
    '异怪',
    '植物菌类',
    '精类',
];

export const VALID_BODY_FORMS = [
    '人形',
    '兽形',
    '有翼飞行',
    '蛇虫长条',
    '节肢多足',
    '畸变触手',
    '无定形',
];

export const DRAGON_BODY_FORMS = [
    '有翼龙',
    '无翼陆龙',
    '长身游龙',
];

export const VALID_SIZES = ['小型', '中型', '大型'];

export const VALID_ELEMENTS = [
    '火焰',
    '寒冰',
    '水生',
    '风',
    '雷电',
    '剧毒',
    '暗影',
    '死灵',
    '植物',
    '岩石',
    '金属',
    '神圣',
];

export const VALID_TEMPERAMENTS = [
    '凶恶',
    '邪异',
    '威严',
    '粗犷',
    '狡诈',
    '温和',
    '滑稽',
];

export const CATEGORY_TO_MONSTER_TYPE = new Map([
    ['野兽', '野兽魔兽'],
    ['魔兽', '野兽魔兽'],
    ['野兽魔兽', '野兽魔兽'],
    ['野兽/魔兽', '野兽魔兽'],
    ['亚人怪物', '亚人怪物'],
    ['亚人', '亚人怪物'],
    ['亡灵', '亡灵'],
    ['不死生物', '亡灵'],
    ['龙类', '龙类'],
    ['龙', '龙类'],
    ['恶魔魔鬼', '恶魔魔鬼'],
    ['恶魔', '恶魔魔鬼'],
    ['魔鬼', '恶魔魔鬼'],
    ['元素', '元素'],
    ['构装体', '构装体'],
    ['构装', '构装体'],
    ['异怪', '异怪'],
    ['植物菌类', '植物菌类'],
    ['植物', '植物菌类'],
    ['精类', '精类'],
    ['妖精', '精类'],
]);

export const ELEMENT_SYNONYMS = new Map([
    ['火', '火焰'], ['火焰', '火焰'], ['烈焰', '火焰'], ['炎', '火焰'], ['熔岩', '火焰'], ['岩浆', '火焰'], ['灼热', '火焰'], ['炼狱火', '火焰'],
    ['冰', '寒冰'], ['寒冰', '寒冰'], ['冰霜', '寒冰'], ['霜', '寒冰'], ['冰雪', '寒冰'], ['霜冻', '寒冰'], ['雪', '寒冰'],
    ['水', '水生'], ['水生', '水生'], ['水流', '水生'], ['海洋', '水生'], ['深海', '水生'], ['潮汐', '水生'], ['海啸', '水生'], ['水栖', '水生'],
    ['风', '风'], ['气流', '风'], ['风暴', '风'], ['飓风', '风'], ['气', '风'], ['空气', '风'], ['云雾', '风'],
    ['雷', '雷电'], ['雷电', '雷电'], ['闪电', '雷电'], ['电', '雷电'], ['雷霆', '雷电'],
    ['毒', '剧毒'], ['剧毒', '剧毒'], ['毒液', '剧毒'], ['酸液', '剧毒'], ['腐蚀', '剧毒'], ['瘟疫', '剧毒'],
    ['暗', '暗影'], ['暗影', '暗影'], ['阴影', '暗影'], ['黑暗', '暗影'], ['虚空', '暗影'],
    ['死灵', '死灵'], ['亡灵', '死灵'], ['冥火', '死灵'], ['魂火', '死灵'], ['灵魂', '死灵'],
    ['植物', '植物'], ['木', '植物'], ['藤蔓', '植物'], ['自然', '植物'], ['森林', '植物'], ['草木', '植物'], ['孢子', '植物'],
    ['岩', '岩石'], ['岩石', '岩石'], ['大地', '岩石'], ['土', '岩石'], ['泥土', '岩石'], ['砂石', '岩石'], ['沙', '岩石'], ['晶石', '岩石'], ['水晶', '岩石'], ['石', '岩石'],
    ['金属', '金属'], ['铁', '金属'], ['钢铁', '金属'], ['青铜', '金属'], ['黄铜', '金属'], ['精金', '金属'], ['秘银', '金属'], ['发条', '金属'],
    ['神圣', '神圣'], ['圣光', '神圣'], ['光', '神圣'], ['光明', '神圣'], ['光芒', '神圣'], ['太阳', '神圣'],
]);

export const ROLE_SYNONYMS = new Map([
    ['战士', '战士'], ['斗士', '战士'], ['狂战士', '战士'], ['蛮兵', '战士'], ['杂兵', '战士'], ['突击兵', '战士'], ['武士', '战士'], ['剑士', '战士'], ['勇士', '战士'], ['步兵', '战士'],
    ['骑士', '骑士'], ['骑兵', '骑士'], ['圣骑士', '骑士'], ['死亡骑士', '骑士'], ['地狱骑士', '骑士'],
    ['法师', '法师'], ['施法者', '法师'], ['巫师', '法师'], ['术士', '法师'], ['魔导师', '法师'], ['纵火者', '法师'], ['纵火犯', '法师'], ['死灵法师', '法师'],
    ['牧师祭司', '牧师祭司'], ['牧师', '牧师祭司'], ['祭司', '牧师祭司'], ['神官', '牧师祭司'], ['教士', '牧师祭司'],
    ['盗贼刺客', '盗贼刺客'], ['盗贼', '盗贼刺客'], ['刺客', '盗贼刺客'], ['潜行者', '盗贼刺客'], ['潜伏者', '盗贼刺客'], ['斥候', '盗贼刺客'], ['侦察兵', '盗贼刺客'], ['劫匪', '盗贼刺客'],
    ['游侠射手', '游侠射手'], ['游侠', '游侠射手'], ['射手', '游侠射手'], ['弓箭手', '游侠射手'], ['弓手', '游侠射手'], ['猎手', '游侠射手'], ['猎人', '游侠射手'],
    ['武僧格斗', '武僧格斗'], ['武僧', '武僧格斗'], ['格斗家', '武僧格斗'], ['格斗', '武僧格斗'],
    ['吟游诗人', '吟游诗人'], ['战歌者', '吟游诗人'], ['舞者', '吟游诗人'], ['乐师', '吟游诗人'],
    ['士兵卫兵', '士兵卫兵'], ['士兵', '士兵卫兵'], ['卫兵', '士兵卫兵'], ['守卫', '士兵卫兵'], ['护卫', '士兵卫兵'], ['哨兵', '士兵卫兵'],
    ['邪教反派', '邪教反派'], ['邪教徒', '邪教反派'], ['教徒', '邪教反派'],
    ['萨满巫医', '萨满巫医'], ['萨满', '萨满巫医'], ['巫医', '萨满巫医'], ['德鲁伊', '萨满巫医'],
    ['首领Boss', '首领Boss'], ['首领', '首领Boss'], ['领主', '首领Boss'], ['头目', '首领Boss'], ['boss', '首领Boss'], ['Boss', '首领Boss'], ['BOSS', '首领Boss'], ['王', '首领Boss'], ['酋长', '首领Boss'], ['统领', '首领Boss'],
    ['坐骑伴宠', '坐骑伴宠'], ['坐骑', '坐骑伴宠'], ['战马', '坐骑伴宠'],
]);

export const SIZE_SYNONYMS = new Map([
    ['小', '小型'], ['小型', '小型'], ['微型', '小型'], ['矮小', '小型'], ['迷你', '小型'], ['幼年', '小型'], ['幼体', '小型'],
    ['中', '中型'], ['中型', '中型'], ['普通', '中型'], ['常规', '中型'],
    ['大', '大型'], ['大型', '大型'], ['巨型', '大型'], ['超巨型', '大型'], ['庞大', '大型'], ['巨大', '大型'],
]);

/**
 * 第 3 层子桶定义表：每个子桶明确归属于一个第 1 层 monsterType。
 * - strict（严）：野兽动物科属、亡灵三态、纯元素属性；绝不跨桶，缺图直接留空。
 * - medium（中）：亚人族系、巫妖、构装材质、龙色系；精确桶优先，池空时允许在同 monsterType 的 nearGroup 兜底。
 * - loose（松）：异怪三类、植物两类、恶魔魔鬼、妖精精类。
 */
export const BUCKET_DEFINITIONS: readonly BucketDefinition[] = [
    // ================= 野兽魔兽（严：按动物科属切） =================
    {
        id: '动物:狼犬',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '狼犬狐',
        aliases: ['狼', '犬', '狗', '狐', '豺', '座狼', '恐狼', '魔狼', '霜狼', '冰狼', '火狼', '血狼', '猎犬', '魔犬', '恶犬', '地狱犬', '三头犬', '地狱三头犬', '冥犬', '哥布林犬', '狼犬', '鬣狗', '狐狸', '妖狐', '九尾狐', '豺狼'],
        enPatterns: [/\bwolf\b/i, /\bwolves\b/i, /\bwarg\b/i, /\bhound\b/i, /\bdog\b/i, /\bfox\b/i, /\bhyena\b/i, /\bjackal\b/i, /\bcerberus\b/i, /\bbarghest\b/i, /\bshuck\b/i],
    },
    {
        id: '动物:猫科',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '狮虎豹猫',
        aliases: ['狮', '狮子', '雄狮', '虎', '老虎', '剑齿虎', '白虎', '豹', '黑豹', '猎豹', '雪豹', '美洲狮', '山狮', '猞猁', '猫', '大猫', '魔猫', '野猫', '斯芬克斯', '狮身人面像', '曼提柯尔', '蝎尾狮', '狮身蝎尾兽', '奇美拉'],
        enPatterns: [/\blion\b/i, /\btiger\b/i, /\bleopard\b/i, /\bpanther\b/i, /\bcougar\b/i, /\bpuma\b/i, /\blynx\b/i, /\bcat\b/i, /\bsmilodon\b/i, /\bsphinx\b/i, /\bmanticore\b/i, /\bchimera\b/i],
    },
    {
        id: '动物:熊',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '熊与枭熊',
        aliases: ['熊', '黑熊', '棕熊', '灰熊', '白熊', '北极熊', '洞熊', '巨熊', '枭熊', '魔熊', '铁熊'],
        enPatterns: [/\bbear\b/i, /\bowlbear\b/i, /\bgrizzly\b/i],
    },
    {
        id: '动物:猿猩',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '猿猩雪怪',
        aliases: ['猿', '猿形', '猿首', '猩猩', '大猩猩', '巨猿', '猴', '猴子', '狒狒', '雪人', '雪怪', '大脚怪', '魔猿'],
        enPatterns: [/\bape\b/i, /\bgorilla\b/i, /\bmonkey\b/i, /\bbaboon\b/i, /\byeti\b/i, /\bsasquatch\b/i, /\bgirallon\b/i],
    },
    {
        id: '动物:野猪',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '野猪',
        aliases: ['野猪', '猪', '巨猪', '疣猪', '恐猪', '魔猪', '山猪', '豪猪'],
        enPatterns: [/\bboar\b/i, /\bpig\b/i, /\bhog\b/i, /\bswine\b/i, /\bwarthog\b/i, /\bporcupine\b/i],
    },
    {
        id: '动物:獾鼬啮齿',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '獾鼬鼠兔',
        aliases: ['獾', '钢鬃獾', '钢刺獾', '刺獾', '貂', '鼬', '黄鼠狼', '水獭', '狼獾', '鼠', '巨鼠', '老鼠', '仓鼠', '松鼠', '兔', '兔子', '野兔', '刺猬', '穿山甲', '鼹鼠', '海狸'],
        enPatterns: [/\bbadger\b/i, /\bwolverine\b/i, /\bweasel\b/i, /\botter\b/i, /\brat\b/i, /\bmouse\b/i, /\bmice\b/i, /\bsquirrel\b/i, /\brabbit\b/i, /\bhare\b/i, /\bhedgehog\b/i, /\bferret\b/i, /\bbeaver\b/i, /\bmole\b/i],
    },
    {
        id: '动物:鹿',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '鹿与羚羊',
        aliases: ['鹿', '巨鹿', '雄鹿', '麋鹿', '驯鹿', '梅花鹿', '羚羊', '角鹿', '森冕巨鹿', '白鹿', '驼鹿'],
        enPatterns: [/\bdeer\b/i, /\bstag\b/i, /\belk\b/i, /\bmoose\b/i, /\bantelope\b/i, /\bcaribou\b/i, /\breindeer\b/i],
    },
    {
        id: '动物:马',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '马与天马独角兽',
        aliases: ['马', '战马', '野马', '天马', '飞马', '独角兽', '梦魇兽', '梦魇马', '驹', '驴', '骡', '斑马', '水马', '海马兽'],
        enPatterns: [/\bhorse\b/i, /\bsteed\b/i, /\bpegasus\b/i, /\bunicorn\b/i, /\bnightmare\b/i, /\bpony\b/i, /\bkelpie\b/i, /\bmustang\b/i],
    },
    {
        id: '动物:牛羊犀象',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '牛羊犀象',
        aliases: ['牛', '公牛', '野牛', '牦牛', '水牛', '蛮牛', '铁牛', '羊', '山羊', '绵羊', '公羊', '魔羊', '犀', '犀牛', '巨犀', '象', '象形', '大象', '猛犸', '猛犸象', '长毛象', '河马', '骆驼'],
        enPatterns: [/\bbull\b/i, /\box\b/i, /\bbison\b/i, /\bbuffalo\b/i, /\byak\b/i, /\bgoat\b/i, /\bram\b/i, /\bsheep\b/i, /\brhino/i, /\belephant\b/i, /\bmammoth\b/i, /\bmastodon\b/i, /\bhippo/i, /\bcamel\b/i, /\bgorgon\b/i, /\baurochs\b/i],
    },
    {
        id: '动物:猛禽飞鸟',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '猛禽飞鸟翼兽',
        aliases: ['鹰', '老鹰', '巨鹰', '雕', '金雕', '枭', '猫头鹰', '鹫', '秃鹫', '风鹫', '铁翼鹫', '鸦', '乌鸦', '渡鸦', '鸟', '巨鸟', '怪鸟', '猛禽', '凤凰', '不死鸟', '火鸟', '雷鸟', '鹏', '大鹏', '狮鹫', '骏鹰', '鹰马', '鹤', '天鹅', '鹅', '鸭', '鸡', '公鸡', '孔雀', '鹦鹉', '蜂鸟', '企鹅', '海鸥', '信天翁', '蝙蝠', '巨蝠', '吸血蝠', '鹰身女妖', '哈比', '翼龙'],
        enPatterns: [/\beagle\b/i, /\bowl\b/i, /\bhawk\b/i, /\bfalcon\b/i, /\braven\b/i, /\bcrow\b/i, /\bvulture\b/i, /\bbird\b/i, /\bphoenix\b/i, /\bgriffon\b/i, /\bgriffin\b/i, /\bhippogriff\b/i, /\broc\b/i, /\bbat\b/i, /\bharpy\b/i, /\bpenguin\b/i, /\bswan\b/i, /\bcrane\b/i, /\bpterosaur\b/i, /\bpteranodon\b/i, /\bthunderbird\b/i, /\bstirge\b/i],
    },
    {
        id: '动物:蛇蟒',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '蛇蟒羽蛇',
        aliases: ['蛇', '巨蛇', '毒蛇', '大蛇', '蟒', '蟒蛇', '巨蟒', '森蚺', '蚺', '蝮蛇', '眼镜蛇', '响尾蛇', '羽蛇', '双头蛇', '九头蛇', '多头蛇', '海蛇', '蛟'],
        enPatterns: [/\bsnake\b/i, /\bserpent\b/i, /\bpython\b/i, /\banaconda\b/i, /\bviper\b/i, /\bcobra\b/i, /\bboa\b/i, /\bcouatl\b/i, /\bhydra\b/i, /\bamphisbaena\b/i],
    },
    {
        id: '动物:蠕虫',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '蠕虫水蛭',
        aliases: ['蠕虫', '巨蠕虫', '沙虫', '紫虫', '地虫', '寄生虫', '水蛭', '蚂蟥', '巨蛭', '蛞蝓', '鼻涕虫', '蜗牛', '魔蜗'],
        enPatterns: [/\bworm\b/i, /\bleech\b/i, /\bslug\b/i, /\bsnail\b/i, /\bmaggot\b/i, /\bgrub\b/i, /\bflail snail\b/i],
    },
    {
        id: '动物:鳄龟',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '鳄鱼与龟',
        aliases: ['鳄', '鳄鱼', '巨鳄', '短吻鳄', '凯门鳄', '骸鳄', '龟', '乌龟', '巨龟', '海龟', '陆龟', '龙龟', '鳄龟', '鳖', '墓壳兽'],
        enPatterns: [/\bcrocodile\b/i, /\balligator\b/i, /\bcaiman\b/i, /\bturtle\b/i, /\btortoise\b/i, /\bdragon turtle\b/i, /\bsnapping turtle\b/i],
    },
    {
        id: '动物:蛙蜥恐龙',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '蛙蜥恐龙',
        aliases: ['蛙', '青蛙', '巨蛙', '毒蛙', '蟾', '蟾蜍', '巨蟾', '蜥蜴', '巨蜥', '火蜥蜴', '石化蜥蜴', '蝾螈', '壁虎', '变色龙', '鸡蛇兽', '恐龙', '霸王龙', '暴龙', '迅猛龙', '三角龙', '剑龙', '甲龙', '梁龙', '棘龙', '禽龙'],
        enPatterns: [/\bfrog\b/i, /\btoad\b/i, /\blizard\b/i, /\bsalamander\b/i, /\bnewt\b/i, /\bgecko\b/i, /\bchameleon\b/i, /\bbasilisk\b/i, /\bcockatrice\b/i, /\bdinosaur\b/i, /\btyrannosaur/i, /\braptor\b/i, /\btriceratops\b/i, /\bstegosaur/i, /\bankylosaur/i, /\bbrontosaur/i, /\bmonitor\b/i, /\bslurk\b/i],
    },
    {
        id: '动物:蜘蛛',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '蜘蛛',
        aliases: ['蜘蛛', '巨蜘蛛', '巨型蜘蛛', '毒蜘蛛', '蛛', '毒蛛', '黑寡妇', '狼蛛', '相移蜘蛛', '幽影蛛', '冰蛛', '火蛛', '蛛魔', '蛛化精灵'],
        enPatterns: [/\bspider\b/i, /\barachnid\b/i, /\btarantula\b/i, /\bdrider\b/i, /\bettercap\b/i, /\banadi\b/i],
    },
    {
        id: '动物:蝎蟹甲壳',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '蝎蟹甲虫螳螂',
        aliases: ['蝎', '蝎形', '蝎子', '巨蝎', '毒蝎', '蟹', '蟹形', '螃蟹', '巨蟹', '魔蟹', '龙虾', '虾', '螯虾', '甲虫', '巨甲虫', '兜虫', '独角仙', '锹形虫', '圣甲虫', '金龟子', '螳螂', '巨螳螂', '蜈蚣', '巨蜈蚣', '马陆', '蝗虫', '蚱蜢', '蟋蟀', '蟑螂', '蚁', '蚂蚁', '巨蚁', '蚁狮', '白蚁', '虱', '跳蚤', '节肢虫'],
        enPatterns: [/\bscorpion\b/i, /\bcrab\b/i, /\blobster\b/i, /\bshrimp\b/i, /\bbeetle\b/i, /\bscarab\b/i, /\bmantis\b/i, /\bcentipede\b/i, /\bmillipede\b/i, /\blocust\b/i, /\bcockroach\b/i, /\bant\b/i, /\bantlion\b/i, /\btermite\b/i, /\bchuul\b/i, /\bankhrav\b/i, /\bremorhaz\b/i, /\bcrawler\b/i],
    },
    {
        id: '动物:蜂蝶飞虫',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '蜂蝶蛾飞虫',
        aliases: ['蜂', '蜜蜂', '黄蜂', '胡蜂', '马蜂', '花蜂', '巨蜂', '蜂群', '蝶', '蝴蝶', '霞翼蝶', '蛾', '飞蛾', '巨蛾', '蚊', '巨蚊', '蜻蜓', '苍蝇', '巨蝇', '蝉', '萤火虫'],
        enPatterns: [/\bbee\b/i, /\bwasp\b/i, /\bhornet\b/i, /\bbutterfly\b/i, /\bmoth\b/i, /\bmosquito\b/i, /\bdragonfly\b/i, /\bfly\b/i, /\bflies\b/i, /\bcicada\b/i, /\bfirefly\b/i],
    },
    {
        id: '动物:鱼鲨鲸',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '鱼鲨鲸海豹',
        aliases: ['鱼', '巨鱼', '怪鱼', '食人鱼', '鲨', '鲨鱼', '巨齿鲨', '鲸', '鲸鱼', '虎鲸', '海豚', '海豹', '海象', '海狮', '海牛', '鳐', '鳐鱼', '蝠鲼', '鳗', '巨鳗', '电鳗', '海马', '灯笼鱼', '鮟鱇鱼'],
        enPatterns: [/\bfish\b/i, /\bshark\b/i, /\bwhale\b/i, /\borca\b/i, /\bdolphin\b/i, /\bseal\b/i, /\bwalrus\b/i, /\bmanatee\b/i, /\bmanta\b/i, /\bray\b/i, /\beel\b/i, /\bseahorse\b/i, /\bpiranha\b/i, /\bangler\b/i, /\bbarracuda\b/i],
    },
    {
        id: '动物:章鱼水母软体',
        monsterType: '野兽魔兽',
        tier: 'strict',
        label: '章鱼乌贼水母',
        aliases: ['章鱼', '巨章鱼', '八爪鱼', '乌贼', '鱿鱼', '巨型乌贼', '大王乌贼', '克拉肯', '海怪乌贼', '水母', '海葵', '巨蚌', '蛤', '蛤蜊', '海螺', '贝壳怪', '海星', '海胆'],
        enPatterns: [/\boctopus\b/i, /\bsquid\b/i, /\bkraken\b/i, /\bjellyfish\b/i, /\banemone\b/i, /\bclam\b/i, /\boyster\b/i, /\bnautilus\b/i, /\bstarfish\b/i, /\burchin\b/i],
    },

    // ================= 亡灵（严：按白骨/腐尸/幽灵三态切；巫妖中档） =================
    {
        id: '亡灵:骷髅',
        monsterType: '亡灵',
        tier: 'strict',
        label: '纯白骨骷髅',
        aliases: ['骷髅', '骸骨', '白骨', '骷髅兵', '骷髅战士', '骷髅骑士', '骷髅弓手', '骷髅法师', '骨兵', '骨骑', '骸骑', '无首骸骑', '骨犬', '骸犬', '骷髅犬', '骨龙', '亡灵龙', '骨兽', '骨魔', '骷髅鳄鱼', '万骨巨像', '半巫妖', '白骨守卫', '锈甲骷髅', '骨弓守卫'],
        enPatterns: [/\bskeleton\b/i, /\bskeletal\b/i, /\bbone\b/i, /\bskull\b/i, /\bdemilich\b/i, /\bgraveknight\b/i],
    },
    {
        id: '亡灵:腐尸',
        monsterType: '亡灵',
        tier: 'strict',
        label: '腐尸僵尸食尸鬼',
        aliases: ['僵尸', '丧尸', '食尸鬼', '尸鬼', '腐尸', '木乃伊', '尸妖', '活尸', '行尸', '血尸', '尸魔', '腐烂死尸', '干尸', '缝合尸', '尸傀', '缚灵尸', '尸王'],
        enPatterns: [/\bzombie\b/i, /\bghoul\b/i, /\bghast\b/i, /\bmummy\b/i, /\bwight\b/i, /\bdraugr\b/i, /\bcorpse\b/i, /\bshambler\b/i, /\bhusk\b/i, /\bmohrg\b/i, /\brevenant\b/i],
    },
    {
        id: '亡灵:幽灵',
        monsterType: '亡灵',
        tier: 'strict',
        label: '半透明幽灵怨灵',
        aliases: ['幽灵', '怨灵', '鬼魂', '魂魄', '女妖', '报丧女妖', '灵体', '亡魂', '幽魂', '冤魂', '鬼火', '暗影灵', '阴影', '阴魂', '魂灵', '幽影', '虚灵', '恶灵', '缚灵', '死灵幽影', '暗影潜伏者'],
        enPatterns: [/\bghost\b/i, /\bwraith\b/i, /\bspecter\b/i, /\bspectre\b/i, /\bbanshee\b/i, /\bphantom\b/i, /\bpoltergeist\b/i, /\bshadow\b/i, /\bspirit\b/i, /\bshade\b/i, /\bhaunt\b/i, /\bwill-o'-wisp\b/i, /\ballip\b/i, /\bpolong\b/i],
    },
    {
        id: '亡灵:巫妖',
        monsterType: '亡灵',
        tier: 'medium',
        nearGroup: '近亲:骸骨亡灵',
        label: '巫妖死灵法师',
        aliases: ['巫妖', '死灵法师', '骸骨法师', '骨巫', '墓誓骨巫', '亡灵法师', '大巫妖'],
        enPatterns: [/\blich\b/i, /\bnecromancer\b/i],
    },

    // ================= 元素（严：按元素属性切） =================
    ...VALID_ELEMENTS.map((el): BucketDefinition => ({
        id: `元素:${el}`,
        monsterType: '元素',
        tier: 'strict',
        elementKey: el,
        label: `${el}元素`,
        aliases: [
            `${el}元素`,
            `${el}元素灵`,
            `${el}巨灵`,
            ...(el === '火焰' ? ['火元素', '炎灵', '火灵', '火焰元素', '炉心炎灵', '熔岩元素', '熔脉元素', '伊夫利特', '火巨灵'] : []),
            ...(el === '寒冰' ? ['冰元素', '冰灵', '寒冰元素', '冰霜元素', '霜灵'] : []),
            ...(el === '水生' ? ['水元素', '水灵', '海洋元素', '海啸元素', '水巨灵', '玛利德'] : []),
            ...(el === '风' ? ['风元素', '气元素', '风灵', '风絮小灵', '气巨灵', '风暴元素', '灯神'] : []),
            ...(el === '雷电' ? ['雷元素', '电元素', '雷灵', '闪电元素', '雷霆元素'] : []),
            ...(el === '岩石' ? ['土元素', '岩元素', '地元素', '岩石元素', '山核巨灵', '土巨灵', '晶辉元素', '水晶元素', '沙元素'] : []),
            ...(el === '金属' ? ['金属元素', '铁元素', '金元素', '钢灵'] : []),
            ...(el === '暗影' ? ['暗元素', '暗影元素', '蚀光暗灵', '暗灵', '虚空元素'] : []),
            ...(el === '神圣' ? ['光元素', '圣光元素', '光灵', '辉光元素'] : []),
            ...(el === '植物' ? ['木元素', '自然元素', '木灵'] : []),
            ...(el === '剧毒' ? ['毒元素', '酸液元素', '剧毒元素'] : []),
            ...(el === '死灵' ? ['死灵元素', '负能量元素'] : []),
        ],
        enPatterns: [],
    })),

    // ================= 构装体（中：按造物材质切，同形态构装体可兜底） =================
    {
        id: '构装:金属发条',
        monsterType: '构装体',
        tier: 'medium',
        nearGroup: '近亲:构装体',
        label: '金属发条机械',
        aliases: ['铁魔像', '精金魔像', '黄铜魔像', '青铜魔像', '秘银魔像', '钢铁魔像', '金属魔像', '机械傀儡', '机关傀儡', '发条傀儡', '发条士兵', '活化盔甲', '机械人', '铁人', '自动机', '蜘蛛魔像', '黄铜魔蛛像', '发条蜘蛛', '发条龙', '发条蛇'],
        enPatterns: [/\bclockwork\b/i, /\bautomaton\b/i, /\biron golem\b/i, /\badamantine golem\b/i, /\bbrass\b/i, /\bbronze\b/i, /\banimated armor\b/i, /\bshield guardian\b/i],
    },
    {
        id: '构装:岩石雕像',
        monsterType: '构装体',
        tier: 'medium',
        nearGroup: '近亲:构装体',
        label: '岩石雕像黏土',
        aliases: ['石魔像', '岩石魔像', '黏土魔像', '泥塑魔像', '石像', '活体雕像', '雕像', '石像鬼', '大理石像', '陶俑'],
        enPatterns: [/\bstone golem\b/i, /\bclay golem\b/i, /\bstatue\b/i, /\bgargoyle\b/i, /\bterracotta\b/i, /\bcaryatid\b/i],
    },
    {
        id: '构装:晶石能量',
        monsterType: '构装体',
        tier: 'medium',
        nearGroup: '近亲:构装体',
        label: '晶石玻璃能量',
        aliases: ['冰魔像', '水晶魔像', '玻璃魔像', '宝石魔像', '秘法魔像', '符文魔像', '奥术构装'],
        enPatterns: [/\bice golem\b/i, /\bglass golem\b/i, /\bcrystal golem\b/i, /\balchemical golem\b/i, /\bobsidian\b/i],
    },
    {
        id: '构装:木偶血肉',
        monsterType: '构装体',
        tier: 'medium',
        nearGroup: '近亲:构装体',
        label: '木偶血肉活化器物',
        aliases: ['血肉魔像', '木魔像', '稻草人', '木偶', '人偶', '玩偶', '活化家具', '活化器物', '人造人', '炼金造物', '魔像', '傀儡', '构装体', '构装'],
        enPatterns: [/\bflesh golem\b/i, /\bwood golem\b/i, /\bscarecrow\b/i, /\bhomunculus\b/i, /\bdoll\b/i, /\bpuppet\b/i, /\banimated\b/i, /\bgolem\b/i, /\bconstruct\b/i],
    },

    // ================= 亚人怪物（中：按种族切，同生态近亲圈兜底） =================
    {
        id: '亚人:哥布林',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:矮小洞穴怪',
        label: '哥布林地精',
        aliases: ['哥布林', '地精', '大地精', '熊地精', '绿皮小鬼', '哥布林战士', '哥布林萨满', '哥布林射手', '哥布林王', '哥布林纵火者', '哥布林纵火犯', '哥布林突击兵'],
        enPatterns: [/\bgoblin\b/i, /\bhobgoblin\b/i, /\bbugbear\b/i],
    },
    {
        id: '亚人:狗头人',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:矮小洞穴怪',
        label: '狗头人',
        aliases: ['狗头人', '狗头人战士', '狗头人萨满', '狗头人法师', '狗头人斥候', '龙裔狗头人'],
        enPatterns: [/\bkobold\b/i],
    },
    {
        id: '亚人:洞穴小怪',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:矮小洞穴怪',
        label: '洞穴小怪与小魔',
        aliases: ['小魔鬼', '格雷姆林', '小妖魔', '螨妖', '莫洛克', '扼喉怪', '洞穴小怪', '地底矮怪', '小恶魔', '鬼怪小兵', '卡利格尼', '暗潜怪'],
        enPatterns: [/\bgremlin\b/i, /\bmitflit\b/i, /\bpugwampi\b/i, /\bmorlock\b/i, /\bchoker\b/i, /\bcaligni\b/i, /\bdero\b/i, /\bspriggan\b/i, /\bimp\b/i, /\bquasit\b/i, /\bxvart\b/i],
    },
    {
        id: '亚人:巨魔',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:高大重型亚人',
        label: '巨魔',
        aliases: ['巨魔', '山巨魔', '洞穴巨魔', '霜巨魔', '沼泽巨魔', '双头巨魔'],
        enPatterns: [/\btroll\b/i],
    },
    {
        id: '亚人:食人魔巨人',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:高大重型亚人',
        label: '食人魔与巨人',
        aliases: ['食人魔', '巨人', '山巨人', '丘陵巨人', '霜巨人', '火巨人', '石巨人', '云巨人', '风暴巨人', '独眼巨人', '双头巨人', '泰坦', '巨灵战士'],
        enPatterns: [/\bogre\b/i, /\bgiant\b/i, /\bcyclops\b/i, /\bettin\b/i, /\btitan\b/i, /\bfomorian\b/i],
    },
    {
        id: '亚人:豺狼人兽人怪',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:高大重型亚人',
        label: '豺狼人兽人牛头',
        aliases: ['豺狼人', '兽人怪', '野蛮兽人', '牛头人', '米诺陶', '猪头人', '半兽人怪', '鼠人怪', '乌德凡', '恶鬼武士', '鬼族'],
        enPatterns: [/\bgnoll\b/i, /\bkholo\b/i, /\bminotaur\b/i, /\burdefhan\b/i, /\boni\b/i, /\bboggard\b/i, /\borc\b/i],
    },
    {
        id: '亚人:蜥蜴人蛇人',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:鳞甲水生亚人',
        label: '蜥蜴人蛇人',
        aliases: ['蜥蜴人', '蛇人', '蛇身怪', '蛇发怪', '穴居蜥蜴人', '苏尔加斯', '蜥蜴战士', '蛇妖', '娜迦', '拉米亚', '美杜莎', '蛇发女妖', '半蛇人'],
        enPatterns: [/\blizardfolk\b/i, /\biruxi\b/i, /\bxulgath\b/i, /\btroglodyte\b/i, /\bserpentfolk\b/i, /\bnaga\b/i, /\bmedusa\b/i, /\blamia\b/i, /\byuan-ti\b/i],
    },
    {
        id: '亚人:鱼人海怪',
        monsterType: '亚人怪物',
        tier: 'medium',
        nearGroup: '近亲:鳞甲水生亚人',
        label: '鱼人海怪',
        aliases: ['鱼人', '鱼人怪', '寇涛鱼人', '斯库姆', '蛙人', '深潜者', '沙华鱼人', '海妖', '人鱼怪', '海魔'],
        enPatterns: [/\bskum\b/i, /\bkuo-toa\b/i, /\bsahuagin\b/i, /\bdeep one\b/i, /\bmerfolk\b/i, /\btriton\b/i, /\bsea hag\b/i, /\bcecilia\b/i, /\bgrindylow\b/i],
    },

    // ================= 龙类（中/松：按色系/元素分，同形态龙类可兜底） =================
    {
        id: '龙:红火龙',
        monsterType: '龙类',
        tier: 'medium',
        nearGroup: '近亲:龙类',
        label: '红龙与炎龙',
        aliases: ['红龙', '火龙', '赤龙', '火焰飞龙', '熔岩龙', '熔岩地龙', '炎龙'],
        enPatterns: [/\bred dragon\b/i, /\bflame drake\b/i, /\bmagma dragon\b/i, /\bember\b.*\bdragon\b/i],
    },
    {
        id: '龙:白冰龙',
        monsterType: '龙类',
        tier: 'medium',
        nearGroup: '近亲:龙类',
        label: '白龙与冰龙',
        aliases: ['白龙', '冰龙', '霜龙', '寒冰龙', '雪龙'],
        enPatterns: [/\bwhite dragon\b/i, /\bfrost drake\b/i, /\bice dragon\b/i, /\bice linnorm\b/i],
    },
    {
        id: '龙:蓝雷水龙',
        monsterType: '龙类',
        tier: 'medium',
        nearGroup: '近亲:龙类',
        label: '蓝龙雷龙海龙',
        aliases: ['蓝龙', '雷龙', '风暴龙', '海龙', '水龙', '潮汐龙', '天龙'],
        enPatterns: [/\bblue dragon\b/i, /\bsea dragon\b/i, /\bsky dragon\b/i, /\bbrine dragon\b/i, /\bcloud dragon\b/i, /\bstorm\b.*\bdragon\b/i],
    },
    {
        id: '龙:绿毒森龙',
        monsterType: '龙类',
        tier: 'medium',
        nearGroup: '近亲:龙类',
        label: '绿龙森林龙毒龙',
        aliases: ['绿龙', '毒龙', '森林龙', '翡翠龙', '酸液龙', '沼泽龙'],
        enPatterns: [/\bgreen dragon\b/i, /\bforest dragon\b/i, /\bacid\b.*\bdrake\b/i, /\bjungle drake\b/i],
    },
    {
        id: '龙:黑暗影龙',
        monsterType: '龙类',
        tier: 'medium',
        nearGroup: '近亲:龙类',
        label: '黑龙与暗影龙',
        aliases: ['黑龙', '暗影龙', '黑曜龙', '冥界龙', '幽影龙', '深渊龙', '魔龙'],
        enPatterns: [/\bblack dragon\b/i, /\bumbral dragon\b/i, /\bunderworld dragon\b/i, /\bshadow\b.*\bdragon\b/i, /\bdiabolic dragon\b/i],
    },
    {
        id: '龙:金属圣龙',
        monsterType: '龙类',
        tier: 'medium',
        nearGroup: '近亲:龙类',
        label: '金银铜金属龙',
        aliases: ['金龙', '银龙', '青铜龙', '赤铜龙', '黄铜龙', '金属龙', '光龙', '圣龙', '水晶龙'],
        enPatterns: [/\bgold dragon\b/i, /\bsilver dragon\b/i, /\bbronze dragon\b/i, /\bcopper dragon\b/i, /\bbrass dragon\b/i, /\bcrystal dragon\b/i, /\bsovereign dragon\b/i],
    },
    {
        id: '龙:综合龙类',
        monsterType: '龙类',
        tier: 'loose',
        nearGroup: '近亲:龙类',
        label: '飞龙亚龙地龙',
        aliases: ['龙', '巨龙', '真龙', '古龙', '雏龙', '幼龙', '飞龙', '双足飞龙', '亚龙', '地龙', '土龙', '林诺姆', '伪龙', '妖精龙', '龙兽', '翼龙兽'],
        enPatterns: [/\bdragon\b/i, /\bwyvern\b/i, /\bdrake\b/i, /\blinnorm\b/i, /\bwyrm\b/i, /\bjabberwock\b/i],
    },

    // ================= 异怪（松：拆史莱姆 / 宝箱拟态 / 触手多眼） =================
    {
        id: '异怪:史莱姆',
        monsterType: '异怪',
        tier: 'loose',
        label: '史莱姆软泥',
        aliases: ['史莱姆', '黏液怪', '软泥怪', '软泥', '泥怪', '浆怪', '果冻怪', '凝胶怪', '胶质怪', '凝胶方块', '星砂史莱姆', '融衣黏胶史莱姆', '流铁浆怪', '黑布丁', '赭冻怪'],
        enPatterns: [/\bslime\b/i, /\booze\b/i, /\bjelly\b/i, /\bpudding\b/i, /\bplasm\b/i, /\bgelatinous\b/i],
    },
    {
        id: '异怪:宝箱拟态',
        monsterType: '异怪',
        tier: 'loose',
        label: '宝箱拟态',
        aliases: ['宝箱怪', '拟态怪', '拟态宝箱怪', '吞陷拟态宝箱怪', '变形怪'],
        enPatterns: [/\bmimic\b/i],
    },
    {
        id: '异怪:触手多眼',
        monsterType: '异怪',
        tier: 'loose',
        label: '触手多眼异怪',
        aliases: ['触手怪', '异怪', '畸变体', '畸变怪', '克苏鲁怪', '多眼怪', '魔眼', '催眠魔眼', '眼魔', '眼球怪', '漂浮眼球', '大脑怪', '噬脑怪', '夺心魔', '絮语魔怪', '修格斯', '阿波利斯', '食腐兽', '披风怪', '绳魔', '触须怪', '肉团怪', '畸形怪', '深渊异形', '暗影异形'],
        enPatterns: [/\baberration\b/i, /\btentacle\b/i, /\bshoggoth\b/i, /\bgibbering\b/i, /\botyugh\b/i, /\baboleth\b/i, /\bbehir\b/i, /\broper\b/i, /\bcloaker\b/i, /\bflumph\b/i, /\bgug\b/i, /\bintellect devourer\b/i, /\bmind flayer\b/i, /\bdarkmantle\b/i, /\bdestrachan\b/i, /\bdrakauthix\b/i, /\bfaceless\b/i],
    },

    // ================= 植物菌类（松：拆树藤花妖 / 蘑菇菌类） =================
    {
        id: '植物:树藤花妖',
        monsterType: '植物菌类',
        tier: 'loose',
        label: '树精花妖藤蔓',
        aliases: ['树精', '树人', '古树精', '树妖', '莱西', '花妖', '食人花', '藤蔓怪', '藤怪', '荆棘怪', '曼德拉草', '蔓生怪', '沼泽蔓怪', '植物怪', '捕蝇草怪', '荆棘兽', '枯木怪'],
        enPatterns: [/\btreant\b/i, /\bleshy\b/i, /\bplant\b/i, /\bvine\b/i, /\bdryad\b/i, /\bmandragora\b/i, /\bshambling mound\b/i, /\bthorny\b/i, /\bbramble\b/i, /\bflytrap\b/i, /\bweed\b/i, /\bsprigjack\b/i, /\barboreal\b/i],
    },
    {
        id: '植物:蘑菇菌类',
        monsterType: '植物菌类',
        tier: 'loose',
        label: '蘑菇真菌',
        aliases: ['蘑菇怪', '蘑菇人', '蘑菇', '真菌怪', '菌人', '菌丝怪', '孢子怪', '毒菇怪', '紫蕈'],
        enPatterns: [/\bfungus\b/i, /\bfungal\b/i, /\bmushroom\b/i, /\bmyceloid\b/i, /\bspore\b/i, /\bviolet fungus\b/i, /\bbasidirond\b/i, /\bphycomid\b/i],
    },

    // ================= 恶魔魔鬼（松：第 2 层形态即够） =================
    {
        id: '恶魔魔鬼',
        monsterType: '恶魔魔鬼',
        tier: 'loose',
        label: '恶魔与魔鬼',
        aliases: ['恶魔', '魔鬼', '深渊恶魔', '炼狱魔鬼', '炎魔', '巴洛炎魔', '魅魔', '欲魔', '暗影欲魔', '魔魂', '锁链魔', '深渊领主', '炼狱领主', '罗刹', '修罗', '魔裔怪', '邪魔', '恶鬼', '魔神', '大魔鬼', '角魔', '骨魔', '冰魔', '火魔', '影魔', '翼魔', '魔怪'],
        enPatterns: [/demon\b/i, /devil\b/i, /daemon\b/i, /\bfiend\b/i, /\brak[cs]hasa\b/i, /\bqlippoth\b/i, /\bbalor\b/i, /\bsuccubus\b/i, /\basura\b/i, /\bvelstrac\b/i, /\bkyton\b/i, /\bmarilith\b/i, /\bvrock\b/i, /\bglabrezu\b/i, /\bpit fiend\b/i, /\berinyes\b/i, /\bhellcat\b/i],
    },

    // ================= 精类（松：第 2 层形态即够） =================
    {
        id: '妖精精类',
        monsterType: '精类',
        tier: 'loose',
        label: '妖精自然精类',
        aliases: ['妖精', '精类', '小精灵', '小妖精', '仙女', '水精', '树仙', '皮克精', '红帽精', '鬼婆', '夜巫', '沼泽女巫', '半羊人', '萨提尔', '自然精灵', '天使', '神裔', '圣灵', '圣使', '神使', '风精'],
        enPatterns: [/\bfey\b/i, /\bfairy\b/i, /\bpixie\b/i, /\bsprite\b/i, /\bnymph\b/i, /\bredcap\b/i, /\bhag\b/i, /\bsatyr\b/i, /\bbrownie\b/i, /\barchon\b/i, /\bangel\b/i, /\bazata\b/i, /\baeon\b/i, /\bagathion\b/i, /\bcelestial\b/i, /\bvalkyrie\b/i],
    },
];

export const BUCKET_BY_ID = new Map(BUCKET_DEFINITIONS.map(def => [def.id, def]));

export const LOOSE_TYPE_DEFAULT_BUCKET = new Map([
    ['龙类', '龙:综合龙类'],
    ['恶魔魔鬼', '恶魔魔鬼'],
    ['构装体', '构装:木偶血肉'],
    ['异怪', '异怪:触手多眼'],
    ['植物菌类', '植物:树藤花妖'],
    ['精类', '妖精精类'],
]);

// 中文常见职业/头衔/强度后缀（剥离后再看本体词）
const STRIPPABLE_SUFFIXES = [
    '首领', '领主', '酋长', '统领', '头目', '精英', '冠军', '霸主', '主宰',
    '战士', '骑士', '法师', '萨满', '祭司', '牧师', '射手', '弓手', '弓箭手',
    '刺客', '盗贼', '斥候', '侦察兵', '潜伏者', '潜行者', '伏击者', '暗杀者', '猎手', '猎人', '游侠', '掠夺者', '折磨者',
    '卫兵', '守卫', '护卫', '哨兵', '士兵', '突击兵',
    '纵火者', '纵火犯', '战歌者', '巫医', '术士', '巫师', '拾荒者', '教徒', '鞭手', '佣兵',
    '幼体', '幼崽', '雏体', '成年体', '成体', '古体', '巨兽', '魔兽', '魔物', '怪物', '王', '后', '怪', '兽', '魔',
].sort((a, b) => b.length - a.length);

// 中文末尾字碰巧撞上其他动物词根的独立物种，禁止做尾词误匹配
const SUFFIX_FALSE_FRIENDS = [
    '长颈鹿', '袋鼠', '熊猫', '大熊猫', '小熊猫', '浣熊', '水豚', '羊驼', '树懒', '考拉', '鸭嘴兽', '食蚁兽',
];

const EXACT_ALIAS_MAP = new Map<string, BucketDefinition>();
const SUFFIX_ROOTS: Array<{ root: string; def: BucketDefinition }> = [];

for (const def of BUCKET_DEFINITIONS) {
    for (const rawAlias of def.aliases) {
        const alias = normalizeText(rawAlias);
        if (!alias) continue;
        if (!EXACT_ALIAS_MAP.has(alias)) {
            EXACT_ALIAS_MAP.set(alias, def);
        }
        SUFFIX_ROOTS.push({ root: alias, def });
    }
}
SUFFIX_ROOTS.sort((a, b) => b.root.length - a.root.length);

export function normalizeText(value: unknown): string {
    return typeof value === 'string' ? value.trim().normalize('NFKC') : '';
}

export function normalizeMonsterType(value: unknown): string {
    const text = normalizeText(value);
    return CATEGORY_TO_MONSTER_TYPE.get(text) ?? '';
}

export function normalizeElement(value: unknown): string {
    const text = normalizeText(value);
    return ELEMENT_SYNONYMS.get(text) ?? '';
}

export function normalizeElements(values: unknown): string[] {
    const list = Array.isArray(values) ? values : [values];
    const out = new Set<string>();
    for (const item of list) {
        const mapped = normalizeElement(item);
        if (mapped) out.add(mapped);
    }
    return [...out];
}

export function normalizeRole(value: unknown): string {
    const text = normalizeText(value);
    return ROLE_SYNONYMS.get(text) ?? '';
}

export function normalizeRoles(values: unknown): string[] {
    const list = Array.isArray(values) ? values : [values];
    const out = new Set<string>();
    for (const item of list) {
        const mapped = normalizeRole(item);
        if (mapped) out.add(mapped);
    }
    return [...out];
}

export function normalizeSize(value: unknown): string {
    const text = normalizeText(value);
    return SIZE_SYNONYMS.get(text) ?? '';
}

/**
 * 规范化身体形态：对「龙类」映射到专属的 有翼龙 / 无翼陆龙 / 长身游龙，不再出现「蛇虫长条」。
 */
export function normalizeBodyFormForType(monsterType: string, rawForm: unknown, hintText = ''): string {
    const form = normalizeText(rawForm);
    if (monsterType === '龙类') {
        if (form === '有翼龙' || form === '有翼飞行') return '有翼龙';
        if (form === '无翼陆龙' || form === '陆龙' || form === '兽形') return '无翼陆龙';
        if (form === '长身游龙' || form === '游龙' || form === '东方龙' || form === '蛇虫长条') return '长身游龙';
        if (/林诺姆|海龙|东方龙|森林龙|天龙|蛇形|长身|无翼.*盘绕/.test(hintText)) return '长身游龙';
        if (/地龙|土龙|亚龙/.test(hintText) && !/翼|飞/.test(hintText)) return '无翼陆龙';
        return '有翼龙';
    }
    return form;
}

export function areBodyFormsCompatible(monsterType: string, bucketId: string, queryForm: string, entryForm: string): boolean {
    if (!queryForm || !entryForm) return true;
    const normQuery = normalizeBodyFormForType(monsterType, queryForm);
    const normEntry = normalizeBodyFormForType(monsterType, entryForm);
    if (normQuery === normEntry) return true;

    // 龙类：西方龙四足站地展翼时，模型可能标兽形或有翼飞行，允许 有翼龙 ↔ 无翼陆龙 互通
    if (monsterType === '龙类') {
        return (normQuery === '有翼龙' && normEntry === '无翼陆龙')
            || (normQuery === '无翼陆龙' && normEntry === '有翼龙');
    }
    // 幽灵与纯元素：常呈半人形半雾气，允许 人形 ↔ 无定形 互通
    if (bucketId === '亡灵:幽灵' || monsterType === '元素') {
        const set = new Set(['人形', '无定形']);
        if (set.has(normQuery) && set.has(normEntry)) return true;
    }
    return false;
}

function stripTrailingModifiers(term: string): string {
    let current = term;
    for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        for (const suffix of STRIPPABLE_SUFFIXES) {
            if (current.length > suffix.length && current.endsWith(suffix)) {
                if (EXACT_ALIAS_MAP.has(current)) return current;
                const candidate = current.slice(0, -suffix.length);
                if (candidate.length >= 1) {
                    current = candidate;
                    changed = true;
                    break;
                }
            }
        }
        if (!changed) break;
    }
    return current;
}

interface SpeciesMatchHit {
    def: BucketDefinition;
    matchedBy: 'exact' | 'stripped' | 'suffix';
    term: string;
}

function matchSingleSpeciesTerm(rawTerm: unknown, restrictType = ''): SpeciesMatchHit | null {
    const term = normalizeText(rawTerm);
    if (!term) return null;

    const matchesType = (def: BucketDefinition) => !restrictType || def.monsterType === restrictType;

    // 1. 整词精确匹配
    const exact = EXACT_ALIAS_MAP.get(term);
    if (exact && matchesType(exact)) return { def: exact, matchedBy: 'exact', term };

    // 2. 剥离职业/头衔后缀后精确匹配
    const stripped = stripTrailingModifiers(term);
    if (stripped !== term) {
        const afterStrip = EXACT_ALIAS_MAP.get(stripped);
        if (afterStrip && matchesType(afterStrip)) return { def: afterStrip, matchedBy: 'stripped', term: stripped };
    }

    // 3. 假朋友词防护
    for (const bad of SUFFIX_FALSE_FRIENDS) {
        if (term.endsWith(bad) || stripped.endsWith(bad)) return null;
    }

    // 4. 尾词中心语匹配
    for (const target of (stripped !== term ? [stripped, term] : [term])) {
        for (const { root, def } of SUFFIX_ROOTS) {
            if (!matchesType(def)) continue;
            if (target.length > root.length && target.endsWith(root)) {
                return { def, matchedBy: 'suffix', term: root };
            }
        }
    }

    return null;
}

function inferConstructSubBucket(text: string, elements: readonly string[]): string {
    if (elements.includes('金属') || /黄铜|青铜|黑铁|钢铁|精金|秘银|金属|铁|发条|机械|机关|齿轮|盔甲|装甲/.test(text)) {
        return '构装:金属发条';
    }
    if (elements.includes('岩石') || /石像|岩石|大理石|石头|黏土|泥塑|雕像|陶俑|碎石/.test(text)) {
        return '构装:岩石雕像';
    }
    if (elements.includes('寒冰') || /水晶|晶石|玻璃|冰魔像|宝石|符文|秘法|奥术/.test(text)) {
        return '构装:晶石能量';
    }
    return '构装:木偶血肉';
}

function inferDragonSubBucket(text: string, elements: readonly string[]): string {
    if (elements.includes('火焰') || /红龙|赤龙|火龙|火焰|熔岩|炎|红鳞|赤红/.test(text)) return '龙:红火龙';
    if (elements.includes('寒冰') || /白龙|冰龙|霜龙|寒冰|雪|白鳞/.test(text)) return '龙:白冰龙';
    if (elements.includes('雷电') || elements.includes('水生') || /蓝龙|雷龙|风暴|海龙|水龙|蓝鳞|天龙/.test(text)) return '龙:蓝雷水龙';
    if (elements.includes('剧毒') || elements.includes('植物') || /绿龙|毒龙|森林龙|翡翠|酸液|绿鳞/.test(text)) return '龙:绿毒森龙';
    if (elements.includes('暗影') || /黑龙|暗影|黑曜|冥界|深渊|黑鳞|魔龙/.test(text)) return '龙:黑暗影龙';
    if (elements.includes('金属') || elements.includes('神圣') || /金龙|银龙|青铜|赤铜|黄铜|金属|圣龙|水晶龙/.test(text)) return '龙:金属圣龙';
    return '龙:综合龙类';
}

function inferUndeadSubBucket(text: string): string | null {
    if (/巫妖|死灵法师|骨巫|亡灵法师/.test(text)) return '亡灵:巫妖';
    if (/骷髅|骸骨|白骨|骨骼|骨龙|骨犬|骸犬|骸骑|骸鳄|半巫妖/.test(text)) return '亡灵:骷髅';
    if (/僵尸|丧尸|食尸鬼|尸鬼|腐尸|木乃伊|尸妖|腐烂|腐皮|腐朽/.test(text)) return '亡灵:腐尸';
    if (/幽灵|怨灵|女妖|灵体|鬼魂|魂魄|虚影|半透明|幽魂|鬼火|暗影潜伏者|火焰亡灵/.test(text)) return '亡灵:幽灵';
    return null;
}

function inferAberrationSubBucket(text: string): string {
    if (/史莱姆|黏液|软泥|泥怪|浆怪|果冻|凝胶|胶质|树液怪/.test(text)) return '异怪:史莱姆';
    if (/宝箱怪|拟态|变形怪/.test(text)) return '异怪:宝箱拟态';
    return '异怪:触手多眼';
}

function inferPlantSubBucket(text: string): string {
    if (/蘑菇|真菌|菌人|菌丝|孢子|毒菇|紫蕈/.test(text)) return '植物:蘑菇菌类';
    return '植物:树藤花妖';
}

function inferMonsterTypeFromSpecies(speciesList: readonly string[], elements: readonly string[]): string {
    const joined = speciesList.join(' ');
    // 材质外壳优先：构装 / 亡灵 / 元素 先于普通动物词
    if (/魔像|傀儡|发条|机械|机关|雕像|构装|活化|魔蛛像|石像/.test(joined)) return '构装体';
    if (inferUndeadSubBucket(joined)) return '亡灵';
    if (/元素|炎灵|水灵|风灵|岩灵|暗灵|光灵|巨灵/.test(joined)) return '元素';

    const hits = speciesList
        .map(term => matchSingleSpeciesTerm(term))
        .filter((hit): hit is SpeciesMatchHit => hit !== null);
    const chosen = hits.find(h => h.matchedBy === 'exact' || h.matchedBy === 'stripped') ?? hits[0];
    if (chosen) return chosen.def.monsterType;

    if (elements.length && /灵$/.test(joined)) return '元素';
    return '';
}

export interface ResolveMonsterQueryParams {
    species?: readonly string[] | string;
    category?: string;
    elements?: readonly string[] | string;
    features?: readonly string[] | string;
}

/**
 * 核心查询路由（严格遵守：第 1 层类型红线 → 第 3 层按类型专属切一刀）
 * 返回 { monsterType, bucketId, tier, nearGroup, fromTypeFallback, matchedTerm } 或 null
 */
export function resolveMonsterQuery({ species = [], category = '', elements = [], features = [] }: ResolveMonsterQueryParams): MonsterQueryResolution | null {
    const speciesList = (Array.isArray(species) ? species : [species])
        .map(normalizeText)
        .filter(Boolean);
    const normElements = normalizeElements(elements);
    const featureList = (Array.isArray(features) ? features : [features]).map(normalizeText).filter(Boolean);
    const allText = [...speciesList, ...featureList].join(' ');

    // 第 1 层：锁定怪物类型（有明确怪物大类就绝不跨界！）
    let monsterType = normalizeMonsterType(category);
    if (!monsterType) {
        monsterType = inferMonsterTypeFromSpecies(speciesList, normElements);
    }
    if (!monsterType) return null;

    // 第 3 层：按 monsterType 走各自专属的切分规则
    if (monsterType === '构装体') {
        const bucketId = inferConstructSubBucket(allText, normElements);
        const def = BUCKET_BY_ID.get(bucketId);
        if (!def) return null;
        return {
            monsterType,
            bucketId: def.id,
            tier: def.tier,
            nearGroup: def.nearGroup ?? '近亲:构装体',
            fromTypeFallback: false,
            matchedTerm: def.label,
        };
    }

    if (monsterType === '亡灵') {
        const subId = inferUndeadSubBucket(allText);
        if (!subId) return null; // 亡灵未指明骨/尸/灵/巫妖，严档留空
        const def = BUCKET_BY_ID.get(subId);
        if (!def) return null;
        return {
            monsterType,
            bucketId: def.id,
            tier: def.tier,
            nearGroup: def.nearGroup ?? null,
            fromTypeFallback: false,
            matchedTerm: def.label,
        };
    }

    if (monsterType === '元素') {
        for (const term of speciesList) {
            const hit = matchSingleSpeciesTerm(term, '元素');
            if (hit) {
                return {
                    monsterType,
                    bucketId: hit.def.id,
                    tier: hit.def.tier,
                    nearGroup: null,
                    fromTypeFallback: false,
                    matchedTerm: hit.term,
                };
            }
        }
        const firstElement = normElements[0];
        if (firstElement && BUCKET_BY_ID.has(`元素:${firstElement}`)) {
            const def = BUCKET_BY_ID.get(`元素:${firstElement}`);
            if (!def) return null;
            return {
                monsterType,
                bucketId: def.id,
                tier: def.tier,
                nearGroup: null,
                fromTypeFallback: false,
                matchedTerm: firstElement,
            };
        }
        return null; // 纯元素没指明属性，严档留空
    }

    if (monsterType === '龙类') {
        const bucketId = inferDragonSubBucket(allText, normElements);
        const def = BUCKET_BY_ID.get(bucketId);
        if (!def) return null;
        return {
            monsterType,
            bucketId: def.id,
            tier: def.tier,
            nearGroup: def.nearGroup ?? '近亲:龙类',
            fromTypeFallback: bucketId === '龙:综合龙类' && !speciesList.some(s => /龙|林诺姆/.test(s)),
            matchedTerm: def.label,
        };
    }

    if (monsterType === '异怪') {
        const bucketId = inferAberrationSubBucket(allText);
        const def = BUCKET_BY_ID.get(bucketId);
        if (!def) return null;
        const hasSpecificSpecies = speciesList.some(s => matchSingleSpeciesTerm(s, '异怪'));
        return {
            monsterType,
            bucketId: def.id,
            tier: def.tier,
            nearGroup: null,
            fromTypeFallback: !hasSpecificSpecies && bucketId === '异怪:触手多眼',
            matchedTerm: def.label,
        };
    }

    if (monsterType === '植物菌类') {
        const bucketId = inferPlantSubBucket(allText);
        const def = BUCKET_BY_ID.get(bucketId);
        if (!def) return null;
        return {
            monsterType,
            bucketId: def.id,
            tier: def.tier,
            nearGroup: null,
            fromTypeFallback: false,
            matchedTerm: def.label,
        };
    }

    if (monsterType === '恶魔魔鬼' || monsterType === '精类') {
        const defaultBucket = LOOSE_TYPE_DEFAULT_BUCKET.get(monsterType);
        const def = defaultBucket ? BUCKET_BY_ID.get(defaultBucket) : undefined;
        if (!def) return null;
        const hasSpecific = speciesList.some(s => matchSingleSpeciesTerm(s, monsterType));
        return {
            monsterType,
            bucketId: def.id,
            tier: def.tier,
            nearGroup: null,
            fromTypeFallback: !hasSpecific,
            matchedTerm: def.label,
        };
    }

    // 野兽魔兽（严）与 亚人怪物（中）：严格在当前 monsterType 内做物种解析，绝不跨类型！
    const hits = speciesList
        .map(term => ({ term, hit: matchSingleSpeciesTerm(term, monsterType) }))
        .filter((item): item is { term: string; hit: SpeciesMatchHit } => item.hit !== null);
    const chosen = hits.find(item => item.hit.matchedBy === 'exact' || item.hit.matchedBy === 'stripped') ?? hits[0];
    if (chosen) {
        return {
            monsterType,
            bucketId: chosen.hit.def.id,
            tier: chosen.hit.def.tier,
            nearGroup: chosen.hit.def.nearGroup ?? null,
            fromTypeFallback: false,
            matchedTerm: chosen.hit.term,
        };
    }

    // 野兽魔兽未命中具体科属 → 严档直接留空；亚人怪物未命中具体族系 → 留空
    return null;
}

// 向后兼容旧测试名称
export function resolveMonsterQueryBucket(params: ResolveMonsterQueryParams): MonsterQueryResolution | null {
    return resolveMonsterQuery(params);
}

/**
 * 方案 C 体型推导（旧图不重跑）：
 * 1) 优先从已有文字里提取明确大小词；
 * 2) 没提时仅对体型常识极明确的物种补先验（巨人/古龙/猛犸→大型；哥布林/狗头人/小妖精/蜂/鼠→小型）；
 * 3) 拿不准的一律留 null（不瞎猜，第 4 层软排序保持中性）。
 */
export function inferSizeSchemeC({ text = '', nameEn = '', monsterType = '', buckets = [] }: {
    text?: string;
    nameEn?: string;
    monsterType?: string;
    buckets?: readonly string[];
}): string | null {
    const combined = `${text} ${nameEn}`;

    // 1. 明确文本提示优先（幼年/雏/迷你 优先于 龙类/巨兽 常识）
    if (/幼年|幼体|雏龙|幼龙|雏体|迷你|微型|矮小|娇小|纤小|细小|小巧|\bwyrmling\b|\bhatchling\b|\btiny\b|\bsmall\b|\byoung\b/i.test(combined)) {
        return '小型';
    }
    if (/庞大|巨型|庞然|硕大|超巨|体型庞大|魁梧高大|高大壮实|泰坦|古龙|成年.*龙|\badult\b|\bancient\b|\bgiant\b|\bhuge\b|\bgargantuan\b|\bcolossus\b|\btitan\b/i.test(combined)) {
        return '大型';
    }

    // 2. 高置信物种常识先验（仅极明确的大小端）
    if (buckets.includes('亚人:食人魔巨人') || buckets.includes('亚人:巨魔')
        || /猛犸|大象|犀牛|巨犀|河马|鲸鱼|克拉肯|万骨巨像|山核巨灵/.test(combined)) {
        return '大型';
    }
    if (monsterType === '龙类' && !/伪龙|妖精龙|雏|幼|\bpseudodragon\b|\bfaerie dragon\b/i.test(combined)) {
        return '大型';
    }
    if (buckets.includes('亚人:狗头人') || buckets.includes('亚人:洞穴小怪') || buckets.includes('动物:蜂蝶飞虫')) {
        return '小型';
    }
    if (buckets.includes('亚人:哥布林') && !/大地精|熊地精|\bhobgoblin\b|\bbugbear\b/i.test(combined)) {
        return '小型';
    }
    if (/小精灵|小妖精|皮克精|红帽|老鼠|松鼠|仓鼠|兔子|蝙蝠|\bpixie\b|\bsprite\b|\bimp\b|\bquasit\b/i.test(combined)) {
        return '小型';
    }

    // 3. 其余拿不准的一律留空 null
    return null;
}

/**
 * 为图库中的一条怪物记录归类：输出 { monsterType, buckets, tier, nearGroups }
 */
export function classifyMonsterRecord({
    names = [],
    nameEn = '',
    category = '',
    elements = [],
    keywords = [],
    visualIdentity = '',
    description = '',
    skinColor = '',
}: {
    names?: readonly string[];
    nameEn?: string;
    category?: string;
    elements?: readonly string[];
    keywords?: readonly string[];
    visualIdentity?: string;
    description?: string;
    skinColor?: string;
}): MonsterRecordClassification {
    const normElements = normalizeElements(elements);
    const cleanNames = names.map(normalizeText).filter(Boolean);
    const enText = normalizeText(nameEn);
    const combinedText = [cleanNames.join(' '), skinColor, visualIdentity, keywords.join(' '), description].join(' ');

    // 第 1 层：确定主 monsterType（材质外壳优先于动物外形！）
    let monsterType = normalizeMonsterType(category);
    if (!monsterType) {
        const isConstruct = /\bclockwork\b|\bgolem\b|\bconstruct\b|\bautomaton\b|\banimated\b|\bgargoyle\b|\bhomunculus\b|\bscarecrow\b|\bstatue\b|\bcolossus\b|\bshield guardian\b|\bsoulbound\b/i.test(enText)
            || /构装体|魔像|傀儡|发条|机关|雕像|活化|石像鬼|自动机|挖掘机械/.test(`${cleanNames.join(' ')} ${visualIdentity} ${keywords.join(' ')}`);
        const isUndead = /\bskeleton\b|\bskeletal\b|\bzombie\b|\bghoul\b|\bghast\b|\bmummy\b|\bwight\b|\bghost\b|\bwraith\b|\bspecter\b|\bspectre\b|\bbanshee\b|\blich\b|\bdemilich\b|\bgraveknight\b|\bdraugr\b|\bphantom\b|\bpoltergeist\b|\brevenant\b|\bpolong\b|\bundead\b/i.test(enText)
            || /亡灵|骷髅|骸骨|僵尸|食尸鬼|木乃伊|幽灵|怨灵|女妖|巫妖|腐皮|腐朽皮肤/.test(`${cleanNames.join(' ')} ${visualIdentity} ${keywords.join(' ')}`);
        const isElemental = /\belemental\b|\bmephit\b|\bgenie\b|\befreet|\bdjinn|\bshaitan|\bmarid/i.test(enText)
            || cleanNames.some(n => /元素|炎灵|水灵|风灵|岩灵|暗灵|光灵|巨灵/.test(n));
        const isDragon = (/\bdragon\b|\bwyvern\b|\bdrake\b|\blinnorm\b|\bwyrm\b/i.test(enText) && !/\bdragon turtle\b/i.test(enText))
            || /龙类|巨龙|飞龙|亚龙|林诺姆|红龙|蓝龙|绿龙|黑龙|白龙|金龙|银龙|铜龙|森林龙|海龙|地龙/.test(`${cleanNames.join(' ')} ${keywords.join(' ')}`);
        const isFiend = /demon\b|devil\b|daemon\b|\bfiend\b|\brak[cs]hasa\b|\bqlippoth\b|\bbalor\b|\bsuccubus\b|\basura\b|\bvelstrac\b|\bkyton\b|\bmarilith\b|\bvrock\b|\bglabrezu\b|\bpit fiend\b|\berinyes\b/i.test(enText)
            || /恶魔|魔鬼|炎魔|魅魔|深渊领主|炼狱|罗刹|锁链魔/.test(`${cleanNames.join(' ')} ${visualIdentity} ${keywords.join(' ')}`);
        const isPlant = /\btreant\b|\bleshy\b|\bfungus\b|\bfungal\b|\bmushroom\b|\bmyceloid\b|\bplant\b|\bdryad\b|\bmandragora\b|\bshambling mound\b|\bsprigjack\b|\barboreal\b/i.test(enText)
            || /树精|树人|莱西|花妖|食人花|蘑菇|真菌|菌人|植物精灵/.test(`${cleanNames.join(' ')} ${visualIdentity} ${keywords.join(' ')}`);
        const isAberration = /\bslime\b|\booze\b|\bjelly\b|\bpudding\b|\bplasm\b|\bmimic\b|\baberration\b|\bshoggoth\b|\bgibbering\b|\botyugh\b|\baboleth\b|\bbehir\b|\broper\b|\bcloaker\b|\bflumph\b|\bgug\b/i.test(enText)
            || /异怪|史莱姆|软泥|浆怪|黏液怪|宝箱怪|拟态怪|触手怪|魔眼|絮语魔怪|树液怪/.test(`${cleanNames.join(' ')} ${visualIdentity} ${keywords.join(' ')}`);
        const isFey = /\bfey\b|\bfairy\b|\bpixie\b|\bsprite\b|\bnymph\b|\bredcap\b|\bhag\b|\bsatyr\b|\barchon\b|\bangel\b|\bazata\b|\baeon\b|\bagathion\b|\bcelestial\b/i.test(enText)
            || /精类|妖精|小精灵|仙女|鬼婆|天使|圣灵/.test(`${cleanNames.join(' ')} ${visualIdentity} ${keywords.join(' ')}`);

        if (isConstruct) monsterType = '构装体';
        else if (isUndead) monsterType = '亡灵';
        else if (isElemental) monsterType = '元素';
        else if (isDragon) monsterType = '龙类';
        else if (isFiend) monsterType = '恶魔魔鬼';
        else if (isPlant) monsterType = '植物菌类';
        else if (isAberration) monsterType = '异怪';
        else if (isFey) monsterType = '精类';
        else {
            // 查名称/英文名归 亚人怪物 或 野兽魔兽
            for (const name of cleanNames) {
                const hit = matchSingleSpeciesTerm(name);
                if (hit) {
                    monsterType = hit.def.monsterType;
                    break;
                }
            }
            if (!monsterType && enText) {
                for (const def of BUCKET_DEFINITIONS) {
                    if (def.enPatterns?.some(re => re.test(enText))) {
                        if (def.id === '亚人:哥布林' && /\bgoblin dog\b/i.test(enText)) continue;
                        if (def.monsterType === '龙类' && /\bdragon turtle\b/i.test(enText)) continue;
                        monsterType = def.monsterType;
                        break;
                    }
                }
            }
            if (!monsterType) {
                for (const kw of keywords) {
                    const hit = matchSingleSpeciesTerm(kw);
                    if (hit) {
                        monsterType = hit.def.monsterType;
                        break;
                    }
                }
            }
            if (!monsterType && /人形怪物|亚人怪物|教徒|绿皮人/.test(combinedText)) {
                monsterType = '亚人怪物';
            }
        }
    }

    if (!monsterType) {
        return { monsterType: '', buckets: [], tier: null, nearGroups: [] };
    }

    // 第 3 层：在锁定的 monsterType 内确定子桶
    const foundBuckets = new Set<string>();

    if (monsterType === '构装体') {
        foundBuckets.add(inferConstructSubBucket(combinedText, normElements));
    } else if (monsterType === '亡灵') {
        const u = inferUndeadSubBucket(combinedText);
        if (u) foundBuckets.add(u);
    } else if (monsterType === '元素') {
        for (const el of normElements) {
            if (BUCKET_BY_ID.has(`元素:${el}`)) foundBuckets.add(`元素:${el}`);
        }
        if (foundBuckets.size === 0) {
            if (/\bfire\b|\bmagma\b|\bflame\b|\befreet|火|炎|熔岩/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:火焰');
            else if (/\bice\b|\bfrost\b|\bcold\b|冰|霜/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:寒冰');
            else if (/\bwater\b|\bbrine\b|\bwave\b|\btsunami\b|\bmarid|水|海浪|潮汐/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:水生');
            else if (/\bair\b|\bwind\b|\bstorm\b|\bdjinn|\bcloud\b|风|气旋|风暴/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:风');
            else if (/\blightning\b|\bthunder\b|\bspark\b|雷|电/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:雷电');
            else if (/\bearth\b|\brock\b|\bstone\b|\bsand\b|\bshaitan|\bcrystal\b|岩|土|石|砂|晶/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:岩石');
            else if (/\bmetal\b|\biron\b|\bsteel\b|\bmercury\b|金属|铁|钢/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:金属');
            else if (/\bshadow\b|\bdark\b|\bvoid\b|暗影|阴影|蚀光/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:暗影');
            else if (/\blight\b|\bholy\b|\bsun\b|圣光|光能/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:神圣');
            else if (/\bwood\b|\bplant\b|木|植物/i.test(`${enText} ${combinedText}`)) foundBuckets.add('元素:植物');
        }
    } else if (monsterType === '龙类') {
        foundBuckets.add(inferDragonSubBucket(`${enText} ${combinedText}`, normElements));
    } else if (monsterType === '异怪') {
        foundBuckets.add(inferAberrationSubBucket(`${enText} ${combinedText}`));
    } else if (monsterType === '植物菌类') {
        foundBuckets.add(inferPlantSubBucket(`${enText} ${combinedText}`));
    } else if (monsterType === '恶魔魔鬼' || monsterType === '精类') {
        const defaultBucket = LOOSE_TYPE_DEFAULT_BUCKET.get(monsterType);
        if (defaultBucket) foundBuckets.add(defaultBucket);
    } else {
        // 野兽魔兽 / 亚人怪物：只在当前 monsterType 内匹配，避免串类
        for (const name of cleanNames) {
            const hit = matchSingleSpeciesTerm(name, monsterType);
            if (hit) foundBuckets.add(hit.def.id);
        }
        if (enText) {
            for (const def of BUCKET_DEFINITIONS) {
                if (def.monsterType !== monsterType) continue;
                if (def.enPatterns?.some(re => re.test(enText))) {
                    if (def.id === '亚人:哥布林' && /\bgoblin dog\b/i.test(enText)) continue;
                    foundBuckets.add(def.id);
                }
            }
        }
        if (foundBuckets.size === 0) {
            for (const kw of keywords) {
                const hit = matchSingleSpeciesTerm(kw, monsterType);
                if (hit) {
                    foundBuckets.add(hit.def.id);
                    break;
                }
            }
        }
        if (foundBuckets.size === 0 && monsterType === '亚人怪物') {
            foundBuckets.add('亚人:洞穴小怪');
        }
    }

    const buckets = [...foundBuckets].slice(0, 2);
    const nearGroups = new Set<string>();
    let tier: MonsterTier = 'loose';
    const tierRank: Record<MonsterTier, number> = { strict: 3, medium: 2, loose: 1 };
    let maxRank = 0;

    for (const id of buckets) {
        const def = BUCKET_BY_ID.get(id);
        if (!def) continue;
        if (tierRank[def.tier] > maxRank) {
            maxRank = tierRank[def.tier];
            tier = def.tier;
        }
        if (def.nearGroup) nearGroups.add(def.nearGroup);
        if (id === '亡灵:骷髅') nearGroups.add('近亲:骸骨亡灵');
    }

    return {
        monsterType,
        buckets,
        tier: buckets.length ? tier : null,
        nearGroups: [...nearGroups],
    };
}

/**
 * 供 PF2E Stage 1 视觉档案推导身体形态（龙类输出 有翼龙 / 无翼陆龙 / 长身游龙）
 */
export function inferBodyFormFromVisual({ monsterType = '', keywords = [], visual = {}, description = '', buckets = [] }: {
    monsterType?: string;
    keywords?: readonly string[];
    visual?: Record<string, string | undefined>;
    description?: string;
    buckets?: readonly string[];
}): string {
    const kwText = keywords.join(' ');
    const identity = visual['主体与身份'] ?? '';
    const pose = visual['姿态与画面'] ?? '';
    const text = `${identity} ${kwText} ${description} ${pose}`;

    if (monsterType === '龙类') {
        if (/林诺姆|海龙|森林龙|天龙|东方龙|蛇形|细长.*盘绕|无翼.*盘绕/.test(text) && !/蝠翼|膜翼|巨翼|双翼/.test(text)) {
            return '长身游龙';
        }
        if (/翼|飞/.test(text)) return '有翼龙';
        if (/蛇形|游动|海龙|林诺姆/.test(text)) return '长身游龙';
        return '无翼陆龙';
    }

    for (const form of VALID_BODY_FORMS) {
        if (keywords.includes(form)) return form;
    }

    if (buckets.includes('异怪:史莱姆') || buckets.includes('异怪:宝箱拟态') || /无定形|雾气|液态|液体|软泥|果冻|胶质|漂浮光球|水团|火焰团|水母|海啸/.test(text)) {
        return '无定形';
    }
    if (/触手|触须|多眼.*肉团|章鱼|乌贼|克拉肯/.test(identity) || (buckets.includes('异怪:触手多眼') && /触手|触须/.test(text))) {
        return '畸变触手';
    }
    if (buckets.includes('动物:蜘蛛') || buckets.includes('动物:蝎蟹甲壳') || /节肢|多足|六足|八足|蜘蛛|蝎子|螃蟹|甲虫|螳螂|蜈蚣|昆虫/.test(identity)) {
        return '节肢多足';
    }
    if (buckets.includes('动物:蛇蟒') || buckets.includes('动物:蠕虫') || /蛇形|蛇身|蠕虫|无足|细长.*盘绕|鳗|鲸|海豚/.test(identity)) {
        return '蛇虫长条';
    }
    if (/有翼|双翼|羽翼|蝠翼|膜翼|蝶翼|展翼|飞行|飞禽|猛禽|鹰|枭|鸟|凤凰|狮鹫|蝙蝠/.test(identity)
        || buckets.includes('动物:猛禽飞鸟')
        || buckets.includes('动物:蜂蝶飞虫')) {
        if (/人形|双足直立|男性|女性/.test(identity) && !buckets.includes('动物:猛禽飞鸟')) {
            return '人形';
        }
        return '有翼飞行';
    }
    if (/人形|双足|直立|亚人|熊地精|哥布林|狗头人|巨魔|食人魔|巨人|巨灵|男性|女性|战士|法师|骑士|教徒|骷髅骑士|骷髅战士|僵尸|食尸鬼|巫妖|魔像|树人/.test(identity)
        && !/四足|兽形|蛇身|蛇形|多足/.test(identity)) {
        return '人形';
    }
    if (/四足|兽形|趴伏|狼|虎|狮|豹|熊|野猪|獾|鹿|马|犀|象|鳄|龟|蛙|恐龙|犬/.test(identity)) {
        return '兽形';
    }
    if (/人形|双足|直立|巨灵|战士|法师|骑士|教徒|哥布林|狗头人|巨魔|食人魔|巨人|骷髅|僵尸|食尸鬼|幽灵|巫妖|魔像|树人/.test(text)) {
        return '人形';
    }
    if (/半透明|灵体|漂浮|悬浮|虚化/.test(text)) {
        return '无定形';
    }
    return '兽形';
}

export function inferElementsFromText(text: string): string[] {
    const found = new Set<string>();
    if (/火焰|烈焰|喷火|熔岩|岩浆|燃烧|炉火|火光|火球|燃火|炎/.test(text)) found.add('火焰');
    if (/寒冰|冰霜|冰晶|冰雪|冰刺|冰柱|霜冻|雪地|极寒/.test(text)) found.add('寒冰');
    if (/水流|浪花|海啸|水体|海洋|深海|水生|水栖|泡泡|鱼鳍/.test(text)) found.add('水生');
    if (/气旋|风暴|飓风|风涡|旋风|狂风/.test(text)) found.add('风');
    if (/雷电|闪电|电弧|雷霆|电流/.test(text)) found.add('雷电');
    if (/毒液|剧毒|酸液|毒雾|毒刺|腐蚀/.test(text)) found.add('剧毒');
    if (/暗影|阴影|黑雾|黑烟|虚空|暗紫光/.test(text)) found.add('暗影');
    if (/死灵|幽绿.*光|冥火|魂火|亡灵|白骨|腐朽/.test(text)) found.add('死灵');
    if (/藤蔓|树枝|叶片|苔藓|花瓣|木质|孢子|蘑菇/.test(text)) found.add('植物');
    if (/岩石|石块|碎石|石质|泥土|水晶|晶石/.test(text)) found.add('岩石');
    if (/黑铁|金属|钢铁|铁甲|青铜|黄铜|锁链|发条|机械/.test(text)) found.add('金属');
    if (/圣光|神圣|金光|光环|纯白光辉/.test(text)) found.add('神圣');
    return [...found].slice(0, 3);
}

export function inferRolesFromText(text: string): string[] {
    const found = new Set<string>();
    for (const [alias, canonical] of ROLE_SYNONYMS.entries()) {
        if (alias.length >= 2 && text.includes(alias)) {
            found.add(canonical);
            if (found.size >= 2) break;
        }
    }
    return [...found];
}

export function inferTemperamentFromText(text: string): string {
    for (const t of VALID_TEMPERAMENTS) {
        if (text.includes(t)) return t;
    }
    if (/狰狞|凶狠|咆哮|扑击|血盆大口|嗜血/.test(text)) return '凶恶';
    if (/诡异|阴森|邪魅|扭曲|腐烂|恐怖/.test(text)) return '邪异';
    if (/庄重|压迫|庞大|神圣|王者|高贵/.test(text)) return '威严';
    if (/狡黠|阴险|奸诈|偷窥/.test(text)) return '狡诈';
    if (/搞笑|滑稽|憨态|圆润/.test(text)) return '滑稽';
    if (/温和|温顺|友善|平静|安静/.test(text)) return '温和';
    if (/野性|强壮|粗壮|厚重/.test(text)) return '粗犷';
    return '凶恶';
}
