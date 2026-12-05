const state = {
  games: [],
  campaigns: [],
  refreshedAt: null,
  unavailableCampaigns: 0,
  normalOrder: [],
  savedNormalOrder: [],
  tracker: {
    current: null,
    claims: [],
  },
  settings: {
    priority: [],
    exclude: [],
    priority_mode: "PRIORITY_ONLY",
    mine_all: true,
    enable_badges_emotes: false,
  },
  saveTimer: null,
  saveInFlight: null,
  savedSettings: null,
  dirtySettings: new Set(),
  normalOrderSaveTimer: null,
  normalOrderSaveInFlight: null,
  normalOrderDirty: false,
  trackerStream: null,
  refreshJobTimer: null,
  logsTimer: null,
  minerStatus: {
    reload_required: false,
    action_pending: null,
  },
  minerWaitId: null,
  minerActionInFlight: false,
  minerNote: "",
  auth: null,
  trackerReconnecting: false,
  claimsShown: 20,
  claimsKey: "",
  filterQuery: "",
  statusFilter: "all",
  hideStale: false,
  mobileBoard: "priority",
  logData: null,
  logEntries: [],
  logText: "",
  logsPinned: true,
  logsBehind: false,
  logLevel: "all",
  logFilter: "",
  logLimit: 100,
  activeTab: "dashboard",
  draggedName: null,
  dragPlacement: null,
  pointerDrag: null,
  boardsDirty: false,
  expandedGames: new Set(),
};

// Lookups derived from the campaign cache and the tracker. They are rebuilt when
// that data changes, so a render pass does not rescan every campaign for every
// game. `status` is cleared at the start of each render pass instead, because it
// also depends on the clock.
const index = {
  gameByName: new Map(),
  campaignsByGame: new Map(),
  search: new Map(),
  claimedDropIds: new Set(),
  currentDropId: null,
  miningGame: null,
  status: new Map(),
};

// list element → Map(game name → { li, key }), see renderList
const listCards = new Map();

const PRIORITY_MODES = [
  {
    value: "PRIORITY_ONLY",
    label: "Priority only",
    description:
      "Mine only the games on your Priority list, in the order shown. Every other game is ignored.",
    queueNote: "Mined in this order. Other games are ignored.",
  },
  {
    value: "ENDING_SOONEST",
    label: "Ending soonest",
    description:
      "Mine Priority games first, then any other eligible game whose campaign ends the soonest.",
    queueNote: "Mined in this order, then any other game by soonest end.",
    normalRule: "soonest ending first",
  },
  {
    value: "LOW_AVBL_FIRST",
    label: "Low availability first",
    description:
      "Mine Priority games first, then other eligible games whose drops are rarest (lowest availability) first.",
    queueNote: "Mined in this order, then any other game by lowest availability.",
    normalRule: "lowest availability first",
  },
];

const COLUMNS = {
  priority: "priority",
  normal: "normal",
  blocked: "blocked",
};

const COLUMN_LABELS = {
  priority: "Priority",
  normal: "Normal",
  blocked: "Blocked",
};

const COLUMN_CONTROLS = {
  priority: [
    { label: "Normal", style: "secondary", action: "normal" },
    { label: "Block", style: "warn", action: "block" },
  ],
  normal: [
    { label: "Priority", style: "primary", action: "priority" },
    { label: "Block", style: "warn", action: "block" },
  ],
  blocked: [
    { label: "Priority", style: "primary", action: "priority" },
    { label: "Normal", style: "secondary", action: "normal" },
  ],
};

const ACTIVE_TAB_STORAGE_KEY = "twitchDropsControl.activeTab";
const HIDE_STALE_STORAGE_KEY = "twitchDropsControl.hideStale";
// A stale game is one in Priority or Blocked that the latest Twitch campaign list
// does not mention. It stays assigned so a surprise campaign is mined at once.
const STALE_HINT =
  "Not in the latest Twitch campaign list. It stays in this list, so a surprise campaign is mined right away.";
const DRAG_ACTIVATION_PX = 6;
const DRAG_LIST_HIT_PADDING = 36;
const DRAG_LIST_VERTICAL_PADDING = 120;
const DRAG_EDGE_SCROLL_ZONE = 82;
const DRAG_MAX_SCROLL_SPEED = 22;
const DRAG_INTERACTIVE_SELECTOR =
  "a, button, input, select, textarea, summary, [role='button'], [contenteditable='true']";
const elements = {
  tabButtons: Array.from(document.querySelectorAll("[role='tab'][data-tab]")),
  tabPanels: Array.from(document.querySelectorAll("[role='tabpanel'][data-panel]")),
  boards: document.getElementById("boards"),
  priorityList: document.getElementById("priorityList"),
  normalList: document.getElementById("normalList"),
  blockedList: document.getElementById("blockedList"),
  priorityCount: document.getElementById("priorityCount"),
  normalCount: document.getElementById("normalCount"),
  blockedCount: document.getElementById("blockedCount"),
  switchPriorityCount: document.getElementById("switchPriorityCount"),
  switchNormalCount: document.getElementById("switchNormalCount"),
  switchBlockedCount: document.getElementById("switchBlockedCount"),
  priorityNote: document.getElementById("priorityNote"),
  normalNote: document.getElementById("normalNote"),
  blockedNote: document.getElementById("blockedNote"),
  statItemsLeft: document.getElementById("statItemsLeft"),
  statEndingSoon: document.getElementById("statEndingSoon"),
  statClaimedToday: document.getElementById("statClaimedToday"),
  statClaimedTotal: document.getElementById("statClaimedTotal"),
  saveStatus: document.getElementById("saveStatus"),
  priorityMode: document.getElementById("priorityMode"),
  priorityModeTooltip: document.getElementById("priorityModeTooltip"),
  mineAll: document.getElementById("mineAll"),
  enableBadgesEmotes: document.getElementById("enableBadgesEmotes"),
  refreshButtons: Array.from(document.querySelectorAll("[data-refresh-drops]")),
  refreshMeta: document.getElementById("refreshMeta"),
  campaignRefreshMeta: document.getElementById("campaignRefreshMeta"),
  trackerUpdated: document.getElementById("trackerUpdated"),
  trackerChip: document.getElementById("trackerChip"),
  trackerNote: document.getElementById("trackerNote"),
  currentDropImage: document.getElementById("currentDropImage"),
  currentEta: document.getElementById("currentEta"),
  currentDropName: document.getElementById("currentDropName"),
  currentDropContext: document.getElementById("currentDropContext"),
  currentCampaign: document.getElementById("currentCampaign"),
  currentCampaignDrops: document.getElementById("currentCampaignDrops"),
  currentProgressText: document.getElementById("currentProgressText"),
  currentProgressPercent: document.getElementById("currentProgressPercent"),
  currentProgressBar: document.getElementById("currentProgressBar"),
  blockCurrentBtn: document.getElementById("blockCurrentBtn"),
  claimCount: document.getElementById("claimCount"),
  claimMeta: document.getElementById("claimMeta"),
  claimList: document.getElementById("claimList"),
  claimMoreBtn: document.getElementById("claimMoreBtn"),
  setupCard: document.getElementById("setupCard"),
  setupSteps: document.getElementById("setupSteps"),
  queueList: document.getElementById("queueList"),
  queueMeta: document.getElementById("queueMeta"),
  queueEditBtn: document.getElementById("queueEditBtn"),
  syncHint: document.getElementById("syncHint"),
  accountTag: document.getElementById("accountTag"),
  accountText: document.getElementById("accountText"),
  authLink: document.getElementById("authLink"),
  loginCard: document.getElementById("loginCard"),
  loginReason: document.getElementById("loginReason"),
  loginForm: document.getElementById("loginForm"),
  loginUrl: document.getElementById("loginUrl"),
  loginSubmitBtn: document.getElementById("loginSubmitBtn"),
  loginMeta: document.getElementById("loginMeta"),
  gameSearch: document.getElementById("gameSearch"),
  showFilter: document.getElementById("showFilter"),
  boardSwitch: document.getElementById("boardSwitch"),
  staleActions: document.getElementById("staleActions"),
  hideStaleBtn: document.getElementById("hideStaleBtn"),
  clearStaleBtn: document.getElementById("clearStaleBtn"),
  consoleMeta: document.getElementById("consoleMeta"),
  consoleOutput: document.getElementById("consoleOutput"),
  consoleLive: document.getElementById("consoleLive"),
  refreshLogsBtn: document.getElementById("refreshLogsBtn"),
  logFilter: document.getElementById("logFilter"),
  logLevel: document.getElementById("logLevel"),
  logLimit: document.getElementById("logLimit"),
  copyLogsBtn: document.getElementById("copyLogsBtn"),
  jumpLatestBtn: document.getElementById("jumpLatestBtn"),
  reloadMinerBtn: document.getElementById("reloadMinerBtn"),
  restartMinerBtn: document.getElementById("restartMinerBtn"),
  minerControlMeta: document.getElementById("minerControlMeta"),
  applyBanner: document.getElementById("applyBanner"),
  applyBannerText: document.getElementById("applyBannerText"),
  bannerReloadBtn: document.getElementById("bannerReloadBtn"),
  toastRegion: document.getElementById("toastRegion"),
};

const BASE_TITLE = "Twitch Drops Control";
const MAX_TOASTS = 4;
const TICK_MS = 30000;
const AUTH_RECHECK_MS = 10 * 60000;
const SOON_MS = 24 * 3600000;
// Progress arrives about once a minute while mining; much longer than this
// without an update means the miner is idle, switching channels or not running.
const TRACKER_STALE_MS = 6 * 60000;
const CLAIMS_PAGE = 20;
const QUEUE_LIMIT = 8;
const CACHE_STALE_MS = 24 * 3600000;

// Intl formatters are expensive to create, so the page keeps one of each.
const DATE_TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

// tone: idle | busy | ok | warn | error. Errors also raise a toast, since the
// status tag alone is easy to miss while working further down a list.
function setStatus(message, tone = "idle") {
  elements.saveStatus.textContent = message;
  elements.saveStatus.title = message;
  elements.saveStatus.dataset.tone = tone;
  if (tone === "error") {
    showToast(message, "error", 10000);
  }
}

function showToast(message, tone = "info", timeoutMs = 6000) {
  const toast = document.createElement("div");
  toast.className = `toast ${tone}`;
  const text = document.createElement("span");
  text.textContent = message;
  const close = document.createElement("button");
  close.className = "toast-close";
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "Dismiss notification");
  const dismiss = () => toast.remove();
  close.addEventListener("click", dismiss);
  toast.append(text, close);
  elements.toastRegion.appendChild(toast);
  while (elements.toastRegion.children.length > MAX_TOASTS) {
    elements.toastRegion.firstElementChild.remove();
  }
  if (timeoutMs > 0) {
    setTimeout(dismiss, timeoutMs);
  }
}

function setRefreshButtonsDisabled(disabled) {
  for (const button of elements.refreshButtons) {
    button.disabled = disabled;
  }
}

function setMinerControlsDisabled(disabled) {
  for (const button of [
    elements.reloadMinerBtn,
    elements.restartMinerBtn,
    elements.bannerReloadBtn,
  ]) {
    button.disabled = disabled;
  }
}

function minerActionLabel(action) {
  return action === "restart" ? "Full restart" : "Reload";
}

function pendingApplyStatusMessage(status = state.minerStatus) {
  return status.reload_required ? "Saved changes require a miner reload." : null;
}

// The tag reports saves and refreshes. A pending reload is the banner's job.
function setPendingApplyStatus(restingMessage) {
  setStatus(restingMessage, restingMessage === "Ready" ? "idle" : "ok");
}

function renderMinerStatus() {
  const status = state.minerStatus;
  const waiting = status.action_pending && (status.state === "waiting_login"
    ? "The miner is waiting for Twitch login."
    : `${minerActionLabel(status.action_pending)} is pending.`);
  const notice = waiting || pendingApplyStatusMessage(status) || "";
  elements.applyBanner.hidden = !notice;
  if (elements.applyBannerText.textContent !== notice) {
    elements.applyBannerText.textContent = notice;
  }
  setMinerControlsDisabled(state.minerActionInFlight || Boolean(state.minerWaitId));
  elements.minerControlMeta.hidden = !state.minerNote;
  elements.minerControlMeta.textContent = state.minerNote;
}

async function loadMinerStatus() {
  state.minerStatus = await fetchJson("/api/miner/status");
  renderMinerStatus();
  return state.minerStatus;
}

function finishMinerWait(note, tone) {
  state.minerWaitId = null;
  state.minerNote = note;
  setStatus(note, tone);
  if (tone === "ok") {
    showToast(note, "ok");
  }
  renderMinerStatus();
}

async function startMinerStatusPolling(id, label) {
  state.minerWaitId = id;
  renderMinerStatus();
  setStatus(`${label} requested...`, "busy");
  for (let attempt = 1; attempt <= 45; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (state.minerWaitId !== id) return;
    try {
      const status = await loadMinerStatus();
      if (status.applied_id === id) {
        finishMinerWait(status.reload_required
          ? `${label} completed. Saved changes still require a reload.`
          : `${label} applied.`, status.reload_required ? "warn" : "ok");
        return;
      }
      if (status.pending_id !== id) {
        finishMinerWait(`${label} was replaced by another request.`, "warn");
        return;
      }
    } catch (error) {
      if (attempt === 45) {
        finishMinerWait(`Status check failed: ${error.message}`, "error");
        return;
      }
    }
  }
  finishMinerWait(`${label} is still pending. Check the miner or retry.`, "warn");
}

