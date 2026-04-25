(function initQuickTabMoverContent() {
  "use strict";

  const MESSAGE_TYPES = {
    LIST_TARGET_WINDOWS: "LIST_TARGET_WINDOWS",
    MOVE_TAB: "MOVE_TAB",
    OPEN_QUICK_MOVE_OVERLAY: "OPEN_QUICK_MOVE_OVERLAY"
  };

  const OVERLAY_ID = "mfw-quick-move-overlay";

  const overlayState = {
    isOpen: false,
    root: null,
    list: null,
    status: null,
    targets: [],
    selectedIndex: 0,
    busy: false
  };

  /**
   * ランタイムメッセージを Promise 化する。
   * @param {{type:string,payload?:object}} message
   * @returns {Promise<any>}
   */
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
   * オーバーレイのステータス表示を更新する。
   * @param {string} text
   * @param {boolean} isError
   */
  function setOverlayStatus(text, isError = false) {
    if (!overlayState.status) return;
    overlayState.status.textContent = text;
    overlayState.status.style.color = isError ? "#ff7b72" : "#9fb3c8";
  }

  /**
   * 候補行を再描画する。
   */
  function renderOverlayTargets() {
    if (!overlayState.list) return;
    overlayState.list.textContent = "";

    for (let i = 0; i < overlayState.targets.length; i += 1) {
      const target     = overlayState.targets[i];
      const isSelected = i === overlayState.selectedIndex;
      const row        = document.createElement("div");

      const mainLine = document.createElement("div");
      const tabLabel = typeof target.tabCount === "number" ? ` | tabs: ${target.tabCount}` : "";
      mainLine.textContent = `${isSelected ? ">" : " "} ${i + 1}. ${target.label}${tabLabel}`;
      row.appendChild(mainLine);

      if (target.activeTitle) {
        const titleLine = document.createElement("div");
        titleLine.textContent = `  📄 ${target.activeTitle}`;
        titleLine.style.cssText = "font-size:11px;margin-top:3px;padding-left:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
        titleLine.style.color = isSelected ? "#8fcbe8" : "#5a7a94";
        row.appendChild(titleLine);
      }

      row.style.cssText = "padding:8px 10px;border:1px solid #2f3f55;border-radius:6px;margin-bottom:6px;";
      row.style.background = isSelected ? "#1f2d40" : "#101822";
      row.style.color      = isSelected ? "#dff0ff" : "#b5c7dc";
      overlayState.list.appendChild(row);
    }
  }

  /**
   * オーバーレイ DOM を生成する（初回のみ）。
   */
  function ensureOverlayDom() {
    if (overlayState.root) return;

    const root = document.createElement("div");
    root.id = OVERLAY_ID;
    root.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.52);display:grid;place-items:center;";

    const panel = document.createElement("section");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Quick Tab Mover");
    panel.style.cssText = [
      "width:min(680px,calc(100vw - 32px))",
      "max-height:80vh",
      "overflow:auto",
      "background:#0f1620",
      "border:1px solid #304257",
      "border-radius:10px",
      "padding:14px",
      "box-shadow:0 16px 40px rgba(0,0,0,.45)",
      "font-family:Consolas,'Courier New',monospace"
    ].join(";");

    const title = document.createElement("h2");
    title.textContent = "Quick Tab Mover";
    title.style.cssText = "margin:0 0 8px;font-size:16px;color:#dce9f6;";

    const help = document.createElement("p");
    help.textContent = "↑↓ / 1..9 で選択、Enter で実行、Esc でキャンセル";
    help.style.cssText = "margin:0 0 10px;font-size:12px;color:#91a8bf;";

    const list = document.createElement("div");
    list.style.marginBottom = "10px";

    const status = document.createElement("p");
    status.style.cssText = "margin:0;font-size:12px;";

    panel.appendChild(title);
    panel.appendChild(help);
    panel.appendChild(list);
    panel.appendChild(status);
    root.appendChild(panel);

    overlayState.root   = root;
    overlayState.list   = list;
    overlayState.status = status;
  }

  /**
   * オーバーレイを閉じる。
   */
  function closeOverlay() {
    if (overlayState.root && overlayState.root.parentNode) {
      overlayState.root.parentNode.removeChild(overlayState.root);
    }
    overlayState.isOpen        = false;
    overlayState.targets       = [];
    overlayState.selectedIndex = 0;
    overlayState.busy          = false;
    setOverlayStatus("");
  }

  /**
   * 候補を取得して表示する。
   */
  async function loadOverlayTargets() {
    setOverlayStatus("loading window targets...");
    overlayState.busy = true;

    try {
      const response = await sendMessage({ type: MESSAGE_TYPES.LIST_TARGET_WINDOWS });
      if (!response || !response.ok) {
        overlayState.targets       = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
        overlayState.selectedIndex = 0;
        renderOverlayTargets();
        setOverlayStatus(response ? response.message : "ERR: failed to load targets", true);
        return;
      }

      const list = Array.isArray(response.data && response.data.targets) ? response.data.targets : [];
      overlayState.targets       = list.concat([{ mode: "new-window", label: "Create new window", tabCount: 1 }]);
      overlayState.selectedIndex = 0;
      renderOverlayTargets();
      setOverlayStatus("ready");
    } catch (error) {
      overlayState.targets       = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
      overlayState.selectedIndex = 0;
      renderOverlayTargets();
      setOverlayStatus(`ERR: ${error.message}`, true);
    } finally {
      overlayState.busy = false;
    }
  }

  /**
   * オーバーレイを開く。
   */
  function openOverlay() {
    if (overlayState.isOpen) return;
    ensureOverlayDom();
    if (overlayState.root && !overlayState.root.parentNode) {
      document.documentElement.appendChild(overlayState.root);
    }
    overlayState.isOpen = true;
    loadOverlayTargets();
  }

  /**
   * 選択位置を移動する。
   * @param {number} delta
   */
  function moveSelection(delta) {
    const total = overlayState.targets.length;
    if (total === 0) return;
    overlayState.selectedIndex = (overlayState.selectedIndex + delta + total) % total;
    renderOverlayTargets();
  }

  /**
   * 数字キーで候補を選択する。
   * @param {string} key
   */
  function pickByNumberKey(key) {
    const index = Number.parseInt(key, 10) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= overlayState.targets.length) return;
    overlayState.selectedIndex = index;
    renderOverlayTargets();
  }

  /**
   * 選択した候補を実行する。
   */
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

  /**
   * オーバーレイ表示中のキー入力を処理する。
   * @param {KeyboardEvent} event
   */
  function handleOverlayKeydown(event) {
    const key = event.key;
    if (key === "Escape")    { event.preventDefault(); event.stopPropagation(); closeOverlay(); return; }
    if (key === "ArrowUp")   { event.preventDefault(); event.stopPropagation(); moveSelection(-1); return; }
    if (key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); moveSelection(1); return; }
    if (key === "Enter")     { event.preventDefault(); event.stopPropagation(); executeSelectedTarget(); return; }
    if (/^[1-9]$/.test(key)) { event.preventDefault(); event.stopPropagation(); pickByNumberKey(key); }
  }

  // キャプチャフェーズでオーバーレイ中のキーを処理（Ctrl+[ は担当しない）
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
