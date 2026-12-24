const SESSION_KEY = "tabsautoSessions";

const countElement = document.querySelector("#count");
const emptyElement = document.querySelector("#empty");
const noResultsElement = document.querySelector("#no-results");
const listElement = document.querySelector("#session");
const searchInput = document.querySelector("#search");
const selectVisibleInput = document.querySelector("#select-visible");
const selectionCountElement = document.querySelector("#selection-count");
const restoreButton = document.querySelector("#restore");
const exportButton = document.querySelector("#export");
const importButton = document.querySelector("#import");
const deleteButton = document.querySelector("#delete");
const fileInput = document.querySelector("#file");
const statusElement = document.querySelector("#status");

const browserLanguage = chrome.i18n.getUILanguage();
const isChinese = /^zh(?:[-_]|$)/i.test(browserLanguage);
const dateLocale = isChinese ? "zh-CN" : browserLanguage;

let sessions = [];
const selectedItems = new Set();

function t(messageName, substitutions) {
  return chrome.i18n.getMessage(messageName, substitutions) || messageName;
}

document.documentElement.lang = isChinese ? "zh-CN" : browserLanguage;
document.querySelectorAll("[data-i18n]").forEach((element) => {
  element.textContent = t(element.dataset.i18n);
});
document.querySelectorAll("[data-i18n-placeholder]").forEach((element) => {
  element.placeholder = t(element.dataset.i18nPlaceholder);
});
document.querySelectorAll("[data-i18n-aria-label]").forEach((element) => {
  element.setAttribute("aria-label", t(element.dataset.i18nAriaLabel));
});

function itemKey(sessionId, url) {
  return `${sessionId}\n${url}`;
}

function visibleSessions() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  return sessions.map((session) => ({
    ...session,
    visibleTabs: session.tabs.filter((entry) =>
      !query || `${entry.title || ""}\n${entry.url}`.toLocaleLowerCase().includes(query),
    ),
  })).filter((session) => session.visibleTabs.length > 0);
}

function visibleItems() {
  return visibleSessions().flatMap((session) =>
    session.visibleTabs.map((entry) => ({ sessionId: session.id, entry })),
  );
}

function updateSelectionControls(visible) {
  const selectedVisible = visible.filter(({ sessionId, entry }) =>
    selectedItems.has(itemKey(sessionId, entry.url)),
  ).length;
  selectVisibleInput.checked = visible.length > 0 && selectedVisible === visible.length;
  selectVisibleInput.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
  selectVisibleInput.disabled = visible.length === 0;
  selectionCountElement.textContent = selectedItems.size
    ? t("selectedCount", String(selectedItems.size))
    : t("noneSelected");
  deleteButton.disabled = selectedItems.size === 0;
}

function sessionDate(session) {
  return new Date(session.startedAt).toLocaleString(dateLocale, {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  });
}

