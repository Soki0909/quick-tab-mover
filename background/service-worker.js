"use strict";

const MESSAGE_TYPES = {
  LIST_TARGET_WINDOWS:    "LIST_TARGET_WINDOWS",
  MOVE_TAB:               "MOVE_TAB",
  OPEN_QUICK_MOVE_OVERLAY:"OPEN_QUICK_MOVE_OVERLAY",
  LIST_ALL_TABS:          "LIST_ALL_TABS",
  JUMP_TO_TAB:            "JUMP_TO_TAB",
  LIST_ALL_DATA:          "LIST_ALL_DATA"  // Section A + B を一括取得（往復削減）
};

const QUICK_MOVE_COMMAND  = "quick-tab-mover";
const QUICK_MOVE_POPUP_URL = "quickmove/quickmove.html";

/**
 * 共通レスポンスを作成する。
 * @param {boolean} ok
 * @param {string} message
 * @param {object} data
 * @returns {{ok:boolean,message:string,data:object}}
 */
function createResponse(ok, message, data = {}) {
  return { ok, message, data };
}

/**
 * アクティブタブを取得する（lastFocusedWindow → currentWindow フォールバック）。
 * @returns {Promise<chrome.tabs.Tab>}
 */
async function getCurrentActiveTab() {
  let tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tabs[0] || typeof tabs[0].id !== "number") {
    tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  }
  if (!tabs[0] || typeof tabs[0].id !== "number") {
    throw new Error("active tab was not found");
  }
  return tabs[0];
}

/**
 * Content Script を注入できない URL かどうかを判定する。
 * @param {string} url
 * @returns {boolean}
 */
function isNonInjectableUrl(url) {
  if (typeof url !== "string" || !url) return true;
  return (
    url.startsWith("file://") ||
    url.startsWith("chrome://") ||
    url.startsWith("chrome-extension://") ||
    url.startsWith("data:") ||
    url.startsWith("about:")
  );
}

/**
 * Quick Tab Mover ポップアップ自身のウィンドウかどうかを判定する。
 * @param {chrome.windows.Window} win
 * @returns {boolean}
 */
function isQuickMoverPopupWindow(win) {
  if (!win || !Array.isArray(win.tabs)) return false;
  const popupBase = chrome.runtime.getURL(QUICK_MOVE_POPUP_URL);
  return win.tabs.some((tab) => tab && typeof tab.url === "string" && tab.url.startsWith(popupBase));
}

