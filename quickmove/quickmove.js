(function initQuickMovePopup() {
  "use strict";

  const MESSAGE_TYPES = {
    LIST_TARGET_WINDOWS: "LIST_TARGET_WINDOWS",
    MOVE_TAB: "MOVE_TAB"
  };

  const listNode   = document.getElementById("target-list");
  const statusNode = document.getElementById("status");

  const state = {
    tabId: null,
    targets: [],
    selectedIndex: 0,
    busy: false
  };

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

  function renderTargets() {
    listNode.textContent = "";
    for (let i = 0; i < state.targets.length; i += 1) {
      const target = state.targets[i];
      const row    = document.createElement("div");
      row.className = `target-item${i === state.selectedIndex ? " active" : ""}`;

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
    state.busy = true;
    setStatus("loading window targets...");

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
      setStatus("ready");
    } catch (error) {
      state.targets       = [{ mode: "new-window", label: "Create new window", tabCount: 1 }];
      state.selectedIndex = 0;
      renderTargets();
      setStatus(`ERR: ${error.message}`, true);
    } finally {
      state.busy = false;
    }
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape")    { event.preventDefault(); window.close(); return; }
    if (event.key === "ArrowUp")   { event.preventDefault(); moveSelection(-1); return; }
    if (event.key === "ArrowDown") { event.preventDefault(); moveSelection(1); return; }
    if (event.key === "Enter")     { event.preventDefault(); executeSelection(); return; }
    if (/^[1-9]$/.test(event.key)) { event.preventDefault(); pickByNumber(event.key); }
  });

  state.tabId = readTabIdFromQuery();
  loadTargets();
})();
