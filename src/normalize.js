(function () {
  const RICH_BLOCK_SELECTOR = "p,pre,ul,ol,blockquote,h1,h2,h3,h4,h5,h6,code";
  const IGNORE_TAGS = new Set([
    "script",
    "style",
    "svg",
    "img",
    "button",
    "input",
    "textarea",
    "select",
    "noscript"
  ]);

  function normalizeSelection(input) {
    const title = cleanInlineText(input?.title || document.title || "chat-export");
    const messageNodes = Array.isArray(input?.messageNodes) ? input.messageNodes : [];
    const blocks = [];

    messageNodes.forEach((messageNode, index) => {
      if (!(messageNode instanceof HTMLElement)) {
        return;
      }

      const role = detectRole(messageNode);
      const messageId = `message-${index + 1}`;
      const contentRoot = resolveMessageContentRoot(messageNode);
      const extracted = extractBlocksFromNode(contentRoot, role, messageId);

      if (extracted.length === 0) {
        const fallback = cleanInlineText(contentRoot.textContent || "");
        if (fallback) {
          blocks.push({
            type: "p",
            role,
            messageId,
            text: fallback
          });
        }
        return;
      }

      blocks.push(...extracted);
    });

    return {
      title,
      exportedAtIso: new Date().toISOString(),
      blocks: mergeAdjacentParagraphs(blocks)
    };
  }

  function resolveMessageContentRoot(messageNode) {
    const scopedCandidates = [
      "[data-message-content]",
      "[data-testid='conversation-turn-content']",
      "article",
      "div",
      "section"
    ];

    for (const selector of scopedCandidates) {
      const candidates = Array.from(messageNode.querySelectorAll(selector));
      for (const candidate of candidates) {
        if (!(candidate instanceof HTMLElement)) {
          continue;
        }
        if (!candidate.querySelector(RICH_BLOCK_SELECTOR)) {
          continue;
        }
        if (candidate.closest("aside, nav, footer")) {
          continue;
        }
        return candidate;
      }
    }

    return messageNode;
  }

  function extractBlocksFromNode(root, role, messageId) {
    const blocks = [];
    const children = Array.from(root.childNodes);

    if (children.length === 0) {
      return blocks;
    }

    for (const child of children) {
      walkNode(child, blocks, role, messageId);
    }
    return blocks;
  }

  function walkNode(node, blocks, role, messageId) {
    if (!node) {
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const text = cleanInlineText(node.textContent || "");
      if (text) {
        blocks.push({ type: "p", role, messageId, text });
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const element = /** @type {HTMLElement} */ (node);
    const tag = element.tagName.toLowerCase();

    if (IGNORE_TAGS.has(tag)) {
      return;
    }

    if (tag === "pre") {
      const codeData = readCodeBlock(element);
      if (codeData) {
        blocks.push({
          type: "code",
          role,
          messageId,
          text: codeData.text,
          codeLang: codeData.codeLang
        });
      }
      return;
    }

    if (tag === "blockquote") {
      const text = cleanMultilineText(element.innerText || element.textContent || "");
      if (text) {
        blocks.push({ type: "quote", role, messageId, text });
      }
      return;
    }

    if (tag === "ul" || tag === "ol") {
      const listItems = readListItems(element);
      if (listItems.length > 0) {
        blocks.push({
          type: "list",
          role,
          messageId,
          ordered: tag === "ol",
          items: listItems
        });
      }
      return;
    }

    if (/^h[1-6]$/.test(tag)) {
      const text = cleanInlineText(element.innerText || element.textContent || "");
      if (text) {
        blocks.push({
          type: "heading",
          role,
          messageId,
          level: Number(tag[1]),
          text
        });
      }
      return;
    }

    if (tag === "p") {
      const text = cleanMultilineText(element.innerText || element.textContent || "");
      if (text) {
        blocks.push({
          type: "p",
          role,
          messageId,
          text
        });
      }
      return;
    }

    if (tag === "code" && element.parentElement?.tagName.toLowerCase() !== "pre") {
      const inlineCode = normalizeLineBreaks(element.textContent || "");
      if (inlineCode) {
        blocks.push({
          type: "code",
          role,
          messageId,
          text: inlineCode,
          codeLang: detectCodeLanguage(element)
        });
      }
      return;
    }

    const children = Array.from(element.childNodes);
    if (children.length === 0) {
      const text = cleanInlineText(element.textContent || "");
      if (text) {
        blocks.push({ type: "p", role, messageId, text });
      }
      return;
    }

    for (const child of children) {
      walkNode(child, blocks, role, messageId);
    }
  }

  function readCodeBlock(preElement) {
    const codeElement = preElement.querySelector("code");
    const source = codeElement || preElement;
    const text = normalizeLineBreaks(source.textContent || "");

    if (!text.replace(/\s/g, "")) {
      return null;
    }

    return {
      text,
      codeLang: detectCodeLanguage(source) || detectCodeLanguage(preElement)
    };
  }

  function detectCodeLanguage(element) {
    if (!(element instanceof HTMLElement)) {
      return "";
    }

    const direct = element.getAttribute("data-language") || element.getAttribute("lang");
    if (direct) {
      return String(direct).trim().toLowerCase();
    }

    const className = String(element.className || "");
    const match = className.match(/language-([a-z0-9_+.-]+)/i);
    if (match?.[1]) {
      return match[1].toLowerCase();
    }

    return "";
  }

  function readListItems(listElement) {
    const items = [];
    const liNodes = Array.from(listElement.querySelectorAll(":scope > li"));

    for (const li of liNodes) {
      if (!(li instanceof HTMLElement)) {
        continue;
      }
      const clone = li.cloneNode(true);
      if (clone instanceof HTMLElement) {
        clone.querySelectorAll("ul, ol").forEach((nested) => nested.remove());
      }
      const text = cleanMultilineText(
        clone instanceof HTMLElement ? clone.innerText || clone.textContent || "" : ""
      );
      if (text) {
        items.push(text);
      }
    }

    return items;
  }

  function detectRole(messageNode) {
    const candidates = [
      messageNode,
      messageNode.closest("[data-message-author-role]"),
      messageNode.querySelector("[data-message-author-role]")
    ];

    for (const candidate of candidates) {
      if (!(candidate instanceof HTMLElement)) {
        continue;
      }
      const attr = String(candidate.getAttribute("data-message-author-role") || "")
        .trim()
        .toLowerCase();
      if (attr === "assistant" || attr === "user" || attr === "system") {
        return attr;
      }
    }

    const aria = String(messageNode.getAttribute("aria-label") || "").toLowerCase();
    if (aria.includes("assistant")) {
      return "assistant";
    }
    if (aria.includes("you") || aria.includes("user")) {
      return "user";
    }

    return "unknown";
  }

  function mergeAdjacentParagraphs(blocks) {
    const merged = [];

    for (const block of blocks) {
      const previous = merged[merged.length - 1];

      if (
        previous &&
        previous.type === "p" &&
        block.type === "p" &&
        previous.role === block.role &&
        previous.messageId === block.messageId
      ) {
        previous.text = cleanMultilineText(`${previous.text}\n${block.text}`);
        continue;
      }

      merged.push(block);
    }

    return merged;
  }

  function normalizeLineBreaks(input) {
    return String(input || "").replace(/\r\n?/g, "\n");
  }

  function cleanInlineText(input) {
    return String(input || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cleanMultilineText(input) {
    return normalizeLineBreaks(input)
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  globalThis.ChatExportCleanNormalizer = {
    normalize: normalizeSelection,
    normalizeSelection,
    detectRole
  };
})();
