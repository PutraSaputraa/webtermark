import { mountThumbnail } from "./pdf-renderer.js";
import { element, makeButton, openDialog } from "./tool-ui.js";

const windowSize = 24;

export function createPageGrid(host, makeCard, describe = entry => entry) {
  const picker = element("div", "page-window page-nav");
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Navigasi kelompok halaman");
  const previous = makeButton("Kelompok halaman sebelumnya", "chevron-left", "icon-button");
  const next = makeButton("Kelompok halaman berikutnya", "chevron-right", "icon-button");
  const label = element("span");
  label.setAttribute("aria-live", "polite");
  picker.append(previous, label, next);
  const grid = element("div", "page-grid");
  grid.setAttribute("role", "list");
  grid.setAttribute("aria-label", "Halaman PDF");
  host.append(picker, grid);

  const cards = new Map();
  let items = [];
  let windowIndex = 0;
  let active = false;

  function removeCard(key, card) {
    card.destroy();
    card.element.remove();
    cards.delete(key);
  }

  function render() {
    if (!active) return;
    const windows = Math.max(1, Math.ceil(items.length / windowSize));
    windowIndex = Math.min(windowIndex, windows - 1);
    const start = windowIndex * windowSize;
    const entries = items.slice(start, start + windowSize);
    const visible = new Set(entries.map(entry => entry.id));
    picker.hidden = windows === 1;
    previous.disabled = windowIndex === 0;
    next.disabled = windowIndex + 1 >= windows;
    label.textContent = `Posisi ${start + 1}–${start + entries.length} dari ${items.length}`;

    for (const [key, card] of cards) {
      if (!visible.has(key)) removeCard(key, card);
    }
    for (const [index, entry] of entries.entries()) {
      const view = describe(entry, start + index);
      let card = cards.get(view.id);
      if (!card) {
        card = makeCard(view);
        card.element.setAttribute("role", "listitem");
        cards.set(view.id, card);
      }
      card.element.setAttribute("aria-posinset", start + index + 1);
      card.element.setAttribute("aria-setsize", items.length);
      card.update(view, start + index, items.length);
      if (grid.children[index] !== card.element) grid.insertBefore(card.element, grid.children[index] ?? null);
    }
  }

  previous.addEventListener("click", () => { windowIndex -= 1; render(); });
  next.addEventListener("click", () => { windowIndex += 1; render(); });

  return {
    element: grid,
    set(entries, { reset = false } = {}) {
      items = entries;
      if (reset) windowIndex = 0;
      render();
    },
    setActive(value) {
      if (active === value) return;
      active = value;
      if (active) render();
      else {
        for (const [key, card] of cards) removeCard(key, card);
      }
    },
    show(id, selector) {
      const index = items.findIndex(item => item.id === id);
      if (index < 0) return;
      windowIndex = Math.floor(index / windowSize);
      render();
      if (selector) {
        const card = cards.get(id)?.element;
        const control = card?.querySelector(selector);
        (control?.disabled ? card.querySelector("[data-drag-handle]") : control)?.focus();
      }
    },
  };
}

export function createPageCard({ actions = [], onSelect, onPreview, reorder = false, thumbnail = mountThumbnail }) {
  const card = element("article", "page-card");
  const header = element("div", "tile-heading");
  const choice = element("label", "page-choice");
  const check = element("input");
  check.type = "checkbox";
  const position = element("span", "tile-position");
  choice.append(check, position);
  header.append(choice);

  let handle;
  if (reorder) {
    handle = makeButton("Pindahkan halaman", "grip", "icon-button drag-handle");
    handle.dataset.dragHandle = "";
    header.append(handle);
  }

  const preview = makeButton("Pratinjau halaman", null, "thumbnail-button");
  const image = element("span", "thumbnail-image");
  preview.replaceChildren(image);
  const details = element("div", "tile-details");
  const source = element("span", "tile-source");
  const badge = element("span", "tile-badge");
  details.append(source, badge);
  card.append(header, preview, details);
  const toolbar = element("div", "tile-actions");
  const buttons = actions.map(action => makeButton(action.label, action.icon, "icon-button"));
  for (const [index, button] of buttons.entries()) {
    button.dataset.action = actions[index].name;
    toolbar.append(button);
  }
  if (buttons.length) card.append(toolbar);

  let view;
  let index;
  let total;
  let dispose;
  check.addEventListener("change", () => onSelect(view, check.checked));
  preview.addEventListener("click", () => onPreview(view, index));
  handle?.addEventListener("click", () => void view.jump(index, total));
  for (const [i, button] of buttons.entries()) {
    button.addEventListener("click", () => actions[i].run(view, index));
  }

  return {
    element: card,
    update(entry, positionIndex, count) {
      if (!view || view.file !== entry.file || view.number !== entry.number || view.rotation !== entry.rotation) {
        dispose?.();
        dispose = thumbnail(image, entry);
      }
      view = entry;
      index = positionIndex;
      total = count;
      if (reorder) card.dataset.reorderId = entry.id;
      position.textContent = reorder ? `Posisi ${index + 1}` : `Halaman ${entry.number}`;
      check.hidden = !entry.canSelect;
      check.checked = Boolean(entry.selected);
      check.setAttribute("aria-label", `Pilih ${reorder ? `halaman di posisi ${index + 1}` : `halaman ${entry.number}`}`);
      card.classList.toggle("is-selected", Boolean(entry.selected));
      card.classList.toggle("is-current", Boolean(entry.current));
      card.dataset.tone = entry.tone ?? "";
      source.textContent = entry.detail ?? "";
      source.hidden = !entry.detail;
      badge.textContent = entry.badge ?? "";
      badge.hidden = !entry.badge;
      details.hidden = !entry.badge && !entry.detail;
      preview.setAttribute("aria-label", `Pratinjau ${reorder ? `halaman di posisi ${index + 1}` : `halaman ${entry.number}`}`);
      if (!reorder) {
        if (entry.current) preview.setAttribute("aria-current", "true");
        else preview.removeAttribute("aria-current");
      }
      if (handle) handle.disabled = count < 2;
      for (const [i, button] of buttons.entries()) {
        const action = actions[i];
        button.disabled = action.disabled?.(index, count) ?? false;
        button.setAttribute("aria-label", `${action.label} di posisi ${index + 1}`);
      }
    },
    destroy() { dispose?.(); },
  };
}

