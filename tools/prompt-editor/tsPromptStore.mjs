import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { transform } from 'esbuild';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '../..');
export const PROMPTS_DIR = path.join(REPO_ROOT, 'apps/server/src/Agent/prompts');
const PROPS_MANIFEST_PATH = path.join(REPO_ROOT, 'apps/battle-ui/assets/props/props.json');

/**
 * Registry of all prompt sources in apps/server/src/Agent/prompts/
 */
export const PROMPT_SOURCES = [
    {
        id: 'setup_groups',
        label: 'Setup 核心开战提示词',
        file: 'definitions/setupAgentPromptGroups.ts',
        symbol: 'setupAgentPromptGroups',
        kind: 'groups',
        roles: ['setup'],
        plugin: null,
        description: '开局配置、角色技能还原、遭遇安排、命定之诗适配',
    },
    {
        id: 'dynamic_entities_setup',
        label: '动态实体（Setup 蓝图预埋）',
        file: 'definitions/dynamicEntitiesPromptGroups.ts',
        symbol: 'dynamicEntitiesSetupPromptGroups',
        kind: 'groups',
        roles: ['setup'],
        plugin: 'builtin.dynamic-entities',
        description: 'Setup 阶段按需预埋召唤/变身/装备蓝图池',
    },
    {
        id: 'battle_agent_groups',
        label: 'Battle 裁判行为与执行策略',
        file: 'definitions/battleAgentPromptGroups.ts',
        symbol: 'battleAgentPromptGroups',
        kind: 'groups',
        roles: ['battle'],
        plugin: null,
        description: '裁判定位、控制权、战术、叙述风格、批量掷骰、原子操作规范',
    },
    {
        id: 'combat_rules_groups',
        label: '通用战棋战斗规则',
        file: 'definitions/combatRulesPromptGroups.ts',
        symbol: 'combatRulesPromptGroups',
        kind: 'groups',
        roles: ['battle'],
        plugin: null,
        description: '地图移动、攻击梯度、状态控场、反应反制、先攻、回合流程、倒下胜负、战意',
    },
    {
        id: 'encounter_groups',
        label: '本场遭遇说明',
        file: 'definitions/encounterPromptGroups.ts',
        symbol: 'encounterPromptGroups',
        kind: 'groups',
        roles: ['battle'],
        plugin: null,
        description: '战局初始化后的基础结算说明',
    },
    {
        id: 'terrain_props_groups',
        label: '地表区域与场景物件',
        file: 'definitions/terrainPropsPromptGroups.ts',
        symbol: 'terrainPropsPromptGroups',
        kind: 'groups',
        roles: ['battle'],
        plugin: 'builtin.terrain-props',
        description: '地表元素联动、场景物件、推挤、撤离点、外观图库插值',
    },
    {
        id: 'dynamic_entities_battle',
        label: '动态实体（Battle 召唤与锻造）',
        file: 'definitions/dynamicEntitiesPromptGroups.ts',
        symbol: 'dynamicEntitiesBattlePromptGroups',
        kind: 'groups',
        roles: ['battle'],
        plugin: 'builtin.dynamic-entities',
        description: '战局中蓝图落盘、外部锻造、退场与变身规范',
    },
    {
        id: 'battle_step_groups',
        label: '单步执行提示词（Battle Step）',
        file: 'definitions/battleStepPromptGroups.ts',
        symbol: 'battleStepPromptGroups',
        kind: 'groups',
        roles: ['step'],
        plugin: null,
        description: '每次推进步骤（preparing / turn_start / acting / turn_end / player_input）注入的用户提示',
    },
    {
        id: 'forge_header',
        label: 'Forge 蓝图锻造器头部',
        file: 'forgeAgentPrompt.ts',
        symbol: 'FORGE_HEADER_GROUP',
        kind: 'single-group',
        roles: ['forge'],
        plugin: 'builtin.dynamic-entities',
        description: 'Forge Agent 专属职责说明（后续自动复用 setup 的 character_setup 与 destiny_adapter）',
    },
    {
        id: 'forge_fallback',
        label: 'Forge 兜底与重试短句',
        file: 'forgeFallbackPrompt.ts',
        symbol: ['forgeFallbackPrompt', 'forgeRetryPrompt'],
        kind: 'strings',
        roles: ['forge'],
        plugin: 'builtin.dynamic-entities',
        description: '未提供完整 Forge 系统提示词时的兜底句与提交重试提示',
    },
];

