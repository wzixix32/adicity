import { identiconDataUri } from "../avatar-hash";
import { tr } from "../i18n";
import { showToast } from "./ui";

/**
 * @param {HTMLElement} list
 * @param {{ contract: string, assetName: string, subtitle: string, failureKey: string, onAdd: () => Promise<void> }} option
 */
export function appendSuggestionRow(
  list: HTMLElement,
  option: { contract: string; assetName: string; subtitle: string; failureKey: string; onAdd: () => Promise<void> }
) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "token-row token-row-clickable suggestion-row";
  row.title = `${option.assetName} — ${option.contract}`;
  const left = document.createElement("div");
  left.className = "token-left";
  const img = document.createElement("img");
  img.className = "token-icon";
  img.alt = "";
  img.src = identiconDataUri(option.contract, "circle", 34);
  const meta = document.createElement("div");
  meta.className = "token-meta";
  const nameEl = document.createElement("div");
  nameEl.className = "token-name suggestion-name";
  nameEl.textContent = option.assetName;
  const subEl = document.createElement("div");
  subEl.className = "token-sub suggestion-contract";
  subEl.textContent = option.subtitle;
  meta.append(nameEl, subEl);
  left.append(img, meta);
  const action = document.createElement("span");
  action.className = "suggestion-action";
  action.textContent = tr("Add");
  row.append(left, action);
  row.addEventListener("click", async () => {
    const rows = [...list.querySelectorAll<HTMLButtonElement>(".suggestion-row")];
    for (const button of rows) button.disabled = true;
    try {
      await option.onAdd();
    } catch {
      for (const button of rows) button.disabled = false;
      showToast(tr(option.failureKey));
    }
  });
  list.appendChild(row);
}