/**
 * 現在タブの移動先候補ウィンドウを返す。
 * @param {{tabId?:number}} payload
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
async function listTargetWindows(payload = {}) {
  let sourceTab = null;
  const sourceTabId = payload && payload.tabId;

  if (Number.isInteger(sourceTabId)) {
    try { sourceTab = await chrome.tabs.get(sourceTabId); } catch (_) {}
  }
  if (!sourceTab || typeof sourceTab.windowId !== "number") {
    sourceTab = await getCurrentActiveTab();
  }

  const currentWindowId = sourceTab.windowId;
  const windows = await chrome.windows.getAll({ populate: true });
  const targets = [];

  for (let i = 0; i < windows.length; i += 1) {
    const win = windows[i];
    if (!win || win.id === currentWindowId || isQuickMoverPopupWindow(win)) continue;

    const tabCount = Array.isArray(win.tabs) ? win.tabs.length : 0;
    const activeTab = Array.isArray(win.tabs) ? win.tabs.find((t) => t && t.active) : null;
    const rawTitle  = (activeTab && activeTab.title) ? activeTab.title : "";
    const activeTitle = rawTitle.length > 50 ? `${rawTitle.slice(0, 47)}...` : rawTitle;

    targets.push({
      mode: "existing",
      windowId: win.id,
      tabCount,
      activeTitle,
      label: `W${win.id}${win.focused ? " (focused)" : ""}`
    });
  }

  return createResponse(true, "OK: window targets loaded", {
    currentWindowId,
    sourceTabId: sourceTab.id,
    targets
  });
}

/**
 * タブを移動・分離する。
 * @param {{mode:string,targetWindowId?:number,tabId?:number}} payload
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
async function moveTabByPayload(payload) {
  const mode      = payload && payload.mode;
  const activeTab = await getCurrentActiveTab();
  const tabId     = Number.isInteger(payload && payload.tabId) ? payload.tabId : activeTab.id;

  if (!Number.isInteger(tabId)) {
    return createResponse(false, "CMD-003: invalid tab id");
  }

  if (mode === "new-window") {
    const created = await chrome.windows.create({ tabId });
    return createResponse(true, "OK: moved tab to new window", {
      windowId: created && created.id ? created.id : null, tabId
    });
  }

  if (mode === "existing") {
    const targetWindowId = payload && payload.targetWindowId;
    if (!Number.isInteger(targetWindowId)) {
      return createResponse(false, "CMD-003: invalid target window id");
    }
    await chrome.tabs.move(tabId, { windowId: targetWindowId, index: -1 });
    await chrome.windows.update(targetWindowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    return createResponse(true, "OK: moved tab to target window", { targetWindowId, tabId });
  }

  return createResponse(false, "CMD-003: invalid move mode");
}

/**
 * 全ウィンドウの全タブ一覧を返す（windowId 昇順、Quick Mover 自身は除外）。
 * @param {{tabId?:number}} payload
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
async function listAllTabs(payload = {}) {
  let sourceTab = null;
  const sourceTabId = payload && payload.tabId;

  if (Number.isInteger(sourceTabId)) {
    try { sourceTab = await chrome.tabs.get(sourceTabId); } catch (_) {}
  }
  if (!sourceTab || typeof sourceTab.windowId !== "number") {
    sourceTab = await getCurrentActiveTab();
  }

  const currentWindowId = sourceTab.windowId;
  const windows = await chrome.windows.getAll({ populate: true });
  const result  = [];

  for (const win of windows) {
    if (!win || isQuickMoverPopupWindow(win)) continue;

    const tabs = Array.isArray(win.tabs)
      ? win.tabs
          .filter((t) => t && typeof t.id === "number")
          .map((t) => ({
            tabId:      t.id,
            title:      t.title || "(no title)",
            favIconUrl: typeof t.favIconUrl === "string" ? t.favIconUrl : "",
            active:     t.active === true,
            index:      t.index
          }))
      : [];

    result.push({
      windowId:  win.id,
      isCurrent: win.id === currentWindowId,
      tabs
    });
  }

  // windowId 昇順でソート
  result.sort((a, b) => a.windowId - b.windowId);

  return createResponse(true, "OK: all tabs loaded", {
    currentWindowId,
    sourceTabId: sourceTab.id,
    windows: result
  });
}

/**
 * 指定タブへジャンプする（ウィンドウフォーカス + タブアクティブ化）。
 * @param {{tabId:number,windowId:number}} payload
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
async function jumpToTab(payload) {
  const tabId    = payload && payload.tabId;
  const windowId = payload && payload.windowId;

  if (!Number.isInteger(tabId)) {
    return createResponse(false, "CMD-007: invalid tabId");
  }
  if (!Number.isInteger(windowId)) {
    return createResponse(false, "CMD-007: invalid windowId");
  }

  try {
    await chrome.windows.update(windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    return createResponse(true, "OK: jumped to tab", { tabId, windowId });
  } catch (error) {
    return createResponse(false, `CMD-008: ${error.message || "jump failed"}`);
  }
}

/**
 * タブへメッセージを送信する。
 * @param {number} tabId
 * @param {object} message
 * @returns {Promise<any>}
 */
function sendMessageToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) { reject(new Error(err.message)); return; }
      resolve(response);
    });
  });
}

/**
 * Content Script のオーバーレイ起動を試みる。
 * @param {number} tabId
 * @returns {Promise<boolean>}
 */
async function tryOpenQuickMoverOverlay(tabId) {
  try {
    const response = await sendMessageToTab(tabId, { type: MESSAGE_TYPES.OPEN_QUICK_MOVE_OVERLAY });
    return Boolean(response && response.ok);
  } catch (_) {
    return false;
  }
}

/**
 * フォールバックポップアップを開く。
 * @param {number} tabId
 */
async function openQuickMoverPopup(tabId) {
  const params = new URLSearchParams();
  if (Number.isInteger(tabId)) params.set("tabId", String(tabId));
  const base = chrome.runtime.getURL(QUICK_MOVE_POPUP_URL);
  const url  = params.toString() ? `${base}?${params}` : base;

  // 現在ウィンドウのサイズを取得し、それを超えないようにポップアップサイズを決定する
  const DEFAULT_WIDTH  = 760;
  const DEFAULT_HEIGHT = 880;
  let popupWidth  = DEFAULT_WIDTH;
  let popupHeight = DEFAULT_HEIGHT;
  try {
    const currentWin = await chrome.windows.getLastFocused({ populate: false });
    if (currentWin && typeof currentWin.width === "number" && currentWin.width > 0) {
      popupWidth  = Math.min(DEFAULT_WIDTH,  currentWin.width);
      popupHeight = Math.min(DEFAULT_HEIGHT, currentWin.height);
    }
  } catch (_) {
    // 取得失敗時はデフォルト値を使用
  }

  await chrome.windows.create({ type: "popup", url, width: popupWidth, height: popupHeight, focused: true });
}

