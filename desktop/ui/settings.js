const form = document.querySelector("#settings-form");
const apiKey = document.querySelector("#api-key");
const model = document.querySelector("#model");
const baseUrl = document.querySelector("#base-url");
const keyNote = document.querySelector("#key-note");
const statusText = document.querySelector("#status-text");
const save = document.querySelector("#save");
const removeKey = document.querySelector("#remove-key");
const close = document.querySelector("#close");
const advanced = document.querySelector("#advanced");
const finePrint = document.querySelector("#fine-print");

function setStatus(message, tone = "") {
  statusText.textContent = message;
  statusText.className = `status${tone ? ` ${tone}` : ""}`;
}

function applyInfo(info) {
  model.value = info.model || "";
  baseUrl.value = info.baseUrl || "";
  if (info.model || info.baseUrl) advanced.open = true;
  apiKey.value = "";
  if (info.hasKey) {
    apiKey.placeholder = "Saved key — enter a new one to replace";
    keyNote.textContent = "A key saved in this app is active. Leave this blank to keep it, or paste a new key to replace it.";
    removeKey.hidden = false;
  } else if (info.namingConfigured) {
    apiKey.placeholder = "Using DEEPSEEK_API_KEY from .env";
    keyNote.textContent = "The agent is currently reading a key from .env. Enter a key here to override it.";
    removeKey.hidden = true;
  } else {
    apiKey.placeholder = "sk-…";
    keyNote.textContent = "Enter your DeepSeek API key, or point Advanced at another OpenAI-compatible vision/tool endpoint.";
    removeKey.hidden = true;
  }
  if (info.hasKey) setStatus("The saved API key is active.", "ok");
  else if (info.namingConfigured) setStatus("Using the DEEPSEEK_API_KEY from .env.", "");
  else setStatus("No API key is configured.", "error");
  finePrint.textContent = info.encrypted
    ? "Stored encrypted in the local app settings via the operating system keychain. It is passed only to the local backend."
    : "Stored in the local app settings file. Encryption is unavailable in this environment; keep the file private.";
  window.__settings = info;
}

async function loadSettings() {
  try {
    applyInfo(await window.desktop.settings.get());
  } catch (error) {
    setStatus(`Could not read settings: ${error.message}`, "error");
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    apiKey: apiKey.value.trim(),
    model: model.value.trim(),
    baseUrl: baseUrl.value.trim(),
  };
  save.disabled = true;
  removeKey.disabled = true;
  setStatus("Saving and restarting the local agent…");
  try {
    const result = await window.desktop.settings.save(payload);
    applyInfo(result);
    if (result.ok) {
      setStatus("Saved. The local backend restarted with these settings.", "ok");
    } else {
      setStatus(result.error || "Could not save settings.", "error");
    }
  } catch (error) {
    setStatus(`Could not save settings: ${error.message}`, "error");
  } finally {
    save.disabled = false;
    removeKey.disabled = false;
  }
});

removeKey.addEventListener("click", async () => {
  if (!window.confirm("Remove the saved key? If .env has a key, the agent will fall back to it.")) return;
  save.disabled = true;
  removeKey.disabled = true;
  setStatus("Removing the saved key and restarting the local agent…");
  try {
    const result = await window.desktop.settings.save({
      clearKey: true,
      model: model.value.trim(),
      baseUrl: baseUrl.value.trim(),
    });
    applyInfo(result);
    if (result.ok) setStatus("Saved key removed. The local backend restarted.", "ok");
    else setStatus(result.error || "Could not remove the key.", "error");
  } catch (error) {
    setStatus(`Could not remove the key: ${error.message}`, "error");
  } finally {
    save.disabled = false;
    removeKey.disabled = false;
  }
});

close.addEventListener("click", () => window.desktop.settings.close());
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.desktop.settings.close();
});

loadSettings();