// ============================================================================
// Lightweight, exact TypeScript literal/expression parser for prompt files
// ============================================================================

class TsParser {
    constructor(source, filename = '<unknown>') {
        this.src = source;
        this.len = source.length;
        this.pos = 0;
        this.filename = filename;
    }

    error(msg, pos = this.pos) {
        const prefix = this.src.slice(0, pos);
        const lines = prefix.split('\n');
        const line = lines.length;
        const col = lines[lines.length - 1].length + 1;
        return new Error(`[${this.filename}:${line}:${col}] ${msg}`);
    }

    skipWSAndComments() {
        while (this.pos < this.len) {
            const ch = this.src[this.pos];
            if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
                this.pos++;
                continue;
            }
            if (ch === '/' && this.src[this.pos + 1] === '/') {
                this.pos += 2;
                while (this.pos < this.len && this.src[this.pos] !== '\n') this.pos++;
                continue;
            }
            if (ch === '/' && this.src[this.pos + 1] === '*') {
                this.pos += 2;
                while (this.pos < this.len && !(this.src[this.pos] === '*' && this.src[this.pos + 1] === '/')) {
                    this.pos++;
                }
                if (this.pos >= this.len) throw this.error('Unterminated block comment');
                this.pos += 2;
                continue;
            }
            break;
        }
    }

    peek() {
        this.skipWSAndComments();
        return this.src[this.pos];
    }

    expectChar(ch) {
        this.skipWSAndComments();
        if (this.src[this.pos] !== ch) {
            throw this.error(`Expected '${ch}', got '${this.src[this.pos] ?? 'EOF'}'`);
        }
        this.pos++;
    }

    readIdentifier() {
        this.skipWSAndComments();
        const start = this.pos;
        if (start >= this.len || !/[A-Za-z_$]/.test(this.src[start])) {
            throw this.error(`Expected identifier, got '${this.src[start] ?? 'EOF'}'`);
        }
        this.pos++;
        while (this.pos < this.len && /[A-Za-z0-9_$]/.test(this.src[this.pos])) {
            this.pos++;
        }
        return this.src.slice(start, this.pos);
    }

    decodeEscape() {
        // Assumes backslash was just consumed
        const ch = this.src[this.pos++];
        switch (ch) {
            case 'n': return '\n';
            case 'r': return '\r';
            case 't': return '\t';
            case 'b': return '\b';
            case 'f': return '\f';
            case 'v': return '\v';
            case '0': return '\0';
            case '\\': return '\\';
            case '\'': return '\'';
            case '"': return '"';
            case '`': return '`';
            case '$': return '$';
            case '\n': return '';
            case '\r':
                if (this.src[this.pos] === '\n') this.pos++;
                return '';
            case 'x': {
                const hex = this.src.slice(this.pos, this.pos + 2);
                this.pos += 2;
                return String.fromCharCode(parseInt(hex, 16));
            }
            case 'u': {
                if (this.src[this.pos] === '{') {
                    this.pos++;
                    const end = this.src.indexOf('}', this.pos);
                    if (end === -1) throw this.error('Invalid unicode escape');
                    const hex = this.src.slice(this.pos, end);
                    this.pos = end + 1;
                    return String.fromCodePoint(parseInt(hex, 16));
                }
                const hex = this.src.slice(this.pos, this.pos + 4);
                this.pos += 4;
                return String.fromCharCode(parseInt(hex, 16));
            }
            default:
                return ch;
        }
    }

    parseQuotedString() {
        this.skipWSAndComments();
        const quote = this.src[this.pos++];
        let out = '';
        while (this.pos < this.len) {
            const ch = this.src[this.pos++];
            if (ch === quote) {
                return { value: out, dynamicExpressions: [] };
            }
            if (ch === '\\') {
                out += this.decodeEscape();
            } else {
                out += ch;
            }
        }
        throw this.error('Unterminated string literal');
    }

    skipBalancedBracesExpression() {
        // Called right after consuming '${'
        const exprStart = this.pos;
        let depth = 1;
        while (this.pos < this.len && depth > 0) {
            const ch = this.src[this.pos];
            if (ch === '\'' || ch === '"') {
                this.parseQuotedString();
                continue;
            }
            if (ch === '`') {
                this.parseTemplateLiteral();
                continue;
            }
            if (ch === '/' && this.src[this.pos + 1] === '/') {
                this.pos += 2;
                while (this.pos < this.len && this.src[this.pos] !== '\n') this.pos++;
                continue;
            }
            if (ch === '/' && this.src[this.pos + 1] === '*') {
                this.pos += 2;
                while (this.pos < this.len && !(this.src[this.pos] === '*' && this.src[this.pos + 1] === '/')) {
                    this.pos++;
                }
                this.pos += 2;
                continue;
            }
            if (ch === '{') depth++;
            else if (ch === '}') {
                depth--;
                if (depth === 0) {
                    const exprText = this.src.slice(exprStart, this.pos).trim();
                    this.pos++; // consume closing '}'
                    return exprText;
                }
            }
            this.pos++;
        }
        throw this.error('Unterminated template interpolation ${...}');
    }

    parseTemplateLiteral() {
        this.skipWSAndComments();
        this.expectChar('`');
        let out = '';
        const dynamicExpressions = [];
        while (this.pos < this.len) {
            const ch = this.src[this.pos++];
            if (ch === '`') {
                // Check optional .trim()
                const saved = this.pos;
                this.skipWSAndComments();
                if (this.src.startsWith('.trim()', this.pos)) {
                    this.pos += '.trim()'.length;
                    out = out.trim();
                } else {
                    this.pos = saved;
                }
                return { value: out, dynamicExpressions };
            }
            if (ch === '\\') {
                out += this.decodeEscape();
                continue;
            }
            if (ch === '$' && this.src[this.pos] === '{') {
                this.pos++; // consume '{'
                const expr = this.skipBalancedBracesExpression();
                dynamicExpressions.push(expr);
                out += `{{TS:${expr}}}`;
                continue;
            }
            if (ch === '\r') {
                if (this.src[this.pos] === '\n') this.pos++;
                out += '\n';
                continue;
            }
            out += ch;
        }
        throw this.error('Unterminated template literal');
    }

    parseStringValue() {
        const ch = this.peek();
        if (ch === '\'' || ch === '"') return this.parseQuotedString();
        if (ch === '`') return this.parseTemplateLiteral();
        throw this.error(`Expected string or template literal, got '${ch ?? 'EOF'}'`);
    }

    parseBoolean() {
        const ident = this.readIdentifier();
        if (ident === 'true') return true;
        if (ident === 'false') return false;
        throw this.error(`Expected boolean literal, got '${ident}'`);
    }

    parseEntryObject() {
        this.expectChar('{');
        const entry = { id: '', name: '', enabled: true, content: '', dynamicExpressions: [] };
        while (true) {
            const ch = this.peek();
            if (ch === '}') {
                this.pos++;
                break;
            }
            const key = (ch === '\'' || ch === '"') ? this.parseQuotedString().value : this.readIdentifier();
            this.expectChar(':');
            if (key === 'id' || key === 'name') {
                entry[key] = this.parseStringValue().value;
            } else if (key === 'enabled') {
                entry.enabled = this.parseBoolean();
            } else if (key === 'content') {
                const parsed = this.parseStringValue();
                entry.content = parsed.value;
                entry.dynamicExpressions = parsed.dynamicExpressions;
            } else {
                throw this.error(`Unexpected property '${key}' in PromptEntry`);
            }
            if (this.peek() === ',') this.pos++;
        }
        return entry;
    }

    parseGroupObject() {
        this.expectChar('{');
        const group = { id: '', name: '', enabled: true, content: [] };
        while (true) {
            const ch = this.peek();
            if (ch === '}') {
                this.pos++;
                break;
            }
            const key = (ch === '\'' || ch === '"') ? this.parseQuotedString().value : this.readIdentifier();
            this.expectChar(':');
            if (key === 'id' || key === 'name') {
                group[key] = this.parseStringValue().value;
            } else if (key === 'enabled') {
                group.enabled = this.parseBoolean();
            } else if (key === 'content') {
                this.expectChar('[');
                const entries = [];
                while (true) {
                    if (this.peek() === ']') {
                        this.pos++;
                        break;
                    }
                    entries.push(this.parseEntryObject());
                    if (this.peek() === ',') this.pos++;
                }
                group.content = entries;
            } else {
                throw this.error(`Unexpected property '${key}' in PromptGroup`);
            }
            if (this.peek() === ',') this.pos++;
        }
        return group;
    }

    parseGroupArray() {
        this.expectChar('[');
        const groups = [];
        while (true) {
            if (this.peek() === ']') {
                this.pos++;
                break;
            }
            groups.push(this.parseGroupObject());
            if (this.peek() === ',') this.pos++;
        }
        return groups;
    }
}

