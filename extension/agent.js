const API = window.SCREENSHOT_API_BASE || "http://127.0.0.1:8000";

const runsList = document.querySelector("#runs-list");
const refreshRuns = document.querySelector("#refresh-runs");
const runFilters = document.querySelector("#run-filters");
const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#search-input");
const searchButton = document.querySelector("#search-button");
const searchTrace = document.querySelector("#search-trace");
const searchResults = document.querySelector("#search-results");
const actionsList = document.querySelector("#actions-list");
const navButtons = Array.from(document.querySelectorAll("button[data-panel]"));
const panels = Array.from(document.querySelectorAll("[data-panel-content]"));
const runsSummary = document.querySelector("#runs-summary");
const openSettingsButton = document.querySelector("#open-settings");
const actionsSummary = document.querySelector("#actions-summary");
const searchTraceDetails = document.querySelector("#search-trace-details");
const searchEmpty = document.querySelector("#search-empty");
const navRunCount = document.querySelector("#nav-run-count");
const navActionCount = document.querySelector("#nav-action-count");
const statRuns = document.querySelector("#stat-runs");
const statActionRuns = document.querySelector("#stat-action-runs");
const statActiveActions = document.querySelector("#stat-active-actions");
const statUndone = document.querySelector("#stat-undone");
const seenSearchResults = new Set();
const ACTION_TOOLS = new Set(["create_calendar_event", "save_place", "save_task"]);
let activeRunFilter = "all";
let latestRunsTotal = 0;
let latestActionRuns = 0;
let latestActiveActions = 0;
let latestUndoneActions = 0;

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pretty(value) {
  return JSON.stringify(value, null, 2);
}

function setText(element, text) {
  if (element) element.textContent = text;
}

function updateStats() {
  setText(statRuns, String(latestRunsTotal));
  setText(statActionRuns, String(latestActionRuns));
  setText(statActiveActions, String(latestActiveActions));
  setText(statUndone, String(latestUndoneActions));
  setText(navRunCount, String(latestRunsTotal));
  setText(navActionCount, String(latestActiveActions));
}

function addTraceStep(container, label) {
  container.append(make("div", "trace-step", label));
}

function addTraceItem(container, kind, label, title, text, details) {
  const item = make("article", `trace-item ${kind}`);
  item.append(make("p", "trace-label", label));
  if (title) item.append(make("p", "trace-title", title));
  if (text) item.append(make("p", "trace-text", text));
  if (details !== undefined) item.append(make("pre", "", pretty(details)));
  container.append(item);
}

function renderMatches(matches) {
  for (const match of matches) {
    if (match.filename && seenSearchResults.has(match.filename)) continue;
    if (match.filename) seenSearchResults.add(match.filename);
    const card = make("article", "result-card");
    const link = document.createElement("a");
    const image = document.createElement("img");
    const thumbnail = typeof match.thumbnail_url === "string" ? `${API}${match.thumbnail_url}` : "";
    const full = typeof match.full_url === "string" ? `${API}${match.full_url}` : thumbnail;
    image.src = thumbnail;
    image.alt = match.filename || "Screenshot";
    image.loading = "lazy";
    link.href = full;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.append(image);
    card.append(link);

    const body = make("div", "result-body");
    body.append(make("div", "result-name", match.filename || ""));
    body.append(make("div", "result-description", match.description || ""));
    const tagRow = make("div", "result-tags");
    for (const tag of match.tags || []) tagRow.append(make("span", "tag", tag));
    body.append(tagRow);
    body.append(make("div", "result-meta", match.saved || ""));
    card.append(body);
    searchResults.append(card);
  }
}

function handleEvent(event, traceContainer, isSearch = false) {
  if (!event || typeof event !== "object") return;
  if (event.type === "turn") {
    addTraceStep(traceContainer, `Step ${event.step}`);
  } else if (event.type === "assistant") {
    if (event.text) addTraceItem(traceContainer, "reasoning", "Reasoning", "", event.text);
  } else if (event.type === "tool_call") {
    addTraceItem(traceContainer, "tool-call", "Tool call", event.name || "tool", "", event.arguments || {});
  } else if (event.type === "tool_result") {
    const result = event.result || {};
    if (isSearch && event.name === "search_screenshots") {
      const matches = Array.isArray(result.matches) ? result.matches : [];
      addTraceItem(
        traceContainer,
        "tool-result",
        "Tool result",
        `search_screenshots — ${matches.length} match(es)`,
        "",
        matches,
      );
      renderMatches(matches);
    } else {
      const ok = result.ok !== false;
      addTraceItem(
        traceContainer,
        "tool-result",
        ok ? "Tool result" : "Tool result (error)",
        event.name || "tool",
        "",
        result,
      );
    }
  } else if (event.type === "final") {
    addTraceItem(traceContainer, "final", "Final answer", "", event.text || "");
  } else if (event.type === "error") {
    addTraceItem(traceContainer, "error", "Error", "", event.detail || "Agent failed.");
  }
}

