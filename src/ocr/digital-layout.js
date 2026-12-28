import { bounds } from "./geometry.js";

export function taggedTextBlocks(tree) {
  const blocks = new Map();

  function visit(node, block, listDepth = 0) {
    if (node.type === "content") {
      if (block) blocks.set(node.id, block);
      return;
    }
    if (node.role === "L") listDepth += 1;
    if (node.role === "Table" || node.role === "Code") block = { preserveLines: true };
    else if (!block?.preserveLines) {
      if (node.role === "LI") block = { listDepth };
      else if (!block?.listDepth && /^(?:P|Title|H[1-6]?|Caption)$/u.test(node.role)) block = {};
    }
    for (const child of node.children ?? []) visit(child, block, listDepth);
  }

  if (tree) visit(tree);
  return blocks;
}

function textLines(words, marks) {
  const lines = [];
  let line;
  for (const [index, word] of words.entries()) {
    const { block, artifact } = marks[index] ?? {};
    const { x0, x1, y0, y1 } = bounds(word.quad);
    if (!line || line.id !== word.line || line.block !== block || line.artifact !== artifact) {
      line = { id: word.line, block, artifact, start: index, left: x0, right: x0, top: y0, height: 0, horizontal: true };
      lines.push(line);
    }
    line.hasColumns ||= x0 - line.right > .035;
    line.left = Math.min(line.left, x0);
    line.right = Math.max(line.right, x1);
    line.top = Math.min(line.top, y0);
    line.height = Math.max(line.height, y1 - y0);
    line.horizontal &&= Math.abs(word.quad[0][1] - word.quad[1][1]) < .003 && word.quad[3][1] > word.quad[0][1];
    line.end = index + 1;
  }
  return lines;
}

const listMarker = /^(?:[-*+•◦▪]|\(?\d+[.)]|\(?[a-z][.)])$/iu;
const trailingHyphen = /[-\u00ad]$/u;

function separatorBetween(previous, line, words, rightMargin) {
  const height = Math.max(previous.height, line.height);
  const gap = line.top - previous.top;
  const canJoin = previous.horizontal && line.horizontal &&
    !previous.block?.preserveLines && !line.block?.preserveLines &&
    !trailingHyphen.test(words[previous.end - 1].text) && !listMarker.test(words[line.start].text);

  if (previous.block && line.block) {
    if (previous.block !== line.block) return previous.block.listDepth && line.block.listDepth ? "\n" : "\n\n";
    return canJoin && gap >= -height * .4 && gap <= height * 1.7 ? " " : "\n";
  }

  const aligned = Math.abs(previous.left - line.left) < .012;
  const fillsLine = previous.right - previous.left > .35 && previous.right >= rightMargin - .035;
  if (canJoin && !previous.hasColumns && !line.hasColumns && aligned && fillsLine && gap > height * .6 && gap <= height * 1.3) return " ";
  return aligned && gap > height * 1.3 ? "\n\n" : "\n";
}

export function digitalParagraphLayout(words, marks) {
  const lines = textLines(words, marks).filter(line => {
    const centered = Math.abs((line.left + line.right) / 2 - .5) < .12;
    return !(line.artifact && line.top > .91 && centered && line.end === line.start + 1 && /^\d+$/u.test(words[line.start].text));
  });
  const rightMargin = lines.reduce((right, line) => Math.max(right, line.right), 0);
  return lines.map((line, index) => {
    const previous = lines[index - 1];
    const separator = previous ? separatorBetween(previous, line, words, rightMargin) : "";
    const indent = line.block?.listDepth > 1 && separator !== " " ? "  ".repeat(line.block.listDepth - 1) : "";
    return { start: line.start, end: line.end, prefix: separator + indent };
  });
}
