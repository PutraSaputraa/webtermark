export function parsePageRange(input) {
  return input.split(",").map(part => {
    const match = /^(\d+)(?:\s*-\s*(\d*))?$/.exec(part.trim());
    if (!match) throw new Error("Masukkan rentang seperti 1, 3-5, 8-.");

    const first = Number(match[1]);
    const last = match[2] === "" ? Infinity : Number(match[2] ?? match[1]);
    if (!Number.isSafeInteger(first) || first < 1 || last < first || (last !== Infinity && !Number.isSafeInteger(last))) {
      throw new Error("Nomor halaman harus dimulai dari 1 dan rentang harus berurutan.");
    }
    return { first, last };
  });
}

export function includesPage(number, total, settings) {
  if (settings.scope === "first") return number === 1;
  if (settings.scope === "last") return number === total;
  if (settings.scope === "range") return settings.ranges.some(({ first, last }) => number >= first && number <= last);
  return true;
}

export function clampPosition(value) {
  return Math.min(1, Math.max(0, value));
}

export function placeWatermark(page, aspect, settings) {
  const shortSide = Math.min(page.width, page.height);
  const margin = shortSide * 0.035;
  const requestedSize = shortSide * settings.size / 100;
  const width = requestedSize * Math.min(1, aspect);
  const height = width / aspect;
  const radians = settings.angle * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const boundsWidth = width * Math.abs(cosine) + height * Math.abs(sine);
  const boundsHeight = width * Math.abs(sine) + height * Math.abs(cosine);
  const availableWidth = page.width - 2 * margin;
  const availableHeight = page.height - 2 * margin;
  const scale = Math.min(1, availableWidth / boundsWidth, availableHeight / boundsHeight);
  const travelX = Math.max(0, availableWidth - boundsWidth * scale);
  const travelY = Math.max(0, availableHeight - boundsHeight * scale);

  return {
    x: margin + boundsWidth * scale / 2 + travelX * settings.x,
    y: margin + boundsHeight * scale / 2 + travelY * settings.y,
    width: width * scale,
    height: height * scale,
    travelX,
    travelY,
    cosine,
    sine,
  };
}