/**
 * Find the initializer span [start, end] of `const <symbolName> (: Type)? = <initializer>`
 * by scanning top-level tokens safely (ignoring strings/comments).
 */
function findConstInitializerOffset(source, symbolName, filename) {
    const len = source.length;
    let i = 0;

    const skipIgnored = () => {
        while (i < len) {
            const ch = source[i];
            if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
            if (ch === '/' && source[i + 1] === '/') {
                i += 2;
                while (i < len && source[i] !== '\n') i++;
                continue;
            }
            if (ch === '/' && source[i + 1] === '*') {
                i += 2;
                while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
                i += 2;
                continue;
            }
            break;
        }
    };

    const skipString = (quote) => {
        i++;
        while (i < len) {
            if (source[i] === '\\') { i += 2; continue; }
            if (source[i] === quote) { i++; return; }
            i++;
        }
    };

    const skipTemplate = () => {
        i++;
        while (i < len) {
            if (source[i] === '\\') { i += 2; continue; }
            if (source[i] === '`') { i++; return; }
            if (source[i] === '$' && source[i + 1] === '{') {
                i += 2;
                let depth = 1;
                while (i < len && depth > 0) {
                    const ch = source[i];
                    if (ch === '\'' || ch === '"') skipString(ch);
                    else if (ch === '`') skipTemplate();
                    else if (ch === '{') { depth++; i++; }
                    else if (ch === '}') { depth--; i++; }
                    else i++;
                }
                continue;
            }
            i++;
        }
    };

    let braceDepth = 0;
    while (i < len) {
        skipIgnored();
        if (i >= len) break;
        const ch = source[i];
        if (ch === '\'' || ch === '"') { skipString(ch); continue; }
        if (ch === '`') { skipTemplate(); continue; }
        if (ch === '{') { braceDepth++; i++; continue; }
        if (ch === '}') { braceDepth = Math.max(0, braceDepth - 1); i++; continue; }

        if (braceDepth === 0 && /[A-Za-z_$]/.test(ch)) {
            const identStart = i;
            while (i < len && /[A-Za-z0-9_$]/.test(source[i])) i++;
            const word = source.slice(identStart, i);
            if (word === 'const') {
                skipIgnored();
                const nameStart = i;
                while (i < len && /[A-Za-z0-9_$]/.test(source[i])) i++;
                const name = source.slice(nameStart, i);
                if (name === symbolName) {
                    // Advance past optional type annotation until '=' (not '=>')
                    let angleDepth = 0;
                    let parenDepth = 0;
                    let bracketDepth = 0;
                    let typeBraceDepth = 0;
                    while (i < len) {
                        skipIgnored();
                        const c = source[i];
                        if (c === '\'' || c === '"') { skipString(c); continue; }
                        if (c === '<') { angleDepth++; i++; continue; }
                        if (c === '>') { angleDepth = Math.max(0, angleDepth - 1); i++; continue; }
                        if (c === '(') { parenDepth++; i++; continue; }
                        if (c === ')') { parenDepth = Math.max(0, parenDepth - 1); i++; continue; }
                        if (c === '[') { bracketDepth++; i++; continue; }
                        if (c === ']') { bracketDepth = Math.max(0, bracketDepth - 1); i++; continue; }
                        if (c === '{') { typeBraceDepth++; i++; continue; }
                        if (c === '}') { typeBraceDepth = Math.max(0, typeBraceDepth - 1); i++; continue; }
                        if (
                            c === '=' &&
                            source[i + 1] !== '>' &&
                            angleDepth === 0 &&
                            parenDepth === 0 &&
                            bracketDepth === 0 &&
                            typeBraceDepth === 0
                        ) {
                            i++; // consume '='
                            skipIgnored();
                            return i;
                        }
                        i++;
                    }
                }
            }
            continue;
        }
        i++;
    }

    throw new Error(`Could not locate top-level const '${symbolName}' in ${filename}`);
}

