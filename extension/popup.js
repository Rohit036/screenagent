const STREAM_URL = "http://127.0.0.1:8000/api/stream-name";
const NOTES_URL = "http://127.0.0.1:8000/api/notes";
const SAVE_URL = "http://127.0.0.1:8000/api/save-screenshot";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_NAMING_EDGE = 1440;
const CROP_WINDOW = { type: "popup", width: 1100, height: 820 };
// Demo recording aid: reveal streamed note text at a fixed pace. Set enabled to
// false (and reload the extension) to restore the natural, faster stream.
const DEMO_PACING = { enabled: true, charsPerSecond: 70 };
const NOTE_TICK_MS = 30;

const preview = document.querySelector("#preview");
const placeholder = document.querySelector("#placeholder");
const placeholderText = document.querySelector("#placeholder-text");
const spinner = document.querySelector("#spinner");
const captureOptions = document.querySelector("#capture-options");
const intro = document.querySelector("#intro");
const review = document.querySelector("#review");
const regionButton = document.querySelector("#region");
const fullButton = document.querySelector("#full");
const filename = document.querySelector("#filename");
const suggestions = document.querySelector("#suggestions");
const liveNote = document.querySelector("#live-note");
const noteText = document.querySelector("#note-text");
const liveTags = document.querySelector("#live-tags");
const status = document.querySelector("#status");
const retry = document.querySelector("#retry");
const save = document.querySelector("#save");
const retake = document.querySelector("#retake");
const cancel = document.querySelector("#cancel");

let imageUrl = null;
let lastSuggestion = null;
let busy = false;
let downloadStarted = false;
let closing = false;
let captureMode = "full";
const notePacer = { target: "", shown: 0, timer: null };

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function setPlaceholder(message, spinning = false) {
  placeholderText.textContent = message;
  spinner.hidden = !spinning;
}

function setBusy(value) {
  busy = value;
  filename.disabled = value || !imageUrl || closing;
  save.disabled = value || !imageUrl || downloadStarted || closing;
  retake.disabled = value || !imageUrl || closing;
  retry.disabled = value || closing;
  regionButton.disabled = value || closing;
  fullButton.disabled = value || closing;
  cancel.disabled = closing;
}

function safeFilename(value) {
  let name = value.trim().replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, "-");
  name = name.replace(/(?:\.png)+$/i, "").replace(/[. ]+$/g, "");
  name = Array.from(name).slice(0, 150).join("").replace(/[. ]+$/g, "");
  if (!name || /^\.+$/.test(name)) name = "screenshot";
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = `_${name}`;
  return `${name}.png`;
}

async function downscaleForNaming(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const edge = Math.max(bitmap.width, bitmap.height);
    if (edge <= MAX_NAMING_EDGE) return blob;
    const scale = MAX_NAMING_EDGE / edge;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not resize the screenshot.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((resized) => {
        if (resized) resolve(resized);
        else reject(new Error("Could not resize the screenshot."));
      }, "image/png");
    });
  } finally {
    bitmap.close();
  }
}

function stopNotePacer() {
  if (notePacer.timer !== null) {
    clearInterval(notePacer.timer);
    notePacer.timer = null;
  }
}

function resetNotePacer() {
  stopNotePacer();
  notePacer.target = "";
  notePacer.shown = 0;
}

function startNotePacer() {
  if (!DEMO_PACING.enabled || notePacer.timer !== null || !notePacer.target) return;
  const charactersPerTick = Math.max(
    1,
    Math.round((DEMO_PACING.charsPerSecond * NOTE_TICK_MS) / 1000),
  );
  notePacer.timer = setInterval(() => {
    if (notePacer.shown >= notePacer.target.length) {
      stopNotePacer();
      return;
    }
    notePacer.shown = Math.min(notePacer.target.length, notePacer.shown + charactersPerTick);
    noteText.textContent = notePacer.target.slice(0, notePacer.shown);
    if (notePacer.shown >= notePacer.target.length) stopNotePacer();
  }, NOTE_TICK_MS);
}

