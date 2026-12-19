import type { RemoteFetchResult } from "./remote-fetch";

async function requestRemote(kind: "json" | "image", url: string): Promise<RemoteFetchResult> {
  const response = (await browser.runtime.sendMessage({
    type: "SAFE_REMOTE_FETCH",
    kind,
    url,
  })) as { result?: RemoteFetchResult; error?: { message?: string } } | undefined;
  if (response?.error) throw new Error(response.error.message || "Remote fetch failed");
  if (!response?.result) throw new Error("Remote fetch failed");
  return response.result;
}

export async function fetchRemoteJson(url: string): Promise<string> {
  const result = await requestRemote("json", url);
  if (result.kind !== "json") throw new Error("Unexpected remote metadata response");
  return result.text;
}

export async function fetchRemoteImageBlob(url: string): Promise<Blob> {
  const result = await requestRemote("image", url);
  if (result.kind !== "image") throw new Error("Unexpected remote image response");
  const binary = atob(result.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: result.contentType });
}