/**
 * Alt+M ショートカットの処理。
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
async function openQuickMoverByShortcut() {
  const currentTab = await getCurrentActiveTab();
  if (!currentTab || typeof currentTab.id !== "number") {
    return createResponse(false, "CMD-005: active tab was not found");
  }

  // 既にポップアップが開いていたらスキップ
  const popupBase = chrome.runtime.getURL(QUICK_MOVE_POPUP_URL);
  if (typeof currentTab.url === "string" && currentTab.url.startsWith(popupBase)) {
    return createResponse(true, "OK: quick mover already opened", { mode: "popup", tabId: currentTab.id });
  }

  // 注入不可ページは直接ポップアップ
  if (isNonInjectableUrl(currentTab.url)) {
    await openQuickMoverPopup(currentTab.id);
    return createResponse(true, "OK: quick mover popup opened (non-injectable)", { mode: "popup", tabId: currentTab.id });
  }

  const overlayOpened = await tryOpenQuickMoverOverlay(currentTab.id);
  if (overlayOpened) {
    return createResponse(true, "OK: quick mover overlay opened", { mode: "overlay", tabId: currentTab.id });
  }

  await openQuickMoverPopup(currentTab.id);
  return createResponse(true, "OK: quick mover popup opened", { mode: "popup", tabId: currentTab.id });
}

/**
 * メッセージルーター。
 * @param {{type:string,payload?:object}} message
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
/**
 * Section A（ウィンドウ候補）と Section B（全タブ）を一括取得する。
 * chrome.windows.getAll を 1 回だけ呼ぶことで往復コストを半減する。
 * @param {{tabId?:number}} payload
 * @returns {Promise<{ok:boolean,message:string,data:object}>}
 */
async function listAllData(payload = {}) {
  let sourceTab = null;
  const sourceTabId = payload && payload.tabId;
  if (Number.isInteger(sourceTabId)) {
    try { sourceTab = await chrome.tabs.get(sourceTabId); } catch (_) {}
  }
  if (!sourceTab || typeof sourceTab.windowId !== "number") {
    sourceTab = await getCurrentActiveTab();
  }

  const currentWindowId = sourceTab.windowId;
  const windows = await chrome.windows.getAll({ populate: true });

  const targets    = [];
  const allWindows = [];

  for (const win of windows) {
    if (!win) continue;
    const isPopup = isQuickMoverPopupWindow(win);

    // Section B: QuickMover 自身を除いた全ウィンドウ
    if (!isPopup) {
      const tabs = Array.isArray(win.tabs)
        ? win.tabs
            .filter((t) => t && typeof t.id === "number")
            .map((t) => ({
              tabId:      t.id,
              title:      t.title || "(no title)",
              favIconUrl: typeof t.favIconUrl === "string" ? t.favIconUrl : "",
              active:     t.active === true,
              index:      t.index
            }))
        : [];
      allWindows.push({ windowId: win.id, isCurrent: win.id === currentWindowId, tabs });
    }

    // Section A: 現在ウィンドウと QuickMover 自身を除いた候補
    if (!isPopup && win.id !== currentWindowId) {
      const tabCount  = Array.isArray(win.tabs) ? win.tabs.length : 0;
      const activeTab = Array.isArray(win.tabs) ? win.tabs.find((t) => t && t.active) : null;
      const rawTitle  = (activeTab && activeTab.title) ? activeTab.title : "";
      const activeTitle = rawTitle.length > 50 ? `${rawTitle.slice(0, 47)}...` : rawTitle;
      targets.push({
        mode: "existing",
        windowId: win.id,
        tabCount,
        activeTitle,
        label: `W${win.id}${win.focused ? " (focused)" : ""}`
      });
    }
  }

  allWindows.sort((a, b) => a.windowId - b.windowId);

  return createResponse(true, "OK: all data loaded", {
    currentWindowId,
    sourceTabId: sourceTab.id,
    targets,
    windows: allWindows
  });
}

async function handleMessage(message) {
  const type = message && message.type;

  if (type === MESSAGE_TYPES.LIST_ALL_DATA) {
    return listAllData(message.payload || {});
  }
  if (type === MESSAGE_TYPES.LIST_TARGET_WINDOWS) {
    return listTargetWindows(message.payload || {});
  }
  if (type === MESSAGE_TYPES.MOVE_TAB) {
    return moveTabByPayload(message.payload || {});
  }
  if (type === MESSAGE_TYPES.LIST_ALL_TABS) {
    return listAllTabs(message.payload || {});
  }
  if (type === MESSAGE_TYPES.JUMP_TO_TAB) {
    return jumpToTab(message.payload || {});
  }

  return createResponse(false, `CMD-001: unknown message type ${type || "(empty)"}`);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((response) => sendResponse(response))
    .catch((error) => {
      sendResponse(createResponse(false, `CMD-004: ${error.message || "unexpected error"}`));
    });
  return true;
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== QUICK_MOVE_COMMAND) return;
  openQuickMoverByShortcut().catch((err) => {
    console.error("[QuickTabMover] command failed", err);
  });
});
