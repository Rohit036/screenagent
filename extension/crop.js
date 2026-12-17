const shot = document.querySelector("#shot");
const stage = document.querySelector("#stage");
const selectionEl = document.querySelector("#selection");
const dimensions = document.querySelector("#dimensions");
const use = document.querySelector("#use");
const cancel = document.querySelector("#cancel");

const MIN_SELECTION = 5;
const REVIEW_WINDOW = { type: "popup", width: 400, height: 700 };
let start = null;
let selection = null;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function imageRatios() {
  const rect = shot.getBoundingClientRect();
  return {
    rect,
    x: shot.naturalWidth / rect.width,
    y: shot.naturalHeight / rect.height,
  };
}

function clearSelection() {
  start = null;
  selection = null;
  selectionEl.hidden = true;
  use.disabled = true;
  dimensions.classList.remove("error");
  dimensions.textContent = "Drag to select an area";
}

function updateSelection() {
  if (!selection || selection.w < 2 || selection.h < 2) {
    selectionEl.hidden = true;
    use.disabled = true;
    dimensions.textContent = "Drag to select an area";
    return;
  }
  const { rect, x, y } = imageRatios();
  const stageRect = stage.getBoundingClientRect();
  selectionEl.style.left = `${rect.left - stageRect.left + selection.x}px`;
  selectionEl.style.top = `${rect.top - stageRect.top + selection.y}px`;
  selectionEl.style.width = `${selection.w}px`;
  selectionEl.style.height = `${selection.h}px`;
  selectionEl.hidden = false;
  use.disabled = selection.w < MIN_SELECTION || selection.h < MIN_SELECTION;
  dimensions.textContent = `${Math.round(selection.w * x)} × ${Math.round(selection.h * y)} px`;
}

function onPointerDown(event) {
  if (event.button !== 0) return;
  const { rect } = imageRatios();
  const x = clamp(event.clientX - rect.left, 0, rect.width);
  const y = clamp(event.clientY - rect.top, 0, rect.height);
  start = { x, y };
  selection = { x, y, w: 0, h: 0 };
  shot.setPointerCapture?.(event.pointerId);
  event.preventDefault();
  updateSelection();
}

function onPointerMove(event) {
  if (!start) return;
  const { rect } = imageRatios();
  const x = clamp(event.clientX - rect.left, 0, rect.width);
  const y = clamp(event.clientY - rect.top, 0, rect.height);
  selection = {
    x: Math.min(start.x, x),
    y: Math.min(start.y, y),
    w: Math.abs(x - start.x),
    h: Math.abs(y - start.y),
  };
  updateSelection();
}

function onPointerUp(event) {
  if (!start) return;
  start = null;
  shot.releasePointerCapture?.(event.pointerId);
  if (!selection || selection.w < MIN_SELECTION || selection.h < MIN_SELECTION) {
    clearSelection();
    return;
  }
  updateSelection();
}

async function useSelection() {
  if (!selection || selection.w < MIN_SELECTION || selection.h < MIN_SELECTION) return;
  use.disabled = true;
  dimensions.classList.remove("error");
  dimensions.textContent = "Preparing selection…";
  try {
    const { x, y } = imageRatios();
    const sourceX = clamp(Math.round(selection.x * x), 0, shot.naturalWidth - 1);
    const sourceY = clamp(Math.round(selection.y * y), 0, shot.naturalHeight - 1);
    const width = Math.max(1, Math.min(shot.naturalWidth - sourceX, Math.round(selection.w * x)));
    const height = Math.max(1, Math.min(shot.naturalHeight - sourceY, Math.round(selection.h * y)));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not crop the screenshot.");
    context.drawImage(shot, sourceX, sourceY, width, height, 0, 0, width, height);

    const cropped = canvas.toDataURL("image/png");
    await chrome.storage.local.set({ pendingCapture: cropped });

    // Chrome cannot reopen the toolbar popup, so show the usual review UI in a
    // fresh popup-sized window instead of resizing this crop window. Close the
    // crop window explicitly so it never lingers behind the review.
    const current = await chrome.windows.getCurrent();
    await chrome.windows.create({
      url: chrome.runtime.getURL("popup.html"),
      ...REVIEW_WINDOW,
      focused: true,
    });
    try {
      await chrome.windows.remove(current.id);
    } catch {
      window.close();
    }
  } catch (error) {
    dimensions.textContent = `Could not crop: ${error.message}`;
    dimensions.classList.add("error");
    use.disabled = false;
  }
}

async function cancelCrop() {
  try {
    await chrome.storage.local.remove(["pendingCapture", "pendingCropSource"]);
  } catch {
    // Closing the window is the priority.
  }
  window.close();
}

async function init() {
  let stored = {};
  try {
    stored = await chrome.storage.local.get("pendingCapture");
  } catch {
    // Show the empty state below.
  }
  if (!stored.pendingCapture) {
    dimensions.textContent = "No screenshot to crop. Close this window and try again.";
    dimensions.classList.add("error");
    return;
  }

  shot.src = stored.pendingCapture;
  try {
    await shot.decode();
  } catch {
    dimensions.textContent = "Could not load the screenshot. Close this window and try again.";
    dimensions.classList.add("error");
    return;
  }
  dimensions.textContent = `${shot.naturalWidth} × ${shot.naturalHeight} px — drag to select`;
}

shot.addEventListener("pointerdown", onPointerDown);
shot.addEventListener("pointermove", onPointerMove);
shot.addEventListener("pointerup", onPointerUp);
shot.addEventListener("pointercancel", onPointerUp);
use.addEventListener("click", useSelection);
cancel.addEventListener("click", cancelCrop);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") cancelCrop();
});
window.addEventListener("resize", clearSelection);
window.addEventListener("contextmenu", (event) => event.preventDefault());

init();
