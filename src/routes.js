export const toolRoutes = {
  watermark: { path: "/", label: "Watermark", icon: "stamp", title: "Watermark PDF Massal", transfer: "Beri watermark" },
  edit: { path: "/edit-pdf", label: "Edit PDF", icon: "text", title: "Edit PDF", transfer: "Edit PDF" },
  arrange: { path: "/arrange", label: "Arrange", icon: "grid", title: "Atur Halaman PDF", transfer: "Atur halaman" },
  split: { path: "/split", label: "Split", icon: "scissors", title: "Pisahkan PDF", transfer: "Pisahkan PDF" },
  merge: { path: "/merge", label: "Merge", icon: "files", title: "Gabungkan PDF", transfer: "Gabungkan PDF" },
  ocr: { path: "/ocr", label: "OCR", icon: "scan-text", title: "Ekstrak Teks OCR", transfer: "Ekstrak teks OCR" },
};

export function toolAt(pathname) {
  const path = pathname.replace(/\/+$/, "") || "/";
  return Object.keys(toolRoutes).find(tool => toolRoutes[tool].path === path) ?? "watermark";
}