async function queueMinerAction(action) {
  const label = minerActionLabel(action);
  if (
    action === "restart" &&
    !window.confirm(
      "Full restart makes the miner process exit. It only comes back if something " +
        "restarts it, such as the restart policy in the bundled Docker compose files. Continue?"
    )
  ) {
    return;
  }
  state.minerActionInFlight = true;
  state.minerNote = "";
  renderMinerStatus();
  try {
    const status = await loadMinerStatus();
    // Early returns below leave the status tag on whatever it said before.
    if (status.pending_id && !window.confirm("Replace the pending miner request?")) return;
    if (!await flushNormalOrder() || !await flushSettings()) return;
    setStatus(`${label} queued...`, "busy");
    const result = await fetchJson(`/api/miner/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ retry_id: status.pending_id }),
    });
    state.minerStatus = { ...status, action_pending: action, pending_id: result.id };
    startMinerStatusPolling(result.id, label);
  } catch (error) {
    state.minerNote = `${label} failed: ${error.message}`;
    setStatus(state.minerNote, "error");
  } finally {
    state.minerActionInFlight = false;
    renderMinerStatus();
  }
}

function getSavedTab() {
  try {
    return window.localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveActiveTab(tabName) {
  try {
    window.localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, tabName);
  } catch {
    // Local storage can be disabled; tab navigation should still work.
  }
}

function loadHideStale() {
  try {
    return window.localStorage.getItem(HIDE_STALE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function saveHideStale() {
  try {
    window.localStorage.setItem(HIDE_STALE_STORAGE_KEY, state.hideStale ? "1" : "0");
  } catch {
    // Local storage can be disabled; hiding still works for this page.
  }
}

function unique(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

function formatRelativeTime(date) {
  const diffMs = Math.max(Date.now() - date.getTime(), 0);
  const minutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (hours > 0) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  if (minutes > 0) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  return "just now";
}

function formatTimeLeft(ms) {
  const minutes = Math.max(Math.ceil(ms / 60000), 0);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days >= 2) return `${days}d`;
  if (hours >= 10 || (hours >= 1 && minutes % 60 === 0)) return `${hours}h`;
  if (hours >= 1) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

// Elements carrying data-ago / data-until keep their text current on the
// periodic tick instead of freezing at whatever it said when they were drawn.
function updateTimeLabel(el) {
  if (el.dataset.ago) {
    const date = new Date(el.dataset.ago);
    if (!Number.isNaN(date.getTime())) {
      el.textContent = formatRelativeTime(date);
    }
  }
  if (el.dataset.until) {
    const left = new Date(el.dataset.until).getTime() - Date.now();
    if (Number.isNaN(left)) return;
    el.textContent =
      left > 0
        ? `${el.dataset.untilPrefix || ""}${formatTimeLeft(left)}${el.dataset.untilSuffix || ""}`
        : el.dataset.untilDone || "Ended";
    el.classList.toggle("soon", left > 0 && left < SOON_MS);
  }
}

function refreshTimeLabels() {
  for (const el of document.querySelectorAll("[data-ago], [data-until]")) {
    updateTimeLabel(el);
  }
}

function createAgoLabel(iso, className = "") {
  const span = document.createElement("span");
  span.className = className;
  span.dataset.ago = iso;
  updateTimeLabel(span);
  return span;
}

function createUntilLabel(iso, { prefix = "", suffix = "", done = "Ended", className = "" } = {}) {
  const span = document.createElement("span");
  span.className = className;
  span.dataset.until = iso;
  span.dataset.untilPrefix = prefix;
  span.dataset.untilSuffix = suffix;
  span.dataset.untilDone = done;
  updateTimeLabel(span);
  return span;
}

function updateRefreshMeta() {
  let label = "Last refreshed: never";
  if (state.refreshedAt) {
    const refreshed = new Date(state.refreshedAt);
    if (Number.isNaN(refreshed.getTime())) {
      label = "Last refreshed: unknown";
    } else {
      const count = state.unavailableCampaigns;
      const unavailable = count ? ` · ${count} ${count === 1 ? "campaign" : "campaigns"} unavailable` : "";
      label = `Last refreshed: ${DATE_TIME_FORMAT.format(refreshed)} (${formatRelativeTime(refreshed)})${unavailable}`;
    }
  }
  elements.refreshMeta.textContent = label;
  elements.campaignRefreshMeta.textContent = label;
}

// Games the miner may pick from: Priority only mode mines just the Priority list.
function minableGames(lists) {
  const names =
    state.settings.priority_mode === "PRIORITY_ONLY"
      ? lists.priority
      : lists.priority.concat(lists.normal);
  return names.filter((name) => !lists.stale.has(name));
}

function claimedWithin(ms) {
  const cutoff = Date.now() - ms;
  return (state.tracker?.claims || []).filter((claim) => {
    const at = new Date(claim.claimed_at).getTime();
    return !Number.isNaN(at) && at >= cutoff;
  }).length;
}

function updateDashboardStats(lists) {
  let itemsLeft = 0;
  let endingSoon = 0;
  for (const name of minableGames(lists)) {
    const status = gameStatus(name);
    itemsLeft += status.left;
    if (status.endsAt && Date.parse(status.endsAt) - Date.now() < SOON_MS) {
      endingSoon += 1;
    }
  }
  const claims = state.tracker?.claims || [];

  elements.statItemsLeft.textContent = itemsLeft;
  // Deadlines only exist in caches refreshed after the page learned to store them.
  const deadlinesKnown = state.campaigns.some((campaign) => campaign.ends_at);
  elements.statEndingSoon.textContent = deadlinesKnown ? endingSoon : "-";
  elements.statEndingSoon.title = deadlinesKnown ? "" : "Refresh from Twitch to load deadlines";
  elements.statClaimedToday.textContent = claimedWithin(SOON_MS);
  elements.statClaimedTotal.textContent = claims.length;
}

function setupSteps() {
  const priorityOnly = state.settings.priority_mode === "PRIORITY_ONLY";
  return [
    {
      done: Boolean(state.refreshedAt),
      title: "Load your campaigns",
      copy: "Fetch the current Twitch drop campaigns so you can pick games from them.",
      action: { label: "Refresh from Twitch", run: refreshDrops },
    },
    {
      done: state.settings.priority.length > 0 || !priorityOnly,
      title: "Choose games to mine",
      copy: priorityOnly
        ? "Priority only mode mines nothing until at least one game is in the Priority list."
        : "Put the games you care about first in the Priority list.",
      action: { label: "Open Campaigns", run: () => activateTab("campaigns") },
    },
  ];
}

function renderSetup() {
  const steps = setupSteps();
  // Only for a signed-in account: the login card covers the step before this.
  const show = Boolean(state.auth?.authenticated) && steps.some((step) => !step.done);
  elements.setupCard.hidden = !show;
  if (!show) return;

  const firstOpen = steps.findIndex((step) => !step.done);
  elements.setupSteps.replaceChildren();
  steps.forEach((step, index) => {
    const li = document.createElement("li");
    li.className = step.done ? "done" : index === firstOpen ? "current" : "";
    const marker = document.createElement("span");
    marker.className = "setup-marker";
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = step.done ? "✓" : String(index + 1);
    const body = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = step.title;
    body.appendChild(title);
    if (!step.done) {
      const copy = document.createElement("span");
      copy.textContent = step.copy;
      body.appendChild(copy);
    }
    li.append(marker, body);
    if (!step.done && index === firstOpen) {
      const button = document.createElement("button");
      button.className = "button small";
      button.type = "button";
      button.textContent = step.action.label;
      button.addEventListener("click", step.action.run);
      li.appendChild(button);
    }
    elements.setupSteps.appendChild(li);
  });
}

function createQueueItem(name, rank, stale) {
  const status = gameStatus(name);
  const li = document.createElement("li");
  li.className = [
    "queue-item",
    status.done ? "done" : "",
    status.mining ? "mining" : "",
    stale ? "stale" : "",
  ].filter(Boolean).join(" ");

  const rankEl = document.createElement("span");
  rankEl.className = "queue-rank";
  rankEl.textContent = rank;

  const main = document.createElement("div");
  main.className = "queue-main";
  const title = document.createElement("span");
  title.className = "queue-name";
  title.textContent = name;
  title.title = name;
  main.appendChild(title);
  if (status.summary.total > 0) {
    const meter = document.createElement("span");
    meter.className = "queue-meter";
    const track = document.createElement("span");
    track.className = "queue-track";
    track.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.style.width = `${Math.round((status.summary.mined / status.summary.total) * 100)}%`;
    track.appendChild(fill);
    const count = document.createElement("span");
    count.textContent = `${status.summary.mined}/${status.summary.total}`;
    meter.append(track, count);
    main.appendChild(meter);
  }

  const side = document.createElement("div");
  side.className = "queue-side";
  if (stale) {
    side.appendChild(createBadge("Stale", "muted", STALE_HINT));
  }
  for (const badge of gameBadges(status, 2)) {
    side.appendChild(badge);
  }
  li.append(rankEl, main, side);
  return li;
}

// The rank is the position in the saved Priority list, the same number the
// Priority board shows, so the queue and the board agree after filtering.
function renderQueue(lists) {
  const mode = PRIORITY_MODES.find((entry) => entry.value === state.settings.priority_mode);
  elements.queueMeta.textContent = mode ? mode.queueNote : "In mining order";
  elements.queueList.replaceChildren();

  if (lists.priority.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent =
      state.settings.priority_mode === "PRIORITY_ONLY"
        ? "Nothing is queued, so the miner has nothing to mine. Add games to Priority."
        : "No priority games. The miner picks eligible games by the rule above.";
    elements.queueList.appendChild(empty);
    return;
  }

  const queued = lists.priority.filter((name) => !(state.hideStale && lists.stale.has(name)));
  if (queued.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "Every Priority game is stale. Show stale to see them.";
    elements.queueList.appendChild(empty);
    return;
  }

  for (const name of queued.slice(0, QUEUE_LIMIT)) {
    elements.queueList.appendChild(
      createQueueItem(name, lists.priority.indexOf(name) + 1, lists.stale.has(name))
    );
  }
  const hidden = queued.length - QUEUE_LIMIT;
  if (hidden > 0) {
    const more = document.createElement("li");
    more.className = "queue-more";
    more.textContent = `+${hidden} more in Priority`;
    elements.queueList.appendChild(more);
  }
}

function renderSyncHint() {
  const refreshed = state.refreshedAt ? new Date(state.refreshedAt) : null;
  const old = refreshed && !Number.isNaN(refreshed.getTime()) && Date.now() - refreshed > CACHE_STALE_MS;
  const needsDeadlines = state.campaigns.length > 0 && !state.campaigns.some((c) => c.ends_at);
  elements.syncHint.classList.toggle("warn", Boolean(old) || needsDeadlines);
  elements.syncHint.textContent = !refreshed
    ? "Load campaigns once so the Campaigns tab has games to list. The miner loads its own data."
    : old
      ? "This list is more than a day old. Refresh to pick up new campaigns."
      : needsDeadlines
        ? "Refresh once more to load campaign deadlines and account link status."
        : "Only the Campaigns tab uses this list. The miner loads its own data.";
}

function renderDashboardPanels() {
  const lists = normalizeLists();
  updateDashboardStats(lists);
  renderQueue(lists);
  renderSetup();
  renderSyncHint();
  renderTrackerNote(trackerState());
  renderBlockCurrentButton();
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed: ${response.status}`);
  }
  return response.json();
}

async function loadSettings() {
  const settings = await fetchJson("/api/settings");
  state.savedSettings = settings;
  state.settings = {
    ...state.settings,
    ...settings,
    priority: unique(settings.priority || []),
    exclude: unique(settings.exclude || []),
  };
  return settings;
}

// Group campaigns by game and build one lowercased search string per game, so
// filtering by search does not walk every campaign on every keystroke.
function reindexCampaigns() {
  index.gameByName = new Map(state.games.map((game) => [game.name, game]));
  index.campaignsByGame = new Map(state.games.map((game) => [game.name, []]));
  for (const campaign of state.campaigns) {
    const name = campaign.game?.name;
    if (!name) continue;
    const campaigns = index.campaignsByGame.get(name);
    if (campaigns) {
      campaigns.push(campaign);
    } else {
      index.campaignsByGame.set(name, [campaign]);
    }
  }
  index.search = new Map();
  for (const [name, campaigns] of index.campaignsByGame) {
    const parts = [name, index.gameByName.get(name)?.id];
    for (const campaign of campaigns) {
      parts.push(campaign.name, campaign.status);
      for (const drop of campaign.drops || []) {
        parts.push(drop.name);
        for (const reward of drop.rewards || []) {
          parts.push(reward?.name);
        }
      }
    }
    index.search.set(name, parts.filter(Boolean).join(" ").toLowerCase());
  }
}

