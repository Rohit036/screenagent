const API = window.SCREENSHOT_API_BASE || "http://127.0.0.1:8000";
const MAX_NAMING_EDGE = 1440;
const MAX_NAMING_BYTES = 10 * 1024 * 1024;

const preview = document.querySelector("#preview");
const status = document.querySelector("#status");
const filename = document.querySelector("#filename");
const suggestions = document.querySelector("#suggestions");
const retry = document.querySelector("#retry");
const save = document.querySelector("#save");
const cancel = document.querySelector("#cancel");

let imageBlob = null;
let lastSuggestion = null;
let busy = false;
let saved = false;

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function setBusy(value) {
  busy = value;
  filename.disabled = value || !imageBlob || saved;
  retry.disabled = value || saved;
  save.disabled = value || !imageBlob || saved;
  cancel.disabled = value || saved;
}

function safeFilename(value) {
  let name = String(value || "").trim().replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, "-");
  name = name.replace(/(?:\.png)+$/i, "").replace(/[. ]+$/g, "");
  name = Array.from(name).slice(0, 150).join("").replace(/[. ]+$/g, "");
  if (!name || /^\.+$/.test(name)) name = "screenshot";
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = `_${name}`;
  return `${name}.png`;
}

async function errorMessage(response) {
  let detail = `HTTP ${response.status}`;
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") detail = body.detail;
  } catch {
    // Keep the HTTP fallback.
  }
  return detail;
}

async function downscaleForNaming(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const edge = Math.max(bitmap.width, bitmap.height);
    if (edge <= MAX_NAMING_EDGE && blob.size <= MAX_NAMING_BYTES) return blob;
    const scale = Math.min(1, MAX_NAMING_EDGE / edge);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not resize the screenshot.");
    context.drawImage(bitmap, 0, 0, width, height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Could not resize the screenshot."))),
        "image/png",
      );
    });
  } finally {
    bitmap.close();
  }
}

function renderSuggestions(names) {
  suggestions.replaceChildren();
  if (!names.length) {
    suggestions.hidden = true;
    return;
  }
  suggestions.hidden = false;
  for (const name of names) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "suggestion";
    button.textContent = name;
    button.addEventListener("click", () => {
      filename.value = name;
      filename.focus();
      for (const item of suggestions.querySelectorAll(".suggestion")) {
        item.classList.toggle("active", item === button);
      }
    });
    suggestions.append(button);
  }
}

async function requestNaming() {
  if (!imageBlob || busy) return;
  retry.hidden = true;
  suggestions.replaceChildren();
  suggestions.hidden = true;
  lastSuggestion = null;
  setBusy(true);
  setStatus("Asking DeepSeek for filename ideas…");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const namingBlob = await downscaleForNaming(imageBlob);
    if (namingBlob.size > MAX_NAMING_BYTES) throw new Error("Screenshot exceeds the 10 MiB naming limit.");
    const response = await fetch(`${API}/api/suggest-name`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: namingBlob,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(await errorMessage(response));
    const result = await response.json();
    const names = Array.isArray(result.suggested_names)
      ? result.suggested_names
          .filter((name) => typeof name === "string" && name.trim())
          .map((name) => name.trim())
          .slice(0, 3)
      : [];
    if (!names.length && typeof result.suggested_name === "string" && result.suggested_name.trim()) {
      names.push(result.suggested_name.trim());
    }
    if (!names.length) throw new Error("Naming service returned no usable suggestions.");
    const description = typeof result.description === "string" ? result.description.trim() : "";
    const tags = Array.isArray(result.tags)
      ? result.tags.filter((tag) => typeof tag === "string" && tag.trim()).map((tag) => tag.trim()).slice(0, 5)
      : [];
    lastSuggestion = description ? { description, tags } : null;
    filename.value = names[0];
    renderSuggestions(names);
    setStatus(
      names.length > 1
        ? `${names.length} names suggested by DeepSeek. Pick one or edit.`
        : "Name suggested by DeepSeek. Edit it if you like.",
    );
  } catch (error) {
    const reason = error.name === "AbortError" ? "Naming service timed out." : error.message;
    retry.hidden = false;
    setStatus(`${reason} You can still edit the name and save.`, true);
  } finally {
    clearTimeout(timeout);
    setBusy(false);
    filename.disabled = saved;
    if (!saved) filename.focus();
  }
}

async function appendNote(name) {
  try {
    const response = await fetch(`${API}/api/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: name,
        description: lastSuggestion.description,
        tags: lastSuggestion.tags,
      }),
    });
    if (!response.ok) return { error: await errorMessage(response) };
    return await response.json();
  } catch (error) {
    return { error: error.name === "AbortError" ? "The notes request timed out." : error.message };
  }
}

async function saveScreenshot() {
  if (busy || saved || !imageBlob) return;
  saved = false;
  setBusy(true);
  setStatus("Saving screenshot…");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const requested = safeFilename(filename.value);
    const response = await fetch(`${API}/api/save-screenshot?filename=${encodeURIComponent(requested)}`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: imageBlob,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(await errorMessage(response));
    const result = await response.json();
    const savedName = typeof result.filename === "string" && result.filename ? result.filename : requested;
    let noteError = null;
    if (lastSuggestion) {
      const note = await appendNote(savedName);
      if (!note.file) noteError = note.error || "the notes service did not confirm the entry.";
    }
    saved = true;
    filename.value = savedName;
    setStatus(
      noteError
        ? `Saved ${savedName}, but the note failed (${noteError}). Agent triage started.`
        : `Saved ${savedName}. Agent triage started.`,
      Boolean(noteError),
    );
    save.disabled = true;
    filename.disabled = true;
    cancel.disabled = true;
    setTimeout(() => window.close(), noteError ? 2400 : 650);
  } catch (error) {
    const reason = error.name === "AbortError" ? "Saving timed out." : error.message;
    setStatus(`Could not save the screenshot: ${reason}`, true);
  } finally {
    clearTimeout(timeout);
    if (!saved) setBusy(false);
  }
}

retry.addEventListener("click", () => requestNaming());
save.addEventListener("click", () => saveScreenshot());
cancel.addEventListener("click", () => {
  if (!busy && !saved) window.close();
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    if (!busy && !saved) window.close();
  }
});

(async () => {
  setBusy(true);
  try {
    const payload = await window.desktop.review.get();
    if (!payload?.dataUrl) throw new Error("No screenshot was received.");
    preview.src = payload.dataUrl;
    imageBlob = await (await fetch(payload.dataUrl)).blob();
    setStatus("Asking DeepSeek for filename ideas…");
    setBusy(false);
    requestNaming();
  } catch (error) {
    setBusy(true);
    setStatus(`Could not load the screenshot: ${error.message}`, true);
  }
})();
