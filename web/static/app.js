const state = {
  games: [],
  campaigns: [],
  refreshedAt: null,
  normalOrder: [],
  tracker: {
    current: null,
    claims: [],
  },
  settings: {
    priority: [],
    exclude: [],
    priority_mode: "PRIORITY_ONLY",
    mine_all: false,
    enable_badges_emotes: false,
  },
  saveTimer: null,
  saveInFlight: false,
  saveQueued: false,
  settingsRevision: 0,
  normalOrderSaveTimer: null,
  trackerStream: null,
  refreshJobTimer: null,
  logsTimer: null,
  minerStatus: {
    reload_required: false,
    restart_required: false,
    reload_keys: [],
    restart_keys: [],
    updated_at: null,
    action_pending: null,
  },
  minerStatusTimer: null,
  minerActionInFlight: false,
  minerWaitLabel: null,
  minerNote: "",
  auth: null,
  trackerReconnecting: false,
  claimsShown: 20,
  claimsKey: "",
  filterQuery: "",
  statusFilter: "all",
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
  animateBoards: true,
  expandedGames: new Set(),
};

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

const ACTIVE_TAB_STORAGE_KEY = "twitchDropsControl.activeTab";
const DRAG_ACTIVATION_PX = 6;
const DRAG_LIST_HIT_PADDING = 36;
const DRAG_LIST_VERTICAL_PADDING = 120;
const DRAG_EDGE_SCROLL_ZONE = 82;
const DRAG_MAX_SCROLL_SPEED = 22;
const DRAG_INTERACTIVE_SELECTOR =
  "a, button, input, select, textarea, summary, [role='button'], [contenteditable='true']";
const SETTING_LABELS = {
  priority: "priority list",
  exclude: "blocked list",
  priority_mode: "priority mode",
  mine_all: "mine all",
  enable_badges_emotes: "badge and emote rewards",
};

const elements = {
  tabButtons: Array.from(document.querySelectorAll("[role='tab'][data-tab]")),
  tabPanels: Array.from(document.querySelectorAll("[role='tabpanel'][data-panel]")),
  priorityList: document.getElementById("priorityList"),
  normalList: document.getElementById("normalList"),
  blockedList: document.getElementById("blockedList"),
  priorityCount: document.getElementById("priorityCount"),
  normalCount: document.getElementById("normalCount"),
  blockedCount: document.getElementById("blockedCount"),
  statItemsLeft: document.getElementById("statItemsLeft"),
  statEndingSoon: document.getElementById("statEndingSoon"),
  statClaimedToday: document.getElementById("statClaimedToday"),
  statClaimedTotal: document.getElementById("statClaimedTotal"),
  saveStatus: document.getElementById("saveStatus"),
  priorityMode: document.getElementById("priorityMode"),
  mineAll: document.getElementById("mineAll"),
  enableBadgesEmotes: document.getElementById("enableBadgesEmotes"),
  refreshButtons: Array.from(document.querySelectorAll("[data-refresh-drops]")),
  refreshMeta: document.getElementById("refreshMeta"),
  campaignRefreshMeta: document.getElementById("campaignRefreshMeta"),
  refreshTrackerBtn: document.getElementById("refreshTrackerBtn"),
  trackerUpdated: document.getElementById("trackerUpdated"),
  trackerChip: document.getElementById("trackerChip"),
  trackerNote: document.getElementById("trackerNote"),
  currentDropImage: document.getElementById("currentDropImage"),
  currentEta: document.getElementById("currentEta"),
  currentDropName: document.getElementById("currentDropName"),
  currentDropContext: document.getElementById("currentDropContext"),
  currentProgressText: document.getElementById("currentProgressText"),
  currentProgressPercent: document.getElementById("currentProgressPercent"),
  currentProgressBar: document.getElementById("currentProgressBar"),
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
  accountPill: document.getElementById("accountPill"),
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
  boards: document.getElementById("boards"),
  priorityNote: document.getElementById("priorityNote"),
  normalNote: document.getElementById("normalNote"),
  blockedNote: document.getElementById("blockedNote"),
  switchPriorityCount: document.getElementById("switchPriorityCount"),
  switchNormalCount: document.getElementById("switchNormalCount"),
  switchBlockedCount: document.getElementById("switchBlockedCount"),
  clearStaleBtn: document.getElementById("clearStaleBtn"),
  priorityModeTooltip: document.getElementById("priorityModeTooltip"),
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
  bannerRestartBtn: document.getElementById("bannerRestartBtn"),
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

// tone: idle | busy | ok | warn | error. Errors also raise a toast, since the
// status pill alone is easy to miss while working further down a list.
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
    elements.bannerRestartBtn,
  ]) {
    button.disabled = disabled;
  }
}

function minerActionLabel(action) {
  return action === "restart" ? "Full restart" : "Reload";
}