export function parseSymbolFromSource(source, symbolName, kind, filename) {
    const initStart = findConstInitializerOffset(source, symbolName, filename);
    const parser = new TsParser(source, filename);
    parser.pos = initStart;
    let data;
    if (kind === 'groups') {
        data = parser.parseGroupArray();
    } else if (kind === 'single-group') {
        data = parser.parseGroupObject();
    } else if (kind === 'string') {
        data = parser.parseStringValue();
    } else {
        throw new Error(`Unsupported parse kind: ${kind}`);
    }
    const initEnd = parser.pos;
    return { data, start: initStart, end: initEnd };
}

// ============================================================================
// Safe TypeScript code serialization (preserving dynamic interpolations)
// ============================================================================

function serializeSingleLineString(str) {
    const escaped = str
        .replace(/\\/g, '\\\\')
        .replace(/'/g, '\\\'')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n');
    return `'${escaped}'`;
}

function escapeTemplateChunk(chunk) {
    return chunk
        .replace(/\\/g, '\\\\')
        .replace(/`/g, '\\`')
        .replace(/\$\{/g, '\\${');
}

const TS_PLACEHOLDER_RE = /\{\{TS:([^}]+)\}\}/g;

function serializeContentLiteral(content, indent, allowedExpressions = new Set()) {
    const normalized = String(content ?? '').replace(/\r\n/g, '\n');
    const hasPlaceholder = TS_PLACEHOLDER_RE.test(normalized);
    TS_PLACEHOLDER_RE.lastIndex = 0;

    // Single line without dynamic expression and without backtick complications:
    // Use single-quoted string if short/plain, or template literal if multiline/interpolated
    if (!normalized.includes('\n') && !hasPlaceholder) {
        return serializeSingleLineString(normalized);
    }

    // Build template literal pieces, restoring valid {{TS:expr}} back to ${expr}
    let result = '';
    let lastIndex = 0;
    let match;
    while ((match = TS_PLACEHOLDER_RE.exec(normalized)) !== null) {
        const expr = match[1].trim();
        result += escapeTemplateChunk(normalized.slice(lastIndex, match.index));
        if (allowedExpressions.has(expr)) {
            result += `\${${expr}}`;
        } else {
            // Keep literal text if not an allowed expression to prevent arbitrary code injection
            result += escapeTemplateChunk(match[0]);
        }
        lastIndex = match.index + match[0].length;
    }
    result += escapeTemplateChunk(normalized.slice(lastIndex));

    if (!normalized.includes('\n')) {
        return `\`${result}\``;
    }
    return `\`\n${result}\n${indent}\`.trim()`;
}

function serializeEntry(entry, indent, allowedExpressions) {
    const inner = indent + '    ';
    const contentExpr = serializeContentLiteral(entry.content, inner, allowedExpressions);
    return [
        `${indent}{`,
        `${inner}id: ${serializeSingleLineString(entry.id)},`,
        `${inner}name: ${serializeSingleLineString(entry.name)},`,
        `${inner}enabled: ${Boolean(entry.enabled)},`,
        `${inner}content: ${contentExpr},`,
        `${indent}}`,
    ].join('\n');
}

function serializeGroup(group, indent, allowedExpressions) {
    const inner = indent + '    ';
    const entryIndent = inner + '    ';
    const entries = (group.content ?? []).map(e => serializeEntry(e, entryIndent, allowedExpressions));
    const entriesBlock = entries.length > 0
        ? `[\n${entries.join(',\n')},\n${inner}]`
        : '[]';
    return [
        `${indent}{`,
        `${inner}id: ${serializeSingleLineString(group.id)},`,
        `${inner}name: ${serializeSingleLineString(group.name)},`,
        `${inner}enabled: ${Boolean(group.enabled)},`,
        `${inner}content: ${entriesBlock},`,
        `${indent}}`,
    ].join('\n');
}

function serializeGroupArray(groups, allowedExpressions) {
    if (!groups || groups.length === 0) return '[]';
    const serialized = groups.map(g => serializeGroup(g, '    ', allowedExpressions));
    return `[\n${serialized.join(',\n')},\n]`;
}

// ============================================================================
// Runtime dynamic expression resolver (for accurate preview & token counting)
// ============================================================================

export function resolveDynamicExpressions() {
    const map = {};
    try {
        const raw = fs.readFileSync(PROPS_MANIFEST_PATH, 'utf8');
        const catalog = JSON.parse(raw);
        if (Array.isArray(catalog) && catalog.length > 0) {
            const list = catalog
                .map(({ id, name, tags }) => `${id}（${name}：${tags.join('/')}）`)
                .join('；');
            map['formatPropIconCatalogPrompt()'] =
                `\n- **物件纯外观图库（\`visual.iconKey\`，仅决定圆形图牌外观，不绑定玩法）**：创建物件时可按外貌从下列图标中挑选最贴合项填入 \`visual.iconKey\`（无合适项可省略或留空）：${list}。`;
        } else {
            map['formatPropIconCatalogPrompt()'] = '';
        }
    } catch {
        map['formatPropIconCatalogPrompt()'] = '\n- （无法读取 props.json，预览占位）';
    }
    return map;
}

export function expandDynamicText(text, dynamicMap) {
    return String(text ?? '').replace(TS_PLACEHOLDER_RE, (full, expr) => {
        const key = expr.trim();
        return Object.prototype.hasOwnProperty.call(dynamicMap, key) ? dynamicMap[key] : full;
    });
}

// ============================================================================
// Token estimation & prompt assembly (matching buildAgentPrompt.ts 1:1)
// ============================================================================

export function estimateTokens(text) {
    if (!text) return 0;
    // Practical CJK + Latin hybrid estimator (close to GPT/Claude/DeepSeek BPE)
    let cjk = 0;
    let asciiWordChars = 0;
    let other = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (
            (code >= 0x4e00 && code <= 0x9fff) ||
            (code >= 0x3400 && code <= 0x4dbf) ||
            (code >= 0x3000 && code <= 0x303f) ||
            (code >= 0xff00 && code <= 0xffef)
        ) {
            cjk++;
        } else if (code < 128) {
            asciiWordChars++;
        } else {
            other++;
        }
    }
    return Math.ceil(cjk * 0.68 + asciiWordChars * 0.27 + other * 0.5);
}