function applyDropsData(data, useSavedOrder) {
  state.games = data.games || [];
  state.campaigns = data.campaigns || [];
  state.refreshedAt = data.refreshed_at || null;
  state.unavailableCampaigns = data.unavailable_campaigns || 0;
  reindexCampaigns();
  if (useSavedOrder && !state.normalOrderDirty && !state.normalOrderSaveInFlight) {
    state.savedNormalOrder = data.normal_order || [];
    state.normalOrder = unique(state.savedNormalOrder).filter((name) => index.gameByName.has(name));
  }
  if (updateNormalOrder()) {
    scheduleNormalOrderSave();
  }
  updateRefreshMeta();
}

async function loadDrops() {
  const before = state.savedNormalOrder;
  const data = await fetchJson("/api/drops");
  // a normal-order save that finished during this fetch holds the newer order
  applyDropsData(data, before === state.savedNormalOrder);
}

function applyTracker(tracker) {
  state.tracker = tracker && typeof tracker === "object" ? tracker : { current: null, claims: [] };
  index.claimedDropIds = new Set(
    (state.tracker.claims || []).map((claim) => claim?.drop?.id).filter(Boolean)
  );
  index.currentDropId = state.tracker.current?.drop?.id || null;
  resetStatusCache();
}

async function loadDropTracker() {
  applyTracker(await fetchJson("/api/drop-tracker"));
}

// A fresh pass may cross a campaign deadline or the tracker going stale, so the
// clock-dependent parts are recomputed once per pass and reused within it.
function resetStatusCache() {
  index.status.clear();
  const current = state.tracker?.current;
  index.miningGame =
    trackerState() === "mining" && current?.game?.name ? current.game.name : null;
}

async function refreshDrops() {
  setRefreshButtonsDisabled(true);
  try {
    if (!await flushNormalOrder()) {
      setRefreshButtonsDisabled(false);
      return;
    }
    setStatus("Refreshing Twitch...", "busy");
    const job = await fetchJson("/api/drops/refresh", { method: "POST" });
    await updateRefreshJob(job);
    if (job.status === "running") pollRefreshJob(job.token);
  } catch (error) {
    setStatus(`Refresh failed: ${error.message}`, "error");
    setRefreshButtonsDisabled(false);
  }
}

function refreshProgressText(job) {
  if (job.total > 0) {
    return `${job.message}: ${job.progress}/${job.total}`;
  }
  return job.message || "Refreshing Twitch...";
}

async function updateRefreshJob(job) {
  if (!job) return;

  if (job.status === "complete") {
    await loadDrops();
    renderTracker();
    renderBoards();
    const incomplete = state.unavailableCampaigns > 0;
    setStatus(job.message, incomplete ? "warn" : "ok");
    showToast(
      `${job.message}. Showing ${state.campaigns.length} campaigns across ${state.games.length} games.`,
      incomplete ? "info" : "ok"
    );
    setRefreshButtonsDisabled(false);
    return;
  }

  if (job.status === "failed") {
    setStatus(`Refresh failed: ${job.error || "unknown error"}`, "error");
    setRefreshButtonsDisabled(false);
    return;
  }

  setRefreshButtonsDisabled(true);
  setStatus(refreshProgressText(job), "busy");
}

function pollRefreshJob(token) {
  if (!token) return;
  if (state.refreshJobTimer) {
    clearInterval(state.refreshJobTimer);
  }

  state.refreshJobTimer = setInterval(async () => {
    try {
      const job = await fetchJson(`/api/drops/refresh/${token}`);
      if (job.status !== "running") {
        clearInterval(state.refreshJobTimer);
        state.refreshJobTimer = null;
      }
      await updateRefreshJob(job);
    } catch (error) {
      clearInterval(state.refreshJobTimer);
      state.refreshJobTimer = null;
      setRefreshButtonsDisabled(false);
      setStatus(`Refresh status failed: ${error.message}`, "error");
    }
  }, 1000);
}

function buildPriorityModeHelp() {
  const tooltip = elements.priorityModeTooltip;
  if (!tooltip) return;
  tooltip.replaceChildren();
  const heading = document.createElement("strong");
  heading.textContent = "Priority modes";
  tooltip.appendChild(heading);
  for (const mode of PRIORITY_MODES) {
    const row = document.createElement("span");
    row.className = "info-tip-row";
    const name = document.createElement("b");
    name.textContent = mode.label;
    row.append(name, document.createTextNode(` — ${mode.description}`));
    tooltip.appendChild(row);
  }
}

function buildSettingsControls() {
  elements.priorityMode.replaceChildren();
  for (const mode of PRIORITY_MODES) {
    const option = document.createElement("option");
    option.value = mode.value;
    option.textContent = mode.label;
    elements.priorityMode.appendChild(option);
  }
  buildPriorityModeHelp();
  syncSettingsControls();
}

function syncSettingsControls() {
  elements.priorityMode.value = state.settings.priority_mode;
  updatePriorityModeTitle();
  elements.mineAll.checked = Boolean(state.settings.mine_all);
  elements.enableBadgesEmotes.checked = Boolean(state.settings.enable_badges_emotes);
}

function updatePriorityModeTitle() {
  const mode = PRIORITY_MODES.find((entry) => entry.value === state.settings.priority_mode);
  elements.priorityMode.title = mode ? mode.description : "";
}

function updateNormalOrder() {
  const before = state.normalOrder.join("\n");
  const known = index.gameByName;
  const listed = new Set(state.normalOrder);
  const remaining = state.games
    .map((game) => game.name)
    .filter((name) => !listed.has(name))
    .sort((a, b) => a.localeCompare(b));
  state.normalOrder = state.normalOrder.filter((name) => known.has(name)).concat(remaining);
  return state.normalOrder.join("\n") !== before;
}

function normalizeLists() {
  const priority = unique(state.settings.priority || []);
  const exclude = unique(state.settings.exclude || []);
  const assigned = new Set([...priority, ...exclude]);
  const normalNames = new Set(
    state.games.map((game) => game.name).filter((name) => !assigned.has(name))
  );
  const normal = state.normalOrder.filter((name) => normalNames.has(name));
  const stale = new Set(
    state.refreshedAt
      ? priority.concat(exclude).filter((name) => !index.gameByName.has(name))
      : []
  );

  return {
    priority,
    normal,
    blocked: exclude,
    stale,
  };
}

function getColumnForGame(name) {
  if (state.settings.priority.includes(name)) return COLUMNS.priority;
  if (state.settings.exclude.includes(name)) return COLUMNS.blocked;
  return COLUMNS.normal;
}

function campaignsForGame(name) {
  return index.campaignsByGame.get(name) || [];
}

function rewardsForDrop(drop) {
  const rewards = (drop.rewards || []).filter((reward) => reward?.name || reward?.id);
  if (rewards.length > 0) return rewards;
  return [{ id: drop.id, name: drop.name || "Reward item" }];
}

function currentItemPositionText(current, campaign) {
  const dropId = current.drop?.id;
  const drops = campaign?.drops || [];
  if (!dropId || drops.length === 0) return null;

  const total = drops.reduce((sum, drop) => sum + rewardsForDrop(drop).length, 0);
  let offset = 0;
  for (const drop of drops) {
    const rewardCount = rewardsForDrop(drop).length;
    const start = offset + 1;
    const end = offset + rewardCount;
    if (drop.id === dropId) {
      return rewardCount > 1 ? `Items ${start}-${end}/${total}` : `Item ${start}/${total}`;
    }
    offset = end;
  }

  return null;
}

function isDropMined(drop, claimedDropIds) {
  return Boolean(drop.is_claimed || drop.isClaimed || claimedDropIds.has(drop.id));
}

function currentDropProgress(drop) {
  const current = state.tracker?.current;
  if (!index.currentDropId || index.currentDropId !== drop.id) return null;
  const percent = Number(current.progress?.percent || 0);
  return Math.round(Math.max(0, Math.min(percent, 1)) * 100);
}

function campaignItemSummary(campaign, claimedDropIds) {
  return (campaign.drops || []).reduce(
    (summary, drop) => {
      const rewardCount = rewardsForDrop(drop).length;
      summary.total += rewardCount;
      if (isDropMined(drop, claimedDropIds)) {
        summary.mined += rewardCount;
      }
      return summary;
    },
    { mined: 0, total: 0 }
  );
}

function campaignDisplayStatus(campaign, summary) {
  if (summary.total > 0 && summary.mined >= summary.total) {
    return { text: "Mined", className: "mined" };
  }
  if ((campaign.drops || []).some((drop) => currentDropProgress(drop) !== null)) {
    return { text: "Mining", className: "mining" };
  }
  if (campaign.status === "UPCOMING") {
    return { text: "Upcoming", className: "upcoming" };
  }
  return { text: "Pending", className: "pending" };
}

function gameCampaignSummary(name) {
  const campaigns = campaignsForGame(name);
  const summary = { campaigns, mined: 0, total: 0, claimedDropIds: index.claimedDropIds };
  for (const campaign of campaigns) {
    const items = campaignItemSummary(campaign, summary.claimedDropIds);
    summary.mined += items.mined;
    summary.total += items.total;
  }
  return summary;
}

function soonestTime(values) {
  let best = null;
  for (const value of values) {
    const time = Date.parse(value);
    if (!Number.isNaN(time) && (best === null || time < best.time)) {
      best = { time, value };
    }
  }
  return best?.value || null;
}

function campaignHasCosmetics(campaign) {
  return (campaign.drops || []).some((drop) =>
    rewardsForDrop(drop).some((reward) => reward.type === "BADGE" || reward.type === "EMOTE")
  );
}

// Mirrors the miner: cosmetic campaigns need the badge/emote toggle, others need a
// linked account unless "mine all" bypasses that check. Empty string means mineable.
function campaignSkipReason(campaign) {
  if (campaignHasCosmetics(campaign)) {
    return state.settings.enable_badges_emotes
      ? ""
      : "Badge and emote rewards are skipped. Turn them on in Settings.";
  }
  if (campaign.linked === false && !state.settings.mine_all) {
    return "Account not linked, so this is skipped. Link it on Twitch or turn on Mine all available games in Settings.";
  }
  return "";
}

function isMiningGame(name) {
  return index.miningGame === name;
}

function gameImageUrl(name) {
  return index.gameByName.get(name)?.image_url || "";
}

// Twitch box art URLs end in -WIDTHxHEIGHT.ext (the miner strips the same suffix) and the
// CDN resizes on request.
function sizedBoxArt(url, width, height) {
  const safe = safeHttpUrl(url);
  return safe ? safe.replace(/-\d+x\d+(\.(?:jpg|png|gif))$/i, `-${width}x${height}$1`) : "";
}

// Everything a game card needs to say about a game, from the cached campaigns,
// the saved toggles and the live tracker.
function computeGameStatus(name) {
  const claimedDropIds = index.claimedDropIds;
  const campaigns = campaignsForGame(name);
  const now = Date.now();
  const summary = { campaigns, mined: 0, total: 0, claimedDropIds };
  const open = [];
  const active = [];
  let left = 0;
  campaigns.forEach((campaign) => {
    const items = campaignItemSummary(campaign, claimedDropIds);
    summary.mined += items.mined;
    summary.total += items.total;
    const ended = campaign.ends_at && Date.parse(campaign.ends_at) <= now;
    if (ended || (items.total > 0 && items.mined >= items.total)) return;
    open.push(campaign);
    if (campaign.status === "UPCOMING") return;
    active.push(campaign);
    left += items.total - items.mined;
  });
  const done = summary.total > 0 && summary.mined >= summary.total;
  let skipReason = "";
  if (open.length > 0 && open.every((campaign) => campaignSkipReason(campaign))) {
    skipReason = campaignSkipReason(open[0]);
  }
  return {
    summary,
    open,
    left,
    done,
    expired: !done && campaigns.length > 0 && open.length === 0,
    endsAt: soonestTime(active.map((campaign) => campaign.ends_at)),
    startsAt:
      active.length === 0 ? soonestTime(open.map((campaign) => campaign.starts_at)) : null,
    skipReason,
    mining: isMiningGame(name),
  };
}

function gameStatus(name) {
  let status = index.status.get(name);
  if (!status) {
    status = computeGameStatus(name);
    index.status.set(name, status);
  }
  return status;
}

function createBadge(text, className, title = "") {
  const badge = document.createElement("span");
  badge.className = `badge ${className}`;
  badge.textContent = text;
  if (title) badge.title = title;
  return badge;
}

// Most important first, so a narrow caller can keep just the first few.
function gameBadges(status, limit = Infinity, { skip = true } = {}) {
  const badges = [];
  if (status.mining) {
    badges.push(createBadge("Mining", "mining"));
  }
  if (skip && status.skipReason) {
    badges.push(createBadge("Skipped", "warn", status.skipReason));
  }
  if (status.done) {
    badges.push(createBadge("Done", "done"));
  } else if (status.expired) {
    badges.push(createBadge("Ended", "muted"));
  } else if (status.endsAt) {
    badges.push(createUntilLabel(status.endsAt, { prefix: "Ends in ", className: "badge time" }));
  } else if (status.startsAt) {
    badges.push(
      createUntilLabel(status.startsAt, {
        prefix: "Starts in ",
        done: "Starting",
        className: "badge time upcoming",
      })
    );
  }
  return badges.slice(0, limit);
}

