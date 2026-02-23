(function () {
  const DOCX_MIME_TYPE =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const NUMBERING_REFERENCE = "chat-export-clean-numbering";
  const DEFAULT_OPTIONS = Object.freeze({
    includeSpeakers: true,
    codeFontMode: "mono",
    fontSize: 12,
    margins: 1
  });

  async function generateDocxBlob(input) {
    const docx = globalThis.docx;
    if (!docx?.Document || !docx?.Packer) {
      throw new Error("Missing local docx library. Expected vendor/docx.umd.js.");
    }

    const blocks = normalizeBlocks(Array.isArray(input?.blocks) ? input.blocks : []);
    const options = normalizeOptions(input?.options);

    const paragraphs = buildParagraphs(docx, blocks, options);
    if (paragraphs.length === 0) {
      paragraphs.push(new docx.Paragraph({ text: "" }));
    }

    const document = new docx.Document({
      styles: {
        default: {
          document: {
            run: {
              font: "Times New Roman",
              size: options.fontSizeHalfPoints
            },
            paragraph: {
              spacing: {
                line: 276,
                before: 0,
                after: 120
              }
            }
          }
        }
      },
      numbering: {
        config: [
          {
            reference: NUMBERING_REFERENCE,
            levels: [
              {
                level: 0,
                format: docx.LevelFormat.DECIMAL,
                text: "%1.",
                alignment: docx.AlignmentType.START,
                style: {
                  paragraph: {
                    indent: { left: 720, hanging: 360 }
                  }
                }
              }
            ]
          }
        ]
      },
      sections: [
        {
          properties: {
            page: {
              margin: {
                top: options.marginTwips,
                right: options.marginTwips,
                bottom: options.marginTwips,
                left: options.marginTwips
              }
            }
          },
          children: paragraphs
        }
      ]
    });

    const packedBlob = await docx.Packer.toBlob(document);
    return ensureDocxBlobType(packedBlob);
  }

  async function generateDocxFile(payload, optionsFromWorker) {
    const options = { ...(payload?.options || {}), ...(optionsFromWorker || {}) };
    const blocks = resolveBlocksForFilePayload(payload);
    const blob = await generateDocxBlob({
      title: payload?.title,
      blocks,
      options
    });

    return {
      filename: buildFilename(payload?.title || "chat-export", "docx"),
      blob
    };
  }

  function buildParagraphs(docx, blocks, options) {
    const paragraphs = [];
    const groups = groupBlocks(blocks);

    groups.forEach((group, groupIndex) => {
      if (options.includeSpeakers) {
        paragraphs.push(
          new docx.Paragraph({
            spacing: { after: 100 },
            children: [
              new docx.TextRun({
                text: `${speakerLabel(group.role)}:`,
                bold: true,
                font: "Times New Roman",
                size: options.fontSizeHalfPoints
              })
            ]
          })
        );
      }

      for (const block of group.blocks) {
        appendBlockParagraphs(paragraphs, block, docx, options);
      }

      if (groupIndex < groups.length - 1) {
        paragraphs.push(new docx.Paragraph({ text: "", spacing: { after: 100 } }));
      }
    });

    return paragraphs;
  }

  function appendBlockParagraphs(paragraphs, block, docx, options) {
    const type = String(block?.type || "").toLowerCase();

    if (type === "heading") {
      paragraphs.push(
        new docx.Paragraph({
          spacing: { after: 120 },
          children: buildRunsFromText(docx, String(block.text || ""), {
            font: "Times New Roman",
            size: Math.min(32, options.fontSizeHalfPoints + 4),
            bold: true
          })
        })
      );
      return;
    }

    if (type === "p" || type === "paragraph") {
      paragraphs.push(
        new docx.Paragraph({
          spacing: { after: 100 },
          children: buildRunsFromText(docx, String(block.text || ""), {
            font: "Times New Roman",
            size: options.fontSizeHalfPoints
          })
        })
      );
      return;
    }

    if (type === "quote" || type === "blockquote") {
      paragraphs.push(
        new docx.Paragraph({
          spacing: { after: 100 },
          indent: { left: 360 },
          children: buildRunsFromText(docx, String(block.text || ""), {
            font: "Times New Roman",
            size: options.fontSizeHalfPoints,
            italics: true
          })
        })
      );
      return;
    }

    if (type === "code") {
      const lines = normalizeLineBreaks(String(block.text || "")).split("\n");
      const codeStyle = resolveCodeTextStyle(options);

      for (const line of lines) {
        paragraphs.push(
          new docx.Paragraph({
            spacing: { before: 20, after: 20 },
            indent: { left: 360 },
            children: [
              new docx.TextRun({
                text: line.length > 0 ? line : " ",
                font: codeStyle.font,
                size: codeStyle.size
              })
            ]
          })
        );
      }
      return;
    }

    if (type === "list") {
      const items = Array.isArray(block.items) ? block.items : [];

      for (const item of items) {
        if (!String(item || "").trim()) {
          continue;
        }

        if (block.ordered) {
          paragraphs.push(
            new docx.Paragraph({
              numbering: {
                reference: NUMBERING_REFERENCE,
                level: 0
              },
              spacing: { after: 60 },
              children: buildRunsFromText(docx, String(item), {
                font: "Times New Roman",
                size: options.fontSizeHalfPoints
              })
            })
          );
        } else {
          paragraphs.push(
            new docx.Paragraph({
              bullet: { level: 0 },
              spacing: { after: 60 },
              children: buildRunsFromText(docx, String(item), {
                font: "Times New Roman",
                size: options.fontSizeHalfPoints
              })
            })
          );
        }
      }
      return;
    }

    if (String(block?.text || "").trim()) {
      paragraphs.push(
        new docx.Paragraph({
          spacing: { after: 100 },
          children: buildRunsFromText(docx, String(block.text), {
            font: "Times New Roman",
            size: options.fontSizeHalfPoints
          })
        })
      );
    }
  }

  function groupBlocks(blocks) {
    const groups = [];

    for (const block of blocks) {
      const role = normalizeRole(block.role);
      const messageId = String(block.messageId || "");
      const lastGroup = groups[groups.length - 1];

      if (
        !lastGroup ||
        (messageId && lastGroup.messageId && lastGroup.messageId !== messageId) ||
        (messageId && !lastGroup.messageId) ||
        (!messageId && lastGroup.role !== role)
      ) {
        groups.push({
          role,
          messageId,
          blocks: [block]
        });
        continue;
      }

      lastGroup.blocks.push(block);
      if (!lastGroup.messageId && messageId) {
        lastGroup.messageId = messageId;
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

    const rawType = String(rawBlock.type || "").toLowerCase();
    const normalizedType = normalizeType(rawType);

    if (normalizedType === "list") {
      const items = Array.isArray(rawBlock.items)
        ? rawBlock.items.map((item) => String(item || "")).filter((item) => item.trim())
        : [];
      if (items.length === 0) {
        return null;
      }
      return {
        type: "list",
        role: normalizeRole(rawBlock.role),
        messageId: String(rawBlock.messageId || ""),
        ordered: Boolean(rawBlock.ordered),
        items
      };
    }

    const text = normalizeLineBreaks(String(rawBlock.text || ""));
    if (!text.trim()) {
      return null;
    }

    if (normalizedType === "heading") {
      return {
        type: "heading",
        role: normalizeRole(rawBlock.role),
        messageId: String(rawBlock.messageId || ""),
        level: clampNumber(rawBlock.level, 1, 6, 2),
        text
      };
    }

    if (normalizedType === "code") {
      return {
        type: "code",
        role: normalizeRole(rawBlock.role),
        messageId: String(rawBlock.messageId || ""),
        codeLang: String(rawBlock.codeLang || "").toLowerCase(),
        text
      };
    }

    return {
      type: normalizedType,
      role: normalizeRole(rawBlock.role),
      messageId: String(rawBlock.messageId || ""),
      text
    };
  }

  function normalizeType(rawType) {
    if (rawType === "p" || rawType === "paragraph") {
      return "p";
    }
    if (rawType === "quote" || rawType === "blockquote") {
      return "quote";
    }
    if (rawType === "code") {
      return "code";
    }
    if (rawType === "list") {
      return "list";
    }
    if (rawType === "heading") {
      return "heading";
    }
    return "p";
  }

  function resolveBlocksForFilePayload(payload) {
    const directBlocks = normalizeBlocks(Array.isArray(payload?.blocks) ? payload.blocks : []);
    if (directBlocks.length > 0) {
      return directBlocks;
    }

    const messages = Array.isArray(payload?.messages) ? payload.messages : [];
    const rebuilt = [];

    for (const message of messages) {
      const role = normalizeRole(message?.role);
      const messageId = String(message?.id || "");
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

    const fontSizePoints = clampNumber(source.fontSize, 8, 28, DEFAULT_OPTIONS.fontSize);
    const margins = parseMarginInches(source.margins, source.marginInches);

    let codeFontMode = String(source.codeFontMode || "").toLowerCase();
    if (codeFontMode !== "mono" && codeFontMode !== "times") {
      const codeFont = String(source.codeFont || "").toLowerCase();
      codeFontMode = codeFont.includes("times") ? "times" : DEFAULT_OPTIONS.codeFontMode;
    }

    return {
      includeSpeakers:
        typeof source.includeSpeakers === "boolean"
          ? source.includeSpeakers
          : DEFAULT_OPTIONS.includeSpeakers,
      codeFontMode,
      fontSizePoints,
      fontSizeHalfPoints: Math.round(fontSizePoints * 2),
      marginTwips: Math.round(margins * 1440)
    };
  }

  function parseMarginInches(margins, marginInches) {
    if (typeof margins === "number" || typeof margins === "string") {
      return clampNumber(margins, 0.5, 2, DEFAULT_OPTIONS.margins);
    }
    if (margins && typeof margins === "object") {
      const candidate =
        margins.top ?? margins.right ?? margins.bottom ?? margins.left ?? marginInches;
      return clampNumber(candidate, 0.5, 2, DEFAULT_OPTIONS.margins);
    }
    return clampNumber(marginInches, 0.5, 2, DEFAULT_OPTIONS.margins);
  }

  function resolveCodeTextStyle(options) {
    if (options.codeFontMode === "times") {
      return {
        font: "Times New Roman",
        size: options.fontSizeHalfPoints
      };
    }
    return {
      font: "Courier New",
      size: 20
    };
  }

  function buildRunsFromText(docx, text, style) {
    const lines = normalizeLineBreaks(String(text || "")).split("\n");
    const runs = [];

    lines.forEach((line, index) => {
      runs.push(
        new docx.TextRun({
          text: line.length > 0 ? line : " ",
          font: style.font,
          size: style.size,
          bold: Boolean(style.bold),
          italics: Boolean(style.italics)
        })
      );

      if (index < lines.length - 1) {
        runs.push(new docx.TextRun({ break: 1 }));
      }
    });

    return runs;
  }

  function ensureDocxBlobType(blob) {
    if (blob instanceof Blob && blob.type === DOCX_MIME_TYPE) {
      return blob;
    }
    return new Blob([blob], { type: DOCX_MIME_TYPE });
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

  function normalizeRole(roleInput) {
    const role = String(roleInput || "").toLowerCase();
    if (role === "assistant" || role === "user" || role === "system") {
      return role;
    }
    return "unknown";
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

  globalThis.ChatExportCleanDocxExporter = {
    generateDocxBlob,
    generateDocxFile
  };
})();