export function assemblePromptGroups(groups, dynamicMap, { expandDynamic = true } = {}) {
    const blocks = [];
    const breakdown = [];
    for (const group of groups) {
        if (!group.enabled) {
            breakdown.push({
                groupId: group.id,
                groupName: group.name,
                sourceId: group.sourceId ?? null,
                enabled: false,
                chars: 0,
                tokens: 0,
                entries: [],
            });
            continue;
        }

        const entryTexts = [];
        const entryBreakdown = [];
        for (const entry of group.content ?? []) {
            const rawText = expandDynamic ? expandDynamicText(entry.content, dynamicMap) : entry.content;
            const trimmed = rawText.trim();
            if (!entry.enabled || trimmed.length === 0) {
                entryBreakdown.push({
                    entryId: entry.id,
                    entryName: entry.name,
                    enabled: entry.enabled,
                    chars: 0,
                    tokens: 0,
                });
                continue;
            }
            entryTexts.push(trimmed);
            entryBreakdown.push({
                entryId: entry.id,
                entryName: entry.name,
                enabled: true,
                chars: trimmed.length,
                tokens: estimateTokens(trimmed),
            });
        }

        const joined = entryTexts.join('\n\n');
        if (!joined) {
            breakdown.push({
                groupId: group.id,
                groupName: group.name,
                sourceId: group.sourceId ?? null,
                enabled: true,
                chars: 0,
                tokens: 0,
                entries: entryBreakdown,
            });
            continue;
        }

        const block = `<${group.id}>\n${joined}\n</${group.id}>`;
        blocks.push(block);
        breakdown.push({
            groupId: group.id,
            groupName: group.name,
            sourceId: group.sourceId ?? null,
            enabled: true,
            chars: block.length,
            tokens: estimateTokens(block),
            entries: entryBreakdown,
        });
    }

    const text = blocks.join('\n\n');
    return {
        text,
        chars: text.length,
        tokens: estimateTokens(text),
        breakdown,
    };
}