function itemCountText(mined, total) {
  const label = total === 1 ? "item" : "items";
  return `${mined}/${total} ${label} mined`;
}

function itemCountClass(mined, total) {
  return total > 0 && mined >= total ? "complete" : "partial";
}

function setCampaignToggleState(button, name, expanded) {
  button.title = expanded ? "Hide campaigns" : "Show campaigns";
  button.setAttribute("aria-label", `${expanded ? "Hide" : "Show"} campaigns for ${name}`);
  button.setAttribute("aria-expanded", String(expanded));
}

function createCampaignToggle(name, expanded) {
  const button = document.createElement("button");
  button.className = "campaign-toggle";
  button.type = "button";
  button.textContent = "›";
  button.dataset.action = "toggle";
  setCampaignToggleState(button, name, expanded);
  return button;
}

function buildCampaignDetailsWrap(summary, open) {
  const wrap = document.createElement("div");
  wrap.className = open ? "campaign-details-wrap open" : "campaign-details-wrap";
  const inner = document.createElement("div");
  inner.className = "campaign-details-inner";
  inner.appendChild(createCampaignDetails(summary));
  wrap.appendChild(inner);
  return wrap;
}

// Toggle a single card without re-rendering the whole board, so the
// expand/collapse animates smoothly instead of flashing a full redraw.
function toggleGameExpansion(name, button) {
  const li = button.closest(".list-item");
  if (!li) return;
  const willExpand = !state.expandedGames.has(name);
  if (willExpand) {
    state.expandedGames.add(name);
  } else {
    state.expandedGames.delete(name);
  }
  setCampaignToggleState(button, name, willExpand);
  li.classList.toggle("expanded", willExpand);
  if (willExpand) {
    expandCampaignDetails(li, name);
  } else {
    collapseCampaignDetails(li);
  }
}

function expandCampaignDetails(li, name) {
  let wrap = li.querySelector(".campaign-details-wrap");
  if (!wrap) {
    wrap = buildCampaignDetailsWrap(gameCampaignSummary(name), false);
    li.appendChild(wrap);
  }
  // Force a reflow so the browser registers the collapsed start state,
  // then flip to open so grid-template-rows transitions to its full size.
  void wrap.offsetHeight;
  wrap.classList.add("open");
}

function collapseCampaignDetails(li) {
  const wrap = li.querySelector(".campaign-details-wrap");
  if (!wrap) return;
  wrap.classList.remove("open");
  const remove = () => {
    if (!wrap.classList.contains("open")) {
      wrap.remove();
    }
  };
  wrap.addEventListener("transitionend", remove, { once: true });
  setTimeout(remove, 240);
}

function createRewardPill(drop, reward, claimedDropIds) {
  const mined = isDropMined(drop, claimedDropIds);
  const progress = currentDropProgress(drop);
  const stateClass = mined ? "mined" : progress !== null ? "mining" : "pending";
  const pill = document.createElement("span");
  pill.className = `reward-pill ${stateClass}`;
  pill.textContent = reward.name || drop.name || "Reward item";
  pill.title = mined ? "Mined" : progress !== null ? `Mining: ${progress}%` : "Pending";
  return pill;
}

