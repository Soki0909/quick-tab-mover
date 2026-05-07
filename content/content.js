(function initQuickTabMoverContent() {
  "use strict";

  // ─── 定数 ─────────────────────────────────────────
  const MESSAGE_TYPES = {
    MOVE_TAB:               "MOVE_TAB",
    OPEN_QUICK_MOVE_OVERLAY:"OPEN_QUICK_MOVE_OVERLAY",
    LIST_ALL_DATA:          "LIST_ALL_DATA",  // Section A + B を一括取得
    JUMP_TO_TAB:            "JUMP_TO_TAB"
  };

  const OVERLAY_ID    = "mfw-quick-move-overlay";
  /** a-z → index 0-25、A-Z → index 26-51 の 52 キー */
  const TAB_JUMP_KEYS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

  // Section A 行スタイル定数（再構築を避けるため定数化）
  const STYLE_ROW_BASE     = "padding:8px 10px;border:1px solid #2f3f55;border-radius:6px;margin-bottom:6px;";
  const STYLE_TITLE_BASE   = "font-size:11px;margin-top:3px;padding-left:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";

  // ─── 状態 ─────────────────────────────────────────
  const overlayState = {
    isOpen:        false,
    root:          null,
    // Section A DOM
    list:          null,
    rowEls:        [],    // 行要素キャッシュ（差分更新用）
    // Section B DOM
    tabList:       null,
    searchInput:   null,
    status:        null,
    // Section A データ
    targets:       [],
    selectedIndex: 0,
    // Section B データ
    allTabWindows: [],
    keyMap:        {},
    searchQuery:   "",
    busy:          false
  };

  // ─── ユーティリティ ───────────────────────────────
  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        const err = chrome.runtime.lastError;
        if (err) { reject(new Error(err.message)); return; }
        resolve(response);
      });
    });
  }

  function setOverlayStatus(text, isError = false) {
    if (!overlayState.status) return;
    overlayState.status.textContent = text;
    overlayState.status.style.color = isError ? "#ff7b72" : "#9fb3c8";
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

  /**
   * 関数をデバウンスする（高速連続呼び出し時の無駄な処理を削減）。
   * @param {Function} fn
   * @param {number} ms
   * @returns {Function}
   */
  function debounce(fn, ms) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  // ─── Section A: ウィンドウ候補の描画 ───────────────
  /**
   * 全行を DocumentFragment でバッチ構築し一括 DOM 挿入する。
   * データ更新時のみ呼ぶ。選択変更は updateTargetSelection() を使う。
   */
  function buildTargetRows() {
    if (!overlayState.list) return;
    const frag = document.createDocumentFragment();
    overlayState.rowEls = [];

    for (let i = 0; i < overlayState.targets.length; i += 1) {
      const target     = overlayState.targets[i];
      const isSelected = i === overlayState.selectedIndex;
      const tabLabel   = typeof target.tabCount === "number" ? ` | tabs: ${target.tabCount}` : "";

      const row = document.createElement("div");
      row.style.cssText  = STYLE_ROW_BASE;
      row.style.background = isSelected ? "#1f2d40" : "#101822";
      row.style.color      = isSelected ? "#dff0ff" : "#b5c7dc";

      const mainLine = document.createElement("div");
      mainLine.textContent = `${isSelected ? ">" : " "} ${i + 1}. ${target.label}${tabLabel}`;
      row.appendChild(mainLine);

      if (target.activeTitle) {
        const titleLine = document.createElement("div");
        titleLine.textContent = `  📄 ${target.activeTitle}`;
        titleLine.style.cssText = STYLE_TITLE_BASE;
        titleLine.style.color   = isSelected ? "#8fcbe8" : "#5a7a94";
        row.appendChild(titleLine);
      }

      frag.appendChild(row);
      overlayState.rowEls.push(row);
    }

    overlayState.list.textContent = "";
    overlayState.list.appendChild(frag);
  }

  /**
   * 選択変更時に前後の 2 行だけスタイルを差分更新する（全行再構築なし）。
   * @param {number} prevIndex
   * @param {number} nextIndex
   */
  function updateTargetSelection(prevIndex, nextIndex) {
    const applyStyle = (index, isSelected) => {
      const row    = overlayState.rowEls[index];
      const target = overlayState.targets[index];
      if (!row || !target) return;
      const tabLabel = typeof target.tabCount === "number" ? ` | tabs: ${target.tabCount}` : "";
      row.style.background = isSelected ? "#1f2d40" : "#101822";
      row.style.color      = isSelected ? "#dff0ff" : "#b5c7dc";
      if (row.firstChild) {
        row.firstChild.textContent = `${isSelected ? ">" : " "} ${index + 1}. ${target.label}${tabLabel}`;
      }
      if (row.children[1]) {
        row.children[1].style.color = isSelected ? "#8fcbe8" : "#5a7a94";
      }
    };
    applyStyle(prevIndex, false);
    applyStyle(nextIndex, true);
  }

  // ─── Section B: タブ一覧の描画 ─────────────────────
  /**
   * allTabWindows と searchQuery を元に Section B を再描画し、keyMap を更新する。
   * DocumentFragment でバッチ挿入してリフロー回数を削減する。
   */
  function renderTabList() {
    if (!overlayState.tabList) return;
    const frag = document.createDocumentFragment();
    overlayState.keyMap = {};

    const query  = overlayState.searchQuery.toLowerCase();
    let keyIndex = 0;
    let anyShown = false;

    for (const winGroup of overlayState.allTabWindows) {
      const filteredTabs = winGroup.tabs.filter((t) =>
        query === "" || t.title.toLowerCase().includes(query)
      );
      if (filteredTabs.length === 0) continue;

      anyShown = true;

      // ウィンドウ見出し
      const winHeader = document.createElement("div");
      winHeader.style.cssText = "font-size:11px;font-weight:700;padding:4px 6px;margin-bottom:4px;letter-spacing:0.04em;";
      winHeader.style.color   = winGroup.isCurrent ? "#5bbcf7" : "#5a7a94";
      winHeader.textContent   = `▶ Window ${winGroup.windowId}${winGroup.isCurrent ? " (current)" : ""}`;
      frag.appendChild(winHeader);

      for (const tab of filteredTabs) {
        if (keyIndex >= TAB_JUMP_KEYS.length) break;

        const key = TAB_JUMP_KEYS[keyIndex];
        overlayState.keyMap[key] = { tabId: tab.tabId, windowId: winGroup.windowId };
        keyIndex += 1;

        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;margin-bottom:3px;background:rgba(13,26,20,0.8);";

        // ファビコン
        if (tab.favIconUrl) {
          const favicon = document.createElement("img");
          favicon.src   = tab.favIconUrl;
          favicon.alt   = "";
          favicon.setAttribute("aria-hidden", "true");
          favicon.style.cssText = "width:14px;height:14px;flex-shrink:0;border-radius:2px;object-fit:contain;";
          favicon.addEventListener("error", () => { favicon.style.display = "none"; });
          row.appendChild(favicon);
        }

        // キーバッジ
        const keyBadge = document.createElement("span");
        keyBadge.style.cssText = "font-family:Consolas,'Courier New',monospace;font-size:11px;font-weight:700;padding:1px 6px;border-radius:4px;background:#1e3a5f;color:#7ec8f0;flex-shrink:0;min-width:22px;text-align:center;";
        keyBadge.textContent   = key;
        row.appendChild(keyBadge);

        // タブタイトル
        const titleNode = document.createElement("span");
        titleNode.style.cssText = "font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 0;";
        titleNode.style.color   = tab.active ? "#ffe066" : "#b5c7dc";
        if (tab.active) titleNode.style.fontWeight = "600";
        titleNode.textContent   = (tab.active ? "★ " : "") + truncate(tab.title);
        row.appendChild(titleNode);

        frag.appendChild(row);
      }

      // ウィンドウ区切り
      const sep = document.createElement("div");
      sep.style.cssText = "height:1px;background:#1a4030;margin:6px 0;";
      sep.setAttribute("aria-hidden", "true");
      frag.appendChild(sep);
    }

    if (!anyShown) {
      const empty = document.createElement("p");
      empty.style.cssText = "color:#5a7a94;font-size:12px;padding:8px 6px;margin:0;";
      empty.textContent   = "（一致するタブがありません）";
      frag.appendChild(empty);
    }

    overlayState.tabList.textContent = "";
    overlayState.tabList.appendChild(frag);
  }

  // ─── DOM 生成 ─────────────────────────────────────
  /**
   * オーバーレイ DOM を生成する（初回のみ）。
   */
  function ensureOverlayDom() {
    if (overlayState.root) return;

    /* 背景 */
    const root = document.createElement("div");
    root.id = OVERLAY_ID;
    root.style.cssText = [
      "position:fixed",
      "inset:0",
      "z-index:2147483647",
      "background:rgba(0,0,0,0.55)",
      "display:grid",
      "place-items:center",
      "font-family:Consolas,'Courier New',monospace"
    ].join(";");

    /* パネル */
    const panel = document.createElement("section");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Quick Tab Mover");
    panel.style.cssText = [
      "width:min(720px,calc(100vw - 32px))",
      "max-height:96vh",
      "display:flex",
      "flex-direction:column",
      "gap:10px",
      "background:#0f1620",
      "border:1px solid #304257",
      "border-radius:12px",
      "padding:14px",
      "box-shadow:0 20px 48px rgba(0,0,0,.55)",
      "overflow:hidden"
    ].join(";");

    /* タイトル */
    const title = document.createElement("h2");
    title.textContent = "Quick Tab Mover";
    title.style.cssText = "margin:0 0 2px;font-size:15px;color:#dce9f6;flex-shrink:0;";
    panel.appendChild(title);

    /* ──── Section A ──── */
    const secA = document.createElement("div");
    secA.style.cssText = "border:1px solid #1e3f60;border-radius:8px;overflow:hidden;flex-shrink:0;";

    const secAHeader = document.createElement("div");
    secAHeader.style.cssText = "padding:6px 10px;background:#0a1220;border-bottom:1px solid #1e3f60;";
    const secATitle = document.createElement("div");
    secATitle.style.cssText = "font-size:10px;font-weight:700;color:#56c2ff;letter-spacing:0.08em;margin-bottom:2px;";
    secATitle.textContent = "MOVE TAB TO WINDOW";
    const secAHelp = document.createElement("div");
    secAHelp.style.cssText = "font-size:11px;color:#91a8bf;";
    secAHelp.textContent = "↑↓ / 1..9 で選択、Enter で移動";
    secAHeader.appendChild(secATitle);
    secAHeader.appendChild(secAHelp);

    const list = document.createElement("div");
    list.style.cssText = "padding:8px 10px;max-height:240px;overflow-y:auto;";

    secA.appendChild(secAHeader);
    secA.appendChild(list);
    panel.appendChild(secA);

    /* ──── Section B ──── */
    const secB = document.createElement("div");
    secB.style.cssText = "border:1px solid #1a4030;border-radius:8px;overflow:hidden;display:flex;flex-direction:column;flex:1 1 auto;min-height:0;";

    const secBHeader = document.createElement("div");
    secBHeader.style.cssText = "padding:6px 10px;background:#08130e;border-bottom:1px solid #1a4030;flex-shrink:0;";
    const secBTitle = document.createElement("div");
    secBTitle.style.cssText = "font-size:10px;font-weight:700;color:#6be09e;letter-spacing:0.08em;margin-bottom:2px;";
    secBTitle.textContent = "JUMP TO TAB";
    const secBHelp = document.createElement("div");
    secBHelp.style.cssText = "font-size:11px;color:#91a8bf;";
    secBHelp.textContent = "a..z / A..Z (Shift) でジャンプ";
    secBHeader.appendChild(secBTitle);
    secBHeader.appendChild(secBHelp);

    /* 検索ボックス */
    const searchWrap = document.createElement("div");
    searchWrap.style.cssText = "padding:6px 10px 2px;flex-shrink:0;";
    const searchInput = document.createElement("input");
    searchInput.type          = "text";
    searchInput.placeholder   = "タブを絞り込む...";
    searchInput.setAttribute("aria-label", "タブ検索");
    searchInput.autocomplete  = "off";
    searchInput.spellcheck    = false;
    searchInput.style.cssText = [
      "width:100%",
      "background:#0d1a14",
      "border:1px solid #1a4030",
      "border-radius:5px",
      "color:#d9e7f5",
      "font-size:12px",
      "padding:4px 8px",
      "outline:none",
      "font-family:inherit"
    ].join(";");
    searchWrap.appendChild(searchInput);

    const tabList = document.createElement("div");
    tabList.style.cssText = "padding:8px 10px;overflow-y:auto;flex:1 1 auto;min-height:0;";

    secB.appendChild(secBHeader);
    secB.appendChild(searchWrap);
    secB.appendChild(tabList);
    panel.appendChild(secB);

    /* ステータス */
    const status = document.createElement("p");
    status.style.cssText = "margin:0;font-size:11px;color:#9fb3c8;flex-shrink:0;border-top:1px solid #2f3f55;padding-top:6px;";

    panel.appendChild(status);
    root.appendChild(panel);

    /* 状態に格納 */
    overlayState.root        = root;
    overlayState.list        = list;
    overlayState.tabList     = tabList;
    overlayState.searchInput = searchInput;
    overlayState.status      = status;

    /* 検索ボックスのイベント（デバウンス 80ms で連続入力を間引く） */
    searchInput.addEventListener("input", debounce(() => {
      overlayState.searchQuery = searchInput.value;
      renderTabList();
    }, 80));

    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeOverlay(); }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const firstKey = Object.keys(overlayState.keyMap)[0];
        if (firstKey) jumpToTabByKey(firstKey);
      }
    });

    /* 背景クリックで閉じる */
    root.addEventListener("click", (event) => {
      if (event.target === root) closeOverlay();
    });
  }

  // ─── オーバーレイ開閉 ────────────────────────────
  function closeOverlay() {
    if (overlayState.root && overlayState.root.parentNode) {
      overlayState.root.remove();
    }
    overlayState.isOpen        = false;
    overlayState.targets       = [];
    overlayState.rowEls        = [];
    overlayState.selectedIndex = 0;
    overlayState.allTabWindows = [];
    overlayState.keyMap        = {};
    overlayState.searchQuery   = "";
    overlayState.busy          = false;
    setOverlayStatus("");
  }

  function openOverlay() {
    if (overlayState.isOpen) return;
    ensureOverlayDom();
    if (overlayState.root && !overlayState.root.parentNode) {
      document.documentElement.appendChild(overlayState.root);
    }
    // 検索をリセット
    if (overlayState.searchInput) {
      overlayState.searchInput.value = "";
      overlayState.searchQuery       = "";
    }
    overlayState.isOpen = true;
    // Section A + B を 1 往復で一括ロード
    loadAllData().catch(() => {});
  }

  // ─── データ取得（1 往復で Section A + B を同時取得）────
  async function loadAllData() {
    setOverlayStatus("loading...");
    overlayState.busy = true;

    try {
      const response = await sendMessage({ type: MESSAGE_TYPES.LIST_ALL_DATA });

      if (!response || !response.ok) {
        overlayState.targets       = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
        overlayState.selectedIndex = 0;
        buildTargetRows();
        setOverlayStatus(response ? response.message : "ERR: failed to load data", true);
        return;
      }

      const data = response.data || {};

      // Section A
      const targetList = Array.isArray(data.targets) ? data.targets : [];
      overlayState.targets       = targetList.concat([{ mode: "new-window", label: "Create new window", tabCount: 1 }]);
      overlayState.selectedIndex = 0;
      buildTargetRows();

      // Section B
      overlayState.allTabWindows = Array.isArray(data.windows) ? data.windows : [];
      renderTabList();

      setOverlayStatus("ready");
    } catch (error) {
      overlayState.targets       = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
      overlayState.selectedIndex = 0;
      buildTargetRows();
      setOverlayStatus(`ERR: ${error.message}`, true);
    } finally {
      overlayState.busy = false;
    }
  }

  // ─── Section A 操作 ─────────────────────────────
  function moveSelection(delta) {
    const total = overlayState.targets.length;
    if (total === 0) return;
    const prev = overlayState.selectedIndex;
    overlayState.selectedIndex = (prev + delta + total) % total;
    updateTargetSelection(prev, overlayState.selectedIndex);
  }

  function pickByNumberKey(key) {
    const index = Number.parseInt(key, 10) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= overlayState.targets.length) return;
    const prev = overlayState.selectedIndex;
    overlayState.selectedIndex = index;
    if (prev !== index) updateTargetSelection(prev, index);
  }

  async function executeSelectedTarget() {
    if (overlayState.busy) return;
    const target = overlayState.targets[overlayState.selectedIndex];
    if (!target) return;

    overlayState.busy = true;
    setOverlayStatus("executing...");

    try {
      const payload = target.mode === "existing"
        ? { mode: "existing", targetWindowId: target.windowId }
        : { mode: "new-window" };

      const response = await sendMessage({ type: MESSAGE_TYPES.MOVE_TAB, payload });
      if (!response || !response.ok) {
        setOverlayStatus(response ? response.message : "ERR: move failed", true);
        return;
      }
      closeOverlay();
    } catch (error) {
      setOverlayStatus(`ERR: ${error.message}`, true);
    } finally {
      overlayState.busy = false;
    }
  }

  // ─── Section B 操作 ─────────────────────────────
  async function jumpToTabByKey(key) {
    if (overlayState.busy) return;
    const target = overlayState.keyMap[key];
    if (!target) return;

    overlayState.busy = true;
    setOverlayStatus("jumping to tab...");

    try {
      const response = await sendMessage({
        type: MESSAGE_TYPES.JUMP_TO_TAB,
        payload: { tabId: target.tabId, windowId: target.windowId }
      });
      if (!response || !response.ok) {
        setOverlayStatus(response ? response.message : "ERR: jump failed", true);
        return;
      }
      closeOverlay();
    } catch (error) {
      setOverlayStatus(`ERR: ${error.message}`, true);
    } finally {
      overlayState.busy = false;
    }
  }

  // ─── キーボードハンドラ ────────────────────────────
  /**
   * オーバーレイ表示中のキー入力を処理する。
   * @param {KeyboardEvent} event
   */
  function handleOverlayKeydown(event) {
    // 検索ボックスにフォーカス中は Section A / B の文字キーを横取りしない
    if (overlayState.searchInput && document.activeElement === overlayState.searchInput) return;

    const key = event.key;

    if (key === "Escape")    { event.preventDefault(); event.stopPropagation(); closeOverlay(); return; }
    if (key === "ArrowUp")   { event.preventDefault(); event.stopPropagation(); moveSelection(-1); return; }
    if (key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); moveSelection(1); return; }
    if (key === "Enter")     { event.preventDefault(); event.stopPropagation(); executeSelectedTarget(); return; }

    // Section A: 数字キーでウィンドウ候補選択
    if (/^[1-9]$/.test(key)) {
      event.preventDefault();
      event.stopPropagation();
      pickByNumberKey(key);
      return;
    }

    // Section B: a-z / A-Z でタブジャンプ
    if (/^[a-zA-Z]$/.test(key)) {
      event.preventDefault();
      event.stopPropagation();
      jumpToTabByKey(key);
    }
  }

  // ─── イベント登録 ────────────────────────────────
  // キャプチャフェーズでオーバーレイ中のキーを処理する
  window.addEventListener("keydown", (event) => {
    if (overlayState.isOpen) handleOverlayKeydown(event);
  }, true);

  // Service Worker からのオーバーレイ起動要求を受信する
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== MESSAGE_TYPES.OPEN_QUICK_MOVE_OVERLAY) return false;
    openOverlay();
    sendResponse({ ok: true });
    return true;
  });
})();
