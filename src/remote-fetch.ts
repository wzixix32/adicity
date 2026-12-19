import { bytesToBase64, readResponseBytes, readResponseText } from "./http";
import { isAllowedRemoteUrl } from "./remote-policy";

export const MAX_REMOTE_JSON_BYTES = 512 * 1024;
export const MAX_REMOTE_IMAGE_BYTES = 4 * 1024 * 1024;
const REMOTE_FETCH_TIMEOUT_MS = 8_000;
const JSON_CONTENT_TYPES = new Set([
  "application/json",
  "text/json",
  "application/ld+json",
  "text/plain",
  "application/octet-stream",
]);
const IMAGE_CONTENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
]);

export type RemoteFetchResult =
  | { kind: "json"; contentType: string; text: string }
  | { kind: "image"; contentType: string; base64: string };

export async function handleRemoteFetch(url: unknown, kind: unknown): Promise<RemoteFetchResult> {
  if (kind !== "json" && kind !== "image") throw new Error("Unsupported remote fetch kind");
  if (typeof url !== "string" || !url.trim()) throw new Error("Invalid remote URL");
  const normalizedUrl = url.trim();
  if (!(await isAllowedRemoteUrl(normalizedUrl))) {
    throw new Error("Remote URL is not an allowed gateway or RPC host");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(normalizedUrl, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: kind === "json" ? "application/json" : "image/*" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Remote fetch HTTP ${response.status}`);
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (kind === "json") {
      if (!JSON_CONTENT_TYPES.has(contentType)) throw new Error("Remote metadata is not JSON");
      return { kind, contentType, text: await readResponseText(response, MAX_REMOTE_JSON_BYTES) };
    }
    if (!IMAGE_CONTENT_TYPES.has(contentType)) throw new Error("Remote resource is not a supported image");
    const bytes = await readResponseBytes(response, MAX_REMOTE_IMAGE_BYTES);
    return { kind, contentType, base64: bytesToBase64(bytes) };
  } finally {
    clearTimeout(timer);
  }
}
