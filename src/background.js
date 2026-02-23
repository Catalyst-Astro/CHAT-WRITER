const CHAT_EXPORT_CLEAN_DEFAULTS = Object.freeze({
  fontSize: 12,
  marginInches: 1,
  includeSpeakers: true,
  titleMode: "none",
  includeTitle: false,
  pageSize: "letter",
  codeBlockStyle: "indent",
  embedTimesTTF: false,
  codeFontMode: "mono",
  codeFont: "Courier New",
  strictPdfEmbed: false,
  pdfTtfDataUrl: "",
  pdfTtfFileName: ""
});

const CHAT_EXPORT_CLEAN_OBJECT_URLS = new Map();

try {
  importScripts(
    "../vendor/pdf-lib.min.js",
    "../vendor/fontkit.umd.min.js",
    "../vendor/docx.umd.js",
    "./export_pdf.js",
    "./export_docx.js"
  );
} catch (error) {
  console.error("[Chat Export Clean] Error loading local scripts:", error);
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await storageGet(Object.keys(CHAT_EXPORT_CLEAN_DEFAULTS));
  const toSet = {};

  for (const [key, defaultValue] of Object.entries(CHAT_EXPORT_CLEAN_DEFAULTS)) {
    if (typeof existing[key] === "undefined") {
      toSet[key] = defaultValue;
    }
  }

  if (Object.keys(toSet).length > 0) {
    await storageSet(toSet);
  }
});

chrome.downloads.onChanged.addListener((delta) => {
  if (typeof delta.id !== "number") {
    return;
  }
  if (!delta.state) {
    return;
  }
  if (delta.state.current !== "complete" && delta.state.current !== "interrupted") {
    return;
  }

  const url = CHAT_EXPORT_CLEAN_OBJECT_URLS.get(delta.id);
  if (url) {
    URL.revokeObjectURL(url);
    CHAT_EXPORT_CLEAN_OBJECT_URLS.delete(delta.id);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message.type !== "CHAT_EXPORT_CLEAN_EXPORT" && message.type !== "EXPORT")) {
    return undefined;
  }

  const normalizedPayload =
    message.type === "EXPORT"
      ? {
          format: message.format,
          ...(message.payload || {})
        }
      : message.payload;

  handleExportRequest(normalizedPayload)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => {
      console.error("[Chat Export Clean] Export error:", error);
      sendResponse({ ok: false, error: error?.message || "Export failed" });
    });

  return true;
});

async function handleExportRequest(payload) {
  const format = String(payload?.format || "").toLowerCase();
  const storageOptions = await readOptions();
  const options = mergeOptions(storageOptions, payload?.optionsSnapshot);
  const exportPayload = normalizePayloadForExporters(payload);

  let result;

  if (format === "pdf") {
    const pdfExporter = globalThis.ChatExportCleanPdfExporter;
    if (!pdfExporter?.generatePdfBlob && !pdfExporter?.generatePdfFile) {
      throw new Error("PDF exporter is not available.");
    }

    if (pdfExporter.generatePdfBlob) {
      const pdfInput = buildPdfInput(exportPayload, options);
      if (!Array.isArray(pdfInput.blocks) || pdfInput.blocks.length === 0) {
        throw new Error("No blocks available for PDF export.");
      }
      const blob = await pdfExporter.generatePdfBlob(pdfInput);
      result = {
        filename: defaultFilename(exportPayload?.title || "chat-export", "pdf"),
        blob
      };
    } else {
      result = await pdfExporter.generatePdfFile(exportPayload, options);
    }
  } else if (format === "docx") {
    const docxExporter = globalThis.ChatExportCleanDocxExporter;
    if (!docxExporter?.generateDocxBlob && !docxExporter?.generateDocxFile) {
      throw new Error("DOCX exporter is not available.");
    }

    if (docxExporter.generateDocxBlob) {
      const docxInput = buildDocxInput(exportPayload, options);
      const blob = await docxExporter.generateDocxBlob(docxInput);
      result = {
        filename: defaultFilename(exportPayload?.title || "chat-export", "docx"),
        blob
      };
    } else {
      result = await docxExporter.generateDocxFile(exportPayload, options);
    }
  } else {
    throw new Error(`Unsupported format: ${format}`);
  }

  if (!result?.blob) {
    throw new Error("Exporter did not return a file blob.");
  }

  const filename = sanitizeFilename(
    result.filename || defaultFilename(payload?.title || "chat-export", format)
  );
  const downloadId = await downloadBlob(result.blob, filename);
  return { downloadId, filename };
}

function normalizePayloadForExporters(payload) {
  const title = String(payload?.title || "chat-export").trim() || "chat-export";
  const sourceUrl = String(payload?.sourceUrl || "");
  const directMessages = Array.isArray(payload?.messages) ? payload.messages : null;

  if (directMessages && directMessages.length > 0) {
    return {
      ...payload,
      title,
      sourceUrl,
      messages: sanitizeMessages(directMessages)
    };
  }

  const blocks = Array.isArray(payload?.blocks) ? payload.blocks : [];
  const groupedMessages = convertBlocksToMessages(blocks);

  return {
    ...payload,
    title,
    sourceUrl,
    messages: groupedMessages
  };
}

