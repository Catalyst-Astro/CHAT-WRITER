(function () {
  const SYNC_DEFAULTS = Object.freeze({
    fontSize: 12,
    marginInches: 1,
    pageSize: "letter",
    includeSpeakers: true,
    titleMode: "none",
    includeTitle: false,
    codeFontMode: "mono",
    codeBlockStyle: "indent",
    embedTimesTTF: false,
    strictPdfEmbed: false,
    codeFont: "Courier New",
    pdfTtfFileName: ""
  });

  const LOCAL_DEFAULTS = Object.freeze({
    pdfTimesTtfBase64: "",
    pdfTimesTtfName: ""
  });

  const form = document.getElementById("options-form");
  const fontSizeInput = document.getElementById("font-size");
  const marginInput = document.getElementById("margin-inches");
  const pageSizeInput = document.getElementById("page-size");
  const includeSpeakersInput = document.getElementById("include-speakers");
  const titleModeInput = document.getElementById("title-mode");
  const codeFontModeInput = document.getElementById("code-font-mode");
  const codeBlockStyleInput = document.getElementById("code-block-style");
  const embedTimesTtfInput = document.getElementById("embed-times-ttf");
  const pdfTtfFileInput = document.getElementById("pdf-ttf-file");
  const ttfFileName = document.getElementById("ttf-file-name");
  const resetButton = document.getElementById("reset-defaults");
  const statusNode = document.getElementById("status");

  let currentSync = { ...SYNC_DEFAULTS };
  let currentLocal = { ...LOCAL_DEFAULTS };

  init();

  async function init() {
    const snapshot = await readAllOptions();
    currentSync = snapshot.sync;
    currentLocal = snapshot.local;
    render();

    form.addEventListener("submit", onSubmit);
    resetButton.addEventListener("click", onResetDefaults);
    pdfTtfFileInput.addEventListener("change", onTtfFilePicked);
  }

  function render() {
    fontSizeInput.value = String(currentSync.fontSize);
    marginInput.value = String(currentSync.marginInches);
    pageSizeInput.value = currentSync.pageSize === "a4" ? "a4" : "letter";
    includeSpeakersInput.checked = Boolean(currentSync.includeSpeakers);
    titleModeInput.value = currentSync.titleMode === "minimal" ? "minimal" : "none";
    codeFontModeInput.value = currentSync.codeFontMode === "times" ? "times" : "mono";
    codeBlockStyleInput.value = currentSync.codeBlockStyle === "box" ? "box" : "indent";
    embedTimesTtfInput.checked = Boolean(currentSync.embedTimesTTF || currentSync.strictPdfEmbed);
    ttfFileName.textContent = currentLocal.pdfTimesTtfName || "No TTF selected";
  }

  async function onSubmit(event) {
    event.preventDefault();

    const nextSync = {
      fontSize: clampNumber(fontSizeInput.value, 8, 28, SYNC_DEFAULTS.fontSize),
      marginInches: clampNumber(marginInput.value, 0.5, 2, SYNC_DEFAULTS.marginInches),
      pageSize: pageSizeInput.value === "a4" ? "a4" : "letter",
      includeSpeakers: includeSpeakersInput.checked,
      titleMode: titleModeInput.value === "minimal" ? "minimal" : "none",
      includeTitle: titleModeInput.value === "minimal",
      codeFontMode: codeFontModeInput.value === "times" ? "times" : "mono",
      codeBlockStyle: codeBlockStyleInput.value === "box" ? "box" : "indent",
      embedTimesTTF: embedTimesTtfInput.checked,
      strictPdfEmbed: embedTimesTtfInput.checked,
      codeFont: codeFontModeInput.value === "times" ? "Times New Roman" : "Courier New",
      pdfTtfFileName: currentLocal.pdfTimesTtfName || ""
    };

    const nextLocal = { ...currentLocal };
    const selectedFile = pdfTtfFileInput.files && pdfTtfFileInput.files[0];

    if (selectedFile) {
      try {
        nextLocal.pdfTimesTtfBase64 = await readFileAsBase64(selectedFile);
        nextLocal.pdfTimesTtfName = selectedFile.name;
        nextSync.pdfTtfFileName = selectedFile.name;
      } catch (error) {
        showStatus(`Could not read TTF file: ${error?.message || "unknown error"}`, true);
        return;
      }
    }

    if (nextSync.embedTimesTTF && !nextLocal.pdfTimesTtfBase64) {
      showStatus(
        "Embed TTF is enabled but no font is loaded yet. Falling back to TimesRoman.",
        true
      );
    }

    try {
      await storageSyncSet(nextSync);
      await storageLocalSet(nextLocal);
      currentSync = nextSync;
      currentLocal = nextLocal;
      render();
      showStatus("Options saved.");
    } catch (error) {
      showStatus(`Failed to save options: ${error?.message || "unknown error"}`, true);
    }
  }

  async function onResetDefaults() {
    try {
      await storageSyncSet({ ...SYNC_DEFAULTS });
      await storageLocalSet({ ...LOCAL_DEFAULTS });
      currentSync = { ...SYNC_DEFAULTS };
      currentLocal = { ...LOCAL_DEFAULTS };
      pdfTtfFileInput.value = "";
      render();
      showStatus("Defaults restored.");
    } catch (error) {
      showStatus(`Failed to reset defaults: ${error?.message || "unknown error"}`, true);
    }
  }

  function onTtfFilePicked() {
    const selectedFile = pdfTtfFileInput.files && pdfTtfFileInput.files[0];
    ttfFileName.textContent = selectedFile
      ? selectedFile.name
      : currentLocal.pdfTimesTtfName || "No TTF selected";
  }

  async function readAllOptions() {
    const [syncStored, localStored] = await Promise.all([
      storageSyncGet(Object.keys(SYNC_DEFAULTS)),
      storageLocalGet(Object.keys(LOCAL_DEFAULTS))
    ]);

    const sync = { ...SYNC_DEFAULTS, ...(syncStored || {}) };
    const local = { ...LOCAL_DEFAULTS, ...(localStored || {}) };

    if (sync.strictPdfEmbed && !sync.embedTimesTTF) {
      sync.embedTimesTTF = true;
    }
    if (!sync.titleMode) {
      sync.titleMode = sync.includeTitle ? "minimal" : "none";
    }
    sync.includeTitle = sync.titleMode === "minimal";

    return { sync, local };
  }

  function storageSyncGet(keys) {
    return new Promise((resolve, reject) => {
      chrome.storage.sync.get(keys, (items) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(items || {});
      });
    });
  }

  function storageSyncSet(items) {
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
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(keys, (items) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(items || {});
      });
    });
  }

  function storageLocalSet(items) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(items, () => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve();
      });
    });
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const buffer = reader.result;
          if (!(buffer instanceof ArrayBuffer)) {
            reject(new Error("Invalid file buffer."));
            return;
          }
          resolve(arrayBufferToBase64(buffer));
        } catch (error) {
          reject(error);
        }
      };
      reader.onerror = () => reject(new Error("Unable to read file."));
      reader.readAsArrayBuffer(file);
    });
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = "";

    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const slice = bytes.subarray(offset, offset + chunkSize);
      binary += String.fromCharCode(...slice);
    }

    return btoa(binary);
  }

  function showStatus(message, isError) {
    statusNode.textContent = message;
    statusNode.style.color = isError ? "#7b1f1f" : "#234f2a";
  }

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, parsed));
  }
})();