function appendNoteDelta(text, replace) {
  if (!DEMO_PACING.enabled) {
    noteText.textContent = replace ? text : noteText.textContent + text;
    liveNote.hidden = false;
    return;
  }
  if (replace) {
    notePacer.target = text;
    notePacer.shown = 0;
    noteText.textContent = "";
  } else {
    notePacer.target += text;
  }
  liveNote.hidden = false;
  startNotePacer();
}

function setNoteText(text) {
  if (!DEMO_PACING.enabled) {
    noteText.textContent = text;
    liveNote.hidden = !text;
    return;
  }
  if (text.startsWith(notePacer.target)) {
    notePacer.target = text;
  } else if (notePacer.target.startsWith(text)) {
    notePacer.target = text;
    notePacer.shown = Math.min(notePacer.shown, text.length);
    noteText.textContent = text.slice(0, notePacer.shown);
  } else {
    notePacer.target = text;
    notePacer.shown = 0;
    noteText.textContent = "";
  }
  liveNote.hidden = !text;
  startNotePacer();
}

function clearNote() {
  resetNotePacer();
  liveNote.hidden = true;
  noteText.textContent = "";
  liveTags.replaceChildren();
  liveTags.hidden = true;
}

function renderTags(tags) {
  liveTags.replaceChildren();
  for (const tag of tags) {
    const chip = document.createElement("span");
    chip.className = "tag-chip";
    chip.textContent = tag;
    liveTags.append(chip);
  }
  liveTags.hidden = tags.length === 0;
}

function handleStreamEvent(event) {
  if (!event || typeof event !== "object") return false;
  if (event.type === "attempt") {
    if (event.attempt > 1) {
      clearNote();
      clearSuggestions();
    }
    return false;
  }
  if (event.type === "delta" && event.field === "description" && typeof event.text === "string") {
    appendNoteDelta(event.text, Boolean(event.replace));
    return false;
  }
  if (event.type === "status") {
    if (event.value === "validating") setStatus("Checking the response format…");
    else if (event.value === "retrying") setStatus("Response format was off; retrying…");
    return false;
  }
  if (event.type === "result") {
    const data = event.data || {};
    const names = Array.isArray(data.filenames)
      ? data.filenames
          .filter((name) => typeof name === "string" && name.trim())
          .map((name) => name.trim())
          .slice(0, 3)
      : [];
    if (!names.length) throw new Error("Naming service returned no usable suggestions.");
    const description = typeof data.description === "string" ? data.description.trim() : "";
    const tags = Array.isArray(data.tags)
      ? data.tags.filter((tag) => typeof tag === "string" && tag.trim()).map((tag) => tag.trim()).slice(0, 5)
      : [];
    lastSuggestion = description ? { description, tags } : null;
    filename.value = names[0];
    renderSuggestions(names);
    if (description) {
      setNoteText(description);
    } else {
      clearNote();
    }
    renderTags(tags);
    setStatus(
      names.length > 1
        ? `${names.length} names suggested by DeepSeek. Pick one or edit.`
        : "Name suggested by DeepSeek. Edit it if you like.",
    );
    return true;
  }
  if (event.type === "error") {
    throw new Error(event.detail || "Naming failed.");
  }
  return false;
}

function clearSuggestions() {
  suggestions.replaceChildren();
  suggestions.hidden = true;
}

function renderSuggestions(names) {
  clearSuggestions();
  if (names.length < 2) return;
  for (const name of names) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "suggestion";
    chip.textContent = name;
    chip.title = `Use “${name}”`;
    chip.addEventListener("click", () => {
      filename.value = name;
      setStatus("Name selected. Edit it if you like.");
    });
    suggestions.append(chip);
  }
  suggestions.hidden = false;
}

