import { SUPPORTED_METHODS } from "./methods";

(() => {
  if (window.__adicityInpageInstalled) return;
  window.__adicityInpageInstalled = true;

  const VERSION = (document.currentScript as HTMLScriptElement | null)?.dataset.version || "0.0.0";

  const ADICITY_ICON =
    "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4IiB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgcm9sZT0iaW1nIiBhcmlhLWxhYmVsPSJBZGljaXR5IExvZ28iPgogIDxjaXJjbGUgY3g9IjY0IiBjeT0iNjQiIHI9IjYwIiBmaWxsPSIjMGYxYTE2Ii8+CiAgPGcgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cG9seWdvbiBwb2ludHM9IjY0LDEwMiAzMCw0MyA5OCw0MyIgZmlsbD0iI2E2YzBiMiIgc3Ryb2tlPSIjYTZjMGIyIiBzdHJva2Utd2lkdGg9IjgiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iNjQsMjYgOTgsODUgMzAsODUiIGZpbGw9IiMwZjFhMTYiIHN0cm9rZT0iIzBmMWExNiIgc3Ryb2tlLXdpZHRoPSIxOCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI2NCwyNiA5OCw4NSAzMCw4NSIgZmlsbD0iI2Y4ZTVhMiIgc3Ryb2tlPSIjZjhlNWEyIiBzdHJva2Utd2lkdGg9IjgiLz4KICA8L2c+CiAgPGNpcmNsZSBjeD0iNjQiIGN5PSI2NCIgcj0iMTAuNSIgZmlsbD0iIzBmMWExNiIvPgo8L3N2Zz4K";

  const pending = new Map();
  let nextId = 1;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "adicity-content" || !data.id) return;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.error) entry.reject(data.error);
    else entry.resolve({ jsonrpc: "2.0", id: data.id, result: data.result });
  });

  function request(method: string, params: any = {}) {
    return new Promise((resolve, reject) => {
      const id = String(nextId++);
      pending.set(id, { resolve, reject });
      window.postMessage({ source: "adicity-inpage", id, method, params }, "*");
    });
  }

  const provider = {
    isAdicity: true,
    name: "Adicity",
    icon: ADICITY_ICON,
    request,
    getProductInfo: () => ({ name: "Adicity", version: VERSION, icon: ADICITY_ICON, meta: {} }),
    supportedMethods: () => [...SUPPORTED_METHODS],
  };

  Object.defineProperty(window, "AdicityProvider", { configurable: true, get: () => provider, set: () => {} });
  if (!window.StacksProvider) {
    Object.defineProperty(window, "StacksProvider", { configurable: true, get: () => provider, set: () => {} });
  }
  const wbip = {
    id: "AdicityProvider",
    name: "Adicity",
    webUrl: "https://wlog.top",
    icon: ADICITY_ICON,
  };
  if (!Array.isArray(window.wbip_providers)) window.wbip_providers = [];
  if (!window.wbip_providers.some((p) => p && p.id === "AdicityProvider")) window.wbip_providers.push(wbip);
})();
