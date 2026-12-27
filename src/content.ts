(() => {
  if (window.__adicityContentInstalled) return;
  window.__adicityContentInstalled = true;

  const script = document.createElement("script");
  script.src = browser.runtime.getURL("inpage.js");
  script.dataset.version = browser.runtime.getManifest().version;
  script.onload = () => script.remove();
  (document.head || document.documentElement).appendChild(script);

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "adicity-inpage" || !data.id) return;
    try {
      const response = await browser.runtime.sendMessage({
        type: "ADICITY_RPC",
        id: data.id,
        method: data.method,
        params: data.params,
      });
      window.postMessage({ source: "adicity-content", id: data.id, result: response?.result, error: response?.error }, "*");
    } catch (error) {
      window.postMessage(
        {
          source: "adicity-content",
          id: data.id,
          error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
        },
        "*"
      );
    }
  });
})();
