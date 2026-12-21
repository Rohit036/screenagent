const dim = document.querySelector("#dim");
const selection = document.querySelector("#selection");
const hint = document.querySelector("#hint");
const cancelButton = document.querySelector("#cancel");
const message = document.querySelector("#message");

let dragging = false;
let submitting = false;
let startX = 0;
let startY = 0;
let startScreenX = 0;
let startScreenY = 0;
let currentScreenX = 0;
let currentScreenY = 0;
let rect = null;

function showMessage(text) {
  message.textContent = text;
  message.hidden = false;
}

function clampClient(value, max) {
  return Math.max(0, Math.min(max, value));
}

function screenPoint(event, fallbackX, fallbackY) {
  // screenX/screenY are in display DIPs; the main process maps them onto the
  // captured display image so scale and menu-bar offsets do not matter here.
  return {
    x: Number.isFinite(event.screenX) ? event.screenX : window.screenX + fallbackX,
    y: Number.isFinite(event.screenY) ? event.screenY : window.screenY + fallbackY,
  };
}

function updateSelection(clientX, clientY, screenX, screenY) {
  const left = Math.min(clientX, startX);
  const top = Math.min(clientY, startY);
  selection.style.left = `${left}px`;
  selection.style.top = `${top}px`;
  selection.style.width = `${Math.abs(clientX - startX)}px`;
  selection.style.height = `${Math.abs(clientY - startY)}px`;
  rect = { left, top, width: Math.abs(clientX - startX), height: Math.abs(clientY - startY) };
  currentScreenX = screenX;
  currentScreenY = screenY;
}

function resetSelection() {
  dragging = false;
  rect = null;
  currentScreenX = 0;
  currentScreenY = 0;
  selection.hidden = true;
  dim.hidden = false;
  hint.hidden = false;
}

function submitSelection() {
  if (submitting || !rect || rect.width < 8 || rect.height < 8) {
    if (rect && (rect.width < 8 || rect.height < 8)) resetSelection();
    return;
  }
  submitting = true;
  const left = Math.min(startScreenX, currentScreenX);
  const top = Math.min(startScreenY, currentScreenY);
  const width = Math.abs(currentScreenX - startScreenX);
  const height = Math.abs(currentScreenY - startScreenY);
  if (width < 8 || height < 8) {
    submitting = false;
    resetSelection();
    return;
  }
  hint.hidden = true;
  selection.hidden = true;
  dim.hidden = true;
  showMessage("Capturing…");
  window.desktop.capture.submit({ x: left, y: top, width, height });
}

function onPointerDown(event) {
  if (submitting || event.button !== 0 || event.target?.closest?.("button")) return;
  event.preventDefault();
  dragging = true;
  startX = clampClient(event.clientX, window.innerWidth);
  startY = clampClient(event.clientY, window.innerHeight);
  const point = screenPoint(event, startX, startY);
  startScreenX = point.x;
  startScreenY = point.y;
  hint.hidden = true;
  dim.hidden = true;
  selection.hidden = false;
  updateSelection(startX, startY, startScreenX, startScreenY);
}

function onPointerMove(event) {
  if (!dragging) return;
  const x = clampClient(event.clientX, window.innerWidth);
  const y = clampClient(event.clientY, window.innerHeight);
  const point = screenPoint(event, x, y);
  updateSelection(x, y, point.x, point.y);
}

function onPointerUp(event) {
  if (!dragging) return;
  event.preventDefault();
  dragging = false;
  const x = clampClient(event.clientX, window.innerWidth);
  const y = clampClient(event.clientY, window.innerHeight);
  const point = screenPoint(event, x, y);
  updateSelection(x, y, point.x, point.y);
  submitSelection();
}

window.addEventListener("pointerdown", onPointerDown);
window.addEventListener("pointermove", onPointerMove);
window.addEventListener("pointerup", onPointerUp);
window.addEventListener("pointercancel", resetSelection);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    window.desktop.capture.cancel();
  }
});
window.addEventListener("contextmenu", (event) => event.preventDefault());
cancelButton.addEventListener("click", (event) => {
  event.stopPropagation();
  window.desktop.capture.cancel();
});
