export function transformPoint([a, b, c, d, e, f], [x, y]) {
  return [a * x + c * y + e, b * x + d * y + f];
}

export function compose([a, b, c, d, e, f], [g, h, i, j, k, l]) {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

export function invert([a, b, c, d, e, f]) {
  const determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || determinant === 0) throw new Error("Transformasi halaman tidak valid.");
  return [d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant];
}

export function bounds(points) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function rectangle({ x0, y0, x1, y1 }) {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

export function rotateImage(width, height, degrees) {
  const radians = degrees * Math.PI / 180;
  const clean = value => Math.abs(value) < 1e-10 ? 0 : value;
  const cosine = clean(Math.cos(radians));
  const sine = clean(Math.sin(radians));
  const matrix = [cosine, sine, -sine, cosine, 0, 0];
  const extent = bounds(rectangle({ x0: 0, y0: 0, x1: width, y1: height }).map(point => transformPoint(matrix, point)));
  matrix[4] = -extent.x0;
  matrix[5] = -extent.y0;
  return { matrix, width: Math.ceil(extent.x1 - extent.x0 - 1e-8), height: Math.ceil(extent.y1 - extent.y0 - 1e-8) };
}

export function normalizedPdfMap(viewport) {
  return compose(invert(viewport.transform), [viewport.width, 0, 0, viewport.height, 0, 0]);
}

export function recognitionGeometry(word, line, toSource) {
  const box = word.bbox;
  const height = box.y1 - box.y0;
  const base = line.baseline;
  const slope = base && base.x1 !== base.x0 ? (base.y1 - base.y0) / (base.x1 - base.x0) : 0;
  const baseline = (x) => {
    const raw = base?.y0 + (x - base?.x0) * slope;
    const fallback = box.y1 - height * 0.15;
    return Number.isFinite(raw) && raw >= box.y0 + height * .45 && raw <= box.y1 + height * .22 ? raw : fallback;
  };
  const left = [box.x0, baseline(box.x0)];
  const right = [box.x1, baseline(box.x1)];
  return {
    quad: rectangle(box).map(point => transformPoint(toSource, point)),
    baseline: [left, right, [left[0], left[1] - height]].map(point => transformPoint(toSource, point)),
  };
}

export function coversWord(wordBox, occupied) {
  const area = (wordBox.x1 - wordBox.x0) * (wordBox.y1 - wordBox.y0);
  if (area <= 0) return false;
  return occupied.some(box => {
    const overlapX = Math.max(0, Math.min(box.x1, wordBox.x1) - Math.max(box.x0, wordBox.x0));
    const overlapY = Math.max(0, Math.min(box.y1, wordBox.y1) - Math.max(box.y0, wordBox.y0));
    return overlapX * overlapY / area >= .42;
  });
}

export function containsPoint(quad, point) {
  const [x, y] = point;
  let side = 0;
  for (let index = 0; index < quad.length; index += 1) {
    const [ax, ay] = quad[index];
    const [bx, by] = quad[(index + 1) % quad.length];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(cross) < 1e-10) continue;
    if (side && side !== Math.sign(cross)) return false;
    side = Math.sign(cross);
  }
  return Boolean(side);
}
