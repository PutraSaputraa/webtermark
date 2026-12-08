import { mountWatermark } from "./app.js";
import { mountArrange } from "./arrange.js";
import { mountSplit } from "./split.js";
import { mountMerge } from "./merge.js";
import { toolAt, toolRoutes } from "./routes.js";
import { chooseOutput, setMessage } from "./tool-ui.js";

const views = Object.fromEntries([...document.querySelectorAll("[data-view]")].map(view => [view.dataset.view, view]));
const navLinks = [...document.querySelectorAll(".tool-nav a[data-tool]")];
const mounts = {
  watermark: () => mountWatermark(transfer),
  arrange: () => mountArrange(views.arrange, transfer),
  split: () => mountSplit(views.split, transfer),
  merge: () => mountMerge(views.merge, transfer),
};
const controllers = new Map();
const positions = new Map();
const notice = document.querySelector(".navigation-status");
let current;
let transferring = false;

function controller(tool) {
  if (!controllers.has(tool)) controllers.set(tool, mounts[tool]());
  return controllers.get(tool);
}

function showTool(tool, { push = false, focus = true, restore = false } = {}) {
  if (push && location.pathname !== toolRoutes[tool].path) history.pushState(null, "", toolRoutes[tool].path);
  if (current === tool) return;
  if (current) {
    positions.set(current, scrollY);
    const openDialog = document.querySelector(".tool-dialog[open]");
    if (openDialog) openDialog.close();
    controller(current).activate(false);
    views[current].hidden = true;
  }
  setMessage(notice);
  current = tool;
  const view = views[tool];
  view.hidden = false;
  controller(tool).activate(true);
  document.title = `Webtermark | ${toolRoutes[tool].title}`;
  for (const link of navLinks) {
    if (link.dataset.tool === tool) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  window.scrollTo(0, restore ? positions.get(tool) ?? 0 : 0);
  if (focus) view.querySelector("h1").focus({ preventScroll: true });
}

async function transfer(target, outputs) {
  if (transferring || !outputs.length) return;
  transferring = true;
  try {
    const single = target === "arrange" || target === "split";
    let selected = outputs;
    if (single && outputs.length > 1) {
      const choice = await chooseOutput(outputs);
      if (!choice) return;
      selected = [choice];
    }
    const destination = controller(target);
    if (destination.busy()) {
      setMessage(notice, "Alat tujuan masih memproses PDF. Tunggu sampai prosesnya selesai.");
      notice.scrollIntoView({ block: "nearest" });
      return;
    }
    showTool(target, { push: true });
    const files = selected.map(result => new File([result.blob], result.name, { type: "application/pdf" }));
    await destination.receive(files);
  } finally {
    transferring = false;
  }
}

document.querySelector(".site-header").addEventListener("click", event => {
  const link = event.target.closest("a[data-tool]");
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  showTool(link.dataset.tool, { push: true });
});

for (const eventName of ["dragover", "drop"]) {
  window.addEventListener(eventName, event => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
}

history.scrollRestoration = "manual";
window.addEventListener("popstate", () => showTool(toolAt(location.pathname), { restore: true }));
window.addEventListener("beforeunload", event => {
  if ([...controllers.values()].some(tool => tool.dirty())) {
    event.preventDefault();
    event.returnValue = true;
  }
});

showTool(toolAt(location.pathname), { focus: false });
