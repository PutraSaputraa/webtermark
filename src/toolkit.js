import { mountWatermark } from "./app.js";
import { mountArrange } from "./arrange.js";
import { mountSplit } from "./split.js";
import { mountMerge } from "./merge.js";
import { toolAt, toolRoutes } from "./routes.js";
import { chooseOutput, setMessage } from "./tool-ui.js";

const views = Object.fromEntries([...document.querySelectorAll("[data-view]")].map(view => [view.dataset.view, view]));
const navLinks = [...document.querySelectorAll(".tool-nav a[data-tool]")];
const toolOrder = navLinks.map(link => link.dataset.tool);
const nav = document.querySelector(".tool-nav");
const header = document.querySelector(".site-header");
const mounts = {
  watermark: () => mountWatermark(transfer),
  arrange: () => mountArrange(views.arrange, transfer),
  split: () => mountSplit(views.split, transfer),
  merge: () => mountMerge(views.merge, transfer),
};
const controllers = new Map();
const positions = new Map();
const loading = new Map();
const notice = document.querySelector(".navigation-status");
let current;
let transferring = false;

const lazyMounts = {
  ocr: () => import("./ocr/ui.js").then(({ mountOcr }) => mountOcr(views.ocr, transfer)),
  edit: () => import("./edit-pdf/ui.js").then(({ mountEditor }) => mountEditor(views.edit)),
};

function controller(tool) {
  if (lazyMounts[tool] && !controllers.has(tool)) {
    if (!loading.has(tool)) loading.set(tool, lazyMounts[tool]().then(editor => {
      controllers.set(tool, editor);
      return editor;
    }));
    return loading.get(tool);
  }
  if (!controllers.has(tool)) controllers.set(tool, mounts[tool]());
  return controllers.get(tool);
}

function revealCurrentTool() {
  const activeLink = navLinks.find(link => link.dataset.tool === current);
  if (!activeLink) return;
  const visible = nav.getBoundingClientRect();
  const linkRect = activeLink.getBoundingClientRect();
  if (linkRect.left < visible.left) nav.scrollLeft += linkRect.left - visible.left;
  else if (linkRect.right > visible.right) nav.scrollLeft += linkRect.right - visible.right;
}

function showTool(tool, { push = false, focus = true, restore = false } = {}) {
  if (push && location.pathname !== toolRoutes[tool].path) history.pushState(null, "", toolRoutes[tool].path);
  if (current === tool) return;
  const direction = current ? Math.sign(toolOrder.indexOf(tool) - toolOrder.indexOf(current)) : 0;
  if (current) {
    positions.set(current, scrollY);
    const openDialog = document.querySelector(".tool-dialog[open]");
    if (openDialog) openDialog.close();
    controllers.get(current)?.activate(false);
    views[current].hidden = true;
  }
  setMessage(notice);
  current = tool;
  const view = views[tool];
  view.style.setProperty("--tool-entry-offset", `${direction * 12}px`);
  view.hidden = false;
  document.title = `PEPDF | ${toolRoutes[tool].title}`;
  for (const link of navLinks) {
    if (link.dataset.tool === tool) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  revealCurrentTool();
  window.scrollTo(0, restore ? positions.get(tool) ?? 0 : 0);
  const activate = (editor) => {
    if (current !== tool) return;
    editor.activate(true);
    if (focus) view.querySelector("h1").focus({ preventScroll: true });
  };
  const editor = controller(tool);
  if (editor instanceof Promise) {
    void editor.then(activate, () => {
      view.textContent = `Alat ${toolRoutes[tool].label} gagal dimuat. Muat ulang halaman untuk mencoba lagi.`;
      view.setAttribute("role", "alert");
    });
  } else activate(editor);
}

async function transfer(target, outputs) {
  if (transferring || !outputs.length) return;
  transferring = true;
  try {
    const single = target === "edit" || target === "arrange" || target === "split";
    let selected = outputs;
    if (single && outputs.length > 1) {
      const choice = await chooseOutput(outputs);
      if (!choice) return;
      selected = [choice];
    }
    const destination = await controller(target);
    if (destination.busy()) {
      setMessage(notice, "Alat tujuan masih memproses PDF. Tunggu sampai prosesnya selesai.");
      notice.scrollIntoView({ block: "nearest" });
      return;
    }
    showTool(target, { push: true });
    const files = selected.map(result => new File([result.blob], result.name, { type: "application/pdf" }));
    await destination.receive(files);
  } catch {
    setMessage(notice, "File hasil tidak dapat dibuka di alat tujuan. Coba transfer lagi.");
  } finally {
    transferring = false;
  }
}

header.addEventListener("click", event => {
  const link = event.target.closest("a[data-tool]");
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  showTool(link.dataset.tool, { push: true });
});

new ResizeObserver(() => {
  document.documentElement.style.setProperty("--header-offset", `${header.offsetHeight}px`);
}).observe(header);

for (const eventName of ["dragover", "drop"]) {
  window.addEventListener(eventName, event => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
}

history.scrollRestoration = "manual";
window.addEventListener("popstate", () => showTool(toolAt(location.pathname), { restore: true }));
window.addEventListener("resize", revealCurrentTool);
void document.fonts.ready.then(revealCurrentTool);
window.addEventListener("beforeunload", event => {
  if ([...controllers.values()].some(tool => tool.dirty())) {
    event.preventDefault();
    event.returnValue = true;
  }
});

showTool(toolAt(location.pathname), { focus: false });