function convertBlocksToMessages(blocks) {
  const messages = [];

  for (const rawBlock of blocks) {
    const mappedBlock = mapIncomingBlock(rawBlock);
    if (!mappedBlock) {
      continue;
    }

    const role = normalizeRole(rawBlock?.role);
    const lastMessage = messages[messages.length - 1];

    if (!lastMessage || lastMessage.role !== role) {
      messages.push({
        id: rawBlock?.messageId || `msg-${messages.length + 1}`,
        role,
        blocks: [mappedBlock]
      });
      continue;
    }

    lastMessage.blocks.push(mappedBlock);
  }

  return messages;
}

function mapIncomingBlock(rawBlock) {
  const type = String(rawBlock?.type || "").toLowerCase();
  const text = String(rawBlock?.text || "");

  if (type === "p" || type === "paragraph") {
    if (!text.trim()) {
      return null;
    }
    return { type: "paragraph", text };
  }

  if (type === "code") {
    if (!text) {
      return null;
    }
    return {
      type: "code",
      text: normalizeLineBreaks(text),
      codeLang: String(rawBlock?.codeLang || "")
    };
  }

  if (type === "quote" || type === "blockquote") {
    if (!text.trim()) {
      return null;
    }
    return { type: "quote", text };
  }

  if (type === "list") {
    const items = Array.isArray(rawBlock?.items)
      ? rawBlock.items.map((item) => String(item || "")).filter((item) => item.trim())
      : [];
    if (!items.length) {
      return null;
    }
    return {
      type: "list",
      ordered: Boolean(rawBlock?.ordered),
      items
    };
  }

  if (type === "heading") {
    if (!text.trim()) {
      return null;
    }
    return {
      type: "heading",
      level: clampNumber(rawBlock?.level, 1, 6, 2),
      text
    };
  }

  if (text.trim()) {
    return { type: "paragraph", text };
  }

  return null;
}

function sanitizeMessages(messages) {
  return messages
    .map((message, index) => {
      const role = normalizeRole(message?.role);
      const blocks = Array.isArray(message?.blocks)
        ? message.blocks.map((block) => mapIncomingBlock(block)).filter(Boolean)
        : [];
      return {
        id: message?.id || `msg-${index + 1}`,
        role,
        blocks
      };
    })
    .filter((message) => message.blocks.length > 0);
}

function buildDocxInput(payload, options) {
  return {
    title: String(payload?.title || "chat-export"),
    blocks: extractDocxBlocks(payload),
    options: {
      includeSpeakers: Boolean(options.includeSpeakers),
      codeFontMode: resolveCodeFontMode(options),
      fontSize: clampNumber(options.fontSize, 8, 28, 12),
      margins: clampNumber(options.marginInches, 0.5, 2, 1)
    }
  };
}

function buildPdfInput(payload, options) {
  const titleMode = resolveTitleMode(options);
  return {
    title: String(payload?.title || "chat-export"),
    blocks: extractDocxBlocks(payload),
    options: {
      includeSpeakers: Boolean(options.includeSpeakers),
      titleMode,
      includeTitle: titleMode === "minimal",
      fontSize: clampNumber(options.fontSize, 8, 28, 12),
      margins: clampNumber(options.marginInches, 0.5, 2, 1),
      pageSize: normalizePageSize(options.pageSize),
      codeFontMode: resolveCodeFontMode(options),
      codeBlockStyle: normalizeCodeBlockStyle(options.codeBlockStyle),
      embedTimesTTF: Boolean(options.embedTimesTTF || options.strictPdfEmbed),
      pdfTimesTtfBase64: String(
        options.pdfTimesTtfBase64 || options.pdfTtfBase64 || options.pdfTtfDataUrl || ""
      )
    }
  };
}

function extractDocxBlocks(payload) {
  const directBlocks = sanitizeDocxBlocks(Array.isArray(payload?.blocks) ? payload.blocks : []);
  if (directBlocks.length > 0) {
    return directBlocks;
  }

  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  const fromMessages = [];

  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    const role = normalizeRole(message?.role);
    const messageId = String(message?.id || `msg-${i + 1}`);
    const blocks = Array.isArray(message?.blocks) ? message.blocks : [];

    for (const block of blocks) {
      const converted = normalizeDocxBlock(block, role, messageId);
      if (converted) {
        fromMessages.push(converted);
      }
    }
  }

  return fromMessages;
}

function sanitizeDocxBlocks(blocks) {
  const sanitized = [];

  for (const block of blocks) {
    const converted = normalizeDocxBlock(block, block?.role, block?.messageId);
    if (converted) {
      sanitized.push(converted);
    }
  }

  return sanitized;
}

