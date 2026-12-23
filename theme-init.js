// Runs before the app bundles so the stored theme applies without a flash.
// Keep the storage key in sync with THEME_KEY in src/constants.ts.
(() => {
  try {
    const theme = localStorage.getItem("adicity.theme") === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
  } catch {
    // The stylesheet defaults to the dark theme when storage is unavailable.
  }
})();
