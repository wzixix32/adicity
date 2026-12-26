import { THEME_KEY } from "../constants";

function getStoredTheme(): "dark" | "light" {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function applyTheme(theme: "dark" | "light"): void {
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll("[data-set-theme]").forEach((button) => {
    const active = button.getAttribute("data-set-theme") === theme;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function setTheme(theme: string): void {
  const next = theme === "light" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // The switch still works in this window if storage is unavailable.
  }
  applyTheme(next);
}

export function bindThemeSwitch(): void {
  applyTheme(getStoredTheme());
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-set-theme]") : null;
    if (!target) return;
    setTheme(target.getAttribute("data-set-theme") || "dark");
  });
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_KEY) applyTheme(getStoredTheme());
  });
}
