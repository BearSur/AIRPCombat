import { buffIconKey, clamp, html, icon } from './icons.js';
import { apiFetch } from './transport.js';

export const CELL_WIDTH = 60;
export const PAGE_SIZE = 18;
export const DOCK_ROWS = 2;
export const DOCK_MIN_COLS = 3;
export const DOCK_MAX_COLS = 9;
export const HEIGHT_MAP_K = 4;
export const HEIGHT_MAP_OPACITY = 0.7;
export const AI_PILL_OPEN_KEY = 'airpcombat.aiPill.open';
export const DECISION_AI_SPOILER_FREE_KEY = 'airpcombat.decisionAi.spoilerFree';
export const ASSISTANT_TIPS_MUTED_KEY = 'airpcombat.assistant.tipsMuted';
export const ASSISTANT_HIDDEN_KEY = 'airpcombat.assistant.hidden';
export const ASSISTANT_POS_KEY = 'airpcombat.assistant.pos.v2';
export const INTRO_LAST_BATTLE_KEY = 'airpcombat.intro.lastBattleId';
export const BATTLE_INTRO_DELAY_MS = 500;
export const BATTLE_INTRO_DURATION_MS = 2550;
export const PILL_TITLE_THROTTLE_MS = 400;
export const PILL_COMPACT_LINGER_MS = 1800;
export const PILL_FADE_OUT_MS = 240;

export const $ = selector => (typeof document !== 'undefined' ? document.querySelector(selector) : null);