function createMetaSpan(text, className = "") {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

function createCampaignMeta(campaign) {
  const meta = document.createElement("div");
  meta.className = "campaign-meta";

  const upcoming = campaign.status === "UPCOMING";
  const when = upcoming ? campaign.starts_at : campaign.ends_at;
  if (when && !Number.isNaN(Date.parse(when))) {
    const span = createMetaSpan(`${upcoming ? "Starts" : "Ends"} ${formatTrackerDate(when)} (`);
    span.appendChild(
      createUntilLabel(when, {
        prefix: upcoming ? "in " : "",
        suffix: upcoming ? "" : " left",
        done: upcoming ? "now" : "ended",
      })
    );
    span.append(")");
    meta.appendChild(span);
  }

  if (campaign.linked === true) {
    meta.appendChild(createMetaSpan("Account linked", "linked"));
  } else if (campaign.linked === false) {
    meta.appendChild(createMetaSpan("Account not linked", "unlinked"));
    const url = safeHttpUrl(campaign.link_url);
    if (url) {
      const link = document.createElement("a");
      link.className = "channel-link";
      link.href = url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Link account";
      meta.appendChild(link);
    }
  }
  if (campaignHasCosmetics(campaign)) {
    meta.appendChild(createMetaSpan("Badge and emote rewards"));
  }

  const reason = campaignSkipReason(campaign);
  if (reason) {
    const note = document.createElement("p");
    note.className = "campaign-skip";
    note.textContent = reason;
    meta.appendChild(note);
  }
  return meta.childElementCount > 0 ? meta : null;
}

function createCampaignDetails(summary) {
  const panel = document.createElement("div");
  panel.className = "campaign-details";

  for (const campaign of summary.campaigns) {
    const campaignSummary = campaignItemSummary(campaign, summary.claimedDropIds);
    const entry = document.createElement("section");
    entry.className = "campaign-entry";

    const head = document.createElement("div");
    head.className = "campaign-entry-head";

    const title = document.createElement("span");
    title.className = "campaign-name";
    title.textContent = campaign.name || "Unnamed campaign";

    const status = document.createElement("span");
    const displayStatus = campaignDisplayStatus(campaign, campaignSummary);
    status.className = `campaign-status ${displayStatus.className}`;
    status.textContent = displayStatus.text;

    const count = document.createElement("span");
    count.className =
      `campaign-item-count ${itemCountClass(campaignSummary.mined, campaignSummary.total)}`;
    count.textContent = itemCountText(campaignSummary.mined, campaignSummary.total);

    head.append(title, status, count);
    entry.appendChild(head);
    const meta = createCampaignMeta(campaign);
    if (meta) entry.appendChild(meta);

    const rewards = document.createElement("div");
    rewards.className = "campaign-rewards";
    for (const drop of campaign.drops || []) {
      for (const reward of rewardsForDrop(drop)) {
        rewards.appendChild(createRewardPill(drop, reward, summary.claimedDropIds));
      }
    }
    entry.appendChild(rewards);
    panel.appendChild(entry);
  }

  return panel;
}

function createGameArt(name) {
  const raw = gameImageUrl(name);
  const src = sizedBoxArt(raw, 90, 120);
  if (!src) return null;
  const image = document.createElement("img");
  image.className = "game-art";
  image.draggable = false;
  image.alt = "";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.src = src;
  // Fall back to the URL exactly as Twitch gave it, then give up quietly.
  image.addEventListener("error", () => {
    const original = safeHttpUrl(raw);
    if (original && image.src !== original) {
      image.src = original;
    } else {
      image.remove();
    }
  });
  return image;
}

function createChip(label, className, action) {
  const button = document.createElement("button");
  button.className = `chip ${className}`.trim();
  button.type = "button";
  button.textContent = label;
  button.dataset.action = action;
  return button;
}

function createCard(name, column, { isStale, rank, withReorder, expanded }) {
  const status = gameStatus(name);
  const summary = status.summary;
  const hasCampaigns = summary.campaigns.length > 0;
  const li = document.createElement("li");
  li.className = [
    "list-item",
    isStale ? "stale" : "",
    expanded ? "expanded" : "",
    status.mining ? "mining" : "",
    status.done ? "done" : "",
  ].filter(Boolean).join(" ");
  li.dataset.name = name;
  li.dataset.column = column;

  const head = document.createElement("div");
  head.className = "item-head";
  const art = createGameArt(name);
  if (art) head.appendChild(art);
  const info = document.createElement("div");
  info.className = "item-info";

  const row = document.createElement("div");
  row.className = "item-row";
  const heading = document.createElement("span");
  heading.className = "item-title";
  if (rank) {
    const rankEl = document.createElement("span");
    rankEl.className = "rank";
    rankEl.textContent = `#${rank}`;
    heading.appendChild(rankEl);
  }
  const title = document.createElement("span");
  title.className = "game-name";
  title.textContent = name;
  heading.appendChild(title);
  row.appendChild(heading);
  if (hasCampaigns) {
    const itemSummary = document.createElement("span");
    itemSummary.className =
      `item-summary ${itemCountClass(summary.mined, summary.total)}`;
    itemSummary.textContent = itemCountText(summary.mined, summary.total);
    row.appendChild(itemSummary);
  }
  if (isStale) {
    row.appendChild(createBadge("Stale", "muted stale-badge", STALE_HINT));
  }
  info.appendChild(row);

  // a blocked game is never mined, so why it would be skipped is beside the point
  const badges = isStale
    ? []
    : gameBadges(status, Infinity, { skip: column !== COLUMNS.blocked });
  if (badges.length > 0) {
    const line = document.createElement("div");
    line.className = "item-badges";
    line.append(...badges);
    info.appendChild(line);
  }
  head.appendChild(info);
  if (hasCampaigns) {
    head.appendChild(createCampaignToggle(name, expanded));
  }
  li.appendChild(head);

  const actions = document.createElement("div");
  actions.className = "item-actions";
  if (withReorder) {
    actions.append(
      createChip("Up", "secondary", "up"),
      createChip("Down", "secondary", "down")
    );
  }
  for (const control of COLUMN_CONTROLS[column]) {
    actions.appendChild(createChip(control.label, control.style, control.action));
  }
  if (isStale) {
    actions.appendChild(createChip("Remove", "remove", "remove"));
  }
  li.appendChild(actions);

  if (hasCampaigns && expanded) {
    li.appendChild(buildCampaignDetailsWrap(summary, true));
  }
  return li;
}

// What a card shows. A card is rebuilt only when this changes; otherwise the
// existing element is kept, so images stay decoded and nothing flickers.
function cardKey(name, column, isStale, rank) {
  const status = gameStatus(name);
  const expanded = state.expandedGames.has(name);
  const details = expanded
    ? status.summary.campaigns
        .map((campaign) => {
          const items = campaignItemSummary(campaign, status.summary.claimedDropIds);
          return `${items.mined}/${items.total}`;
        })
        .join(",") + `|${index.currentDropId}`
    : "";
  return [
    state.refreshedAt,
    state.settings.mine_all,
    state.settings.enable_badges_emotes,
    column,
    rank,
    isStale ? 1 : 0,
    expanded ? 1 : 0,
    status.mining ? 1 : 0,
    status.done ? 1 : 0,
    status.expired ? 1 : 0,
    status.skipReason,
    status.endsAt,
    status.startsAt,
    status.summary.campaigns.length,
    status.summary.mined,
    status.summary.total,
    details,
  ].join("|");
}

// One card per game per list. Games that left the list are dropped, cards whose
// key changed are rebuilt in place, and the rest only move or hide.
function renderList(listEl, names, column, { stale, rank = false, emptyText }) {
  listEl.dataset.column = column;
  let cards = listCards.get(listEl);
  if (!cards) {
    cards = new Map();
    listCards.set(listEl, cards);
  }

  const keep = new Set(names);
  for (const [name, card] of cards) {
    if (!keep.has(name)) {
      card.li.remove();
      cards.delete(name);
    }
  }
  listEl.querySelector(".list-empty")?.remove();

  let shown = 0;
  let cursor = listEl.firstElementChild;
  names.forEach((name, position) => {
    const isStale = stale.has(name);
    const showRank = rank ? position + 1 : 0;
    const key = cardKey(name, column, isStale, showRank);
    let card = cards.get(name);
    if (!card) {
      card = { li: null, key: null };
      cards.set(name, card);
    }
    let focusedAction = null;
    if (card.key !== key) {
      // Keep keyboard users on the same button (Up/Down rebuild their own card).
      focusedAction = card.li?.contains(document.activeElement)
        ? document.activeElement.dataset.action
        : null;
      const oldLi = card.li;
      const li = createCard(name, column, {
        isStale,
        rank: showRank,
        withReorder: rank,
        expanded: state.expandedGames.has(name),
      });
      if (oldLi) {
        oldLi.replaceWith(li);
      }
      card.li = li;
      card.key = key;
      // the old element may be the one the position cursor points at
      if (oldLi && cursor === oldLi) {
        cursor = li;
      }
    }
    const visible = matchesGameFilters(name) && !(state.hideStale && isStale);
    card.li.hidden = !visible;
    shown += visible ? 1 : 0;
    if (card.li !== cursor) {
      listEl.insertBefore(card.li, cursor);
    } else {
      cursor = cursor.nextElementSibling;
    }
    // Moving a node blurs it, so focus is restored after the card is in place.
    if (focusedAction) {
      card.li.querySelector(`[data-action="${focusedAction}"]`)?.focus();
    }
  });

  if (names.length === 0 || shown === 0) {
    const empty = document.createElement("li");
    empty.className = "list-empty";
    empty.textContent = emptyText;
    listEl.appendChild(empty);
  }
  return shown;
}

function boardNotes() {
  const mode = PRIORITY_MODES.find((entry) => entry.value === state.settings.priority_mode);
  const priorityOnly = !mode || mode.value === "PRIORITY_ONLY";
  return {
    priority: "",
    normal: priorityOnly
      ? "Ignored in Priority only mode. Move a game to Priority to mine it."
      : `Mined after Priority, ${mode.normalRule}. The order here is only for your own sorting.`,
    normalTone: priorityOnly ? "warn" : "",
    blocked: "",
  };
}

function setBoardNote(el, text, tone = "") {
  el.hidden = !text;
  el.textContent = text;
  el.dataset.tone = tone;
}

function isFiltering() {
  return state.filterQuery.trim().length > 0 || state.statusFilter !== "all";
}

function matchesGameSearch(name) {
  const query = state.filterQuery.trim().toLowerCase();
  if (!query) return true;
  const haystack = index.search.get(name);
  return (haystack ?? name.toLowerCase()).includes(query);
}

function matchesGameFilters(name) {
  if (state.statusFilter !== "all") {
    const status = gameStatus(name);
    if (state.statusFilter === "items" && status.open.length === 0) return false;
    if (
      state.statusFilter === "soon" &&
      !(status.endsAt && Date.parse(status.endsAt) - Date.now() < SOON_MS)
    ) {
      return false;
    }
  }
  return matchesGameSearch(name);
}

function emptyBoardText(column, total) {
  if (total > 0) return "No games match the current search or filter.";
  if (column === COLUMNS.priority) return "Drag a game here, or press Priority on a card.";
  if (column === COLUMNS.blocked) return "Games you never want mined go here.";
  return state.refreshedAt
    ? "Every game is in another list."
    : "Nothing to list yet. Use Refresh from Twitch.";
}

function updateBoardSwitch() {
  elements.boards.dataset.mobileBoard = state.mobileBoard;
  for (const button of elements.boardSwitch.querySelectorAll("[data-board]")) {
    const selected = button.dataset.board === state.mobileBoard;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
}

function updateStaleControls(stale) {
  elements.staleActions.hidden = stale.size === 0;
  elements.hideStaleBtn.textContent = `Hide stale (${stale.size})`;
  elements.hideStaleBtn.setAttribute("aria-pressed", String(state.hideStale));
}

function renderBoards() {
  if (state.pointerDrag?.active) {
    // Rebuilding the lists mid-drag would detach the card being dragged.
    state.boardsDirty = true;
    return;
  }
  state.boardsDirty = false;
  resetStatusCache();

  const lists = normalizeLists();
  const shown = {
    priority: renderList(elements.priorityList, lists.priority, COLUMNS.priority, {
      rank: true,
      stale: lists.stale,
      emptyText: emptyBoardText(COLUMNS.priority, lists.priority.length),
    }),
    normal: renderList(elements.normalList, lists.normal, COLUMNS.normal, {
      stale: lists.stale,
      emptyText: emptyBoardText(COLUMNS.normal, lists.normal.length),
    }),
    blocked: renderList(elements.blockedList, lists.blocked, COLUMNS.blocked, {
      stale: lists.stale,
      emptyText: emptyBoardText(COLUMNS.blocked, lists.blocked.length),
    }),
  };

  const countText = (column) => {
    const total = lists[column].length;
    return shown[column] === total ? String(total) : `${shown[column]}/${total}`;
  };
  for (const [column, label] of [
    ["priority", elements.priorityCount],
    ["normal", elements.normalCount],
    ["blocked", elements.blockedCount],
  ]) {
    label.textContent = countText(column);
    label.title = shown[column] !== lists[column].length
      ? `${shown[column]} shown of ${lists[column].length} (search, filter or hidden stale)`
      : "";
  }
  elements.switchPriorityCount.textContent = elements.priorityCount.textContent;
  elements.switchNormalCount.textContent = elements.normalCount.textContent;
  elements.switchBlockedCount.textContent = elements.blockedCount.textContent;

  const notes = boardNotes();
  setBoardNote(elements.priorityNote, notes.priority);
  setBoardNote(elements.normalNote, notes.normal, notes.normalTone);
  setBoardNote(elements.blockedNote, notes.blocked);
  updateBoardSwitch();
  updateStaleControls(lists.stale);
  renderDashboardPanels();
}

function insertBefore(list, name, beforeName) {
  const next = list.filter((item) => item !== name);
  const index = next.indexOf(beforeName);
  if (index >= 0) {
    next.splice(index, 0, name);
  } else {
    next.push(name);
  }
  return next;
}

function removeFromSavedLists(name) {
  state.settings.priority = state.settings.priority.filter((item) => item !== name);
  state.settings.exclude = state.settings.exclude.filter((item) => item !== name);
}

function moveGame(name, targetColumn, beforeName = null) {
  const sourceColumn = getColumnForGame(name);
  removeFromSavedLists(name);

  if (targetColumn === COLUMNS.priority) {
    state.settings.priority = insertBefore(state.settings.priority, name, beforeName);
  } else if (targetColumn === COLUMNS.blocked) {
    state.settings.exclude = insertBefore(state.settings.exclude, name, beforeName);
  } else {
    state.normalOrder = insertBefore(state.normalOrder, name, beforeName);
    scheduleNormalOrderSave();
  }

  if (targetColumn === COLUMNS.normal && sourceColumn === COLUMNS.normal) {
    renderBoards();
    return;
  }

  if (targetColumn !== sourceColumn && window.matchMedia("(max-width: 900px)").matches) {
    // only one list is shown on a narrow screen, so the card would just vanish
    showToast(`${name} moved to ${COLUMN_LABELS[targetColumn]}.`, "info", 2500);
  }

  scheduleSave("priority", "exclude");
  renderBoards();
}

function moveToPriority(name) {
  moveGame(name, COLUMNS.priority);
}

function moveToBlocked(name) {
  moveGame(name, COLUMNS.blocked);
}

function moveToNormal(name) {
  moveGame(name, COLUMNS.normal);
}

// Stale games can only be added by editing settings.json, so a stray click
// must not drop one.
function removeGame(name) {
  if (
    !window.confirm(
      `Remove ${name} from your lists? If it gets a campaign later, it will not be mined until you add it again.`
    )
  ) {
    return;
  }
  removeFromSavedLists(name);
  scheduleSave("priority", "exclude");
  renderBoards();
}

function removeAllStaleGames() {
  const stale = Array.from(normalizeLists().stale);
  if (stale.length === 0) return;
  const confirmed = window.confirm(
    `Remove ${stale.length} stale game${stale.length === 1 ? "" : "s"} from Priority and Blocked? ` +
      "If one of them gets a campaign later, it will not be mined until you add it again."
  );
  if (!confirmed) return;

  const staleSet = new Set(stale);
  state.settings.priority = state.settings.priority.filter((name) => !staleSet.has(name));
  state.settings.exclude = state.settings.exclude.filter((name) => !staleSet.has(name));
  scheduleSave("priority", "exclude");
  renderBoards();
}

function movePriority(name, direction) {
  const list = state.settings.priority.slice();
  const position = list.indexOf(name);
  if (position < 0) return;
  const nextIndex = position + direction;
  if (nextIndex < 0 || nextIndex >= list.length) return;
  list.splice(position, 1);
  list.splice(nextIndex, 0, name);
  state.settings.priority = list;
  scheduleSave("priority");
  renderBoards();
}

function canStartCardDrag(event) {
  if (event.pointerType === "mouse" && event.button !== 0) return false;
  if (event.isPrimary === false) return false;
  return !event.target.closest(DRAG_INTERACTIVE_SELECTOR);
}

function createDragGhost(item) {
  const rect = item.getBoundingClientRect();
  const ghost = item.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.classList.remove("dragging", "insert-before");
  ghost.hidden = false;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.width = `${rect.width}px`;
  ghost.style.minHeight = `${rect.height}px`;
  document.body.appendChild(ghost);
  return { ghost, rect };
}

function removeDragGhost(drag) {
  if (drag?.ghost) {
    drag.ghost.remove();
  }
}

function dragDistance(drag, event) {
  return Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
}

function moveDragGhost(drag, clientX, clientY) {
  const x = clientX - drag.offsetX;
  const y = clientY - drag.offsetY;
  drag.ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function allDropLists() {
  return [elements.priorityList, elements.normalList, elements.blockedList].filter(Boolean);
}

function distanceOutsideRect(clientX, clientY, rect) {
  const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
  const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
  return Math.hypot(dx, dy);
}

function findListAtPoint(clientX, clientY) {
  const hit = document.elementFromPoint(clientX, clientY);
  const directList = hit?.closest(".list");
  if (directList) return directList;

  let best = null;
  for (const list of allDropLists()) {
    const rect = list.getBoundingClientRect();
    const withinExpandedRect =
      clientX >= rect.left - DRAG_LIST_HIT_PADDING &&
      clientX <= rect.right + DRAG_LIST_HIT_PADDING &&
      clientY >= rect.top - DRAG_LIST_VERTICAL_PADDING &&
      clientY <= rect.bottom + DRAG_LIST_VERTICAL_PADDING;
    if (!withinExpandedRect) continue;

    const distance = distanceOutsideRect(clientX, clientY, rect);
    if (!best || distance < best.distance) {
      best = { list, distance };
    }
  }
  return best?.list || null;
}

function insertionBeforeName(list, clientY) {
  const items = Array.from(list.querySelectorAll(".list-item")).filter(
    (item) => !item.hidden && item.dataset.name !== state.draggedName
  );
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) {
      return item.dataset.name;
    }
  }
  return null;
}

function renderPointerDropPlacement(list, beforeName) {
  clearDropIndicators();
  list.classList.add("drop-target");

  if (beforeName) {
    const beforeItem = Array.from(list.querySelectorAll(".list-item")).find(
      (item) => item.dataset.name === beforeName
    );
    beforeItem?.classList.add("insert-before");
  } else {
    list.classList.add("drop-at-end");
  }

  state.dragPlacement = {
    column: list.dataset.column,
    beforeName,
  };
}

function updatePointerDropPlacement(clientX, clientY) {
  const list = findListAtPoint(clientX, clientY);
  if (!list) return;
  renderPointerDropPlacement(list, insertionBeforeName(list, clientY));
}

function stopDragEdgeScroll() {
  const drag = state.pointerDrag;
  if (!drag) return;
  drag.scrollVelocity = 0;
  if (drag.scrollFrame) {
    cancelAnimationFrame(drag.scrollFrame);
    drag.scrollFrame = null;
  }
}

function runDragEdgeScroll() {
  const drag = state.pointerDrag;
  if (!drag?.active || !drag.scrollVelocity) {
    if (drag) drag.scrollFrame = null;
    return;
  }

  window.scrollBy(0, drag.scrollVelocity);
  updatePointerDropPlacement(drag.clientX, drag.clientY);
  drag.scrollFrame = requestAnimationFrame(runDragEdgeScroll);
}

function updateDragEdgeScroll(clientY) {
  const drag = state.pointerDrag;
  if (!drag?.active) return;

  const viewportHeight = window.innerHeight;
  let velocity = 0;
  if (clientY < DRAG_EDGE_SCROLL_ZONE) {
    velocity =
      -DRAG_MAX_SCROLL_SPEED * ((DRAG_EDGE_SCROLL_ZONE - clientY) / DRAG_EDGE_SCROLL_ZONE);
  } else if (clientY > viewportHeight - DRAG_EDGE_SCROLL_ZONE) {
    velocity =
      DRAG_MAX_SCROLL_SPEED *
      ((clientY - (viewportHeight - DRAG_EDGE_SCROLL_ZONE)) / DRAG_EDGE_SCROLL_ZONE);
  }

  drag.scrollVelocity = Math.max(
    -DRAG_MAX_SCROLL_SPEED,
    Math.min(DRAG_MAX_SCROLL_SPEED, velocity)
  );
  if (drag.scrollVelocity && !drag.scrollFrame) {
    drag.scrollFrame = requestAnimationFrame(runDragEdgeScroll);
  } else if (!drag.scrollVelocity && drag.scrollFrame) {
    cancelAnimationFrame(drag.scrollFrame);
    drag.scrollFrame = null;
  }
}

function startPointerDrag(event) {
  const item = state.pointerDrag?.item;
  if (!item) return;

  const { ghost, rect } = createDragGhost(item);
  state.pointerDrag = {
    ...state.pointerDrag,
    active: true,
    ghost,
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top,
    clientX: event.clientX,
    clientY: event.clientY,
    scrollVelocity: 0,
    scrollFrame: null,
  };
  state.draggedName = item.dataset.name;
  state.dragPlacement = null;
  item.classList.add("dragging");
  document.body.classList.add("is-card-dragging");
  moveDragGhost(state.pointerDrag, event.clientX, event.clientY);
  updatePointerDropPlacement(event.clientX, event.clientY);
}

function clearPointerDrag() {
  const drag = state.pointerDrag;
  stopDragEdgeScroll();
  if (drag?.item?.hasPointerCapture?.(drag.pointerId)) {
    drag.item.releasePointerCapture(drag.pointerId);
  }
  removeDragGhost(drag);
  drag?.item?.classList.remove("dragging");
  document.body.classList.remove("is-card-dragging");
  state.pointerDrag = null;
  state.draggedName = null;
  state.dragPlacement = null;
  clearDropIndicators();
  if (state.boardsDirty) {
    renderBoards();
  }
}

function finishPointerDrag(event, { commit }) {
  const drag = state.pointerDrag;
  if (!drag) return;

  if (drag.item.hasPointerCapture?.(drag.pointerId)) {
    drag.item.releasePointerCapture(drag.pointerId);
  }

  const name = drag.name;
  const placement = state.dragPlacement;
  const wasActive = drag.active;
  clearPointerDrag();

  if (commit && wasActive && placement?.column) {
    event.preventDefault();
    moveGame(name, placement.column, placement.beforeName || null);
  }
}

// Pointer events are delegated to the boards container: one listener each
// instead of four per card.
function handleDragPointerDown(event) {
  const item = event.target.closest(".list-item");
  if (!item || !canStartCardDrag(event)) return;
  state.pointerDrag = {
    active: false,
    item,
    name: item.dataset.name,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    clientX: event.clientX,
    clientY: event.clientY,
  };
  item.setPointerCapture?.(event.pointerId);
}

function handleDragPointerMove(event) {
  let drag = state.pointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;

  if (!drag.active) {
    if (dragDistance(drag, event) < DRAG_ACTIVATION_PX) return;
    startPointerDrag(event);
    drag = state.pointerDrag;
    if (!drag) return;
  }

  event.preventDefault();
  drag.clientX = event.clientX;
  drag.clientY = event.clientY;
  moveDragGhost(drag, event.clientX, event.clientY);
  updatePointerDropPlacement(event.clientX, event.clientY);
  updateDragEdgeScroll(event.clientY);
}

function handleDragPointerUp(event) {
  const drag = state.pointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  finishPointerDrag(event, { commit: true });
}

function handleDragPointerCancel(event) {
  const drag = state.pointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  finishPointerDrag(event, { commit: false });
}

function handleDragWheel() {
  const drag = state.pointerDrag;
  if (!drag?.active) return;
  requestAnimationFrame(() => {
    const latestDrag = state.pointerDrag;
    if (latestDrag?.active) {
      updatePointerDropPlacement(latestDrag.clientX, latestDrag.clientY);
    }
  });
}

// Card buttons are delegated the same way; the card's name comes from its li.
function handleBoardsClick(event) {
  const button = event.target.closest("[data-action]");
  const li = button?.closest(".list-item");
  if (!li) return;
  const name = li.dataset.name;
  switch (button.dataset.action) {
    case "up":
      movePriority(name, -1);
      break;
    case "down":
      movePriority(name, 1);
      break;
    case "priority":
      moveToPriority(name);
      break;
    case "normal":
      moveToNormal(name);
      break;
    case "block":
      moveToBlocked(name);
      break;
    case "remove":
      removeGame(name);
      break;
    case "toggle":
      toggleGameExpansion(name, button);
      break;
  }
}

// "/" jumps to the campaign search from anywhere that is not already a text field.
function handleSearchShortcut(event) {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest("input, textarea, select, [contenteditable='true']")) return;
  event.preventDefault();
  activateTab("campaigns");
  elements.gameSearch.focus();
}

