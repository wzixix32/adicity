import { sha3_256 } from "@noble/hashes/sha3.js";

const encoder = new TextEncoder();

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === "string" ? encoder.encode(input) : input;
}

export function sha3_256Bytes(input: string | Uint8Array): Uint8Array {
  return sha3_256(toBytes(input));
}

const IDENTICON_PREFIX = "adicity:avatar:";

const PALETTES = [
  { bg: "#10231d", bgAccent: "#1d4236", cells: ["#a6c0b2", "#f8e5a2", "#ff8a65"] },
  { bg: "#111d2b", bgAccent: "#1e3449", cells: ["#6fc9e8", "#f8e5a2", "#eef4ff"] },
  { bg: "#261626", bgAccent: "#3f2542", cells: ["#f58fb4", "#f8e5a2", "#c1a2ff"] },
  { bg: "#1d1d0e", bgAccent: "#34341a", cells: ["#f5da65", "#7fd1a8", "#ff9d5c"] },
  { bg: "#0f2228", bgAccent: "#193d49", cells: ["#62e0c2", "#f8e5a2", "#86b7ff"] },
  { bg: "#251711", bgAccent: "#3d2418", cells: ["#ffa45f", "#f8e5a2", "#d8b397"] },
  { bg: "#192213", bgAccent: "#2c3d1e", cells: ["#b9e36a", "#f8e5a2", "#6fc2ae"] },
  { bg: "#27151e", bgAccent: "#412334", cells: ["#ff8b91", "#f8e5a2", "#a6c0b2"] },
];

export function identiconDataUri(identity: string, shape = "circle", size = 48): string {
  const normalized =
    String(identity ?? "")
      .trim()
      .toLowerCase() || "unknown";
  const digest = sha3_256Bytes(`${IDENTICON_PREFIX}${normalized}`);
  const palette = PALETTES[digest[0] % PALETTES.length];
  const gradId = `bg-${Array.from(digest.slice(1, 5), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const cellSize = shape === "circle" ? 12 : 14;
  const origin = (100 - 5 * cellSize) / 2;
  const bits = ((digest[2] << 16) | (digest[3] << 8) | digest[4]) & 0x7fff;
  const isBitSet = (r: number, c: number) => ((bits >> (r * 3 + c)) & 1) === 1;
  const occupied = new Set<string>();
  const cells: string[] = [];
  const pushCell = (r: number, c: number, color: string) => {
    const k = `${r}:${c}`;
    if (occupied.has(k)) return;
    occupied.add(k);
    cells.push(
      `<rect x="${origin + c * cellSize}" y="${origin + r * cellSize}" width="${cellSize}" height="${cellSize}" fill="${color}"/>`
    );
  };
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const m = c < 3 ? c : 4 - c;
      if (!isBitSet(r, m)) continue;
      pushCell(r, c, palette.cells[(digest[8 + r] + m) % palette.cells.length]);
    }
  }
  if (occupied.size < 5) {
    for (const [r, c] of [
      [1, 1],
      [1, 2],
      [1, 3],
      [2, 2],
      [3, 2],
    ]) {
      if (occupied.size >= 5) break;
      pushCell(r, c, palette.cells[(r + c) % palette.cells.length]);
    }
  }
  const rx = shape === "circle" ? 50 : shape === "squircle" ? 22 : 0;
  const rxAttr = rx > 0 ? ` rx="${rx}"` : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}">` +
    `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="${palette.bg}"/><stop offset="100%" stop-color="${palette.bgAccent}"/>` +
    `</linearGradient></defs>` +
    `<rect x="0.75" y="0.75" width="98.5" height="98.5"${rxAttr} fill="url(#${gradId})"/>` +
    `<g shape-rendering="crispEdges">${cells.join("")}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