// ============================================================================
// Load & Save all prompt sources
// ============================================================================

export function loadAllPromptSources() {
    const dynamicMap = resolveDynamicExpressions();
    const sources = [];

    for (const meta of PROMPT_SOURCES) {
        const absPath = path.join(PROMPTS_DIR, meta.file);
        const rawSource = fs.readFileSync(absPath, 'utf8');
        const stat = fs.statSync(absPath);

        if (meta.kind === 'groups') {
            const parsed = parseSymbolFromSource(rawSource, meta.symbol, 'groups', meta.file);
            sources.push({
                ...meta,
                absPath,
                mtimeMs: stat.mtimeMs,
                groups: parsed.data,
            });
        } else if (meta.kind === 'single-group') {
            const parsed = parseSymbolFromSource(rawSource, meta.symbol, 'single-group', meta.file);
            sources.push({
                ...meta,
                absPath,
                mtimeMs: stat.mtimeMs,
                groups: [parsed.data],
            });
        } else if (meta.kind === 'strings') {
            const items = meta.symbol.map(sym => {
                const parsed = parseSymbolFromSource(rawSource, sym, 'string', meta.file);
                return {
                    id: sym,
                    name: sym === 'forgeFallbackPrompt' ? 'Forge 兜底系统提示词' : 'Forge 校验失败重试提示',
                    enabled: true,
                    content: parsed.data.value,
                    dynamicExpressions: parsed.data.dynamicExpressions,
                };
            });
            sources.push({
                ...meta,
                absPath,
                mtimeMs: stat.mtimeMs,
                groups: [
                    {
                        id: 'forge_fallback_strings',
                        name: 'Forge 兜底与重试常量',
                        enabled: true,
                        content: items,
                    },
                ],
            });
        }
    }

    return {
        promptsDir: PROMPTS_DIR,
        dynamicExpressions: dynamicMap,
        sources,
    };
}