function handleDragKeydown(event) {
  if (event.key === "Escape" && state.pointerDrag?.active) {
    event.preventDefault();
    clearPointerDrag();
  }
}

function clearDropIndicators() {
  document.querySelectorAll(".list.drop-target, .list.drop-at-end").forEach((list) => {
    list.classList.remove("drop-target", "drop-at-end");
  });
  document.querySelectorAll(".list-item.insert-before").forEach((item) => {
    item.classList.remove("insert-before");
  });
}

function activateTab(tabName, { focus = false } = {}) {
  if (!elements.tabButtons.some((button) => button.dataset.tab === tabName)) {
    tabName = "dashboard";
  }

  state.activeTab = tabName;
  saveActiveTab(tabName);
  for (const button of elements.tabButtons) {
    const selected = button.dataset.tab === tabName;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected && focus) {
      button.focus();
    }
  }

  for (const panel of elements.tabPanels) {
    const selected = panel.dataset.panel === tabName;
    panel.classList.toggle("active", selected);
    panel.hidden = !selected;
  }

  // The console tab streams logs only while it is open: start polling on
  // arrival, stop when navigating away to avoid background fetches.
  if (tabName === "console") {
    startLogUpdates();
  } else {
    stopLogUpdates();
  }
}

function restoreActiveTab() {
  activateTab(getSavedTab() || state.activeTab);
}

function moveTabFocus(currentButton, direction) {
  const currentIndex = elements.tabButtons.indexOf(currentButton);
  if (currentIndex < 0) return;
  const nextIndex =
    (currentIndex + direction + elements.tabButtons.length) % elements.tabButtons.length;
  activateTab(elements.tabButtons[nextIndex].dataset.tab, { focus: true });
}

function handleTabKeydown(event) {
  if (event.key === "ArrowRight") {
    event.preventDefault();
    moveTabFocus(event.currentTarget, 1);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    moveTabFocus(event.currentTarget, -1);
  } else if (event.key === "Home") {
    event.preventDefault();
    activateTab(elements.tabButtons[0].dataset.tab, { focus: true });
  } else if (event.key === "End") {
    event.preventDefault();
    activateTab(elements.tabButtons[elements.tabButtons.length - 1].dataset.tab, {
      focus: true,
    });
  }
}

function scheduleSave(...keys) {
  keys.forEach((key) => state.dirtySettings.add(key));
  setStatus("Saving...", "busy");
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushSettings, 600);
}

function scheduleNormalOrderSave() {
  state.normalOrderDirty = true;
  if (state.normalOrderSaveTimer) {
    clearTimeout(state.normalOrderSaveTimer);
  }
  state.normalOrderSaveTimer = setTimeout(flushNormalOrder, 600);
}

async function saveNormalOrder() {
  try {
    const data = await fetchJson("/api/drops/normal-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        normal_order: state.normalOrder,
        base_normal_order: state.savedNormalOrder,
      }),
    });
    state.savedNormalOrder = data.normal_order;
    return true;
  } catch (error) {
    setStatus(`List order save failed: ${error.message}`, "error");
    return false;
  }
}

async function flushNormalOrder() {
  while (state.normalOrderDirty || state.normalOrderSaveInFlight) {
    if (!state.normalOrderSaveInFlight) {
      clearTimeout(state.normalOrderSaveTimer);
      state.normalOrderSaveTimer = null;
      state.normalOrderDirty = false;
      state.normalOrderSaveInFlight = saveNormalOrder().finally(() => {
        state.normalOrderSaveInFlight = null;
      });
    }
    if (!await state.normalOrderSaveInFlight) {
      state.normalOrderDirty = true;
      return false;
    }
  }
  return true;
}

function flushSettings() {
  clearTimeout(state.saveTimer);
  if (!state.saveInFlight) {
    state.saveInFlight = saveSettings().finally(() => { state.saveInFlight = null; });
  }
  return state.saveInFlight;
}

async function saveSettings() {
  if (state.dirtySettings.size === 0) return true;
  if (!state.savedSettings) {
    setStatus("Settings could not load. Refresh the page before editing.", "error");
    return false;
  }
  while (state.dirtySettings.size) {
    const keys = [...state.dirtySettings];
    const base = Object.fromEntries(keys.map((key) => [key, state.savedSettings[key]]));
    const changes = Object.fromEntries(keys.map((key) => [key, state.settings[key]]));
    state.dirtySettings.clear();
    let response;
    let data;
    try {
      response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...changes, base }),
      });
      if (!response.ok && response.status !== 409) throw new Error(await response.text());
      data = await response.json();
    } catch (error) {
      keys.forEach((key) => state.dirtySettings.add(key));
      setStatus(`Save failed: ${error.message}`, "error");
      return false;
    }
    if (response.status === 409) {
      const lists = ["priority", "exclude"];
      if (lists.some((key) => keys.includes(key)) && lists.every((key) => state.dirtySettings.has(key))) {
        lists.forEach((key) => state.dirtySettings.delete(key));
      }
      keys.forEach((key) => state.dirtySettings.delete(key));
    }
    const saved = { ...data };
    for (const key of state.dirtySettings) {
      if (!keys.includes(key)) saved[key] = state.savedSettings[key];
    }
    state.savedSettings = saved;
    for (const [key, value] of Object.entries(data)) {
      if (!state.dirtySettings.has(key)) state.settings[key] = value;
    }
    syncSettingsControls();
    renderBoards();
    if (response.status === 409) {
      clearTimeout(state.saveTimer);
      if (state.dirtySettings.size) state.saveTimer = setTimeout(flushSettings, 600);
      setStatus("Settings changed elsewhere. This save was discarded. Try again.", "error");
      return false;
    }
  }
  loadMinerStatus().then(() => {
    if (!state.minerActionInFlight && !state.minerWaitId && !state.dirtySettings.size) {
      setPendingApplyStatus("Saved");
    }
  }).catch((error) => {
    if (!state.minerActionInFlight) setStatus(`Saved. Miner status unavailable: ${error.message}`, "warn");
  });
  return true;
}

function latestTrackerTime(tracker) {
  if (tracker.current?.updated_at) return tracker.current.updated_at;
  const claims = tracker.claims || [];
  return claims.length ? claims[claims.length - 1].claimed_at : null;
}

// idle: nothing being mined; claimed: the last event was a claim; mining: fresh
// progress; stalled: progress exists but has stopped arriving.
function trackerState(tracker = state.tracker) {
  const current = tracker?.current;
  if (!current) return "idle";
  if (current.status === "claimed") return "claimed";
  const updated = new Date(current.updated_at).getTime();
  if (Number.isNaN(updated)) return "mining";
  return Date.now() - updated > TRACKER_STALE_MS ? "stalled" : "mining";
}

function updateTrackerMeta() {
  if (state.trackerReconnecting) {
    elements.trackerUpdated.textContent = "Live tracker reconnecting...";
    return;
  }
  const latest = latestTrackerTime(state.tracker || { current: null, claims: [] });
  const date = latest ? new Date(latest) : null;
  elements.trackerUpdated.textContent =
    date && !Number.isNaN(date.getTime())
      ? `Last update: ${formatTrackerDate(latest)} (${formatRelativeTime(date)})`
      : `Last update: ${formatTrackerDate(latest)}`;
}

function trackerBoardKey(tracker) {
  const claims = tracker?.claims || [];
  return [
    claims.length,
    claims[claims.length - 1]?.event_id,
    tracker?.current?.drop?.id,
    tracker?.current?.game?.name,
    trackerState(tracker),
  ].join("|");
}

function updateDocumentTitle() {
  const current = state.tracker?.current;
  if (current && trackerState() === "mining") {
    const percent = Math.round((current.progress?.percent || 0) * 100);
    document.title = `${percent}% ${rewardText(current)} - ${BASE_TITLE}`;
  } else {
    document.title = BASE_TITLE;
  }
}

function safeHttpUrl(value) {
  const text = String(value || "");
  return /^https?:\/\//i.test(text) ? text : "";
}

function formatTrackerDate(value) {
  if (!value) return "never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return DATE_TIME_FORMAT.format(date);
}

function formatClaimTimestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `Claimed ${formatTrackerDate(value)} (${formatRelativeTime(date)})`;
}

function channelUrl(channel) {
  if (!channel) return "";
  if (channel.url) return safeHttpUrl(channel.url);
  const login = channel.login || channel.name;
  if (!login) return "";
  return `https://www.twitch.tv/${encodeURIComponent(String(login).toLowerCase())}`;
}

function createChannelLink(channel, label) {
  const url = channelUrl(channel);
  if (!url || !label || label === "Unknown") return null;
  const link = document.createElement("a");
  link.className = "channel-link";
  link.href = url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = label;
  return link;
}

function createGameLink(name) {
  if (!name) return null;
  const link = document.createElement("a");
  link.className = "game-title-link";
  link.href = `https://www.twitch.tv/directory/game/${encodeURIComponent(name)}`;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = name;
  return link;
}

function setCurrentDropContext(current, campaign) {
  const el = elements.currentDropContext;
  const channel = current.channel;
  const channelName = channel?.name || channel?.login || "No channel";
  const position = currentItemPositionText(current, campaign);
  const gameName = current.game?.name;
  const campaignName = current.campaign?.name || "Unknown campaign";
  const key = JSON.stringify([position, gameName, campaignName, channelName, channelUrl(channel)]);
  if (el.dataset.context === key) return;
  el.dataset.context = key;
  el.replaceChildren(
    position ? `${position} · ` : "",
    createGameLink(gameName) || "Unknown application",
    ` · ${campaignName} · `,
    createChannelLink(channel, channelName) || channelName,
  );
}

function renderCurrentCampaign(campaign) {
  const { claimedDropIds } = index;
  const remaining = (campaign?.drops || [])
    .filter((drop) => !isDropMined(drop, claimedDropIds))
    .flatMap((drop) => rewardsForDrop(drop).map((reward) => createRewardPill(drop, reward, claimedDropIds)));
  const empty = campaign ? "No unclaimed drops." : "Use Refresh from Twitch in Campaigns to load these drops.";
  elements.currentCampaignDrops.replaceChildren(
    ...(remaining.length ? remaining : [createMetaSpan(empty, "refresh-meta")]),
  );
}

function rewardText(entry) {
  const rewards = entry?.rewards || [];
  if (rewards.length > 0) {
    return rewards.map((reward) => reward.name).filter(Boolean).join(", ");
  }
  return entry?.drop?.name || "Unknown drop";
}

