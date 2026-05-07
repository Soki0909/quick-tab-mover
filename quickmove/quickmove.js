(function initQuickMovePopup() {
  "use strict";

  // ─── 定数 ─────────────────────────────────────────
  const MESSAGE_TYPES = {
    LIST_TARGET_WINDOWS: "LIST_TARGET_WINDOWS",
    MOVE_TAB:            "MOVE_TAB",
    LIST_ALL_TABS:       "LIST_ALL_TABS",
    JUMP_TO_TAB:         "JUMP_TO_TAB"
  };

  /** a-z → index 0-25、A-Z → index 26-51 の 52 キー */
  const TAB_JUMP_KEYS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

  // ─── DOM 参照 ─────────────────────────────────────
  const listNode   = document.getElementById("target-list");
  const tabListNode = document.getElementById("tab-list");
  const statusNode = document.getElementById("status");
  const searchNode = document.getElementById("tab-search");

  // ─── 状態 ─────────────────────────────────────────
  const state = {
    tabId:          null,    // 操作元タブ ID
    // Section A
    targets:        [],      // ウィンドウ候補
    selectedIndex:  0,
    // Section B
    allTabWindows:  [],      // { windowId, isCurrent, tabs[] }
    keyMap:         {},      // key -> { tabId, windowId }
    searchQuery:    "",      // Phase 2: 検索文字列
    busy:           false
  };

  // ─── ユーティリティ ───────────────────────────────
  function readTabIdFromQuery() {
    const params = new URLSearchParams(window.location.search);
    const value  = Number.parseInt(params.get("tabId") || "", 10);
    return Number.isInteger(value) ? value : null;
  }

  function setStatus(text, isError = false) {
    statusNode.textContent = text;
    statusNode.classList.toggle("error", isError);
  }

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        const err = chrome.runtime.lastError;
        if (err) { reject(new Error(err.message)); return; }
        resolve(response);
      });
    });
  }

  /**
   * タイトルを最大 60 文字に切り詰める。
   * @param {string} title
   * @returns {string}
   */
  function truncate(title) {
    if (typeof title !== "string") return "(no title)";
    return title.length > 60 ? `${title.slice(0, 57)}...` : title;
  }

  // ─── Section A: ウィンドウ候補の描画 ───────────────
  function renderTargets() {
    listNode.textContent = "";
    for (let i = 0; i < state.targets.length; i += 1) {
      const target = state.targets[i];
      const row    = document.createElement("div");
      row.className = `target-item${i === state.selectedIndex ? " active" : ""}`;
      row.setAttribute("role", "listitem");

      const indexNode = document.createElement("span");
      indexNode.className   = "target-index";
      indexNode.textContent = `${i + 1}.`;

      const labelNode = document.createElement("span");
      labelNode.textContent = target.label;

      const metaNode = document.createElement("span");
      metaNode.className   = "target-meta";
      metaNode.textContent = `tabs: ${target.tabCount || 0}`;

      row.appendChild(indexNode);
      row.appendChild(labelNode);
      row.appendChild(metaNode);

      if (target.activeTitle) {
        const titleNode = document.createElement("div");
        titleNode.className   = "target-title";
        titleNode.textContent = `📄 ${target.activeTitle}`;
        row.appendChild(titleNode);
      }

      listNode.appendChild(row);
    }
  }

  function pickByNumber(key) {
    const index = Number.parseInt(key, 10) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= state.targets.length) return;
    state.selectedIndex = index;
    renderTargets();
  }

  function moveSelection(delta) {
    if (state.targets.length === 0) return;
    const total = state.targets.length;
    state.selectedIndex = (state.selectedIndex + delta + total) % total;
    renderTargets();
  }

  async function executeSelection() {
    if (state.busy) return;
    const target = state.targets[state.selectedIndex];
    if (!target) return;

    state.busy = true;
    setStatus("executing...");

    try {
      const payload = target.mode === "existing"
        ? { mode: "existing", targetWindowId: target.windowId, tabId: state.tabId }
        : { mode: "new-window", tabId: state.tabId };

      const response = await sendMessage({ type: MESSAGE_TYPES.MOVE_TAB, payload });
      if (!response || !response.ok) {
        setStatus(response ? response.message : "ERR: move failed", true);
        return;
      }
      setStatus(response.message || "OK: completed");
      window.close();
    } catch (error) {
      setStatus(`ERR: ${error.message}`, true);
    } finally {
      state.busy = false;
    }
  }

  async function loadTargets() {
    setStatus("loading...");
    state.busy = true;

    try {
      const response = await sendMessage({
        type: MESSAGE_TYPES.LIST_TARGET_WINDOWS,
        payload: { tabId: state.tabId }
      });

      if (!response || !response.ok) {
        setStatus(response ? response.message : "ERR: failed to load targets", true);
        state.targets = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
        state.selectedIndex = 0;
        renderTargets();
        return;
      }

      const targets = Array.isArray(response.data && response.data.targets) ? response.data.targets : [];
      state.targets       = targets.concat([{ mode: "new-window", label: "Create new window", tabCount: 1 }]);
      state.selectedIndex = 0;
      renderTargets();
    } catch (error) {
      state.targets       = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
      state.selectedIndex = 0;
      renderTargets();
      setStatus(`ERR: ${error.message}`, true);
    } finally {
      state.busy = false;
    }
  }

  // ─── Section B: タブ一覧の描画 ─────────────────────
  /**
   * allTabWindows と searchQuery を元に Section B を再描画し、keyMap を更新する。
   */
  function renderTabList() {
    tabListNode.textContent = "";
    state.keyMap = {};

    const query   = state.searchQuery.toLowerCase();
    let keyIndex  = 0;
    let anyShown  = false;

    for (const winGroup of state.allTabWindows) {
      // 検索にマッチするタブだけ抽出
      const filteredTabs = winGroup.tabs.filter((t) =>
        query === "" || t.title.toLowerCase().includes(query)
      );
      if (filteredTabs.length === 0) continue;

      anyShown = true;

      // ウィンドウ見出し
      const winHeader = document.createElement("div");
      winHeader.className = `tab-win-header${winGroup.isCurrent ? " is-current" : ""}`;
      winHeader.textContent = `▶ Window ${winGroup.windowId}${winGroup.isCurrent ? " (current)" : ""}`;
      tabListNode.appendChild(winHeader);

      for (const tab of filteredTabs) {
        // 52 件上限（キーが尽きたら表示しない）
        if (keyIndex >= TAB_JUMP_KEYS.length) break;

        const key = TAB_JUMP_KEYS[keyIndex];
        state.keyMap[key] = { tabId: tab.tabId, windowId: winGroup.windowId };
        keyIndex += 1;

        const row = document.createElement("div");
        row.className = "tab-row";
        row.setAttribute("role", "listitem");

        // Phase 2: ファビコン
        if (tab.favIconUrl) {
          const favicon = document.createElement("img");
          favicon.className = "tab-favicon";
          favicon.src       = tab.favIconUrl;
          favicon.alt       = "";
          favicon.setAttribute("aria-hidden", "true");
          // 読み込みエラー時は非表示
          favicon.addEventListener("error", () => { favicon.style.display = "none"; });
          row.appendChild(favicon);
        }

        // キーバッジ
        const keyBadge = document.createElement("span");
        keyBadge.className   = "tab-key";
        keyBadge.textContent = key;
        row.appendChild(keyBadge);

        // タブタイトル
        const titleNode = document.createElement("span");
        titleNode.className   = `tab-title${tab.active ? " is-active-tab" : ""}`;
        titleNode.textContent = (tab.active ? "★ " : "") + truncate(tab.title);
        row.appendChild(titleNode);

        tabListNode.appendChild(row);
      }

      // ウィンドウ間区切り
      const sep = document.createElement("div");
      sep.className = "tab-win-sep";
      sep.setAttribute("aria-hidden", "true");
      tabListNode.appendChild(sep);
    }

    if (!anyShown) {
      const empty = document.createElement("p");
      empty.style.cssText = "color: #5a7a94; font-size: 12px; padding: 8px 6px; margin: 0;";
      empty.textContent   = "（一致するタブがありません）";
      tabListNode.appendChild(empty);
    }
  }

  async function loadAllTabs() {
    try {
      const response = await sendMessage({
        type: MESSAGE_TYPES.LIST_ALL_TABS,
        payload: { tabId: state.tabId }
      });
      if (!response || !response.ok) {
        setStatus(response ? response.message : "ERR: tab list failed", true);
        return;
      }
      state.allTabWindows = Array.isArray(response.data && response.data.windows)
        ? response.data.windows
        : [];
      renderTabList();
      setStatus("ready");
    } catch (error) {
      setStatus(`ERR: ${error.message}`, true);
    }
  }

  /**
   * キーに対応するタブへジャンプする。
   * @param {string} key
   */
  async function jumpToTabByKey(key) {
    if (state.busy) return;
    const target = state.keyMap[key];
    if (!target) return;

    state.busy = true;
    setStatus("jumping to tab...");

    try {
      const response = await sendMessage({
        type: MESSAGE_TYPES.JUMP_TO_TAB,
        payload: { tabId: target.tabId, windowId: target.windowId }
      });
      if (!response || !response.ok) {
        setStatus(response ? response.message : "ERR: jump failed", true);
        return;
      }
      window.close();
    } catch (error) {
      setStatus(`ERR: ${error.message}`, true);
    } finally {
      state.busy = false;
    }
  }

  // ─── Phase 2: インクリメンタルサーチ ──────────────
  searchNode.addEventListener("input", () => {
    state.searchQuery = searchNode.value;
    renderTabList();
  });

  // 検索ボックス内では a-z/A-Z をジャンプキーとして使わない
  searchNode.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); window.close(); }
    // Enter で先頭ヒットにジャンプ
    if (event.key === "Enter") {
      event.preventDefault();
      const firstKey = Object.keys(state.keyMap)[0];
      if (firstKey) jumpToTabByKey(firstKey);
    }
  });

  // ─── キーボードハンドラ ────────────────────────────
  document.addEventListener("keydown", (event) => {
    // 検索ボックスにフォーカス中は Section A / B の文字キーを横取りしない
    if (document.activeElement === searchNode) return;

    const key = event.key;

    if (key === "Escape") {
      event.preventDefault();
      window.close();
      return;
    }

    // Section A 操作
    if (key === "ArrowUp")   { event.preventDefault(); moveSelection(-1); return; }
    if (key === "ArrowDown") { event.preventDefault(); moveSelection(1);  return; }
    if (key === "Enter")     { event.preventDefault(); executeSelection(); return; }
    if (/^[1-9]$/.test(key)) { event.preventDefault(); pickByNumber(key); return; }

    // Section B 操作: a-z / A-Z でタブジャンプ
    if (/^[a-zA-Z]$/.test(key)) {
      event.preventDefault();
      jumpToTabByKey(key);
    }
  });

  // ─── 初期化 ───────────────────────────────────────
  state.tabId = readTabIdFromQuery();
  // Section A と Section B を並行ロード
  Promise.all([loadTargets(), loadAllTabs()]).catch(() => {});
})();
