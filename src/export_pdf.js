(function () {
  const POINTS_PER_INCH = 72;
  const PDF_MIME_TYPE = "application/pdf";
  const PAGE_SIZES = Object.freeze({
    letter: { width: 612, height: 792 },
    a4: { width: 595.28, height: 841.89 }
  });

  const DEFAULT_OPTIONS = Object.freeze({
    includeSpeakers: true,
    titleMode: "none",
    fontSize: 12,
    margins: 1,
    pageSize: "letter",
    codeFontMode: "mono",
    codeBlockStyle: "indent",
    embedTimesTTF: false
  });

  async function generatePdfBlob(input) {
    const lib = globalThis.PDFLib;
    if (!lib?.PDFDocument || !lib?.StandardFonts) {
      throw new Error("Missing local pdf-lib. Expected vendor/pdf-lib.min.js.");
    }

    const options = normalizeOptions(input?.options);
    const blocks = normalizeBlocks(Array.isArray(input?.blocks) ? input.blocks : []);
    const pageSpec = PAGE_SIZES[options.pageSize];

    const pdfDoc = await lib.PDFDocument.create();
    clearMetadata(pdfDoc);

    const speakerFont = await pdfDoc.embedFont(lib.StandardFonts.TimesRomanBold);
    const codeFont =
      options.codeFontMode === "times"
        ? await pdfDoc.embedFont(lib.StandardFonts.TimesRoman)
        : await pdfDoc.embedFont(lib.StandardFonts.Courier);
    const bodyFont = await resolveBodyFont(pdfDoc, lib, options);

    let page = pdfDoc.addPage([pageSpec.width, pageSpec.height]);
    let cursorY = pageSpec.height - options.marginPoints - options.fontSize;

    const drawWrapped = (text, style) => {
      const font = style.font || bodyFont;
      const size = style.size || options.fontSize;
      const indent = style.indent || 0;
      const width = pageSpec.width - options.marginPoints * 2 - indent;
      const lineHeight = size * (style.lineHeightFactor || 1.35);
      const lines = wrapMultilineText(String(text || ""), font, size, width);

      for (const line of lines) {
        ensureSpace(lineHeight);
        page.drawText(line, {
          x: options.marginPoints + indent,
          y: cursorY,
          size,
          font,
          color: lib.rgb(0, 0, 0)
        });
        cursorY -= lineHeight;
      }
    };

    const drawCodeLine = (lineText) => {
      const size = options.codeFontMode === "times" ? options.fontSize : Math.max(10, options.fontSize - 1);
      const lineHeight = size * 1.32;
      const indent = 16;
      const width = pageSpec.width - options.marginPoints * 2 - indent * 2;
      const lines = wrapCodeTextLine(String(lineText || ""), codeFont, size, width);

      for (const line of lines) {
        ensureSpace(lineHeight);

        if (options.codeBlockStyle === "box") {
          page.drawRectangle({
            x: options.marginPoints + indent - 4,
            y: cursorY - 2,
            width: Math.min(
              width + 8,
              codeFont.widthOfTextAtSize(line || " ", size) + 8
            ),
            height: lineHeight + 4,
            borderWidth: 0.8,
            borderColor: lib.rgb(0.7, 0.7, 0.7),
            color: lib.rgb(1, 1, 1)
          });
        }

        page.drawText(line.length > 0 ? line : " ", {
          x: options.marginPoints + indent,
          y: cursorY,
          size,
          font: codeFont,
          color: lib.rgb(0, 0, 0)
        });
        cursorY -= lineHeight;
      }
    };

    const addGap = (points) => {
      cursorY -= Math.max(0, points);
      if (cursorY < options.marginPoints) {
        page = pdfDoc.addPage([pageSpec.width, pageSpec.height]);
        cursorY = pageSpec.height - options.marginPoints - options.fontSize;
      }
    };

    const ensureSpace = (requiredHeight) => {
      if (cursorY - requiredHeight < options.marginPoints) {
        page = pdfDoc.addPage([pageSpec.width, pageSpec.height]);
        cursorY = pageSpec.height - options.marginPoints - options.fontSize;
      }
    };

    if (options.titleMode === "minimal" && String(input?.title || "").trim()) {
      drawWrapped(String(input.title), {
        font: speakerFont,
        size: options.fontSize + 2,
        indent: 0,
        lineHeightFactor: 1.3
      });
      addGap(options.fontSize * 0.8);
    }

    const groups = groupBlocks(blocks);
    groups.forEach((group, groupIndex) => {
      if (options.includeSpeakers) {
        drawWrapped(`${speakerLabel(group.role)}:`, {
          font: speakerFont,
          size: options.fontSize,
          indent: 0,
          lineHeightFactor: 1.3
        });
      }

      for (const block of group.blocks) {
        renderBlock(block);
      }

      if (groupIndex < groups.length - 1) {
        addGap(options.fontSize * 0.6);
      }
    });

    const bytes = await pdfDoc.save();
    return new Blob([bytes], { type: PDF_MIME_TYPE });

    function renderBlock(block) {
      const type = block.type;

      if (type === "heading") {
        drawWrapped(block.text, {
          font: speakerFont,
          size: Math.min(20, options.fontSize + 2),
          indent: 0,
          lineHeightFactor: 1.3
        });
        addGap(options.fontSize * 0.2);
        return;
      }

      if (type === "quote") {
        drawWrapped(`"${block.text}"`, {
          font: bodyFont,
          size: options.fontSize,
          indent: 14,
          lineHeightFactor: 1.35
        });
        addGap(options.fontSize * 0.2);
        return;
      }

      if (type === "list") {
        const items = Array.isArray(block.items) ? block.items : [];
        for (let i = 0; i < items.length; i += 1) {
          const prefix = block.ordered ? `${i + 1}. ` : "- ";
          drawWrapped(`${prefix}${items[i]}`, {
            font: bodyFont,
            size: options.fontSize,
            indent: 10,
            lineHeightFactor: 1.35
          });
        }
        addGap(options.fontSize * 0.2);
        return;
      }

      if (type === "code") {
        const codeLines = normalizeLineBreaks(block.text).split("\n");
        for (const line of codeLines) {
          drawCodeLine(line);
        }
        addGap(options.fontSize * 0.25);
        return;
      }

      drawWrapped(block.text, {
        font: bodyFont,
        size: options.fontSize,
        indent: 0,
        lineHeightFactor: 1.35
      });
      addGap(options.fontSize * 0.2);
    }
  }

  async function generatePdfFile(payload, optionsFromWorker) {
    const options = { ...(payload?.options || {}), ...(optionsFromWorker || {}) };
    const blocks = resolveBlocksForFilePayload(payload);
    const blob = await generatePdfBlob({
      title: payload?.title,
      blocks,
      options
    });

    return {
      filename: buildFilename(payload?.title || "chat-export", "pdf"),
      blob
    };
  }

  async function resolveBodyFont(pdfDoc, lib, options) {
    const fallback = await pdfDoc.embedFont(lib.StandardFonts.TimesRoman);
    if (!options.embedTimesTTF) {
      return fallback;
    }

    const fontData = extractFontData(options);
    if (!fontData) {
      return fallback;
    }

    try {
      if (typeof pdfDoc.registerFontkit === "function" && globalThis.fontkit) {
        pdfDoc.registerFontkit(globalThis.fontkit);
        return await pdfDoc.embedFont(fontData, { subset: true });
      }
    } catch (error) {
      console.warn("[Chat Export Clean] Could not embed user TTF. Falling back to Times.", error);
    }

    return fallback;
  }

  function extractFontData(options) {
    const rawData =
      options.pdfTimesTtfBase64 ||
      options.pdfTtfBase64 ||
      options.pdfTtfDataUrl ||
      options.pdfTtfData;

    if (!rawData) {
      return null;
    }

    try {
      const base64 = normalizeBase64(String(rawData));
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    } catch (_error) {
      return null;
    }
  }

  function normalizeBase64(value) {
    const commaIndex = value.indexOf(",");
    if (value.startsWith("data:") && commaIndex !== -1) {
      return value.slice(commaIndex + 1);
    }
    return value.trim();
  }

  function clearMetadata(pdfDoc) {
    try {
      if (typeof pdfDoc.setProducer === "function") {
        pdfDoc.setProducer("");
      }
      if (typeof pdfDoc.setCreator === "function") {
        pdfDoc.setCreator("");
      }
      if (typeof pdfDoc.setAuthor === "function") {
        pdfDoc.setAuthor("");
      }
      if (typeof pdfDoc.setSubject === "function") {
        pdfDoc.setSubject("");
      }
      if (typeof pdfDoc.setKeywords === "function") {
        pdfDoc.setKeywords([]);
      }
    } catch (_error) {
      // Ignore metadata setter incompatibilities.
    }
  }

  function wrapMultilineText(text, font, size, maxWidth) {
    const sourceLines = normalizeLineBreaks(String(text || "")).split("\n");
    const wrapped = [];

    for (const sourceLine of sourceLines) {
      const chunks = wrapTextLine(sourceLine, font, size, maxWidth);
      wrapped.push(...chunks);
    }

    return wrapped.length > 0 ? wrapped : [""];
  }

  function wrapTextLine(text, font, size, maxWidth) {
    const clean = String(text || "")
      .replace(/\t/g, " ")
      .replace(/[ ]{2,}/g, " ")
      .trim();

    if (!clean) {
      return [""];
    }

    const words = clean.split(" ");
    const lines = [];
    let current = words[0];

    for (let i = 1; i < words.length; i += 1) {
      const word = words[i];
      const candidate = `${current} ${word}`;

      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }

      lines.push(current);

      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        current = word;
      } else {
        const chunks = splitLongToken(word, font, size, maxWidth);
        lines.push(...chunks.slice(0, -1));
        current = chunks[chunks.length - 1] || "";
      }
    }

    if (current) {
      lines.push(current);
    }

    return lines;
  }

  function wrapCodeTextLine(text, font, size, maxWidth) {
    const line = String(text || "").replace(/\r/g, "");
    if (!line) {
      return [""];
    }
    if (font.widthOfTextAtSize(line, size) <= maxWidth) {
      return [line];
    }
    return splitLongToken(line, font, size, maxWidth);
  }

  function splitLongToken(token, font, size, maxWidth) {
    const chunks = [];
    let bucket = "";

    for (const char of String(token || "")) {
      const next = bucket + char;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || bucket.length === 0) {
        bucket = next;
      } else {
        chunks.push(bucket);
        bucket = char;
      }
    }

    if (bucket) {
      chunks.push(bucket);
    }

    return chunks.length > 0 ? chunks : [String(token || "")];
  }

  function groupBlocks(blocks) {
    const groups = [];

    for (const block of blocks) {
      const role = normalizeRole(block.role);
      const messageId = String(block.messageId || "");
      const last = groups[groups.length - 1];

      if (
        !last ||
        (messageId && last.messageId && messageId !== last.messageId) ||
        (messageId && !last.messageId) ||
        (!messageId && role !== last.role)
      ) {
        groups.push({
          role,
          messageId,
          blocks: [block]
        });
      } else {
        last.blocks.push(block);
        if (!last.messageId && messageId) {
          last.messageId = messageId;
        }
      }
    }

    return groups;
  }

  function normalizeBlocks(blocks) {
    return blocks
      .map((block) => normalizeBlock(block))
      .filter(Boolean);
  }

  function normalizeBlock(rawBlock) {
    if (!rawBlock || typeof rawBlock !== "object") {
      return null;
    }

    const type = normalizeType(String(rawBlock.type || "").toLowerCase());
    const role = normalizeRole(rawBlock.role);
    const messageId = String(rawBlock.messageId || "");

    if (type === "list") {
      const items = Array.isArray(rawBlock.items)
        ? rawBlock.items.map((item) => String(item || "")).filter((item) => item.trim())
        : [];
      if (!items.length) {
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

    const text = normalizeLineBreaks(String(rawBlock.text || ""));
    if (!text.trim()) {
      return null;
    }

    if (type === "heading") {
      return {
        type: "heading",
        role,
        messageId,
        level: clampNumber(rawBlock.level, 1, 6, 2),
        text
      };
    }

    if (type === "code") {
      return {
        type: "code",
        role,
        messageId,
        codeLang: String(rawBlock.codeLang || ""),
        text
      };
    }

    return {
      type,
      role,
      messageId,
      text
    };
  }

  function normalizeType(type) {
    if (type === "paragraph" || type === "p") {
      return "p";
    }
    if (type === "quote" || type === "blockquote") {
      return "quote";
    }
    if (type === "code") {
      return "code";
    }
    if (type === "list") {
      return "list";
    }
    if (type === "heading") {
      return "heading";
    }
    return "p";
  }

  function resolveBlocksForFilePayload(payload) {
    const direct = normalizeBlocks(Array.isArray(payload?.blocks) ? payload.blocks : []);
    if (direct.length > 0) {
      return direct;
    }

    const messages = Array.isArray(payload?.messages) ? payload.messages : [];
    const rebuilt = [];

    for (let i = 0; i < messages.length; i += 1) {
      const message = messages[i];
      const role = normalizeRole(message?.role);
      const messageId = String(message?.id || `msg-${i + 1}`);
      const blocks = Array.isArray(message?.blocks) ? message.blocks : [];

      for (const block of blocks) {
        const normalized = normalizeBlock({ ...block, role, messageId });
        if (normalized) {
          rebuilt.push(normalized);
        }
      }
    }

    return rebuilt;
  }

  function normalizeOptions(rawOptions) {
    const source = rawOptions && typeof rawOptions === "object" ? rawOptions : {};
    const pageSize = String(source.pageSize || DEFAULT_OPTIONS.pageSize).toLowerCase();

    let codeFontMode = String(source.codeFontMode || "").toLowerCase();
    if (codeFontMode !== "mono" && codeFontMode !== "times") {
      const codeFont = String(source.codeFont || "").toLowerCase();
      codeFontMode = codeFont.includes("times") ? "times" : DEFAULT_OPTIONS.codeFontMode;
    }

    const embedTimesTTF =
      Boolean(source.embedTimesTTF) || Boolean(source.strictPdfEmbed);

    const codeBlockStyle = String(source.codeBlockStyle || DEFAULT_OPTIONS.codeBlockStyle).toLowerCase();

    return {
      includeSpeakers:
        typeof source.includeSpeakers === "boolean"
          ? source.includeSpeakers
          : DEFAULT_OPTIONS.includeSpeakers,
      titleMode: resolveTitleMode(source),
      fontSize: clampNumber(source.fontSize, 8, 28, DEFAULT_OPTIONS.fontSize),
      marginPoints: clampNumber(
        source.margins ?? source.marginInches,
        0.5,
        2,
        DEFAULT_OPTIONS.margins
      ) * POINTS_PER_INCH,
      pageSize: pageSize === "a4" ? "a4" : "letter",
      codeFontMode,
      codeBlockStyle: codeBlockStyle === "box" ? "box" : "indent",
      embedTimesTTF,
      pdfTimesTtfBase64: source.pdfTimesTtfBase64 || source.pdfTtfBase64 || source.pdfTtfDataUrl || ""
    };
  }

  function normalizeRole(rawRole) {
    const role = String(rawRole || "").toLowerCase();
    if (role === "user" || role === "assistant" || role === "system") {
      return role;
    }
    return "unknown";
  }

  function resolveTitleMode(source) {
    const mode = String(source.titleMode || "").toLowerCase();
    if (mode === "none" || mode === "minimal") {
      return mode;
    }
    return source.includeTitle ? "minimal" : DEFAULT_OPTIONS.titleMode;
  }

  function speakerLabel(role) {
    const normalized = normalizeRole(role);
    if (normalized === "assistant") {
      return "Asistente";
    }
    if (normalized === "user") {
      return "Usuario";
    }
    if (normalized === "system") {
      return "Sistema";
    }
    return "Mensaje";
  }

  function normalizeLineBreaks(input) {
    return String(input || "").replace(/\r\n?/g, "\n");
  }

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, parsed));
  }

  function buildFilename(rawTitle, extension) {
    const safeTitle = String(rawTitle || "")
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const dateStamp = buildDateStamp();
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

  globalThis.ChatExportCleanPdfExporter = {
    generatePdfBlob,
    generatePdfFile
  };
})();