async function readEvents(response, onEvent) {
  if (!response.ok) {
    let detail = `Request failed with HTTP ${response.status}.`;
    try {
      const body = await response.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      // Keep the HTTP fallback.
    }
    throw new Error(detail);
  }
  if (!response.body) throw new Error("The agent returned an empty response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line));
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) onEvent(JSON.parse(buffer.trim()));
}

function runActionCount(run) {
  let count = 0;
  for (const event of run.events || []) {
    if (
      event.type === "tool_result" &&
      ACTION_TOOLS.has(event.name) &&
      event.result?.ok !== false
    ) {
      count += 1;
    }
  }
  return count;
}

function renderRun(run) {
  const card = make("article", "run-card");
  if (run.filename) {
    const link = document.createElement("a");
    link.href = `${API}/api/screenshot?filename=${encodeURIComponent(run.filename)}`;
    link.target = "_blank";
    link.rel = "noreferrer";
    const image = document.createElement("img");
    image.src = `${API}/api/thumbnail?width=400&filename=${encodeURIComponent(run.filename)}`;
    image.alt = run.filename;
    image.loading = "lazy";
    image.addEventListener("error", () => image.remove());
    link.append(image);
    card.append(link);
  }

  const main = make("div", "run-main");
  const title = make("div", "run-title");
  title.append(document.createTextNode(run.filename || "Screenshot"));
  const statusClass = run.status === "failed" ? "failed" : run.status === "running" ? "running" : "";
  title.append(make("span", `status-badge ${statusClass}`, run.status || "unknown"));
  if (run.status !== "running") {
    const actions = runActionCount(run);
    title.append(make("span", "run-actions-badge", actions === 0 ? "No action" : `${actions} action${actions === 1 ? "" : "s"}`));
  }
  main.append(title);

  const meta = [];
  if (run.started_at) meta.push(`Started ${run.started_at}`);
  if (run.finished_at) meta.push(`Finished ${run.finished_at}`);
  main.append(make("div", "run-meta", meta.join(" · ")));

  if (run.status === "running") {
    main.append(make("p", "run-final", "The agent is working…"));
  } else if (run.error) {
    main.append(make("p", "run-final error", `Error: ${run.error}`));
  } else {
    main.append(make("p", "run-final", run.final || "No action was needed."));
  }

  const events = Array.isArray(run.events) ? run.events : [];
  const details = document.createElement("details");
  details.className = "run-details";
  const summary = document.createElement("summary");
  summary.textContent = `Show trace (${events.length} events)`;
  details.append(summary);
  const trace = make("div", "trace run-trace");
  for (const event of events) handleEvent(event, trace, false);
  details.append(trace);
  main.append(details);
  card.append(main);
  return card;
}

let runsTimer = null;

