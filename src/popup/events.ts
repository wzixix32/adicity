import { bindAccountEvents } from "./events-accounts";
import { bindBackupEvents } from "./events-backup";
import { bindCollectibleEvents } from "./events-collectibles";
import { bindSendReceiveEvents } from "./events-send-receive";
import { bindSendReviewEvents } from "./events-send-review";
import { bindSettingsEvents } from "./events-settings";
import { bindShellEvents } from "./events-shell";
import { bindAddTokenEvents, bindTokenDetailEvents } from "./events-tokens";

/** Fallback arrow state for browsers without select:open. */
export function bindSelectIndicators() {
  try {
    if (typeof CSS !== "undefined" && CSS.supports("selector(select:open)")) return;
  } catch {
    // Fall back to class-based arrow state when selector support cannot be detected.
  }
  const selects = document.querySelectorAll<HTMLSelectElement>("select.input");
  selects.forEach((select) => {
    const close = () => select.classList.remove("select-open");
    select.addEventListener("mousedown", () => select.classList.add("select-open"));
    select.addEventListener("touchstart", () => select.classList.add("select-open"), { passive: true });
    select.addEventListener("keydown", (event) => {
      if (["Enter", " ", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        select.classList.add("select-open");
      } else if (event.key === "Escape" || event.key === "Tab") {
        close();
      }
    });
    select.addEventListener("change", close);
    select.addEventListener("blur", close);
  });
}

export function bindEvents() {
  bindSelectIndicators();
  bindShellEvents();
  bindSendReceiveEvents();
  bindAddTokenEvents();
  bindAccountEvents();
  bindTokenDetailEvents();
  bindCollectibleEvents();
  bindSendReviewEvents();
  bindSettingsEvents();
  bindBackupEvents();
}
