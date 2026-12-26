import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../src/popup/", import.meta.url));

/** @param {string} directory */
function collect(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collect(path));
    else if (/\.(?:js|ts)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) files.push(path);
  }
  return files;
}

export const popupSourceFiles = collect(root).sort();

export function readPopupSources() {
  return popupSourceFiles.map((file) => readFileSync(file, "utf8")).join("\n");
}
