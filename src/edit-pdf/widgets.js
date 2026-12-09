import { element } from "../tool-ui.js";

export function positionInView(node, [left, bottom, right, top], view) {
  const [x0, y0] = view.convertToViewportPoint(left, bottom);
  const [x1, y1] = view.convertToViewportPoint(right, top);
  node.style.left = `${100 * Math.min(x0, x1) / view.width}%`;
  node.style.top = `${100 * Math.min(y0, y1) / view.height}%`;
  node.style.width = `${100 * Math.abs(x0 - x1) / view.width}%`;
  node.style.height = `${100 * Math.abs(y0 - y1) / view.height}%`;
  return Math.abs(y0 - y1);
}

function initialValue(item) {
  if (item.checkBox) return item.fieldValue === item.exportValue;
  if (item.fieldType === "Ch") return Array.isArray(item.fieldValue) ? item.fieldValue : [item.fieldValue ?? ""];
  return item.fieldValue ?? "";
}

function fieldControl(item) {
  if (item.fieldType === "Tx") {
    const input = element(item.multiLine ? "textarea" : "input");
    if (!item.multiLine) input.type = item.password ? "password" : "text";
    if (item.maxLen > 0) input.maxLength = item.maxLen;
    return input;
  }
  if (item.checkBox || item.radioButton) {
    const input = element("input");
    input.type = item.checkBox ? "checkbox" : "radio";
    if (item.radioButton) input.name = `edit-pdf-${item.fieldName}`;
    return input;
  }
  if (item.fieldType === "Ch" && item.options?.length) {
    const select = element("select");
    select.multiple = Boolean(item.multiSelect);
    if (item.combo) select.add(new Option("", ""));
    else select.size = Math.min(4, item.options.length);
    for (const option of item.options) select.add(new Option(option.displayValue, option.exportValue));
    return select;
  }
}

function setControl(input, item, value) {
  if (item.checkBox) input.checked = value;
  else if (item.radioButton) input.checked = value === item.buttonValue;
  else if (item.fieldType === "Ch") {
    for (const option of input.options) option.selected = value.includes(option.value);
  } else input.value = value;
}

function readControl(input, item) {
  if (item.checkBox) return input.checked;
  if (item.radioButton) return item.buttonValue;
  if (item.fieldType === "Ch") return [...input.selectedOptions].map(option => option.value).filter(Boolean);
  return input.value;
}

export function renderWidgets(host, annotations, view, changes, onChange) {
  const widgets = [];
  const groups = new Map();
  for (const item of annotations) {
    if (item.subtype !== "Widget" || item.readOnly || item.hidden || !item.fieldName || !item.rect) continue;
    const input = fieldControl(item);
    if (!input) continue;
    const name = item.fieldName;
    const wrapper = element("div", "edit-widget");
    const caption = item.alternativeText || name;
    const label = item.radioButton ? `${caption} ${item.buttonValue}` : caption;
    input.setAttribute("aria-label", label);
    input.title = label;
    input.autocomplete = "off";
    const height = positionInView(wrapper, item.rect, view);
    const size = item.defaultAppearanceData?.fontSize || 12;
    wrapper.style.setProperty("--widget-font-size", String(Math.min(size, height * .72)));
    setControl(input, item, changes.get(name) ?? initialValue(item));
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ input, item });
    input.addEventListener(item.fieldType === "Tx" ? "input" : "change", () => {
      const value = readControl(input, item);
      for (const other of groups.get(name)) if (other.input !== input) setControl(other.input, other.item, value);
      onChange(name, value);
    });
    wrapper.append(input);
    widgets.push(wrapper);
  }
  host.replaceChildren(...widgets);
  return widgets.length;
}