function collectAllowedExpressionsFromSource(rawSource, meta) {
    const allowed = new Set();
    if (meta.kind === 'groups') {
        const parsed = parseSymbolFromSource(rawSource, meta.symbol, 'groups', meta.file);
        for (const g of parsed.data) {
            for (const e of g.content) {
                for (const expr of e.dynamicExpressions ?? []) allowed.add(expr);
            }
        }
    } else if (meta.kind === 'single-group') {
        const parsed = parseSymbolFromSource(rawSource, meta.symbol, 'single-group', meta.file);
        for (const e of parsed.data.content) {
            for (const expr of e.dynamicExpressions ?? []) allowed.add(expr);
        }
    } else if (meta.kind === 'strings') {
        for (const sym of meta.symbol) {
            const parsed = parseSymbolFromSource(rawSource, sym, 'string', meta.file);
            for (const expr of parsed.data.dynamicExpressions ?? []) allowed.add(expr);
        }
    }
    return allowed;
}

function validateGroupsPayload(meta, groups) {
    if (!Array.isArray(groups)) {
        throw new Error(`Invalid payload for ${meta.id}: groups must be an array`);
    }
    if (meta.kind === 'single-group' && groups.length !== 1) {
        throw new Error(`${meta.id} 必须恰好包含 1 个分组`);
    }
    if (meta.kind === 'strings') {
        const entries = groups[0]?.content ?? [];
        for (const sym of meta.symbol) {
            if (!entries.some(e => e.id === sym)) {
                throw new Error(`${meta.id} 缺少必需常量 ${sym}`);
            }
        }
        return;
    }

    const groupIds = new Set();
    for (const g of groups) {
        if (!g || typeof g.id !== 'string' || !g.id.trim()) {
            throw new Error(`${meta.label} 中存在空的分组 ID`);
        }
        if (groupIds.has(g.id)) {
            throw new Error(`${meta.label} 中存在重复的分组 ID: ${g.id}`);
        }
        groupIds.add(g.id);

        const entryIds = new Set();
        for (const e of g.content ?? []) {
            if (!e || typeof e.id !== 'string' || !e.id.trim()) {
                throw new Error(`分组 ${g.id} 中存在空的条目 ID`);
            }
            if (entryIds.has(e.id)) {
                throw new Error(`分组 ${g.id} 中存在重复的条目 ID: ${e.id}`);
            }
            entryIds.add(e.id);
        }
    }
}

/**
 * Apply updates to a single TS file text in memory, validate with esbuild,
 * and verify round-trip parsing integrity.
 */