function normalizeDocxBlock(rawBlock, fallbackRole, fallbackMessageId) {
  if (!rawBlock || typeof rawBlock !== "object") {
    return null;
  }

  const rawType = String(rawBlock.type || "").toLowerCase();
  const role = normalizeRole(rawBlock.role || fallbackRole);
  const messageId = String(rawBlock.messageId || fallbackMessageId || "");

  if (rawType === "list") {
    const items = Array.isArray(rawBlock.items)
      ? rawBlock.items.map((item) => String(item || "")).filter((item) => item.trim())
      : [];
    if (items.length === 0) {
      return null;
    }
    return {
      type: "list",
      role,
      messageId,
      ordered: Boolean(rawBlock.ordered),
      items
    };
  }

  const text = String(rawBlock.text || "").replace(/\r\n?/g, "\n");
  if (!text.trim()) {
    return null;
  }

  if (rawType === "heading") {
    return {
      type: "heading",
      role,
      messageId,
      level: clampNumber(rawBlock.level, 1, 6, 2),
      text
    };
  }

  if (rawType === "code") {
    return {
      type: "code",
      role,
      messageId,
      codeLang: String(rawBlock.codeLang || ""),
      text
    };
  }

  if (rawType === "quote" || rawType === "blockquote") {
    return {
      type: "quote",
      role,
      messageId,
      text
    };
  }

  if (rawType === "p" || rawType === "paragraph" || !rawType) {
    return {
      type: "p",
      role,
      messageId,
      text
    };
  }

  return {
    type: "p",
    role,
    messageId,
    text
  };
}

function resolveCodeFontMode(options) {
  const explicit = String(options?.codeFontMode || "").toLowerCase();
  if (explicit === "mono" || explicit === "times") {
    return explicit;
  }

  const codeFont = String(options?.codeFont || "").toLowerCase();
  return codeFont.includes("times") ? "times" : "mono";
}

function resolveTitleMode(options) {
  const mode = String(options?.titleMode || "").toLowerCase();
  if (mode === "minimal" || mode === "none") {
    return mode;
  }
  return options?.includeTitle ? "minimal" : "none";
}

function normalizePageSize(rawPageSize) {
  const pageSize = String(rawPageSize || "").toLowerCase();
  return pageSize === "a4" ? "a4" : "letter";
}

function normalizeCodeBlockStyle(rawStyle) {
  const style = String(rawStyle || "").toLowerCase();
  return style === "box" ? "box" : "indent";
}

function normalizeRole(rawRole) {
  const role = String(rawRole || "").toLowerCase();
  if (role === "user" || role === "assistant" || role === "system") {
    return role;
  }
  return "unknown";
}

function mergeOptions(baseOptions, optionsSnapshot) {
  if (!optionsSnapshot || typeof optionsSnapshot !== "object") {
    return baseOptions;
  }

  const merged = { ...baseOptions };
  for (const key of Object.keys(CHAT_EXPORT_CLEAN_DEFAULTS)) {
    if (Object.prototype.hasOwnProperty.call(optionsSnapshot, key)) {
      merged[key] = optionsSnapshot[key];
    }
  }
  return merged;
}

function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function normalizeLineBreaks(value) {
  return String(value || "").replace(/\r\n?/g, "\n");
}

async function readOptions() {
  const stored = await storageGet(Object.keys(CHAT_EXPORT_CLEAN_DEFAULTS));
  const local = await storageLocalGet(["pdfTimesTtfBase64", "pdfTimesTtfName"]);
  return { ...CHAT_EXPORT_CLEAN_DEFAULTS, ...stored, ...local };
}

async function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  let downloadId;

  try {
    downloadId = await downloadsDownload({
      url: objectUrl,
      filename,
      saveAs: true
    });
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }

  CHAT_EXPORT_CLEAN_OBJECT_URLS.set(downloadId, objectUrl);
  return downloadId;
}

function defaultFilename(rawTitle, extension) {
  const dateStamp = buildDateStamp();
  const safeTitle = sanitizeBaseName(rawTitle);
  if (safeTitle && safeTitle.toLowerCase() !== "chat-export") {
    return `${safeTitle}-${dateStamp}.${extension}`;
  }
  return `chat-export-${dateStamp}.${extension}`;
}

function buildDateStamp() {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function sanitizeBaseName(value) {
  return String(value || "")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function sanitizeFilename(filename) {
  return String(filename)
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.sync.get(keys, (items) => {
      resolve(items || {});
    });
  });
}

function storageSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.sync.set(items, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      resolve();
    });
  });
}

function storageLocalGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (items) => {
      resolve(items || {});
    });
  });
}

function downloadsDownload(options) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(options, (downloadId) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      if (typeof downloadId !== "number") {
        reject(new Error("Download failed to start."));
        return;
      }
      resolve(downloadId);
    });
  });
}