function rewardImageUrl(entry) {
  const reward = (entry?.rewards || []).find((item) => item.image_url);
  return reward?.image_url || "";
}

function createThumb(url, className = "reward-thumb") {
  const fallback = () => {
    const span = document.createElement("span");
    span.className = `${className} fallback`;
    span.setAttribute("aria-hidden", "true");
    span.textContent = "?";
    return span;
  };
  const safe = safeHttpUrl(url);
  if (!safe) return fallback();
  const image = document.createElement("img");
  image.className = className;
  image.alt = "";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  // A blocked or failing CDN must not leave a broken-image box in every row.
  image.addEventListener("error", () => image.replaceWith(fallback()), { once: true });
  image.src = safe;
  return image;
}

function trackerNoteFor(kind) {
  const priorityOnly = state.settings.priority_mode === "PRIORITY_ONLY";
  if (kind === "stalled") {
    const updated = new Date(state.tracker.current.updated_at);
    return {
      tone: "warn",
      text: `The last progress update was ${formatRelativeTime(updated)}. The miner may be idle, switching channels or not running.`,
      action: { label: "Open Console", tab: "console" },
    };
  }
  if (kind === "claimed") {
    return { tone: "info", text: "Claimed. The miner is looking for the next drop to mine." };
  }
  if (kind !== "idle") return null;
  if (state.auth && !state.auth.authenticated && !state.auth.check_failed) {
    return null; // the login card already explains what is missing
  }
  if (priorityOnly && state.settings.priority.length === 0) {
    return {
      tone: "warn",
      text: "Nothing to mine: Priority only mode needs at least one game in the Priority list.",
      action: { label: "Open Campaigns", tab: "campaigns" },
    };
  }
  return {
    tone: "info",
    text: "Nothing is being mined right now. If this stays empty, the Console shows why.",
    action: { label: "Open Console", tab: "console" },
  };
}

function renderTrackerNote(kind) {
  const note = trackerNoteFor(kind);
  const el = elements.trackerNote;
  el.hidden = !note;
  el.textContent = "";
  if (!note) return;
  el.dataset.tone = note.tone;
  el.appendChild(document.createTextNode(note.text));
  if (note.action) {
    const button = document.createElement("button");
    button.className = "link-button";
    button.type = "button";
    button.textContent = note.action.label;
    button.addEventListener("click", () => activateTab(note.action.tab));
    el.append(" ", button);
  }
}

const TRACKER_CHIP_LABELS = {
  mining: "Mining",
  claimed: "Claimed",
  stalled: "Stalled?",
  idle: "Idle",
};

// The miner keeps mining the current game until it is reloaded, so say so.
// Runs with the tracker (the game changes) and with the boards (the lists change).
function renderBlockCurrentButton() {
  const button = elements.blockCurrentBtn;
  const gameName = state.tracker?.current?.game?.name || "";
  const blocked = Boolean(gameName) && state.settings.exclude.includes(gameName);
  button.hidden = !gameName;
  button.disabled = blocked;
  // long titles would stretch the header; the tooltip keeps the full name
  const label = gameName.length > 28 ? `${gameName.slice(0, 27)}…` : gameName;
  button.textContent = blocked ? "Game blocked" : `Block ${label}`;
  button.title = blocked
    ? `${gameName} is blocked. Reload the miner to stop mining it.`
    : `Never mine ${gameName}. Reload the miner afterwards to stop mining it.`;
}

function renderCurrentDrop() {
  const current = state.tracker?.current;
  const kind = trackerState();
  elements.trackerChip.dataset.state = kind;
  elements.trackerChip.textContent = TRACKER_CHIP_LABELS[kind];
  renderTrackerNote(kind);

  const imageUrl = safeHttpUrl(current ? rewardImageUrl(current) : "");
  const image = elements.currentDropImage;
  // A URL that failed to load stays hidden until a different drop comes along.
  const failed = image.dataset.failed === imageUrl;
  image.hidden = !imageUrl || failed;
  if (imageUrl && !failed && image.getAttribute("src") !== imageUrl) {
    image.onerror = () => {
      image.dataset.failed = imageUrl;
      image.hidden = true;
    };
    image.src = imageUrl;
  }
  renderBlockCurrentButton();

  elements.currentEta.textContent = "";
  elements.currentCampaign.hidden = !current || kind === "claimed";
  if (!current) {
    elements.currentDropName.textContent = "No active drop";
    delete elements.currentDropContext.dataset.context;
    elements.currentDropContext.textContent = "Waiting for miner progress.";
    elements.currentProgressText.textContent = "0 / 0 min";
    elements.currentProgressPercent.textContent = "0%";
    elements.currentProgressBar.style.width = "0%";
    return;
  }

  const currentMinutes = current.progress?.current_minutes || 0;
  const requiredMinutes = current.progress?.required_minutes || 0;
  const percent = Math.round((current.progress?.percent || 0) * 100);
  elements.currentDropName.textContent = rewardText(current) || current.drop?.name || "Active drop";
  const campaignId = current.campaign?.id;
  const dropId = current.drop?.id;
  const campaign = state.campaigns.find((entry) => campaignId && entry.id === campaignId)
    || state.campaigns.find((entry) => dropId && (entry.drops || []).some((drop) => drop.id === dropId));
  setCurrentDropContext(current, campaign);
  if (!elements.currentCampaign.hidden) renderCurrentCampaign(campaign);
  elements.currentProgressText.textContent = `${currentMinutes} / ${requiredMinutes} min`;
  elements.currentProgressPercent.textContent = `${percent}%`;
  elements.currentProgressBar.style.width = `${Math.max(0, Math.min(percent, 100))}%`;

  const remaining = requiredMinutes - currentMinutes;
  if (kind === "mining" && remaining > 0) {
    const finish = new Date(Date.now() + remaining * 60000);
    elements.currentEta.textContent = `${formatTimeLeft(remaining * 60000)} left, done around ${TIME_FORMAT.format(finish)}`;
  }
}

function claimDayLabel(date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return DAY_FORMAT.format(date);
}

function createClaimRow(claim, at) {
  const row = document.createElement("div");
  row.className = "claim-row";
  if (at) {
    row.title = formatClaimTimestamp(claim.claimed_at);
  }

  const main = document.createElement("div");
  main.className = "claim-main";
  const reward = document.createElement("strong");
  reward.className = "claim-reward";
  reward.textContent = rewardText(claim);
  const sub = document.createElement("span");
  sub.className = "claim-sub";
  const gameLink = createGameLink(claim.game?.name);
  const campaignName = claim.campaign?.name;
  if (gameLink) sub.append(gameLink);
  if (campaignName) sub.append(gameLink ? ` · ${campaignName}` : campaignName);
  main.append(reward, sub);

  const side = document.createElement("div");
  side.className = "claim-side";
  const channelName = claim.channel?.name || claim.channel?.login;
  const link = channelName ? createChannelLink(claim.channel, channelName) : null;
  if (link) {
    side.appendChild(link);
  } else if (channelName) {
    const plain = document.createElement("span");
    plain.textContent = channelName;
    side.appendChild(plain);
  }
  if (at) {
    side.appendChild(createAgoLabel(claim.claimed_at, "claim-time"));
  }

  row.append(createThumb(rewardImageUrl(claim)), main, side);
  return row;
}

function renderClaims() {
  const claims = (state.tracker?.claims || []).slice().reverse();
  elements.claimCount.textContent = claims.length;

  // Progress ticks re-render the tracker every minute; skip the rebuild unless the list changed.
  const key = `${claims.length}|${claims[0]?.event_id}|${state.claimsShown}`;
  if (key === state.claimsKey) return;
  state.claimsKey = key;

  elements.claimList.replaceChildren();
  if (claims.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No claimed drops recorded yet.";
    elements.claimList.appendChild(empty);
    elements.claimMeta.textContent = "Most recent first";
    elements.claimMoreBtn.hidden = true;
    return;
  }

  const visible = claims.slice(0, state.claimsShown);
  let lastDay = null;
  for (const claim of visible) {
    const at = new Date(claim.claimed_at);
    const valid = !Number.isNaN(at.getTime());
    const day = valid ? claimDayLabel(at) : "Earlier";
    if (day !== lastDay) {
      const heading = document.createElement("div");
      heading.className = "claim-day";
      heading.textContent = day;
      elements.claimList.appendChild(heading);
      lastDay = day;
    }
    elements.claimList.appendChild(createClaimRow(claim, valid));
  }

  const remaining = claims.length - visible.length;
  elements.claimMeta.textContent = `Showing ${visible.length} of ${claims.length}, most recent first`;
  elements.claimMoreBtn.hidden = remaining <= 0;
  elements.claimMoreBtn.textContent = `Show ${Math.min(CLAIMS_PAGE, remaining)} more`;
}

function renderTracker() {
  resetStatusCache();
  updateTrackerMeta();
  updateDocumentTitle();
  renderCurrentDrop();
  renderClaims();
}

function connectTrackerStream() {
  if (!window.EventSource) {
    setStatus("Live tracker stream unavailable in this browser.", "warn");
    return;
  }

  if (state.trackerStream) {
    state.trackerStream.close();
  }

  state.trackerStream = new EventSource("/api/drop-tracker/stream");
  state.trackerStream.onmessage = (event) => {
    try {
      const previousKey = trackerBoardKey(state.tracker);
      applyTracker(JSON.parse(event.data));
      state.trackerReconnecting = false;
      renderTracker();
      // Progress ticks arrive every minute; only rebuild the boards when a
      // claim or the mined game changed, so cards do not flicker or lose a drag.
      if (trackerBoardKey(state.tracker) !== previousKey) {
        renderBoards();
      }
    } catch (error) {
      setStatus(`Tracker stream parse failed: ${error.message}`, "error");
    }
  };
  state.trackerStream.onerror = () => {
    state.trackerReconnecting = true;
    updateTrackerMeta();
  };
}

// File log lines look like "2026-10-29 04:46:06.440:\t   INFO:\tmessage". Lines that do
// not match (tracebacks, wrapped output) belong to the entry above them.
const LOG_LINE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2}:\d{2})\.\d{3}:\s+([A-Z]+):\s?(.*)$/;
const LOG_LEVEL_RANK = { DEBUG: 0, CALL: 1, INFO: 2, WARNING: 3, ERROR: 4, CRITICAL: 5 };
const LOG_LEVEL_FILTERS = { all: 0, info: 2, warning: 3, error: 4 };
const LOG_NEAR_BOTTOM_PX = 24;

function parseLogLines(lines) {
  let level = "INFO";
  return lines.map((raw) => {
    const lower = raw.toLowerCase();
    const match = LOG_LINE.exec(raw);
    if (!match) {
      return { raw, lower, parsed: false, level, message: raw };
    }
    level = match[5];
    return {
      raw,
      lower,
      parsed: true,
      level,
      stamp: `${match[2]}-${match[3]} ${match[4]}`,
      full: `${match[1]}-${match[2]}-${match[3]} ${match[4]}`,
      message: match[6],
    };
  });
}

function logRank(level) {
  return LOG_LEVEL_RANK[level] ?? LOG_LEVEL_RANK.INFO;
}

function visibleLogEntries() {
  const minRank = LOG_LEVEL_FILTERS[state.logLevel] ?? 0;
  const needle = state.logFilter.trim().toLowerCase();
  return state.logEntries.filter(
    (entry) =>
      logRank(entry.level) >= minRank && (!needle || entry.lower.includes(needle))
  );
}

function createLogLine(entry) {
  const line = document.createElement("div");
  const level = entry.level.toLowerCase().replace(/[^a-z]/g, "");
  line.className = `log-line level-${level}${entry.parsed ? "" : " continued"}`;
  if (!entry.parsed) {
    line.textContent = entry.message;
    return line;
  }
  const stamp = document.createElement("span");
  stamp.className = "log-time";
  stamp.textContent = entry.stamp;
  stamp.title = entry.full;
  const label = document.createElement("span");
  label.className = "log-level";
  label.textContent = entry.level;
  const message = document.createElement("span");
  message.className = "log-message";
  message.textContent = entry.message;
  line.append(stamp, " ", label, " ", message);
  return line;
}

function isNearBottom(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < LOG_NEAR_BOTTOM_PX;
}

function selectionInside(el) {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && el.contains(selection.anchorNode));
}

function renderConsoleMeta() {
  const data = state.logData;
  if (!data) return;
  if (!data.exists) {
    elements.consoleMeta.textContent = "Log file missing";
    return;
  }
  const total = state.logEntries.length;
  const shown = visibleLogEntries().length;
  const parts = [shown === total ? `${total} lines` : `${shown} of ${total} lines`];
  parts.push(`from ${data.path || "log file"}`);
  const modified = data.modified ? new Date(data.modified) : null;
  if (modified && !Number.isNaN(modified.getTime())) {
    parts.push(`last written ${formatRelativeTime(modified)}`);
  }
  let text = parts.join(", ");
  if (state.logsBehind) {
    text += ". Paused while you read, scroll to the bottom to resume.";
  }
  elements.consoleMeta.textContent = text;
}

function updateConsoleControls() {
  const live = Boolean(state.logsTimer) && state.logsPinned;
  setConsoleLive(live);
  elements.jumpLatestBtn.hidden = state.logsPinned;
}

