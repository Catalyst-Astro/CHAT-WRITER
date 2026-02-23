(function () {
  const ROOT_ID = "chat-export-clean-root";
  const TOAST_ID = "chat-export-clean-toast";
  const URL_CHECK_INTERVAL_MS = 1200;
  const OPTION_DEFAULTS = Object.freeze({
    fontSize: 12,
    marginInches: 1,
    pageSize: "letter",
    includeSpeakers: true,
    titleMode: "none",
    includeTitle: false,
    codeFontMode: "mono",
    codeBlockStyle: "indent",
    embedTimesTTF: false,
    codeFont: "Courier New",
    strictPdfEmbed: false
  });

  let isBusy = false;
  let routeHref = location.href;
  let observer = null;
  let refreshTimer = 0;
  let documentClickBound = false;

  init();

  function init() {
    ensureUi();
    startSpaWatchers();
  }

  function ensureUi() {
    const mainNode = findMainChatNode();
    if (!mainNode) {
      removeUi();
      return;
    }

    const existing = document.getElementById(ROOT_ID);
    if (existing) {
      return;
    }

    buildUi();
  }

  function buildUi() {
    if (!document.body) {
      return;
    }

    const root = document.createElement("section");
    root.id = ROOT_ID;

    const trigger = document.createElement("button");
    trigger.className = "cec-trigger";
    trigger.type = "button";
    trigger.textContent = "Export";
    trigger.addEventListener("click", () => {
      if (isBusy) {
        return;
      }
      root.classList.toggle("is-open");
    });

    const menu = document.createElement("div");
    menu.className = "cec-menu";

    const exportPdfButton = document.createElement("button");
    exportPdfButton.type = "button";
    exportPdfButton.textContent = "Export PDF";
    exportPdfButton.addEventListener("click", () => {
      root.classList.remove("is-open");
      requestExport("pdf");
    });

    const exportDocxButton = document.createElement("button");
    exportDocxButton.type = "button";
    exportDocxButton.textContent = "Export DOCX";
    exportDocxButton.addEventListener("click", () => {
      root.classList.remove("is-open");
      requestExport("docx");
    });

    menu.appendChild(exportPdfButton);
    menu.appendChild(exportDocxButton);

    root.appendChild(trigger);
    root.appendChild(menu);
    document.body.appendChild(root);

    if (!documentClickBound) {
      documentClickBound = true;
      document.addEventListener("click", onDocumentClick, true);
    }
  }

  function removeUi() {
    const root = document.getElementById(ROOT_ID);
    if (root) {
      root.remove();
    }
  }

  function onDocumentClick(event) {
    const root = document.getElementById(ROOT_ID);
    if (!root) {
      return;
    }

    const target = event.target;
    if (target instanceof Node && root.contains(target)) {
      return;
    }
    root.classList.remove("is-open");
  }

  async function requestExport(format) {
    if (isBusy) {
      return;
    }

    const mainNode = findMainChatNode();
    if (!mainNode) {
      showToast("No se detecto el chat.");
      return;
    }

    const allMessageNodes = collectMessageNodes(mainNode);
    if (allMessageNodes.length === 0) {
      showToast("No se encontraron mensajes.");
      return;
    }

    const selectedRange = getSelectedMessageRange(mainNode, allMessageNodes);
    const targetMessageNodes =
      selectedRange && selectedRange.nodes.length > 0 ? selectedRange.nodes : allMessageNodes;

    const normalizer = globalThis.ChatExportCleanNormalizer;
    if (!normalizer?.normalizeSelection) {
      showToast("Normalizer no disponible.");
      return;
    }

    const normalized = normalizer.normalizeSelection({
      title: getChatTitle(mainNode),
      messageNodes: targetMessageNodes
    });

    if (!Array.isArray(normalized.blocks) || normalized.blocks.length === 0) {
      showToast("No hay contenido normalizado.");
      return;
    }

    const optionsSnapshot = await readOptionsSnapshot();

    setBusy(true);
    try {
      const response = await runtimeSendMessage({
        type: "EXPORT",
        format,
        payload: {
          title: normalized.title,
          blocks: normalized.blocks,
          optionsSnapshot
        }
      });

      if (!response?.ok) {
        throw new Error(response?.error || "No se pudo iniciar la exportacion.");
      }

      const scopeLabel = selectedRange ? "seleccion" : "chat completo";
      showToast(`Export ${format.toUpperCase()} iniciado (${scopeLabel}).`);
    } catch (error) {
      console.error("[Chat Export Clean] Export failed:", error);
      showToast(error?.message || "Error de exportacion.");
    } finally {
      setBusy(false);
    }
  }

  function getSelectedMessageRange(mainNode, messageNodes) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return null;
    }

    const range = selection.getRangeAt(0);
    if (!rangeIntersectsNode(range, mainNode)) {
      return null;
    }

    const startArticle = closestArticleElement(range.startContainer);
    const endArticle = closestArticleElement(range.endContainer);
    const startMessage = startArticle
      ? mapArticleToMessage(startArticle, messageNodes)
      : findClosestMessageNode(range.startContainer, messageNodes);
    const endMessage = endArticle
      ? mapArticleToMessage(endArticle, messageNodes)
      : findClosestMessageNode(range.endContainer, messageNodes);
    if (startMessage && endMessage) {
      const startIndex = messageNodes.indexOf(startMessage);
      const endIndex = messageNodes.indexOf(endMessage);
      if (startIndex !== -1 && endIndex !== -1) {
        const from = Math.min(startIndex, endIndex);
        const to = Math.max(startIndex, endIndex);
        return {
          reason: "closest-article",
          startIndex: from,
          endIndex: to,
          nodes: messageNodes.slice(from, to + 1)
        };
      }
    }

    const intersecting = messageNodes.filter((node) => rangeIntersectsNode(range, node));
    if (intersecting.length > 0) {
      const first = messageNodes.indexOf(intersecting[0]);
      const last = messageNodes.indexOf(intersecting[intersecting.length - 1]);
      if (first !== -1 && last !== -1) {
        return {
          reason: "range-intersection",
          startIndex: first,
          endIndex: last,
          nodes: messageNodes.slice(first, last + 1)
        };
      }
    }

    const anchorMessage = findClosestMessageNode(selection.anchorNode, messageNodes);
    const focusMessage = findClosestMessageNode(selection.focusNode, messageNodes);
    if (anchorMessage || focusMessage) {
      const resolvedStart = anchorMessage || focusMessage;
      const resolvedEnd = focusMessage || anchorMessage;
      const fromIndex = messageNodes.indexOf(resolvedStart);
      const toIndex = messageNodes.indexOf(resolvedEnd);
      if (fromIndex !== -1 && toIndex !== -1) {
        const from = Math.min(fromIndex, toIndex);
        const to = Math.max(fromIndex, toIndex);
        return {
          reason: "anchor-focus-fallback",
          startIndex: from,
          endIndex: to,
          nodes: messageNodes.slice(from, to + 1)
        };
      }
    }

    return null;
  }

  function closestArticleElement(node) {
    const element = node instanceof Element ? node : node?.parentElement;
    if (!element) {
      return null;
    }
    const article = element.closest("article");
    return article instanceof HTMLElement ? article : null;
  }

  function mapArticleToMessage(article, messageNodes) {
    const direct = messageNodes.find((node) => node === article);
    if (direct) {
      return direct;
    }
    const nested = messageNodes.find((node) => node.contains(article) || article.contains(node));
    return nested || null;
  }

  function collectMessageNodes(mainNode) {
    const seen = new Set();
    const nodes = [];
    const selectors = [
      "article[data-message-author-role]",
      "[data-message-author-role]",
      "article",
      "[role='article']"
    ];

    for (const selector of selectors) {
      const candidates = mainNode.querySelectorAll(selector);
      for (const candidate of candidates) {
        if (!(candidate instanceof HTMLElement)) {
          continue;
        }

        const container = resolveMessageContainer(candidate, mainNode);
        if (!(container instanceof HTMLElement)) {
          continue;
        }
        if (seen.has(container)) {
          continue;
        }
        if (!mainNode.contains(container)) {
          continue;
        }
        if (container.closest("aside, nav, footer")) {
          continue;
        }
        if (!hasRenderableContent(container)) {
          continue;
        }

        seen.add(container);
        nodes.push(container);
      }
    }

    nodes.sort(compareDomOrder);
    return nodes;
  }

  function resolveMessageContainer(candidate, mainNode) {
    if (!(candidate instanceof HTMLElement)) {
      return null;
    }

    const article = candidate.closest("article");
    if (article instanceof HTMLElement && mainNode.contains(article)) {
      return article;
    }

    return candidate;
  }

  function hasRenderableContent(node) {
    if (!(node instanceof HTMLElement)) {
      return false;
    }
    if (node.querySelector("p, pre, ul, ol, blockquote, code")) {
      return true;
    }
    const text = cleanText(node.innerText || node.textContent || "");
    return text.length > 6;
  }

  function compareDomOrder(a, b) {
    if (a === b) {
      return 0;
    }
    const relation = a.compareDocumentPosition(b);
    if (relation & Node.DOCUMENT_POSITION_FOLLOWING) {
      return -1;
    }
    if (relation & Node.DOCUMENT_POSITION_PRECEDING) {
      return 1;
    }
    return 0;
  }

  function findClosestMessageNode(node, messageNodes) {
    if (!node) {
      return null;
    }

    let element = node instanceof Element ? node : node.parentElement;
    while (element) {
      if (messageNodes.includes(element)) {
        return element;
      }
      if (element.matches("article")) {
        const exact = messageNodes.find((messageNode) => messageNode === element);
        if (exact) {
          return exact;
        }
      }
      element = element.parentElement;
    }

    for (const messageNode of messageNodes) {
      if (messageNode.contains(node)) {
        return messageNode;
      }
    }
    return null;
  }

  function rangeIntersectsNode(range, node) {
    try {
      return range.intersectsNode(node);
    } catch (_error) {
      return false;
    }
  }

  function findMainChatNode() {
    if (!isSupportedHost()) {
      return null;
    }

    const mainNode = document.querySelector("main");
    if (!(mainNode instanceof HTMLElement)) {
      return null;
    }

    const chatMarkers = mainNode.querySelector(
      "[data-message-author-role], article, [role='article'], pre, p"
    );
    if (!chatMarkers) {
      return null;
    }

    return mainNode;
  }

  function isSupportedHost() {
    const host = location.hostname.toLowerCase();
    return host === "chatgpt.com" || host.endsWith(".chatgpt.com") || host === "chat.com";
  }

  function getChatTitle(mainNode) {
    const heading =
      mainNode.querySelector("h1") ||
      document.querySelector("h1") ||
      document.querySelector("title");
    const text = heading ? cleanText(heading.textContent || "") : "";
    return text || cleanText(document.title || "chat-export");
  }

  async function readOptionsSnapshot() {
    try {
      return await storageGet(Object.keys(OPTION_DEFAULTS));
    } catch (error) {
      console.warn("[Chat Export Clean] Could not read options snapshot:", error);
      return { ...OPTION_DEFAULTS };
    }
  }

  function storageGet(keys) {
    return new Promise((resolve, reject) => {
      chrome.storage.sync.get(keys, (items) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve({ ...OPTION_DEFAULTS, ...(items || {}) });
      });
    });
  }

  function runtimeSendMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(response);
      });
    });
  }

  function setBusy(nextBusy) {
    isBusy = nextBusy;
    const root = document.getElementById(ROOT_ID);
    if (!root) {
      return;
    }

    const buttons = root.querySelectorAll("button");
    for (const button of buttons) {
      button.disabled = isBusy;
    }
  }

  function showToast(message) {
    const existing = document.getElementById(TOAST_ID);
    if (existing) {
      existing.remove();
    }

    const toast = document.createElement("div");
    toast.id = TOAST_ID;
    toast.textContent = message;
    document.body.appendChild(toast);

    window.setTimeout(() => {
      toast.remove();
    }, 2600);
  }

  function startSpaWatchers() {
    if (!observer) {
      observer = new MutationObserver(() => {
        scheduleUiRefresh();
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true
      });
    }

    window.setInterval(() => {
      if (routeHref !== location.href) {
        routeHref = location.href;
        scheduleUiRefresh();
      }
    }, URL_CHECK_INTERVAL_MS);
  }

  function scheduleUiRefresh() {
    if (refreshTimer) {
      window.clearTimeout(refreshTimer);
    }
    refreshTimer = window.setTimeout(() => {
      refreshTimer = 0;
      ensureUi();
    }, 120);
  }

  function cleanText(input) {
    return String(input || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  globalThis.ChatExportCleanSelection = {
    getSelectedMessageRange
  };
})();