function renderSession() {
  const visible = visibleSessions();
  const total = sessions.reduce((sum, session) => sum + session.tabs.length, 0);
  listElement.replaceChildren();
  countElement.textContent = String(total);
  emptyElement.hidden = total > 0;
  noResultsElement.hidden = total === 0 || visible.length > 0;
  restoreButton.disabled = total === 0;
  exportButton.disabled = sessions.length === 0;

  for (const session of [...visible].reverse()) {
    const group = document.createElement("li");
    const heading = document.createElement("div");
    const details = document.createElement("div");
    const title = document.createElement("h2");
    const meta = document.createElement("span");
    const actions = document.createElement("div");
    const openButton = document.createElement("button");
    const removeButton = document.createElement("button");
    const entries = document.createElement("ol");

    group.className = "session-group";
    heading.className = "session-heading";
    details.className = "session-details";
    title.textContent = sessionDate(session);
    meta.textContent = t("tabCount", String(session.visibleTabs.length));
    details.append(title, meta);
    actions.className = "session-actions";
    openButton.type = "button";
    openButton.className = "text-button";
    openButton.textContent = t("openAll");
    openButton.addEventListener("click", () => {
      Promise.all(session.tabs.map(({ url }) => chrome.tabs.create({ url })));
    });
    removeButton.type = "button";
    removeButton.className = "text-button danger-text";
    removeButton.textContent = t("removeSession");
    removeButton.addEventListener("click", () => deleteSession(session));
    actions.append(openButton, removeButton);
    heading.append(details, actions);

    entries.className = "session-entries";
    for (const entry of [...session.visibleTabs].reverse()) {
      const item = document.createElement("li");
      const checkbox = document.createElement("input");
      const content = document.createElement("div");
      const link = document.createElement("a");
      const url = document.createElement("div");
      const key = itemKey(session.id, entry.url);

      item.className = "entry";
      checkbox.type = "checkbox";
      checkbox.checked = selectedItems.has(key);
      checkbox.setAttribute("aria-label", t("selectEntry", entry.title || entry.url));
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedItems.add(key);
        else selectedItems.delete(key);
        renderSession();
      });
      content.className = "entry-content";
      link.href = entry.url;
      link.textContent = entry.title || entry.url;
      link.title = entry.title || entry.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      url.className = "entry-url";
      url.textContent = entry.url;
      url.title = entry.url;
      content.append(link, url);
      item.append(checkbox, content);
      entries.append(item);
    }
    group.append(heading, entries);
    listElement.append(group);
  }

  const knownKeys = new Set(sessions.flatMap((session) =>
    session.tabs.map((entry) => itemKey(session.id, entry.url)),
  ));
  for (const key of selectedItems) {
    if (!knownKeys.has(key)) selectedItems.delete(key);
  }
  updateSelectionControls(visibleItems());
}

async function loadSessions() {
  const stored = await chrome.storage.local.get(SESSION_KEY);
  sessions = Array.isArray(stored[SESSION_KEY]) ? stored[SESSION_KEY] : [];
  renderSession();
}