export async function applyUpdatesToSourceText(originalText, relFile, fileUpdates) {
    const replacements = [];

    for (const { meta, groups } of fileUpdates) {
        const allowedExprs = collectAllowedExpressionsFromSource(originalText, meta);

        if (meta.kind === 'groups') {
            const parsed = parseSymbolFromSource(originalText, meta.symbol, 'groups', relFile);
            const replacement = serializeGroupArray(groups, allowedExprs);
            replacements.push({ start: parsed.start, end: parsed.end, text: replacement });
        } else if (meta.kind === 'single-group') {
            const parsed = parseSymbolFromSource(originalText, meta.symbol, 'single-group', relFile);
            const replacement = serializeGroup(groups[0], '', allowedExprs);
            replacements.push({ start: parsed.start, end: parsed.end, text: replacement });
        } else if (meta.kind === 'strings') {
            const entries = groups[0]?.content ?? [];
            for (const sym of meta.symbol) {
                const entry = entries.find(e => e.id === sym);
                const parsed = parseSymbolFromSource(originalText, sym, 'string', relFile);
                const replacement = serializeContentLiteral(entry.content, '', allowedExprs);
                replacements.push({ start: parsed.start, end: parsed.end, text: replacement });
            }
        }
    }

    // Apply from end to start so offsets stay valid
    replacements.sort((a, b) => b.start - a.start);
    let nextText = originalText;
    for (const rep of replacements) {
        nextText = nextText.slice(0, rep.start) + rep.text + nextText.slice(rep.end);
    }

    // Verify valid TypeScript syntax using esbuild
    try {
        await transform(nextText, {
            loader: 'ts',
            sourcefile: relFile,
            format: 'esm',
        });
    } catch (err) {
        throw new Error(`写入前 TS 语法校验失败 (${relFile}): ${err.message}`);
    }

    // Re-parse our generated output to guarantee round-trip integrity
    for (const { meta } of fileUpdates) {
        if (meta.kind === 'groups') {
            parseSymbolFromSource(nextText, meta.symbol, 'groups', relFile);
        } else if (meta.kind === 'single-group') {
            parseSymbolFromSource(nextText, meta.symbol, 'single-group', relFile);
        } else if (meta.kind === 'strings') {
            for (const sym of meta.symbol) {
                parseSymbolFromSource(nextText, sym, 'string', relFile);
            }
        }
    }

    return nextText;
}

/**
 * Save one or more sources safely back to their .ts files.
 * Groups edits by file so multi-symbol files are updated atomically.
 * Validates resulting TypeScript syntax with esbuild before touching disk.
 */
export async function savePromptSources(updates) {
    if (!Array.isArray(updates) || updates.length === 0) {
        return { savedFiles: [], savedSourceIds: [] };
    }

    const metaById = new Map(PROMPT_SOURCES.map(s => [s.id, s]));
    const updatesByFile = new Map();

    for (const upd of updates) {
        const meta = metaById.get(upd.id);
        if (!meta) throw new Error(`Unknown source id: ${upd.id}`);
        validateGroupsPayload(meta, upd.groups);
        if (!updatesByFile.has(meta.file)) updatesByFile.set(meta.file, []);
        updatesByFile.get(meta.file).push({ meta, groups: upd.groups });
    }

    const plannedWrites = [];

    for (const [relFile, fileUpdates] of updatesByFile.entries()) {
        const absPath = path.join(PROMPTS_DIR, relFile);
        const originalText = fs.readFileSync(absPath, 'utf8');
        const nextText = await applyUpdatesToSourceText(originalText, relFile, fileUpdates);
        plannedWrites.push({ relFile, absPath, nextText });
    }

    // Atomic write each validated file
    for (const { absPath, nextText } of plannedWrites) {
        const tmpPath = `${absPath}.prompt-editor.tmp`;
        fs.writeFileSync(tmpPath, nextText, 'utf8');
        fs.renameSync(tmpPath, absPath);
    }

    return {
        savedFiles: plannedWrites.map(w => w.relFile),
        savedSourceIds: updates.map(u => u.id),
    };
}

export async function runTypecheck() {
    const start = Date.now();
    try {
        const { stdout, stderr } = await execFileAsync(
            'npm',
            ['run', 'typecheck', '--workspace', '@airpcombat/server'],
            { cwd: REPO_ROOT, timeout: 60000 },
        );
        return {
            ok: true,
            durationMs: Date.now() - start,
            output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'TypeScript 校验通过，零错误。',
        };
    } catch (err) {
        return {
            ok: false,
            durationMs: Date.now() - start,
            output: [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').trim(),
        };
    }
}