function formatSettingKeys(keys) {
  const labels = unique(keys || []).map((key) => SETTING_LABELS[key] || key);
  if (labels.length === 0) return "saved settings";
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

function pendingApplyStatusMessage(status = state.minerStatus) {
  const reloadRequired = Boolean(status?.reload_required);
  const restartRequired = Boolean(status?.restart_required);
  if (restartRequired) {
    return "Saved changes require a full miner restart.";
  }
  if (reloadRequired) {
    return "Saved changes require a miner reload.";
  }
  return null;
}

// Amber while saved changes still wait for the miner, otherwise the given resting message.
function setPendingApplyStatus(restingMessage) {
  const pending = pendingApplyStatusMessage();
  setStatus(pending || restingMessage, pending ? "warn" : restingMessage === "Idle" ? "idle" : "ok");
}

function renderMinerStatus() {
  const status = state.minerStatus || {};
  const reloadRequired = Boolean(status.reload_required);
  const restartRequired = Boolean(status.restart_required);
  const applyRequired = reloadRequired || restartRequired;
  const waitLabel =
    state.minerWaitLabel ||
    (status.action_pending ? minerActionLabel(status.action_pending) : null);

  // The banner sits in the sticky header so a pending change is visible, and
  // can be applied, from whichever tab the edit was made on.
  elements.applyBanner.hidden = !(applyRequired || waitLabel);
  elements.bannerRestartBtn.hidden = !restartRequired;
  if (waitLabel) {
    elements.applyBannerText.textContent = `${waitLabel} requested. Waiting for the miner...`;
  } else if (restartRequired) {
    const restartKeys = formatSettingKeys(status.restart_keys || []);
    elements.applyBannerText.textContent =
      `Saved changes for ${restartKeys} need a full miner restart.`;
  } else if (reloadRequired) {
    const reloadKeys = formatSettingKeys(status.reload_keys || []);
    elements.applyBannerText.textContent =
      `Saved changes for ${reloadKeys} are not applied yet. Reload the miner to use them.`;
  }
  setMinerControlsDisabled(state.minerActionInFlight || Boolean(waitLabel));

  if (waitLabel) {
    elements.minerControlMeta.textContent = `${waitLabel} requested. Waiting for the miner...`;
  } else if (applyRequired) {
    elements.minerControlMeta.textContent = restartRequired
      ? "A full restart is pending for saved settings."
      : "A reload is pending for saved settings.";
  } else {
    elements.minerControlMeta.textContent = state.minerNote || "Miner controls are ready.";
  }
}

async function loadMinerStatus() {
  state.minerStatus = await fetchJson("/api/miner/status");
  renderMinerStatus();
  return state.minerStatus;
}

function stopMinerStatusPolling() {
  if (state.minerStatusTimer) {
    clearInterval(state.minerStatusTimer);
    state.minerStatusTimer = null;
  }
}

function finishMinerWait(note, tone) {
  stopMinerStatusPolling();
  state.minerWaitLabel = null;
  state.minerNote = note;
  setStatus(note, tone);
  if (tone === "ok") {
    showToast(note, "ok");
  }
  renderMinerStatus();
}

// The miner clears the queued action when it picks it up and the pending-apply
// flags when it finishes starting, so both must be gone before it counts as applied.
function startMinerStatusPolling(label) {
  stopMinerStatusPolling();
  state.minerWaitLabel = label;
  renderMinerStatus();
  setStatus(`${label} requested...`, "busy");
  let attempts = 0;
  state.minerStatusTimer = setInterval(async () => {
    attempts += 1;
    try {
      const status = await loadMinerStatus();
      const waiting =
        status.action_pending || status.reload_required || status.restart_required;
      if (!waiting) {
        finishMinerWait(`${label} applied.`, "ok");
      } else if (attempts >= 45) {
        finishMinerWait(
          status.action_pending
            ? `${label} was not picked up. Is the miner running?`
            : `${label} is still pending.`,
          "warn"
        );
      }
    } catch (error) {
      if (attempts >= 45) {
        finishMinerWait(`Status check failed: ${error.message}`, "error");
      }
    }
  }, 2000);
}

async function queueMinerAction(action) {
  const label = minerActionLabel(action);
  if (
    action === "restart" &&
    !window.confirm(
      "Full Restart makes the miner process exit. It only comes back if something " +
        "restarts it, such as the restart policy in the bundled Docker compose files. Continue?"
    )
  ) {
    return;
  }
  state.minerActionInFlight = true;
  state.minerNote = "";
  renderMinerStatus();
  setStatus(`${label} queued...`, "busy");
  try {
    await fetchJson(`/api/miner/${action}`, { method: "POST" });
    startMinerStatusPolling(label);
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

function refreshTimeLabels(root = document) {
  for (const el of root.querySelectorAll("[data-ago], [data-until]")) {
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
  if (!state.refreshedAt) {
    elements.refreshMeta.textContent = "Last refreshed: never";
    elements.campaignRefreshMeta.textContent = "Last refreshed: never";
    return;
  }

  const refreshed = new Date(state.refreshedAt);
  if (Number.isNaN(refreshed.getTime())) {
    elements.refreshMeta.textContent = "Last refreshed: unknown";
    elements.campaignRefreshMeta.textContent = "Last refreshed: unknown";
    return;
  }

  const absolute = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(refreshed);
  const relative = formatRelativeTime(refreshed);
  elements.refreshMeta.textContent = `Last refreshed: ${absolute} (${relative})`;
  elements.campaignRefreshMeta.textContent = `Last refreshed: ${absolute} (${relative})`;
}

// Games the miner may pick from: Priority only mode mines just the Priority list.
function minableGames() {
  const lists = normalizeLists();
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

function updateDashboardStats() {
  let itemsLeft = 0;
  let endingSoon = 0;
  for (const name of minableGames()) {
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
  elements.statClaimedToday.textContent = claimedWithin(24 * 3600000);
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
  elements.setupSteps.innerHTML = "";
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

function createQueueItem(name, index, stale) {
  const status = gameStatus(name);
  const li = document.createElement("li");
  li.className = [
    "queue-item",
    status.done ? "done" : "",
    status.mining ? "mining" : "",
    stale ? "stale" : "",
  ].filter(Boolean).join(" ");

  const rank = document.createElement("span");
  rank.className = "queue-rank";
  rank.textContent = index + 1;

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
    side.appendChild(createBadge("Stale", "muted", "Not in the latest Twitch campaign list"));
  }
  for (const badge of gameBadges(status, 2)) {
    side.appendChild(badge);
  }
  li.append(rank, main, side);
  return li;
}

function renderQueue() {
  const lists = normalizeLists();
  const mode = PRIORITY_MODES.find((entry) => entry.value === state.settings.priority_mode);
  elements.queueMeta.textContent = mode ? mode.queueNote : "In mining order";
  elements.queueList.innerHTML = "";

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

  lists.priority.slice(0, QUEUE_LIMIT).forEach((name, index) => {
    elements.queueList.appendChild(createQueueItem(name, index, lists.stale.has(name)));
  });
  const hidden = lists.priority.length - QUEUE_LIMIT;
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
    ? "Load campaigns once so the Campaigns tab has games to list. The miner fetches its own data separately."
    : old
      ? "This list is more than a day old. Refresh to pick up new campaigns."
      : needsDeadlines
        ? "Refresh once more to load campaign deadlines and account link status."
        : "Updates the games listed on the Campaigns tab. The miner fetches its own data separately.";
}

function renderDashboardPanels() {
  updateDashboardStats();
  renderQueue();
  renderSetup();
  renderSyncHint();
  // the idle hint depends on the saved Priority list
  renderTrackerNote(trackerState());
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
  state.settings = {
    ...state.settings,
    ...settings,
    priority: unique(settings.priority || []),
    exclude: unique(settings.exclude || []),
  };
  return settings;
}

function applyDropsData(data) {
  state.games = data.games || [];
  state.campaigns = data.campaigns || [];
  state.refreshedAt = data.refreshed_at || null;
  const known = new Set(state.games.map((game) => game.name));
  state.normalOrder = unique(data.normal_order || []).filter((name) => known.has(name));
  if (updateNormalOrder()) {
    scheduleNormalOrderSave();
  }
  updateRefreshMeta();
  renderTracker();
}

async function loadDrops() {
  applyDropsData(await fetchJson("/api/drops"));
}

async function refreshDrops() {
  setRefreshButtonsDisabled(true);
  setStatus("Refreshing Twitch...", "busy");
  try {
    const job = await fetchJson("/api/drops/refresh", { method: "POST" });
    updateRefreshJob(job);
    pollRefreshJob(job.token);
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

function updateRefreshJob(job) {
  if (!job) return;

  if (job.status === "complete") {
    if (job.cache) {
      applyDropsData(job.cache);
      renderBoards();
    }
    setStatus("Refresh complete", "ok");
    showToast(
      `Campaign data refreshed: ${state.campaigns.length} campaigns across ${state.games.length} games.`,
      "ok"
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
      updateRefreshJob(job);
      if (job.status !== "running") {
        clearInterval(state.refreshJobTimer);
        state.refreshJobTimer = null;
      }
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
  tooltip.innerHTML = "";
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

function updatePriorityModeTitle() {
  const mode = PRIORITY_MODES.find((entry) => entry.value === state.settings.priority_mode);
  elements.priorityMode.title = mode ? mode.description : "";
}

function buildSettingsControls() {
  elements.priorityMode.innerHTML = "";
  for (const mode of PRIORITY_MODES) {
    const option = document.createElement("option");
    option.value = mode.value;
    option.textContent = mode.label;
    option.title = mode.description;
    elements.priorityMode.appendChild(option);
  }
  elements.priorityMode.value = state.settings.priority_mode;
  updatePriorityModeTitle();
  buildPriorityModeHelp();
  elements.mineAll.checked = Boolean(state.settings.mine_all);
  elements.enableBadgesEmotes.checked = Boolean(state.settings.enable_badges_emotes);
}

function updateNormalOrder() {
  const before = state.normalOrder.join("\n");
  const currentNames = state.games.map((game) => game.name);
  const known = new Set(currentNames);
  const remaining = currentNames
    .filter((name) => !state.normalOrder.includes(name))
    .sort((a, b) => a.localeCompare(b));
  state.normalOrder = state.normalOrder.filter((name) => known.has(name)).concat(remaining);
  return state.normalOrder.join("\n") !== before;
}

function normalizeLists() {
  const priority = unique(state.settings.priority || []);
  const exclude = unique(state.settings.exclude || []);
  const excluded = new Set(exclude);
  const prioritized = new Set(priority);
  const normalNames = state.games
    .map((game) => game.name)
    .filter((name) => !prioritized.has(name) && !excluded.has(name));
  const normal = state.normalOrder.filter((name) => normalNames.includes(name));
  const known = new Set(state.games.map((game) => game.name));
  const stale = new Set(
    state.refreshedAt
      ? priority.concat(exclude).filter((name) => !known.has(name))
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

function createChip(label, className, handler) {
  const button = document.createElement("button");
  button.className = `chip ${className}`.trim();
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", handler);
  return button;
}

function createStaleRemoveButton(name) {
  const button = document.createElement("button");
  button.className = "stale-remove";
  button.type = "button";
  button.textContent = "x";
  button.title = `Remove ${name}`;
  button.setAttribute("aria-label", `Remove stale game ${name}`);
  button.addEventListener("click", () => removeGame(name));
  return button;
}

function getClaimedDropIds() {
  return new Set(
    (state.tracker?.claims || [])
      .map((claim) => claim?.drop?.id)
      .filter(Boolean)
  );
}

function campaignsForGame(name) {
  return state.campaigns.filter((campaign) => campaign.game?.name === name);
}

function rewardsForDrop(drop) {
  const rewards = (drop.rewards || []).filter((reward) => reward?.name || reward?.id);
  if (rewards.length > 0) return rewards;
  return [{ id: drop.id, name: drop.name || "Reward item" }];
}

function currentItemPositionText(current) {
  const dropId = current?.drop?.id;
  if (!dropId) return null;

  const campaign = state.campaigns.find((entry) =>
    entry.id === current?.campaign?.id ||
    (entry.drops || []).some((drop) => drop.id === dropId)
  );
  const drops = campaign?.drops || [];
  if (drops.length === 0) return null;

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
  if (!current?.drop?.id || current.drop.id !== drop.id) return null;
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
  const claimedDropIds = getClaimedDropIds();
  const campaigns = campaignsForGame(name);
  return campaigns.reduce(
    (summary, campaign) => {
      const campaignSummary = campaignItemSummary(campaign, claimedDropIds);
      summary.mined += campaignSummary.mined;
      summary.total += campaignSummary.total;
      return summary;
    },
    { campaigns, mined: 0, total: 0, claimedDropIds }
  );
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
  const current = state.tracker?.current;
  return Boolean(current) && current.game?.name === name && trackerState() === "mining";
}

function gameImageUrl(name) {
  return state.games.find((game) => game.name === name)?.image_url || "";
}

// Twitch box art URLs end in -WIDTHxHEIGHT.ext (the miner strips the same suffix) and the
// CDN resizes on request.
function sizedBoxArt(url, width, height) {
  const safe = safeHttpUrl(url);
  return safe ? safe.replace(/-\d+x\d+(\.(?:jpg|png|gif))$/i, `-${width}x${height}$1`) : "";
}

// Everything a game card needs to say about a game, from the cached campaigns,
// the saved toggles and the live tracker.
function gameStatus(name) {
  const summary = gameCampaignSummary(name);
  const now = Date.now();
  const open = summary.campaigns.filter((campaign) => {
    const items = campaignItemSummary(campaign, summary.claimedDropIds);
    const ended = campaign.ends_at && Date.parse(campaign.ends_at) <= now;
    return !ended && !(items.total > 0 && items.mined >= items.total);
  });
  const active = open.filter((campaign) => campaign.status !== "UPCOMING");
  const left = active.reduce((sum, campaign) => {
    const items = campaignItemSummary(campaign, summary.claimedDropIds);
    return sum + items.total - items.mined;
  }, 0);
  const done = summary.total > 0 && summary.mined >= summary.total;
  return {
    summary,
    open,
    left,
    done,
    expired: !done && summary.campaigns.length > 0 && open.length === 0,
    endsAt: soonestTime(active.map((campaign) => campaign.ends_at)),
    startsAt:
      active.length === 0 ? soonestTime(open.map((campaign) => campaign.starts_at)) : null,
    skipReason:
      open.length > 0 && open.every((campaign) => campaignSkipReason(campaign))
        ? campaignSkipReason(open[0])
        : "",
    mining: isMiningGame(name),
  };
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
  setCampaignToggleState(button, name, expanded);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleGameExpansion(name, button);
  });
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
  setTimeout(remove, 360);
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

function renderList(listEl, items, controls, column, options = {}) {
  listEl.innerHTML = "";
  listEl.dataset.column = column;

  if (items.length === 0 && options.emptyText) {
    const empty = document.createElement("li");
    empty.className = "list-empty";
    empty.textContent = options.emptyText;
    listEl.appendChild(empty);
    return;
  }

  items.forEach((name, index) => {
    const isStale = options.stale && options.stale.has(name);
    const status = gameStatus(name);
    const summary = status.summary;
    const hasCampaigns = summary.campaigns.length > 0;
    const expanded = state.expandedGames.has(name);
    const li = document.createElement("li");
    li.className = [
      "list-item",
      isStale ? "stale" : "",
      hasCampaigns ? "has-campaigns" : "",
      expanded ? "expanded" : "",
      status.mining ? "mining" : "",
      status.done ? "done" : "",
    ].filter(Boolean).join(" ");
    li.draggable = false;
    li.dataset.name = name;
    li.dataset.column = column;
    if (options.animate) {
      li.classList.add("enter");
      li.style.animationDelay = `${Math.min(index * 20, 300)}ms`;
    }
    li.addEventListener("dragstart", handleDragStart);
    li.addEventListener("dragend", handleDragEnd);
    li.addEventListener("pointerdown", handleDragPointerDown);
    li.addEventListener("pointermove", handleDragPointerMove);
    li.addEventListener("pointerup", handleDragPointerUp);
    li.addEventListener("pointercancel", handleDragPointerCancel);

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
    if (options.rank) {
      // the position in the saved list, not in the filtered view
      const rank = document.createElement("span");
      rank.className = "rank";
      rank.textContent = `#${state.settings.priority.indexOf(name) + 1}`;
      heading.appendChild(rank);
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
      const badge = document.createElement("span");
      badge.className = "stale-badge";
      badge.textContent = "Stale";
      row.appendChild(badge);
      li.appendChild(createStaleRemoveButton(name));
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
    li.appendChild(head);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    if (options.withReorder) {
      actions.appendChild(
        createChip("Up", "secondary", () => movePriority(name, -1))
      );
      actions.appendChild(
        createChip("Down", "secondary", () => movePriority(name, 1))
      );
    }

    for (const control of controls) {
      actions.appendChild(
        createChip(control.label, control.style, () => control.action(name))
      );
    }

    li.appendChild(actions);
    if (hasCampaigns) {
      li.appendChild(createCampaignToggle(name, expanded));
    }
    if (hasCampaigns && expanded) {
      li.appendChild(buildCampaignDetailsWrap(summary, true));
    }
    listEl.appendChild(li);
  });
}

function boardNotes() {
  const mode = PRIORITY_MODES.find((entry) => entry.value === state.settings.priority_mode);
  const priorityOnly = !mode || mode.value === "PRIORITY_ONLY";
  return {
    priority: "Mined first, top to bottom. Drag cards or use Up and Down to reorder.",
    normal: priorityOnly
      ? "Ignored in Priority only mode. Move a game to Priority to mine it."
      : `Mined after Priority, ${mode.normalRule}. Order here is only for your own sorting.`,
    normalTone: priorityOnly ? "warn" : "",
    blocked: "Never mined, whatever the priority mode.",
  };
}

function isFiltering() {
  return state.filterQuery.trim().length > 0 || state.statusFilter !== "all";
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

function renderBoards() {
  if (state.pointerDrag?.active) {
    // Rebuilding the lists mid-drag would detach the card being dragged.
    state.boardsDirty = true;
    return;
  }
  state.boardsDirty = false;

  const lists = normalizeLists();
  const visible = {
    priority: lists.priority.filter(matchesGameFilters),
    normal: lists.normal.filter(matchesGameFilters),
    blocked: lists.blocked.filter(matchesGameFilters),
  };
  const animate = state.animateBoards;

  renderList(
    elements.priorityList,
    visible.priority,
    [
      { label: "Normal", style: "secondary", action: moveToNormal },
      { label: "Block", style: "warn", action: moveToBlocked },
    ],
    COLUMNS.priority,
    {
      withReorder: true,
      rank: true,
      stale: lists.stale,
      animate,
      emptyText: emptyBoardText(COLUMNS.priority, lists.priority.length),
    }
  );

  renderList(
    elements.normalList,
    visible.normal,
    [
      { label: "Priority", style: "primary", action: moveToPriority },
      { label: "Block", style: "warn", action: moveToBlocked },
    ],
    COLUMNS.normal,
    {
      stale: lists.stale,
      animate,
      emptyText: emptyBoardText(COLUMNS.normal, lists.normal.length),
    }
  );

  renderList(
    elements.blockedList,
    visible.blocked,
    [
      { label: "Priority", style: "primary", action: moveToPriority },
      { label: "Normal", style: "secondary", action: moveToNormal },
    ],
    COLUMNS.blocked,
    {
      stale: lists.stale,
      animate,
      emptyText: emptyBoardText(COLUMNS.blocked, lists.blocked.length),
    }
  );

  // Cards ease in once when they first appear; later redraws must stay still.
  if (animate && visible.priority.length + visible.normal.length + visible.blocked.length > 0) {
    state.animateBoards = false;
  }

  const filtered = isFiltering();
  const countText = (column) =>
    filtered ? `${visible[column].length}/${lists[column].length}` : lists[column].length;
  for (const [column, label] of [
    ["priority", elements.priorityCount],
    ["normal", elements.normalCount],
    ["blocked", elements.blockedCount],
  ]) {
    label.textContent = countText(column);
  }
  elements.switchPriorityCount.textContent = elements.priorityCount.textContent;
  elements.switchNormalCount.textContent = elements.normalCount.textContent;
  elements.switchBlockedCount.textContent = elements.blockedCount.textContent;

  const notes = boardNotes();
  elements.priorityNote.textContent = notes.priority;
  elements.normalNote.textContent = notes.normal;
  elements.normalNote.dataset.tone = notes.normalTone;
  elements.blockedNote.textContent = notes.blocked;
  updateBoardSwitch();
  updateStaleControls(lists.stale);
  elements.clearStaleBtn.disabled = lists.stale.size === 0;
  renderDashboardPanels();
}

function updateStaleControls(stale) {
  const count = stale.size;
  elements.clearStaleBtn.disabled = count === 0;
  elements.clearStaleBtn.textContent =
    count > 0 ? `Clear Stale (${count})` : "Clear Stale";
}

function insertBefore(list, name, beforeName) {
  const next = list.filter((item) => item !== name);
  const index = beforeName ? next.indexOf(beforeName) : -1;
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

  scheduleSave();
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

function matchesGameSearch(name) {
  const query = state.filterQuery.trim().toLowerCase();
  if (!query) return true;

  const game = state.games.find((entry) => entry.name === name);
  const campaigns = state.campaigns.filter((campaign) => campaign.game?.name === name);
  const haystack = [
    name,
    game?.id,
    ...campaigns.flatMap((campaign) => [
      campaign.name,
      campaign.status,
      ...(campaign.drops || []).map((drop) => drop.name),
    ]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes(query);
}

function removeGame(name) {
  removeFromSavedLists(name);
  scheduleSave();
  renderBoards();
}

function removeAllStaleGames() {
  const stale = Array.from(normalizeLists().stale);
  if (stale.length === 0) return;
  const confirmed = window.confirm(
    `Remove ${stale.length} stale game${stale.length === 1 ? "" : "s"} from Priority and Blocked? This updates settings.json.`
  );
  if (!confirmed) return;

  const staleSet = new Set(stale);
  state.settings.priority = state.settings.priority.filter((name) => !staleSet.has(name));
  state.settings.exclude = state.settings.exclude.filter((name) => !staleSet.has(name));
  scheduleSave();
  renderBoards();
}

function movePriority(name, direction) {
  const list = state.settings.priority.slice();
  const index = list.indexOf(name);
  if (index < 0) return;
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= list.length) return;
  list.splice(index, 1);
  list.splice(nextIndex, 0, name);
  state.settings.priority = list;
  scheduleSave();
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
  ghost.classList.remove("dragging", "insert-before", "insert-after");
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
    (item) => item.dataset.name !== state.draggedName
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

function handleDragPointerDown(event) {
  if (!canStartCardDrag(event)) return;
  const item = event.currentTarget;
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

function handleDragStart(event) {
  const item = event.currentTarget;
  state.draggedName = item.dataset.name;
  state.dragPlacement = null;
  item.classList.add("dragging");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", state.draggedName);
}

function handleDragEnd(event) {
  event.currentTarget.classList.remove("dragging");
  state.draggedName = null;
  state.dragPlacement = null;
  clearDropIndicators();
}

function clearDropIndicators() {
  document.querySelectorAll(".list.drop-target, .list.drop-at-end").forEach((list) => {
    list.classList.remove("drop-target", "drop-at-end");
  });
  document.querySelectorAll(".list-item.insert-before, .list-item.insert-after").forEach((item) => {
    item.classList.remove("insert-before", "insert-after");
  });
}

function nextItemName(targetItem) {
  let next = targetItem.nextElementSibling;
  while (next) {
    if (next.classList.contains("list-item") && next.dataset.name !== state.draggedName) {
      return next.dataset.name;
    }
    next = next.nextElementSibling;
  }
  return null;
}

function updateDropPlacement(list, event) {
  clearDropIndicators();
  list.classList.add("drop-target");

  const targetItem = event.target.closest(".list-item");
  if (targetItem && list.contains(targetItem) && targetItem.dataset.name !== state.draggedName) {
    const rect = targetItem.getBoundingClientRect();
    const isBefore = event.clientY < rect.top + rect.height / 2;
    targetItem.classList.add(isBefore ? "insert-before" : "insert-after");
    state.dragPlacement = {
      column: list.dataset.column,
      beforeName: isBefore ? targetItem.dataset.name : nextItemName(targetItem),
    };
    return;
  }

  list.classList.add("drop-at-end");
  state.dragPlacement = {
    column: list.dataset.column,
    beforeName: null,
  };
}

function handleDragOver(event) {
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  updateDropPlacement(event.currentTarget, event);
}

function handleDragLeave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    state.dragPlacement = null;
    clearDropIndicators();
  }
}

function handleDrop(event) {
  event.preventDefault();
  const list = event.currentTarget;
  const name = event.dataTransfer.getData("text/plain") || state.draggedName;
  if (!name) return;

  const targetColumn = state.dragPlacement?.column || list.dataset.column;
  const beforeName = state.dragPlacement?.beforeName || null;
  state.dragPlacement = null;
  clearDropIndicators();
  moveGame(name, targetColumn, beforeName);
}

function attachDropTarget(listEl) {
  listEl.addEventListener("dragover", handleDragOver);
  listEl.addEventListener("dragleave", handleDragLeave);
  listEl.addEventListener("drop", handleDrop);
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

function scheduleSave() {
  state.settingsRevision += 1;
  setStatus("Saving...", "busy");
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
  }
  state.saveTimer = setTimeout(saveSettings, 600);
}

function scheduleNormalOrderSave() {
  if (state.normalOrderSaveTimer) {
    clearTimeout(state.normalOrderSaveTimer);
  }
  state.normalOrderSaveTimer = setTimeout(saveNormalOrder, 600);
}

async function saveNormalOrder() {
  try {
    await fetchJson("/api/drops/normal-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ normal_order: state.normalOrder.slice() }),
    });
  } catch (error) {
    setStatus(`List order save failed: ${error.message}`, "error");
  }
}

async function saveSettings() {
  if (state.saveInFlight) {
    state.saveQueued = true;
    return;
  }

  state.saveInFlight = true;
  const revision = state.settingsRevision;
  try {
    const payload = {
      priority: state.settings.priority.slice(),
      exclude: state.settings.exclude.slice(),
      priority_mode: state.settings.priority_mode,
      mine_all: Boolean(state.settings.mine_all),
      enable_badges_emotes: Boolean(state.settings.enable_badges_emotes),
    };
    const data = await fetchJson("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (revision === state.settingsRevision) {
      state.settings = {
        ...state.settings,
        ...data,
        priority: payload.priority,
        exclude: payload.exclude,
      };
      await loadMinerStatus();
      setPendingApplyStatus("Saved.");
    }
  } catch (error) {
    setStatus(`Save failed: ${error.message}`, "error");
  } finally {
    state.saveInFlight = false;
    if (state.saveQueued) {
      state.saveQueued = false;
      saveSettings();
    }
  }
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
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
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

function setCurrentDropContext(current) {
  const el = elements.currentDropContext;
  el.textContent = "";
  const channel = current.channel;
  const channelName = channel?.name || channel?.login || "No channel";
  const textParts = [
    currentItemPositionText(current),
    current.game?.name || "Unknown application",
    current.campaign?.name || "Unknown campaign",
  ].filter(Boolean);
  for (const part of textParts) {
    el.appendChild(document.createTextNode(`${part} · `));
  }
  const link = createChannelLink(channel, channelName);
  el.appendChild(link || document.createTextNode(channelName));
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
  const safe = safeHttpUrl(url);
  if (safe) {
    const image = document.createElement("img");
    image.className = className;
    image.src = safe;
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    return image;
  }
  const fallback = document.createElement("span");
  fallback.className = `${className} fallback`;
  fallback.setAttribute("aria-hidden", "true");
  fallback.textContent = "?";
  return fallback;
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

function renderCurrentDrop() {
  const current = state.tracker?.current;
  const kind = trackerState();
  elements.trackerChip.dataset.state = kind;
  elements.trackerChip.textContent = TRACKER_CHIP_LABELS[kind];
  renderTrackerNote(kind);

  const imageUrl = safeHttpUrl(current ? rewardImageUrl(current) : "");
  elements.currentDropImage.hidden = !imageUrl;
  if (imageUrl && elements.currentDropImage.getAttribute("src") !== imageUrl) {
    elements.currentDropImage.src = imageUrl;
  }

  elements.currentEta.textContent = "";
  if (!current) {
    elements.currentDropName.textContent = "No active drop";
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
  setCurrentDropContext(current);
  elements.currentProgressText.textContent = `${currentMinutes} / ${requiredMinutes} min`;
  elements.currentProgressPercent.textContent = `${percent}%`;
  elements.currentProgressBar.style.width = `${Math.max(0, Math.min(percent, 100))}%`;

  const remaining = requiredMinutes - currentMinutes;
  if (kind === "mining" && remaining > 0) {
    const finish = new Date(Date.now() + remaining * 60000);
    const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(finish);
    elements.currentEta.textContent = `${formatTimeLeft(remaining * 60000)} left, done around ${clock}`;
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
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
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
  sub.textContent = [claim.game?.name, claim.campaign?.name].filter(Boolean).join(" · ");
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

  elements.claimList.innerHTML = "";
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
  updateTrackerMeta();
  updateDocumentTitle();
  renderCurrentDrop();
  renderClaims();
  renderDashboardPanels();
}

async function loadDropTracker() {
  state.tracker = await fetchJson("/api/drop-tracker");
  renderTracker();
  renderBoards();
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
      const previous = state.tracker;
      state.tracker = JSON.parse(event.data);
      state.trackerReconnecting = false;
      renderTracker();
      // Progress ticks arrive every minute; only rebuild the boards when a
      // claim or the mined game changed, so cards do not flicker or lose a drag.
      if (trackerBoardKey(previous) !== trackerBoardKey(state.tracker)) {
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
    const match = LOG_LINE.exec(raw);
    if (!match) {
      return { raw, parsed: false, level, message: raw };
    }
    level = match[5];
    return {
      raw,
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
      logRank(entry.level) >= minRank && (!needle || entry.raw.toLowerCase().includes(needle))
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

  const pill = elements.accountPill;
  if (authenticated) {
    const login = data.login || data.user_id || "Twitch user";
    pill.dataset.state = "ok";
    pill.href = data.login_url || "https://www.twitch.tv";
    pill.target = "_blank";
    pill.title = `Logged in as ${login}. Open your Twitch profile.`;
    elements.accountText.textContent = login;
  } else if (unknown) {
    pill.dataset.state = "unknown";
    pill.href = "#";
    pill.removeAttribute("target");
    pill.title = data.message || "Login check failed. Click to retry.";
    elements.accountText.textContent = "Login check failed";
  } else {
    pill.dataset.state = "out";
    pill.href = "#loginCard";
    pill.removeAttribute("target");
    pill.title = "Open the login steps";
    elements.accountText.textContent = "Not logged in";
    const message = data.message && data.message !== "Not logged in." ? data.message : "";
    elements.loginReason.textContent = message
      ? `${message} Log in again to keep mining.`
      : DEFAULT_LOGIN_REASON;
  }
  renderSetup();
  renderCurrentDrop();
}

function handleAccountPillClick(event) {
  const kind = elements.accountPill.dataset.state;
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
    // ponytail: fixed 2-minute poll; the miner picks the file up within a few seconds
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

async function refreshAll() {
  setStatus("Loading settings...", "busy");
  let settingsError = null;
  let dropsError = null;
  let trackerError = null;
  let minerStatusError = null;
  try {
    await loadSettings();
  } catch (error) {
    settingsError = error;
  }
  buildSettingsControls();
  renderBoards();

  setStatus("Loading cached Twitch data...", "busy");
  try {
    await loadDrops();
  } catch (error) {
    dropsError = error;
  }
  renderBoards();

  try {
    await loadAuth();
    await loadDropTracker();
  } catch (error) {
    trackerError = error;
    renderTracker();
  }

  try {
    const status = await loadMinerStatus();
    if (status.action_pending) {
      // A reload or restart was queued before this page was opened.
      startMinerStatusPolling(minerActionLabel(status.action_pending));
    }
  } catch (error) {
    minerStatusError = error;
  }

  if (settingsError) {
    setStatus(`Settings load failed: ${settingsError.message}`, "error");
  } else if (dropsError) {
    setStatus(`Cached drops load failed: ${dropsError.message}`, "error");
  } else if (trackerError) {
    setStatus(`Drop tracker load failed: ${trackerError.message}`, "error");
  } else if (minerStatusError) {
    setStatus(`Miner status load failed: ${minerStatusError.message}`, "error");
  } else {
    setPendingApplyStatus("Idle");
  }
}

function attachHandlers() {
  for (const button of elements.tabButtons) {
    button.addEventListener("click", () => activateTab(button.dataset.tab));
    button.addEventListener("keydown", handleTabKeydown);
  }

  // The queue note and the "skipped" badges depend on these, so redraw with them.
  elements.priorityMode.addEventListener("change", (event) => {
    state.settings.priority_mode = event.target.value;
    updatePriorityModeTitle();
    scheduleSave();
    renderBoards();
  });

  elements.mineAll.addEventListener("change", (event) => {
    state.settings.mine_all = event.target.checked;
    scheduleSave();
    renderBoards();
  });

  elements.enableBadgesEmotes.addEventListener("change", (event) => {
    state.settings.enable_badges_emotes = event.target.checked;
    scheduleSave();
    renderBoards();
  });

  elements.reloadMinerBtn.addEventListener("click", () => queueMinerAction("reload"));
  elements.restartMinerBtn.addEventListener("click", () => queueMinerAction("restart"));
  elements.bannerReloadBtn.addEventListener("click", () => queueMinerAction("reload"));
  elements.bannerRestartBtn.addEventListener("click", () => queueMinerAction("restart"));
  elements.accountPill.addEventListener("click", handleAccountPillClick);
  elements.claimMoreBtn.addEventListener("click", () => {
    state.claimsShown += CLAIMS_PAGE;
    renderClaims();
  });
  elements.queueEditBtn.addEventListener("click", () => activateTab("campaigns"));

  for (const button of elements.refreshButtons) {
    button.addEventListener("click", refreshDrops);
  }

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

  elements.refreshTrackerBtn.addEventListener("click", async () => {
    elements.refreshTrackerBtn.disabled = true;
    try {
      await loadDropTracker();
    } catch (error) {
      setStatus(`Drop tracker refresh failed: ${error.message}`, "error");
    } finally {
      elements.refreshTrackerBtn.disabled = false;
    }
  });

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

  attachDropTarget(elements.priorityList);
  attachDropTarget(elements.normalList);
  attachDropTarget(elements.blockedList);
}

function tick() {
  updateRefreshMeta();
  updateTrackerMeta();
  updateDocumentTitle();
  renderCurrentDrop();
  renderSyncHint();
  renderConsoleMeta();
  refreshTimeLabels();
}

attachHandlers();
restoreActiveTab();
refreshAll();
connectTrackerStream();
setInterval(tick, TICK_MS);
// A saved token can expire or be revoked while the page stays open.
setInterval(() => {
  if (!document.hidden) loadAuth();
}, AUTH_RECHECK_MS);