function renderConsoleLines() {
  const out = elements.consoleOutput;
  const data = state.logData;
  if (!data || !data.exists) {
    out.replaceChildren();
    const empty = document.createElement("div");
    empty.className = "log-empty";
    empty.textContent = data?.message || "No miner log file found.";
    out.appendChild(empty);
    renderConsoleMeta();
    return;
  }

  const shown = visibleLogEntries();
  const fragment = document.createDocumentFragment();
  for (const entry of shown) {
    fragment.appendChild(createLogLine(entry));
  }
  if (shown.length === 0) {
    const empty = document.createElement("div");
    empty.className = "log-empty";
    empty.textContent =
      state.logEntries.length === 0 ? "The log file is empty." : "No lines match the filter.";
    fragment.appendChild(empty);
  }
  out.replaceChildren(fragment);
  if (state.logsPinned) {
    out.scrollTop = out.scrollHeight;
  }
  renderConsoleMeta();
}

// Polls only redraw while the reader is at the bottom and not selecting text; otherwise
// they would drag the view away from what is being read or wipe the selection.
function applyLogData(data, { force = false } = {}) {
  state.logData = data;
  const text = (data.lines || []).join("\n");
  const unchanged = data.exists && text === state.logText && !force;
  if (unchanged) {
    renderConsoleMeta();
    return;
  }
  if (!force && data.exists && (!state.logsPinned || selectionInside(elements.consoleOutput))) {
    state.logsBehind = true;
    renderConsoleMeta();
    return;
  }
  state.logsBehind = false;
  state.logText = text;
  state.logEntries = data.exists ? parseLogLines(data.lines || []) : [];
  renderConsoleLines();
}

async function loadLogs({ force = false } = {}) {
  try {
    applyLogData(await fetchJson(`/api/logs?limit=${state.logLimit}`), { force });
  } catch (error) {
    elements.consoleMeta.textContent = `Log load failed: ${error.message}`;
  }
}

function setConsoleLive(active) {
  if (!elements.consoleLive) return;
  elements.consoleLive.classList.toggle("active", active);
  elements.consoleLive.textContent = active ? "Live" : "Paused";
}

function startLogUpdates() {
  state.logsPinned = true;
  if (state.logsTimer) {
    clearInterval(state.logsTimer);
  }
  state.logsTimer = setInterval(() => {
    if (!document.hidden) loadLogs();
  }, 5000);
  updateConsoleControls();
  loadLogs({ force: true });
}

function stopLogUpdates() {
  if (state.logsTimer) {
    clearInterval(state.logsTimer);
    state.logsTimer = null;
  }
  updateConsoleControls();
}

function handleLogScroll() {
  const pinned = isNearBottom(elements.consoleOutput);
  if (pinned === state.logsPinned) return;
  state.logsPinned = pinned;
  updateConsoleControls();
  if (pinned && state.logsBehind) {
    loadLogs({ force: true });
  }
}

// navigator.clipboard needs a secure context, and this page is usually plain http on a LAN.
function copyToClipboard(text) {
  if (window.isSecureContext && navigator.clipboard) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (copied) resolve();
    else reject(new Error("The browser blocked copying."));
  });
}

async function copyLogs() {
  const lines = visibleLogEntries().map((entry) => entry.raw);
  if (lines.length === 0) {
    showToast("There are no log lines to copy.", "info", 3000);
    return;
  }
  try {
    await copyToClipboard(lines.join("\n"));
    showToast(`Copied ${lines.length} log line${lines.length === 1 ? "" : "s"}.`, "ok", 3000);
  } catch (error) {
    setStatus(`Copy failed: ${error.message}`, "error");
  }
}

const DEFAULT_LOGIN_REASON = "The miner needs a Twitch login to see and claim drops.";

function renderAuth(data) {
  state.auth = data;
  const authenticated = Boolean(data.authenticated);
  // The check itself can fail (Twitch unreachable); that is not the same as being logged out.
  const unknown = !authenticated && Boolean(data.check_failed);
  elements.loginCard.hidden = authenticated || unknown;
  elements.authLink.href = data.login_url || "https://www.twitch.tv/login";

  const tag = elements.accountTag;
  if (authenticated) {
    const login = data.login || data.user_id || "Twitch user";
    tag.dataset.state = "ok";
    tag.href = data.login_url || "https://www.twitch.tv";
    tag.target = "_blank";
    tag.title = `Logged in as ${login}. Open your Twitch profile.`;
    elements.accountText.textContent = login;
  } else if (unknown) {
    tag.dataset.state = "unknown";
    tag.href = "#";
    tag.removeAttribute("target");
    tag.title = data.message || "Login check failed. Click to retry.";
    elements.accountText.textContent = "Login check failed";
  } else {
    tag.dataset.state = "out";
    tag.href = "#loginCard";
    tag.removeAttribute("target");
    tag.title = "Open the login steps";
    elements.accountText.textContent = "Not logged in";
    const message = data.message && data.message !== "Not logged in." ? data.message : "";
    elements.loginReason.textContent = message
      ? `${message} Log in again to keep mining.`
      : DEFAULT_LOGIN_REASON;
  }
  renderSetup();
  renderCurrentDrop();
}

function handleAccountTagClick(event) {
  const kind = elements.accountTag.dataset.state;
  if (kind === "ok") return;
  event.preventDefault();
  if (kind === "out") {
    activateTab("dashboard");
    elements.loginCard.scrollIntoView({ behavior: "smooth", block: "center" });
    elements.loginUrl.focus({ preventScroll: true });
  } else if (kind === "unknown") {
    loadAuth();
  }
}

async function submitLogin(event) {
  event.preventDefault();
  elements.loginSubmitBtn.disabled = true;
  elements.loginMeta.textContent = "Checking token...";
  try {
    const result = await fetchJson("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: elements.loginUrl.value }),
    });
    elements.loginUrl.value = "";
    elements.loginMeta.textContent = `Token accepted for ${result.login || "your account"}. Waiting for the miner...`;
    // The miner polls the token file every couple of seconds; allow two minutes for it.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await loadAuth();
      if (state.auth?.authenticated) {
        showToast(`Logged in as ${state.auth.login || "your account"}.`, "ok");
        return;
      }
    }
    elements.loginMeta.textContent = "The miner has not logged in yet. Check the Console tab.";
  } catch (error) {
    elements.loginMeta.textContent = error.message;
  } finally {
    elements.loginSubmitBtn.disabled = false;
  }
}

async function loadAuth() {
  try {
    renderAuth(await fetchJson("/api/auth"));
  } catch (error) {
    renderAuth({
      authenticated: false,
      check_failed: true,
      message: `Login check failed: ${error.message}`,
      login_url: "https://www.twitch.tv/login",
    });
  }
}

// Settings, the campaign cache, the tracker and the miner status load in
// parallel and the page is drawn once from all of them.
async function refreshAll() {
  setStatus("Loading...", "busy");
  const [settings, drops, tracker, miner] = await Promise.allSettled([
    loadSettings(),
    loadDrops(),
    loadDropTracker(),
    loadMinerStatus(),
  ]);
  buildSettingsControls();
  renderTracker();
  renderBoards();
  // The login check calls Twitch and can take seconds; it must not hold up the page.
  loadAuth();

  if (miner.status === "fulfilled" && miner.value.pending_id && !state.minerWaitId && !state.minerActionInFlight) {
    startMinerStatusPolling(miner.value.pending_id, minerActionLabel(miner.value.action_pending));
  }

  const failed = [
    ["Settings", settings],
    ["Cached campaigns", drops],
    ["Drop tracker", tracker],
    ["Miner status", miner],
  ].find(([, result]) => result.status === "rejected");
  if (failed) {
    setStatus(`${failed[0]} load failed: ${failed[1].reason.message}`, "error");
  } else {
    setPendingApplyStatus("Ready");
  }
}

function attachHandlers() {
  for (const button of elements.tabButtons) {
    button.addEventListener("click", () => activateTab(button.dataset.tab));
    button.addEventListener("keydown", handleTabKeydown);
  }

  elements.boards.addEventListener("click", handleBoardsClick);
  elements.boards.addEventListener("pointerdown", handleDragPointerDown);
  elements.boards.addEventListener("pointermove", handleDragPointerMove);
  elements.boards.addEventListener("pointerup", handleDragPointerUp);
  elements.boards.addEventListener("pointercancel", handleDragPointerCancel);

  // The queue note and the "skipped" badges depend on these, so redraw with them.
  elements.priorityMode.addEventListener("change", (event) => {
    state.settings.priority_mode = event.target.value;
    updatePriorityModeTitle();
    scheduleSave("priority_mode");
    renderBoards();
  });

  elements.mineAll.addEventListener("change", (event) => {
    state.settings.mine_all = event.target.checked;
    scheduleSave("mine_all");
    renderBoards();
  });

  elements.enableBadgesEmotes.addEventListener("change", (event) => {
    state.settings.enable_badges_emotes = event.target.checked;
    scheduleSave("enable_badges_emotes");
    renderBoards();
  });

  elements.reloadMinerBtn.addEventListener("click", () => queueMinerAction("reload"));
  elements.restartMinerBtn.addEventListener("click", () => queueMinerAction("restart"));
  elements.bannerReloadBtn.addEventListener("click", () => queueMinerAction("reload"));
  elements.accountTag.addEventListener("click", handleAccountTagClick);
  elements.claimMoreBtn.addEventListener("click", () => {
    state.claimsShown += CLAIMS_PAGE;
    renderClaims();
  });
  elements.queueEditBtn.addEventListener("click", () => activateTab("campaigns"));
  elements.blockCurrentBtn.addEventListener("click", () => {
    const name = state.tracker?.current?.game?.name;
    if (!name) return;
    moveToBlocked(name);
  });

  for (const button of elements.refreshButtons) {
    button.addEventListener("click", refreshDrops);
  }

  elements.hideStaleBtn.addEventListener("click", () => {
    state.hideStale = !state.hideStale;
    saveHideStale();
    renderBoards();
  });
  elements.clearStaleBtn.addEventListener("click", removeAllStaleGames);
  elements.gameSearch.addEventListener("input", (event) => {
    state.filterQuery = event.target.value;
    renderBoards();
  });
  elements.gameSearch.addEventListener("keydown", (event) => {
    // Firefox does not clear a search field on Escape the way other browsers do.
    if (event.key === "Escape" && elements.gameSearch.value) {
      event.preventDefault();
      elements.gameSearch.value = "";
      state.filterQuery = "";
      renderBoards();
    }
  });
  for (const button of elements.showFilter.querySelectorAll("[data-filter]")) {
    button.addEventListener("click", () => {
      state.statusFilter = button.dataset.filter;
      for (const other of elements.showFilter.querySelectorAll("[data-filter]")) {
        const selected = other === button;
        other.classList.toggle("active", selected);
        other.setAttribute("aria-pressed", String(selected));
      }
      renderBoards();
    });
  }
  for (const button of elements.boardSwitch.querySelectorAll("[data-board]")) {
    button.addEventListener("click", () => {
      state.mobileBoard = button.dataset.board;
      updateBoardSwitch();
    });
  }
  window.addEventListener("keydown", handleSearchShortcut);

  elements.refreshLogsBtn.addEventListener("click", () => {
    state.logsPinned = true;
    updateConsoleControls();
    loadLogs({ force: true });
  });
  elements.jumpLatestBtn.addEventListener("click", () => {
    state.logsPinned = true;
    updateConsoleControls();
    loadLogs({ force: true });
  });
  elements.consoleOutput.addEventListener("scroll", handleLogScroll, { passive: true });
  elements.logFilter.addEventListener("input", (event) => {
    state.logFilter = event.target.value;
    renderConsoleLines();
  });
  elements.logLevel.addEventListener("change", (event) => {
    state.logLevel = event.target.value;
    renderConsoleLines();
  });
  elements.logLimit.addEventListener("change", (event) => {
    state.logLimit = Number(event.target.value) || 100;
    loadLogs({ force: true });
  });
  elements.copyLogsBtn.addEventListener("click", copyLogs);
  elements.loginForm.addEventListener("submit", submitLogin);
  window.addEventListener("wheel", handleDragWheel, { passive: true });
  window.addEventListener("keydown", handleDragKeydown);
}

function tick() {
  resetStatusCache();
  updateRefreshMeta();
  updateTrackerMeta();
  updateDocumentTitle();
  renderCurrentDrop();
  renderSyncHint();
  renderConsoleMeta();
  refreshTimeLabels();
  // Stats, badges and the idle hint also change with the clock: a campaign
  // ends or a claim leaves the 24h window without any data arriving.
  renderDashboardPanels();
  // The miner applies settings on its own, e.g. after a startup. A wait
  // already polls; a failed check keeps the last banner until the next tick.
  if (!state.minerWaitId && !document.hidden) loadMinerStatus().catch(() => {});
}

state.hideStale = loadHideStale();
attachHandlers();
restoreActiveTab();
refreshAll();
connectTrackerStream();
setInterval(tick, TICK_MS);
// A saved token can expire or be revoked while the page stays open.
setInterval(() => {
  if (!document.hidden) loadAuth();
}, AUTH_RECHECK_MS);