async function loadRuns() {
  if (runsTimer) {
    clearTimeout(runsTimer);
    runsTimer = null;
  }
  try {
    const response = await fetch(`${API}/api/agent/runs?limit=50`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const allRuns = Array.isArray(data.runs) ? data.runs : [];
    latestRunsTotal = Number.isFinite(Number(data.count)) ? Number(data.count) : allRuns.length;
    latestActionRuns = allRuns.filter((run) => runActionCount(run) > 0).length;
    updateStats();
    const runs = allRuns.filter((run) => {
      if (activeRunFilter === "actions") return runActionCount(run) > 0;
      if (activeRunFilter === "none") return runActionCount(run) === 0;
      return true;
    });
    const filterLabel =
      activeRunFilter === "actions" ? "Actions only" : activeRunFilter === "none" ? "No action" : "All";
    setText(
      runsSummary,
      allRuns.length ? `${filterLabel} · showing ${runs.length} of ${allRuns.length} recent runs` : "No runs yet",
    );
    runsList.replaceChildren();
    if (!allRuns.length) {
      runsList.append(make("div", "empty", "No runs yet. Save a snip; the agent runs automatically."));
    } else if (!runs.length) {
      runsList.append(make("div", "empty", "No runs match this filter."));
    } else {
      for (const run of runs) runsList.append(renderRun(run));
    }
    if (allRuns.some((run) => run.status === "running")) {
      runsTimer = setTimeout(async () => {
        await loadRuns();
        await loadActions();
      }, 2000);
    }
  } catch (error) {
    setText(runsSummary, "Runs unavailable");
    runsList.replaceChildren(make("div", "empty", `Could not load runs: ${error.message}`));
  }
}

async function loadActions() {
  try {
    const response = await fetch(`${API}/api/agent/actions?limit=50`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const actions = Array.isArray(data.actions) ? data.actions : [];
    latestActiveActions = actions.filter((action) => action.status === "active").length;
    latestUndoneActions = actions.filter((action) => action.status === "undone").length;
    updateStats();
    setText(actionsSummary, actions.length ? `${latestActiveActions} active · ${latestUndoneActions} undone` : "");
    actionsList.replaceChildren();
    if (!actions.length) {
      actionsList.append(make("div", "empty", "No agent actions yet. Process a snip to create one."));
      return;
    }
    for (const action of actions) {
      const card = make("article", `action-card ${action.status === "undone" ? "undone" : ""}`);
      const main = make("div", "action-main");
      const summary = make("div", "action-summary");
      const badge = make("span", `action-badge ${action.type === "place" ? "place" : action.type === "task" ? "task" : ""}`, action.type === "calendar_event" ? "Calendar" : action.type === "place" ? "Place" : "Task");
      if (action.status === "undone") badge.className = "action-badge undone";
      summary.append(badge, document.createTextNode(action.summary || action.type || "Action"));
      main.append(summary);
      const meta = [];
      if (action.created_at) meta.push(`Created ${action.created_at}`);
      if (action.source) meta.push(`Source: ${action.source}`);
      if (action.status === "undone" && action.undone_at) meta.push(`Undone ${action.undone_at}`);
      main.append(make("div", "action-meta", meta.join(" · ")));
      const links = make("div", "action-links");
      const mapUrl = action.payload?.map_url;
      if (mapUrl) {
        const link = document.createElement("a");
        link.href = mapUrl;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = "Open map";
        links.append(link);
      }
      if (action.type === "calendar_event") {
        const link = document.createElement("a");
        link.href = `${API}/api/agent/calendar.ics`;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = "calendar.ics";
        links.append(link);
      }
      if (links.childElementCount) main.append(links);
      card.append(main);
      if (action.status === "active") {
        const button = make("button", "undo", "Undo");
        button.type = "button";
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            const response = await fetch(
              `${API}/api/agent/actions/${encodeURIComponent(action.id)}/undo`,
              { method: "POST" },
            );
            if (!response.ok) {
              let detail = `HTTP ${response.status}`;
              try {
                const body = await response.json();
                if (typeof body?.detail === "string") detail = body.detail;
              } catch {
                // Keep the HTTP fallback.
              }
              throw new Error(detail);
            }
            await loadActions();
          } catch (error) {
            window.alert(`Could not undo: ${error.message}`);
            button.disabled = false;
          }
        });
        card.append(button);
      }
      actionsList.append(card);
    }
  } catch (error) {
    setText(actionsSummary, "Unavailable");
    actionsList.replaceChildren(make("div", "empty", `Could not load the action log: ${error.message}`));
  }
}

async function runSearch(query) {
  seenSearchResults.clear();
  searchTrace.replaceChildren();
  if (searchTraceDetails) {
    searchTraceDetails.hidden = false;
    searchTraceDetails.open = false;
  }
  searchResults.replaceChildren();
  if (searchEmpty) searchEmpty.hidden = true;
  searchButton.disabled = true;
  try {
    const response = await fetch(`${API}/api/agent/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    await readEvents(response, (event) => handleEvent(event, searchTrace, true));
    if (!searchResults.childElementCount) {
      searchResults.append(make("div", "empty", "No matching screenshots found. Try a broader description."));
    }
  } catch (error) {
    addTraceItem(searchTrace, "error", "Error", "", error.message);
  } finally {
    searchButton.disabled = false;
    searchInput.focus();
  }
}

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query || searchButton.disabled) return;
  await runSearch(query);
});

refreshRuns.addEventListener("click", () => loadRuns());
runFilters.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-filter]");
  if (!button) return;
  activeRunFilter = button.dataset.filter || "all";
  for (const item of runFilters.querySelectorAll("button")) {
    item.classList.toggle("active", item === button);
  }
  loadRuns();
});

function showPanel(name) {
  const valid = ["runs", "search", "actions"].includes(name) ? name : "runs";
  for (const button of navButtons) {
    const active = button.dataset.panel === valid;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  for (const panel of panels) panel.hidden = panel.dataset.panelContent !== valid;
  if (window.location.hash !== `#${valid}`) history.replaceState(null, "", `#${valid}`);
}

for (const button of navButtons) {
  button.addEventListener("click", () => {
    showPanel(button.dataset.panel);
    if (button.dataset.panel === "search") searchInput.focus();
  });
}

const initialPanel = ["runs", "search", "actions"].includes(window.location.hash.slice(1))
  ? window.location.hash.slice(1)
  : "runs";
showPanel(initialPanel);
updateStats();
if (openSettingsButton && window.desktop?.settings?.open) {
  openSettingsButton.hidden = false;
  openSettingsButton.addEventListener("click", () => window.desktop.settings.open());
}
loadRuns();
loadActions();