async function requestSuggestion() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  retry.hidden = true;
  clearSuggestions();
  clearNote();
  lastSuggestion = null;
  try {
    const original = await (await fetch(imageUrl)).blob();
    let blob = original;
    try {
      blob = await downscaleForNaming(original);
    } catch {
      // If resizing is unavailable, fall back to uploading the original capture.
      blob = original;
    }
    if (blob.size > MAX_IMAGE_BYTES) throw new Error("This screenshot exceeds the backend's 10 MiB limit.");
    const response = await fetch(STREAM_URL, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: blob,
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = `Naming service returned HTTP ${response.status}.`;
      try {
        const body = await response.json();
        if (typeof body?.detail === "string") detail = body.detail;
      } catch {
        // Keep the HTTP fallback when the error body is not JSON.
      }
      throw new Error(detail);
    }
    if (!response.body) throw new Error("Naming service returned an empty response.");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawResult = false;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) sawResult = handleStreamEvent(JSON.parse(line)) || sawResult;
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) sawResult = handleStreamEvent(JSON.parse(buffer.trim())) || sawResult;
    if (!sawResult) throw new Error("Naming service ended without a result.");
  } catch (error) {
    controller.abort();
    clearSuggestions();
    clearNote();
    lastSuggestion = null;
    retry.hidden = false;
    const reason = error.name === "AbortError" ? "Naming service timed out." : error.message;
    setStatus(`${reason} You can still edit the name and save.`, true);
  } finally {
    clearTimeout(timeout);
  }
}

function resetReview() {
  imageUrl = null;
  downloadStarted = false;
  filename.value = "screenshot";
  retry.hidden = true;
  preview.hidden = true;
  preview.removeAttribute("src");
  placeholder.hidden = false;
  clearSuggestions();
  clearNote();
  lastSuggestion = null;
}

async function showImage(dataUrl, mode) {
  captureMode = mode;
  captureOptions.hidden = true;
  intro.hidden = true;
  review.hidden = false;
  imageUrl = dataUrl;
  preview.src = dataUrl;
  preview.hidden = false;
  placeholder.hidden = true;
  setStatus("Asking DeepSeek for a note and filename ideas…");
  await requestSuggestion();
}

async function captureFull() {
  if (busy) return;
  setBusy(true);
  resetReview();
  setPlaceholder("Capturing your tab…", true);
  setStatus("Capturing the visible tab…");
  try {
    try {
      await chrome.storage.local.remove(["pendingCapture", "pendingCropSource"]);
    } catch {
      // Storage cleanup is optional for a full capture.
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.windowId == null) throw new Error("No active tab found.");
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    await showImage(shot, "full");
  } catch (error) {
    setPlaceholder("Unable to capture this tab.");
    review.hidden = true;
    intro.hidden = false;
    captureOptions.hidden = false;
    setStatus(`Capture failed: ${error.message} Try another tab or check Chrome's permissions.`, true);
  } finally {
    setBusy(false);
  }
}

async function captureRegion() {
  if (busy) return;
  setBusy(true);
  resetReview();
  setPlaceholder("Preparing region selection…", true);
  setStatus("Capturing the page for region selection…");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.windowId == null) throw new Error("No active tab found.");
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    await chrome.storage.local.set({ pendingCapture: shot, pendingCropSource: shot });
    await chrome.windows.create({ url: chrome.runtime.getURL("crop.html"), ...CROP_WINDOW });
    window.close();
  } catch (error) {
    setPlaceholder("Unable to capture this tab.");
    review.hidden = true;
    intro.hidden = false;
    captureOptions.hidden = false;
    setStatus(`Could not start region selection: ${error.message}`, true);
    setBusy(false);
  }
}

async function reselectRegion() {
  if (busy) return;
  setBusy(true);
  try {
    const { pendingCropSource } = await chrome.storage.local.get("pendingCropSource");
    if (!pendingCropSource) {
      setStatus("The original capture is no longer available. Close this window and capture again.", true);
      setBusy(false);
      return;
    }
    await chrome.storage.local.set({ pendingCapture: pendingCropSource });
    await chrome.windows.create({ url: chrome.runtime.getURL("crop.html"), ...CROP_WINDOW });
    window.close();
  } catch (error) {
    setStatus(`Could not reopen region selection: ${error.message}`, true);
    setBusy(false);
  }
}

