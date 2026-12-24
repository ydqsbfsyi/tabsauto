const SESSION_KEY = "tabsautoSessions";
const LEGACY_SESSION_KEY = "tabsautoSession";
const CURRENT_SESSION_KEY = "tabsautoCurrentSessionId";
const TAB_URLS_KEY = "tabsautoTabUrls";

let pendingWrites = Promise.resolve();

function createSession(tabs = []) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    startedAt: Date.now(),
    tabs,
  };
}

function normalizeSessions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((session) => session && Array.isArray(session.tabs))
    .map((session) => ({
      id: typeof session.id === "string" ? session.id : createSession().id,
      startedAt: Number.isFinite(session.startedAt) ? session.startedAt : Date.now(),
      tabs: session.tabs.filter((entry) =>
        entry && typeof entry.url === "string" && !isNewTabPage(entry.url),
      ),
    }));
}

async function getSessions() {
  const stored = await chrome.storage.local.get([SESSION_KEY, LEGACY_SESSION_KEY]);
  if (Array.isArray(stored[SESSION_KEY])) return normalizeSessions(stored[SESSION_KEY]);
  if (Array.isArray(stored[LEGACY_SESSION_KEY])) {
    return [createSession(stored[LEGACY_SESSION_KEY])];
  }
  return [];
}

async function storeSessions(sessions) {
  await chrome.storage.local.set({ [SESSION_KEY]: sessions });
}

function isOwnPage(url) {
  return typeof url === "string" && url.startsWith(chrome.runtime.getURL(""));
}

function isNewTabPage(url) {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "chrome:" &&
      ["newtab", "new-tab-page"].includes(parsed.hostname)) ||
      (parsed.protocol === "chrome-search:" && parsed.hostname === "local-ntp");
  } catch {
    return false;
  }
}

function trimOldOccurrences(sessions) {
  const occurrences = new Map();
  for (const session of sessions) {
    for (const entry of session.tabs) {
      const list = occurrences.get(entry.url) || [];
      list.push({ session, entry });
      occurrences.set(entry.url, list);
    }
  }

  for (const list of occurrences.values()) {
    while (list.length > 2) {
      const oldest = list.shift();
      oldest.session.tabs = oldest.session.tabs.filter((entry) => entry !== oldest.entry);
    }
  }
}

async function ensureCurrentSession(sessions) {
  const stored = await chrome.storage.local.get(CURRENT_SESSION_KEY);
  let session = sessions.find((item) => item.id === stored[CURRENT_SESSION_KEY]);
  if (!session) {
    session = createSession();
    sessions.push(session);
    await chrome.storage.local.set({ [CURRENT_SESSION_KEY]: session.id });
  }
  return session;
}

async function mergeTabs(tabs) {
  const sessions = await getSessions();
  const session = await ensureCurrentSession(sessions);
  let added = 0;
  let changed = false;

  for (const tab of tabs) {
    if (!tab.url || isOwnPage(tab.url) || isNewTabPage(tab.url)) continue;
    const existing = session.tabs.find((entry) => entry.url === tab.url);
    const title = tab.title || tab.url;
    if (existing) {
      if (existing.title !== title) {
        existing.title = title;
        changed = true;
      }
      continue;
    }

    session.tabs.push({
      url: tab.url,
      title,
      savedAt: Number.isFinite(tab.savedAt) ? tab.savedAt : Date.now(),
    });
    added += 1;
    changed = true;
    trimOldOccurrences(sessions);
  }

  if (changed || sessions.length) await storeSessions(sessions);
  return { added };
}

async function removeSessionUrlIfUnused(url) {
  if (!url || isOwnPage(url)) return;
  const remainingTabs = await chrome.tabs.query({});
  if (remainingTabs.some((tab) => tab.url === url)) return;

  const sessions = await getSessions();
  const stored = await chrome.storage.local.get(CURRENT_SESSION_KEY);
  const current = sessions.find((session) => session.id === stored[CURRENT_SESSION_KEY]);
  if (!current) return;
  const updated = current.tabs.filter((entry) => entry.url !== url);
  if (updated.length !== current.tabs.length) {
    current.tabs = updated;
    await storeSessions(sessions);
  }
}

function queueMutation(mutation) {
  const write = pendingWrites.then(mutation);
  pendingWrites = write.catch((error) => {
    console.error("Unable to update the tabsauto sessions:", error);
  });
  return write;
}

