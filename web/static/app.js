const state = {
  games: [],
  campaigns: [],
  settings: {
    priority: [],
    exclude: [],
    priority_mode: "PRIORITY_ONLY",
  },
  saveTimer: null,
};

const PRIORITY_MODES = [
  { value: "PRIORITY_ONLY", label: "Priority only" },
  { value: "ENDING_SOONEST", label: "Ending soonest" },
  { value: "LOW_AVBL_FIRST", label: "Low availability first" },
];

const elements = {
  priorityList: document.getElementById("priorityList"),
  normalList: document.getElementById("normalList"),
  blockedList: document.getElementById("blockedList"),
  priorityCount: document.getElementById("priorityCount"),
  normalCount: document.getElementById("normalCount"),
  blockedCount: document.getElementById("blockedCount"),
  statCampaigns: document.getElementById("statCampaigns"),
  statGames: document.getElementById("statGames"),
  statSync: document.getElementById("statSync"),
  saveStatus: document.getElementById("saveStatus"),
  priorityMode: document.getElementById("priorityMode"),
  refreshBtn: document.getElementById("refreshBtn"),
};

function setStatus(message) {
  elements.saveStatus.textContent = message;
}

function setSyncTime() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  elements.statSync.textContent = `${hh}:${mm}`;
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
  state.settings = settings;
  return settings;
}

async function loadDrops() {
  const data = await fetchJson("/api/drops");
  state.games = data.games || [];
  state.campaigns = data.campaigns || [];
  elements.statCampaigns.textContent = state.campaigns.length;
  elements.statGames.textContent = state.games.length;
  setSyncTime();
}

function buildPriorityModeSelect() {
  elements.priorityMode.innerHTML = "";
  for (const mode of PRIORITY_MODES) {
    const option = document.createElement("option");
    option.value = mode.value;
    option.textContent = mode.label;
    elements.priorityMode.appendChild(option);
  }
  elements.priorityMode.value = state.settings.priority_mode;
}

function normalizeLists() {
  const priority = state.settings.priority.slice();
  const exclude = new Set(state.settings.exclude);
  const prioritySet = new Set(priority);
  const normal = state.games
    .map((g) => g.name)
    .filter((name) => !prioritySet.has(name) && !exclude.has(name))
    .sort((a, b) => a.localeCompare(b));

  const blocked = Array.from(exclude).sort((a, b) => a.localeCompare(b));
  return { priority, normal, blocked };
}

function createChip(label, className, handler) {
  const button = document.createElement("button");
  button.className = `chip ${className}`.trim();
  button.textContent = label;
  button.addEventListener("click", handler);
  return button;
}

function renderList(listEl, items, controls, withReorder = false) {
  listEl.innerHTML = "";
  items.forEach((name, index) => {
    const li = document.createElement("li");
    li.className = "list-item";
    li.style.animationDelay = `${Math.min(index * 20, 300)}ms`;

    const row = document.createElement("div");
    row.className = "item-row";

    const title = document.createElement("span");
    title.className = "game-name";
    title.textContent = name;

    row.appendChild(title);
    li.appendChild(row);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    if (withReorder) {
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
    listEl.appendChild(li);
  });
}

function renderBoards() {
  const lists = normalizeLists();

  renderList(
    elements.priorityList,
    lists.priority,
    [
      { label: "Normal", style: "secondary", action: moveToNormal },
      { label: "Block", style: "warn", action: moveToBlocked },
    ],
    true
  );

  renderList(
    elements.normalList,
    lists.normal,
    [
      { label: "Priority", style: "primary", action: moveToPriority },
      { label: "Block", style: "warn", action: moveToBlocked },
    ]
  );

  renderList(
    elements.blockedList,
    lists.blocked,
    [
      { label: "Priority", style: "primary", action: moveToPriority },
      { label: "Normal", style: "secondary", action: moveToNormal },
    ]
  );

  elements.priorityCount.textContent = lists.priority.length;
  elements.normalCount.textContent = lists.normal.length;
  elements.blockedCount.textContent = lists.blocked.length;
}

function moveToPriority(name) {
  if (!state.settings.priority.includes(name)) {
    state.settings.priority.push(name);
  }
  state.settings.exclude = state.settings.exclude.filter((item) => item !== name);
  scheduleSave();
  renderBoards();
}

function moveToBlocked(name) {
  if (!state.settings.exclude.includes(name)) {
    state.settings.exclude.push(name);
  }
  state.settings.priority = state.settings.priority.filter((item) => item !== name);
  scheduleSave();
  renderBoards();
}

function moveToNormal(name) {
  state.settings.priority = state.settings.priority.filter((item) => item !== name);
  state.settings.exclude = state.settings.exclude.filter((item) => item !== name);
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

function scheduleSave() {
  setStatus("Saving...");
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
  }
  state.saveTimer = setTimeout(saveSettings, 600);
}

async function saveSettings() {
  try {
    const payload = {
      priority: state.settings.priority,
      exclude: state.settings.exclude,
      priority_mode: state.settings.priority_mode,
    };
    const data = await fetchJson("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    state.settings = data;
    setStatus("Saved");
  } catch (error) {
    setStatus(`Save failed: ${error.message}`);
  }
}

async function refreshAll() {
  setStatus("Loading settings...");
  let settingsError = null;
  let dropsError = null;
  try {
    await loadSettings();
  } catch (error) {
    settingsError = error;
  }
  buildPriorityModeSelect();
  renderBoards();

  setStatus("Loading Twitch data...");
  try {
    await loadDrops();
  } catch (error) {
    dropsError = error;
  }
  renderBoards();

  if (settingsError) {
    setStatus(`Settings load failed: ${settingsError.message}`);
  } else if (dropsError) {
    setStatus(`Drops load failed: ${dropsError.message}`);
  } else {
    setStatus("Idle");
  }
}

function attachHandlers() {
  elements.priorityMode.addEventListener("change", (event) => {
    state.settings.priority_mode = event.target.value;
    scheduleSave();
  });

  elements.refreshBtn.addEventListener("click", () => {
    refreshAll();
  });
}

attachHandlers();
refreshAll();