function showStatus(message, isError = false) {
  statusElement.textContent = message;
  statusElement.hidden = !message;
  statusElement.classList.toggle("error", isError);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function createExportHtml(exportedSessions) {
  const payload = JSON.stringify({ version: 2, sessions: exportedSessions })
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const groups = [...exportedSessions].reverse().map((session) => `
    <section><h2>${escapeHtml(sessionDate(session))}</h2><ol>${[...session.tabs].reverse().map(({ url, title }) => `
      <li><a href="${escapeHtml(url)}">${escapeHtml(title || url)}</a>
        <div class="url">${escapeHtml(url)}</div></li>`).join("")}
    </ol></section>`).join("");

  const totalTabs = exportedSessions.reduce((sum, session) => sum + session.tabs.length, 0);
  const exportedTitle = t("pageTitle");
  return `<!doctype html>
<html lang="${isChinese ? "zh-CN" : escapeHtml(browserLanguage)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(exportedTitle)}</title>
  <style>
    body{max-width:900px;margin:40px auto;padding:0 20px;color:#202b29;font:16px/1.5 system-ui,sans-serif}
    h1,h2{font-family:Georgia,serif;font-weight:500}section{margin:28px 0}li{padding:12px 0;border-bottom:1px solid #dfe2db}
    a{color:#245b50;text-decoration:none}.url{overflow-wrap:anywhere;color:#697671;font-size:12px}
  </style>
</head>
<body>
  <h1>${escapeHtml(exportedTitle)}</h1>
  <p>${escapeHtml(t("exportSummary", [String(exportedSessions.length), String(totalTabs)]))}</p>
  ${groups}
  <script id="tabsauto-session" type="application/json">${payload}</script>
</body>
</html>`;
}

restoreButton.addEventListener("click", async () => {
  const tabs = sessions.flatMap((session) => session.tabs);
  await Promise.all(tabs.map(({ url }) => chrome.tabs.create({ url })));
});

exportButton.addEventListener("click", () => {
  try {
    const blob = new Blob([createExportHtml(sessions)], { type: "text/html;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `tabsauto-sessions-${new Date().toISOString().slice(0, 10)}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    showStatus(t("statusExported"));
  } catch (error) {
    showStatus(t("statusExportFailed", error.message), true);
  }
});

async function deleteSession(session) {
  if (!window.confirm(t("confirmDeleteSession", [sessionDate(session), String(session.tabs.length)]))) return;
  try {
    const result = await chrome.runtime.sendMessage({
      type: "tabsauto:delete-session",
      sessionId: session.id,
    });
    if (!result?.ok) throw new Error(result?.error || t("errorDeleteFailed"));
    showStatus(t("statusSessionDeleted"));
  } catch (error) {
    showStatus(t("statusDeleteFailed", error.message), true);
  }
}

importButton.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;

  try {
    const documentFromFile = new DOMParser().parseFromString(await file.text(), "text/html");
    const dataElement = documentFromFile.querySelector(
      'script#tabsauto-session[type="application/json"]',
    );
    if (!dataElement) throw new Error(t("errorChooseExport"));

    const imported = JSON.parse(dataElement.textContent);
    const sourceSessions = Array.isArray(imported) ? [{ tabs: imported }] : imported?.sessions;
    if (!Array.isArray(sourceSessions)) throw new Error(t("errorInvalidSessionData"));
    const importedSessions = sourceSessions.map((session) => {
      if (!session || !Array.isArray(session.tabs)) throw new Error(t("errorInvalidSessionData"));
      const tabs = session.tabs.map((entry) => {
        if (!entry || typeof entry.url !== "string") throw new Error(t("errorInvalidTab"));
        const url = new URL(entry.url);
        if (!["http:", "https:", "file:", "chrome:", "chrome-extension:"].includes(url.protocol)) {
          throw new Error(t("errorUnsupportedUrl"));
        }
        return {
          url: entry.url,
          title: typeof entry.title === "string" ? entry.title : entry.url,
          savedAt: Number.isFinite(entry.savedAt) ? entry.savedAt : Date.now(),
        };
      });
      return {
        id: typeof session.id === "string" ? session.id : "",
        startedAt: Number.isFinite(session.startedAt) ? session.startedAt : Date.now(),
        tabs,
      };
    });

    const result = await chrome.runtime.sendMessage({
      type: "tabsauto:import-sessions",
      sessions: importedSessions,
    });
    if (!result?.ok) throw new Error(result?.error || t("errorCannotWrite"));
    showStatus(t("statusImportComplete", String(result.sessions)));
  } catch (error) {
    showStatus(t("statusImportFailed", error.message), true);
  }
});

deleteButton.addEventListener("click", async () => {
  if (!selectedItems.size) return;
  if (!window.confirm(t("confirmDeleteItems", String(selectedItems.size)))) return;

  try {
    const items = [...selectedItems].map((key) => {
      const separator = key.indexOf("\n");
      return { sessionId: key.slice(0, separator), url: key.slice(separator + 1) };
    });
    const result = await chrome.runtime.sendMessage({ type: "tabsauto:delete-items", items });
    if (!result?.ok) throw new Error(result?.error || t("errorDeleteFailed"));
    selectedItems.clear();
    showStatus(t("statusItemsDeleted", String(result.removed)));
  } catch (error) {
    showStatus(t("statusDeleteFailed", error.message), true);
  }
});

searchInput.addEventListener("input", renderSession);

selectVisibleInput.addEventListener("change", () => {
  for (const { sessionId, entry } of visibleItems()) {
    const key = itemKey(sessionId, entry.url);
    if (selectVisibleInput.checked) selectedItems.add(key);
    else selectedItems.delete(key);
  }
  renderSession();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[SESSION_KEY]) {
    sessions = Array.isArray(changes[SESSION_KEY].newValue) ? changes[SESSION_KEY].newValue : [];
    renderSession();
  }
});

loadSessions().catch((error) => showStatus(t("statusReadFailed", error.message), true));