async function appendNote(name) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(NOTES_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: name,
        description: lastSuggestion.description,
        tags: lastSuggestion.tags,
      }),
      signal: controller.signal,
      keepalive: true,
    });
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const body = await response.json();
        if (typeof body?.detail === "string") detail = body.detail;
      } catch {
        // Keep the HTTP fallback when the error body is not JSON.
      }
      return { error: detail };
    }
    const result = await response.json();
    return {
      file: typeof result.file === "string" && result.file ? result.file : "screenshot-notes.md",
    };
  } catch (error) {
    return { error: error.name === "AbortError" ? "request timed out" : "request failed" };
  } finally {
    clearTimeout(timeout);
  }
}

async function init() {
  let stored = {};
  try {
    stored = await chrome.storage.local.get(["pendingCapture", "pendingCropSource"]);
  } catch {
    // Fall through to the chooser if storage is unavailable.
  }

  if (stored.pendingCapture) {
    try {
      await chrome.storage.local.remove("pendingCapture");
    } catch {
      // A stale copy is harmless if the image is already in memory.
    }
    setBusy(true);
    resetReview();
    try {
      await showImage(stored.pendingCapture, "region");
    } finally {
      setBusy(false);
    }
    return;
  }

  try {
    await chrome.storage.local.remove(["pendingCapture", "pendingCropSource"]);
  } catch {
    // Ignore cleanup failures.
  }
  captureMode = "full";
  review.hidden = true;
  intro.hidden = false;
  captureOptions.hidden = false;
  setBusy(false);
  setPlaceholder("Choose region or full screenshot.");
  setStatus("Choose how to capture this tab.");
}

regionButton.addEventListener("click", captureRegion);
fullButton.addEventListener("click", captureFull);
retake.addEventListener("click", async () => {
  if (busy) return;
  if (captureMode === "region") await reselectRegion();
  else await captureFull();
});
retry.addEventListener("click", async () => {
  if (busy || !imageUrl) return;
  setBusy(true);
  setStatus("Asking DeepSeek for a note and filename ideas…");
  await requestSuggestion();
  setBusy(false);
});
cancel.addEventListener("click", () => window.close());
save.addEventListener("click", async () => {
  if (busy || !imageUrl || downloadStarted) return;
  setBusy(true);
  setStatus("Saving screenshot…");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const blob = await (await fetch(imageUrl)).blob();
    const requested = safeFilename(filename.value);
    const response = await fetch(`${SAVE_URL}?filename=${encodeURIComponent(requested)}`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: blob,
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = `Saving service returned HTTP ${response.status}.`;
      try {
        const body = await response.json();
        if (typeof body?.detail === "string") detail = body.detail;
      } catch {
        // Keep the HTTP fallback when the error body is not JSON.
      }
      throw new Error(detail);
    }
    const saved = await response.json();
    const savedName = typeof saved.filename === "string" && saved.filename ? saved.filename : requested;
    const folder = typeof saved.folder === "string" ? saved.folder : "";
    downloadStarted = true;
    const location = folder ? ` to ${folder}` : "";
    let noteError = null;

    if (lastSuggestion) {
      const note = await appendNote(savedName);
      if (note.file) setStatus(`Screenshot saved${location}. Note appended.`);
      else {
        noteError = note.error;
        setStatus(`Screenshot saved${location}, but the note failed (${noteError}).`, true);
      }
    } else {
      setStatus(`Screenshot saved${location}.`);
    }

    closing = true;
    setTimeout(() => window.close(), noteError ? 2500 : 800);
  } catch (error) {
    setStatus(`Could not save the screenshot: ${error.message}`, true);
  } finally {
    clearTimeout(timeout);
    setBusy(false);
  }
});

init();