export function loadAiPillOpen() {
  try {
    return globalThis.localStorage?.getItem(AI_PILL_OPEN_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveAiPillOpen(open) {
  try {
    globalThis.localStorage?.setItem(AI_PILL_OPEN_KEY, open ? 'true' : 'false');
  } catch {
    // 忽略存储不可用错误。
  }
}

export function loadDecisionAiSpoilerFree() {
  try {
    const raw = globalThis.localStorage?.getItem(DECISION_AI_SPOILER_FREE_KEY);
    return raw === null ? true : raw !== 'false';
  } catch {
    return true;
  }
}

export function saveDecisionAiSpoilerFree(enabled) {
  try {
    globalThis.localStorage?.setItem(DECISION_AI_SPOILER_FREE_KEY, enabled ? 'true' : 'false');
  } catch {
    // 忽略存储不可用错误。
  }
}

export function loadAssistantTipsMuted() {
  try {
    return globalThis.localStorage?.getItem(ASSISTANT_TIPS_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveAssistantTipsMuted(muted) {
  try {
    globalThis.localStorage?.setItem(ASSISTANT_TIPS_MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // 忽略存储不可用错误。
  }
}

export function loadAssistantHidden() {
  try {
    return globalThis.localStorage?.getItem(ASSISTANT_HIDDEN_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveAssistantHidden(hidden) {
  try {
    globalThis.localStorage?.setItem(ASSISTANT_HIDDEN_KEY, hidden ? 'true' : 'false');
  } catch {
    // 忽略存储不可用错误。
  }
}

export function loadAssistantPos() {
  try {
    const raw = globalThis.localStorage?.getItem(ASSISTANT_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.x === 'number' && Number.isFinite(parsed.x) && typeof parsed?.y === 'number' && Number.isFinite(parsed.y)) {
      return { x: parsed.x, y: parsed.y };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveAssistantPos(pos) {
  try {
    if (!pos) globalThis.localStorage?.removeItem(ASSISTANT_POS_KEY);
    else globalThis.localStorage?.setItem(ASSISTANT_POS_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
  } catch {
    // 忽略存储不可用错误。
  }
}

export const ui = {
  battle: null,
  loading: true,
  playing: false,
  error: '',
  tab: 'skills',
  prevPlayerTab: 'skills',
  page: 0,
  pages: 1,
  dockCols: DOCK_MAX_COLS,
  selectedAction: null, // { kind: 'skill' | 'item' | 'equipment', id: string }
  multiTargets: [],
  hoveredCell: null,
  dockInspectId: null,
  selectedUnitId: null,
  dockOpen: true,
  selectedMapCell: null,
  pendingMoveCell: null,
  pendingMovePath: null,
  pendingJumpCell: null,
  cellTipExpanded: false,
  viewMode: 'top', // 'top' = 90° 俯视, 'raised' = 3D 立体
  logOpen: false,
  pillOpen: loadAiPillOpen(),
  settleOpen: false,
  settleReason: '',
  battleLogDownloadedId: null,
  timeline: {
    open: false,
    selectedId: null,
    filterPinned: false,
    shattering: false,
    committing: false,
  },
  ask: {
    questionId: null,
    selected: new Set(),
    customText: '',
    minimized: false,
    submitting: false,
  },
  introPlayedBattleId: null,
  heightMap: {
    enabled: true,
  },
  cam: { x: 0, y: 0, scale: 1 },
  ai: {
    active: false,
    settled: false,
    fading: false,
    lastError: '',
    scope: 'battle',
    actorId: null,
    startedAt: 0,
    elapsedSec: 0,
    runs: [],
    currentRunId: null,
    nextRunSeq: 0,
    nextEntrySeq: 0,
    pinnedToBottom: true,
    compactTitle: '',
    compactKind: '',
    lastTitleAt: 0,
    pendingTitle: null,
  },
  decisionAi: {
    spoilerFree: loadDecisionAiSpoilerFree(),
    menuOpen: false,
    dossierAgentId: null,
    popoverOpen: false,
    revealedThinkIds: new Set(),
    activeThinking: {
      active: false,
      agentId: null,
      agentName: '',
      unitId: null,
      label: '',
      settling: false,
      squadUnitIds: [],
    },
    bubbles: [],
    seenSpeechIds: new Set(),
  },
  assistant: {
    open: false,
    hidden: loadAssistantHidden(),
    gearMenuOpen: false,
    pos: loadAssistantPos(),
    tipsMuted: loadAssistantTipsMuted(),
    tipBag: [],
    activeTip: '',
    draftText: '',
    sending: false,
    streaming: false,
    activeWriteTool: false,
    statusText: '',
    streamText: '',
    streamTools: [],
    lastError: '',
    moodOverride: null,
    moodOverrideUntil: 0,
    lastInteractAt: Date.now(),
  },
};

export const runtime = {
  busyRefresh: null,
  mapWidth: 1080,
  mapHeight: 1620,
  cellHeight: 60,
  renderedHeightSignature: '',
  propIconFiles: new Map(),
  playbackQueue: [],
  pendingFinalBattle: null,
  pendingQuestion: null,
  playbackToken: 0,
  animatingUnitIds: new Set(),
  animatedPoses: new Map(),
  pendingAutoControlCount: 0,
  pendingDecisionAiControlCount: 0,
  pendingReactionCount: 0,
};

// 跨模块回调钩子，由 main.js 统一注册，避免模块间循环调用。
export const hooks = {
  renderBattle: () => {},
  applyBattle: () => {},
  requestBattle: () => Promise.resolve(),
  sendAction: () => {},
  answerQuestion: () => Promise.resolve(),
  setReactionPolicy: () => Promise.resolve(),
  toggleUnitAutoControl: () => Promise.resolve(),
  toggleUnitDecisionAiControl: () => Promise.resolve(),
  toggleAllDecisionAiControl: () => Promise.resolve(),
  openDecisionAiDossier: () => {},
  closeDecisionAiDossier: () => {},
  toggleDecisionAiMenu: () => {},
  closeDecisionAiMenu: () => {},
  toggleDecisionAiSpoilerFree: () => {},
  renderDecisionAiOverlays: () => {},
  renderDecisionAiMenu: () => {},
  renderDecisionAiDossier: () => {},
  sendAssistantChat: () => Promise.resolve(),
  abortAssistant: () => Promise.resolve(),
  clearAssistant: () => Promise.resolve(),
  toggleBearHidden: () => {},
  renderAssistantBear: () => {},
  clickCell: () => {},
  handleRightClick: () => {},
  onStageFrame: null,
  toggleViewMode: () => {},
  skipPlayback: () => {},
  lookAt: () => {},
  renderOverlay: () => {},
  renderTokens: () => {},
  renderDock: () => {},
  renderParty: () => {},
  renderInitiative: () => {},
  renderMapTools: () => {},
  renderHeightLabels: () => {},
  renderHeightMap: () => {},
  renderAiPill: () => {},
  renderAskPlayer: () => {},
  openSettleModal: () => {},
  closeSettleModal: () => {},
  confirmEarlySettle: () => {},
  openTimeline: () => {},
  closeTimeline: () => {},
  toggleTimeline: () => {},
  quickUndo: () => {},
  rollbackToCheckpoint: () => Promise.resolve(false),
  toggleCheckpointPin: () => Promise.resolve(false),
  renderTimeline: () => {},
  inspectUnitInDock: () => {},
  exitDockInspect: () => {},
  clearSelectedAction: () => {},
  hideTip: () => {},
  showTip: () => {},
};

export function hasPlayedBattleIntro(battleId) {
  if (!battleId) return true;
  if (ui.introPlayedBattleId === battleId) return true;
  try {
    return globalThis.sessionStorage?.getItem(INTRO_LAST_BATTLE_KEY) === battleId;
  } catch {
    return false;
  }
}

export function markBattleIntroPlayed(battleId) {
  ui.introPlayedBattleId = battleId;
  try {
    if (battleId) globalThis.sessionStorage?.setItem(INTRO_LAST_BATTLE_KEY, battleId);
  } catch {
    // 忽略受限环境。
  }
}

export const resource = (unit, key) => unit?.resources?.[key] ?? { current: 0, max: 0 };
export const fraction = ({ current, max }) => (max > 0 ? clamp(current / max, 0, 1) : 0);
export const alive = unit => resource(unit, 'HP').current > 0;
export const findUnit = (id, battle = ui.battle) => battle?.units?.find(unit => unit.id === id);
export const currentUnit = (battle = ui.battle) => findUnit(battle?.currentUnitId, battle);
export const isPlayer = (unit, battle = ui.battle) => Boolean(unit && battle?.playerUnitIds?.includes(unit.id));
export const isAutoControlled = (unit, battle = ui.battle) =>
  Boolean(unit && battle?.aiControlledPlayerUnitIds?.includes(unit.id));
export const isDecisionAiUnit = (unit, battle = ui.battle) =>
  Boolean(unit && battle?.decisionAiUnitIds?.includes(unit.id));
export const findDecisionAgentForUnit = (unitId, battle = ui.battle) =>
  (battle?.decisionAgents ?? []).find(spec => Array.isArray(spec.unitIds) && spec.unitIds.includes(unitId)) ?? null;

export function unitRelation(unit, battle = ui.battle) {
  if (!unit || !battle) return 'foe';
  if (isPlayer(unit, battle)) return 'player';
  if (!unit.teamId) return 'foe';
  const playerTeams = new Set(
    battle.units.filter(candidate => isPlayer(candidate, battle)).map(item => item.teamId).filter(Boolean),
  );
  return playerTeams.has(unit.teamId) ? 'ally-ai' : 'foe';
}

export const isFriendly = (unit, battle = ui.battle) => unitRelation(unit, battle) !== 'foe';

export const activeControlUnit = (battle = ui.battle) => {
  const now = currentUnit(battle);
  const players = battle?.units?.filter(candidate => isPlayer(candidate, battle)) ?? [];
  return now && isPlayer(now, battle) ? now : players.find(alive) ?? players[0];
};

export const canAct = (state = ui) => !state.loading && !state.playing && !state.battle?.busy
  && Boolean(state.battle?.needsPlayerInput) && !isAutoControlled(currentUnit(state.battle), state.battle);

export const unitAt = ({ x, y }, battle = ui.battle) => battle?.units?.find(unit =>
  alive(unit) && unit.position.x === x && unit.position.y === y);

export const inMap = ({ x, y }, battle = ui.battle) => Boolean(battle && x >= 0 && y >= 0 &&
  x < battle.width && y < battle.height);

export function cellHeightAt(x, y, battle = ui.battle) {
  const value = battle?.heights?.[y]?.[x];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function heightIntensity(height, k = HEIGHT_MAP_K) {
  const abs = Math.abs(height);
  return abs === 0 ? 0 : abs / (abs + k);
}

export function formatHeight(height) {
  const rounded = Number.isInteger(height) ? height : Number(height.toFixed(2));
  if (rounded === 0) return '0';
  return rounded > 0 ? `+${rounded}` : `−${Math.abs(rounded)}`;
}

export function heightCellColors(height) {
  const t = heightIntensity(height);
  if (height > 0) {
    const fillHue = (38 - 44 * t + 360) % 360;
    const fillSat = 84 + 12 * t;
    const fillLight = 57 - 12 * t;
    const fillAlpha = 0.56 + 0.32 * t;
    const borderHue = (fillHue + 8) % 360;
    const borderSat = 94;
    const borderLight = 88 - 8 * t;
    const borderAlpha = 0.58 + 0.18 * t;
    return {
      fill: `hsla(${fillHue.toFixed(1)}, ${fillSat.toFixed(1)}%, ${fillLight.toFixed(1)}%, ${fillAlpha.toFixed(3)})`,
      border: `hsla(${borderHue.toFixed(1)}, ${borderSat.toFixed(1)}%, ${borderLight.toFixed(1)}%, ${borderAlpha.toFixed(3)})`,
      swatch: `hsl(${fillHue.toFixed(1)}, ${fillSat.toFixed(1)}%, ${fillLight.toFixed(1)}%)`,
    };
  }
  if (height < 0) {
    const fillHue = 198 + 36 * t;
    const fillSat = 80 + 14 * t;
    const fillLight = 58 - 19 * t;
    const fillAlpha = 0.56 + 0.32 * t;
    const borderHue = fillHue - 10;
    const borderSat = 92;
    const borderLight = 86 - 8 * t;
    const borderAlpha = 0.58 + 0.18 * t;
    return {
      fill: `hsla(${fillHue.toFixed(1)}, ${fillSat.toFixed(1)}%, ${fillLight.toFixed(1)}%, ${fillAlpha.toFixed(3)})`,
      border: `hsla(${borderHue.toFixed(1)}, ${borderSat.toFixed(1)}%, ${borderLight.toFixed(1)}%, ${borderAlpha.toFixed(3)})`,
      swatch: `hsl(${fillHue.toFixed(1)}, ${fillSat.toFixed(1)}%, ${fillLight.toFixed(1)}%)`,
    };
  }
  return {
    fill: 'hsla(222, 12%, 58%, 0.44)',
    border: 'hsla(222, 16%, 88%, 0.54)',
    swatch: 'hsl(222, 12%, 58%)',
  };
}

export function resetSelectedAction() {
  ui.selectedAction = null;
  ui.multiTargets = [];
  ui.pendingJumpCell = null;
}

export async function loadPropIcons() {
  try {
    const response = await apiFetch('assets/props/props.json');
    if (!response.ok) return;
    const entries = await response.json();
    if (Array.isArray(entries)) {
      runtime.propIconFiles = new Map(entries.map(({ id, file }) => [id, file]));
    }
  } catch {
    // 清单加载失败或为空时，地图物件将自动回退为圆形单字图牌。
  }
}

function portraitFraming(portraitUrl) {
  if (typeof portraitUrl !== 'string') return '';
  const match = portraitUrl.match(/#framing=(full|bust|large)\b/);
  return match ? match[1] : '';
}

export function portrait(unit) {
  const url = typeof unit.portraitUrl === 'string' ? unit.portraitUrl.trim() : '';
  const framing = portraitFraming(url);
  const framingAttr = framing ? ` data-framing="${framing}"` : '';
  const cls = url ? 'por has-portrait' : 'por';
  const image = url
    ? `<img class="remote-portrait" src="${html(url)}" alt="" referrerpolicy="no-referrer">`
    : '';
  return `<div class="${cls}"${framingAttr}>${icon('helm')}${image}</div>`;
}

export function buffIcons(unit, limit) {
  const visible = unit.buffs.slice(0, limit);
  const remaining = unit.buffs.length - visible.length;
  return visible.map(buff => icon(buffIconKey(buff))).join('') +
    (remaining ? `<span class="more">+${remaining}</span>` : '');
}