export function bindReorder(container, onMove) {
  let gesture;
  let suppressClick = false;

  function stop(event, commit) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const { source, target, started } = gesture;
    gesture = undefined;
    source.classList.remove("is-dragging-card");
    target?.classList.remove("is-drop-target");
    if (started) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (commit && target && target !== source) onMove(source.dataset.reorderId, target.dataset.reorderId);
    }
  }

  container.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    const handle = event.target.closest("[data-drag-handle]");
    const source = handle?.closest("[data-reorder-id]");
    if (!source || handle.disabled) return;
    gesture = { source, x: event.clientX, y: event.clientY, pointerId: event.pointerId, started: false };
  });
  window.addEventListener("pointermove", event => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (!gesture.started) {
      if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 7) return;
      gesture.started = true;
      gesture.source.classList.add("is-dragging-card");
    }
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-reorder-id]");
    const target = hit && container.contains(hit) && hit !== gesture.source ? hit : undefined;
    if (gesture.target !== target) {
      gesture.target?.classList.remove("is-drop-target");
      target?.classList.add("is-drop-target");
      gesture.target = target;
    }
  });
  window.addEventListener("pointerup", event => stop(event, true));
  window.addEventListener("pointercancel", event => stop(event, false));
  container.addEventListener("click", event => {
    if (suppressClick) event.stopImmediatePropagation();
  }, true);
}

export function animateReorder(container, change) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  const before = new Map([...container.children].map(card => [card.dataset.reorderId, card.getBoundingClientRect()]));
  change();
  for (const card of container.children) {
    const old = before.get(card.dataset.reorderId);
    if (!old) continue;
    const current = card.getBoundingClientRect();
    const x = old.x - current.x;
    const y = old.y - current.y;
    if (x || y) card.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: 150, easing: "ease-out" });
  }
}

export function choosePosition(index, count, label) {
  return new Promise(resolve => {
    const body = element("div", "dialog-copy field");
    const input = element("input");
    input.type = "number";
    input.id = "position-choice";
    input.min = 1;
    input.max = count;
    input.value = index + 1;
    input.required = true;
    const inputLabel = element("label", "", `Posisi tujuan (1–${count})`);
    inputLabel.htmlFor = input.id;
    const error = element("p", "inline-message");
    error.hidden = true;
    error.setAttribute("role", "alert");
    body.append(inputLabel, input, error);
    const footer = element("div", "dialog-footer");
    const cancel = makeButton("Batal");
    const confirm = makeButton("Pindahkan", null, "button primary");
    footer.append(cancel, confirm);
    const dialog = openDialog(label, body, footer);
    input.focus();
    input.select();
    const move = () => {
      if (input.checkValidity()) dialog.close(String(input.valueAsNumber - 1));
      else {
        error.textContent = `Masukkan posisi 1 sampai ${count}.`;
        error.hidden = false;
      }
    };
    cancel.addEventListener("click", () => dialog.close());
    confirm.addEventListener("click", move);
    input.addEventListener("keydown", event => { if (event.key === "Enter") move(); });
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "" ? null : Number(dialog.returnValue)), { once: true });
  });
}