function captureOpenTabs(startNewSession = false) {
  queueMutation(async () => {
    const tabs = await chrome.tabs.query({});
    const tabUrls = {};
    for (const tab of tabs) {
      if (tab.id !== undefined && tab.url) tabUrls[tab.id] = tab.url;
    }
    await chrome.storage.local.set({ [TAB_URLS_KEY]: tabUrls });

    const sessions = await getSessions();
    if (startNewSession) {
      const session = createSession();
      sessions.push(session);
      await storeSessions(sessions);
      await chrome.storage.local.set({ [CURRENT_SESSION_KEY]: session.id });
    } else {
      await ensureCurrentSession(sessions);
      await storeSessions(sessions);
    }
    return mergeTabs(tabs);
  }).catch((error) => {
    console.error("Unable to capture open tabs:", error);
  });
}

chrome.runtime.onStartup.addListener(() => captureOpenTabs(true));
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") captureOpenTabs(false);
});

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("session.html") });
});

chrome.tabs.onCreated.addListener((tab) => {
  queueMutation(async () => {
    if (tab.id !== undefined && tab.url) {
      const stored = await chrome.storage.local.get(TAB_URLS_KEY);
      const tabUrls = stored[TAB_URLS_KEY] || {};
      tabUrls[tab.id] = tab.url;
      await chrome.storage.local.set({ [TAB_URLS_KEY]: tabUrls });
    }
    return mergeTabs([tab]);
  }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === "complete") {
    queueMutation(async () => {
      if (tab.url) {
        const stored = await chrome.storage.local.get(TAB_URLS_KEY);
        const tabUrls = stored[TAB_URLS_KEY] || {};
        const previousUrl = tabUrls[tabId];
        tabUrls[tabId] = tab.url;
        await chrome.storage.local.set({ [TAB_URLS_KEY]: tabUrls });
        if (previousUrl && previousUrl !== tab.url) {
          await removeSessionUrlIfUnused(previousUrl);
        }
      }
      return mergeTabs([tab]);
    }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  if (removeInfo.isWindowClosing) return;
  queueMutation(async () => {
    const stored = await chrome.storage.local.get(TAB_URLS_KEY);
    const tabUrls = stored[TAB_URLS_KEY] || {};
    const removedUrl = tabUrls[tabId];
    delete tabUrls[tabId];
    await chrome.storage.local.set({ [TAB_URLS_KEY]: tabUrls });
    await removeSessionUrlIfUnused(removedUrl);
  }).catch((error) => {
    console.error("Unable to remove the closed tab from the session:", error);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "tabsauto:delete-session") {
    queueMutation(async () => {
      const sessions = await getSessions();
      const updated = sessions.filter((session) => session.id !== message.sessionId);
      const removed = sessions.length - updated.length;
      if (removed) {
        await storeSessions(updated);
        const stored = await chrome.storage.local.get(CURRENT_SESSION_KEY);
        if (stored[CURRENT_SESSION_KEY] === message.sessionId) {
          await chrome.storage.local.remove(CURRENT_SESSION_KEY);
        }
      }
      return { removed };
    })
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "tabsauto:delete-items") {
    queueMutation(async () => {
      const sessions = await getSessions();
      const requested = new Set((message.items || []).map(({ sessionId, url }) => `${sessionId}\n${url}`));
      let removed = 0;
      for (const session of sessions) {
        const retained = session.tabs.filter((entry) => {
          if (!requested.has(`${session.id}\n${entry.url}`)) return true;
          removed += 1;
          return false;
        });
        session.tabs = retained;
      }
      if (removed) await storeSessions(sessions);
      return { removed };
    })
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type !== "tabsauto:import-sessions" || !Array.isArray(message.sessions)) {
    return;
  }

  queueMutation(async () => {
    const sessions = await getSessions();
    const imported = normalizeSessions(message.sessions).map((session) => ({
      ...session,
      id: createSession().id,
      tabs: session.tabs.filter((entry) => !isOwnPage(entry.url) && !isNewTabPage(entry.url)),
    }));
    const stored = await chrome.storage.local.get(CURRENT_SESSION_KEY);
    const currentIndex = sessions.findIndex((session) => session.id === stored[CURRENT_SESSION_KEY]);
    sessions.splice(currentIndex < 0 ? sessions.length : currentIndex, 0, ...imported);
    sessions.sort((left, right) => left.startedAt - right.startedAt);
    trimOldOccurrences(sessions);
    await storeSessions(sessions);
    return { sessions: imported.length };
  })
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});