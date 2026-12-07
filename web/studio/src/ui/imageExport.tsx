// Copying and saving pictures: a chart (SVG) or the 3D chip view (canvas) as PNG, JPEG or SVG, and
// PNG to the clipboard. An SVG is made self-contained first: the colours and fonts it takes from
// the page's style sheet are written into the copy, and a legend can be added, so that the file
// looks the same outside the app.
import { useState } from "react";

export interface LegendEntry { name: string; color: string }
export type ImageFormat = "png" | "jpeg" | "svg";

const STYLE_PROPERTIES = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "font-family", "font-size", "font-weight", "text-anchor"];
/** The mark every saved picture and report carries. */
export const BRAND = "SchroSIM · Gottesman Software";
const BRAND_STRIP = 18; // height of the strip under a chart that holds the mark, SVG units
const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A self-contained copy of an SVG element as text, on a filled background, with an optional legend above it and the mark under it. */
export function svgMarkup(svg: SVGSVGElement, options: { background: string; text: string; legend?: LegendEntry[] }): { markup: string; width: number; height: number } {
  const box = svg.viewBox.baseVal, width = box.width || svg.clientWidth, chartHeight = box.height || svg.clientHeight;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll<SVGElement>("*")], to = [copy, ...copy.querySelectorAll<SVGElement>("*")];
  from.forEach((el, i) => {
    const style = getComputedStyle(el);
    for (const p of STYLE_PROPERTIES) { const v = style.getPropertyValue(p); if (v) to[i].style.setProperty(p, v); }
    to[i].removeAttribute("class");
  });
  const legend = options.legend ?? [], top = legend.length ? 26 : 0, height = chartHeight + top + BRAND_STRIP;
  let x = 58;
  const entries = legend.map((l) => {
    const item = `<rect x="${x}" y="10" width="14" height="3" rx="1.5" fill="${l.color}"/><text x="${x + 20}" y="16" font-family="-apple-system, system-ui, sans-serif" font-size="12" fill="${options.text}">${escapeXml(l.name)}</text>`;
    x += 20 + l.name.length * 6.6 + 22;
    return item;
  }).join("");
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("x", "0");
  copy.setAttribute("y", String(top));
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(chartHeight));
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${options.background}"/>${entries}${new XMLSerializer().serializeToString(copy)}<text x="${width - 8}" y="${height - 6}" text-anchor="end" font-family="-apple-system, system-ui, sans-serif" font-size="10" font-weight="600" fill="${options.text}" opacity="0.6">${escapeXml(BRAND)}</text></svg>`;
  return { markup, width, height };
}

/** Draws SVG text into a bitmap, `scale` device pixels per SVG unit. */
export function rasterize(markup: string, width: number, height: number, type: "image/png" | "image/jpeg", scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" })), img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("the picture could not be made"))), type, 0.92);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("the picture could not be drawn")); };
    img.src = url;
  });
}

export function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Puts a PNG on the clipboard. Browsers allow this only on a secure page and right after a click. */
export async function copyPng(blob: Blob | Promise<Blob>): Promise<void> {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined") throw new Error("this browser does not let a page copy pictures");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

/** Bitmap of a canvas re-encoded on a filled background (JPEG has no transparency), with the mark in the lower right corner. */
export function canvasBlob(source: HTMLCanvasElement, type: "image/png" | "image/jpeg", background: string): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = source.width; canvas.height = source.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  const size = Math.max(12, Math.round(canvas.height / 40));
  ctx.font = `600 ${size}px -apple-system, system-ui, sans-serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.fillText(BRAND, canvas.width - size, canvas.height - size * 0.8);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("the picture could not be made"))), type, 0.92));
}

interface MenuProps {
  /** File name without extension. */
  name: string;
  /** Makes the picture in the asked format; null when the format is not offered. */
  make: (format: ImageFormat) => Promise<Blob>;
  formats?: ImageFormat[];
}
/** "Copy image" and "Save as" for one picture. */
export function ImageMenu({ name, make, formats = ["png", "jpeg", "svg"] }: MenuProps) {
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const say = (text: string, bad = false) => { setNote({ text, bad }); window.setTimeout(() => setNote((n) => (n?.text === text ? null : n)), bad ? 5000 : 1800); };
  const fail = (e: unknown) => say(`${e instanceof Error ? e.message : String(e)} Save as… works in every browser.`, true);
  return (
    <span className="image-menu no-print">
      <button className="btn small" title="Copy this picture to the clipboard as a PNG" onClick={() => { copyPng(make("png")).then(() => say("Copied"), fail); }}>Copy image</button>
      <select className="select small" aria-label="Save picture as" value="" title="Save this picture as a file"
        onChange={(e) => { const f = e.target.value as ImageFormat; make(f).then((b) => { saveBlob(`${name}.${f === "jpeg" ? "jpg" : f}`, b); say(`Saved ${f.toUpperCase()}`); }, fail); }}>
        <option value="" disabled>Save as…</option>
        {formats.map((f) => <option key={f} value={f}>{f === "png" ? "PNG (picture)" : f === "jpeg" ? "JPEG (picture)" : "SVG (vector)"}</option>)}
      </select>
      {note && <span className="caption" role="status" style={{ color: note.bad ? "var(--red, #ff453a)" : "var(--secondary)" }}>{note.text}</span>}
    </span>
  );
}
