import { bytesToBase64, readResponseBytes, readResponseText } from "./http";
import { FALLBACK_IPFS_GATEWAY } from "./gateways";
import { MAX_JSON_RESPONSE_BYTES, MAX_REMOTE_IMAGE_BYTES as MAX_IMAGE_BYTES, REMOTE_FETCH_TIMEOUT_MS } from "./limits";
export { MAX_JSON_RESPONSE_BYTES as MAX_REMOTE_JSON_BYTES, MAX_REMOTE_IMAGE_BYTES } from "./limits";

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

function normalizeRemoteUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Invalid remote URL");
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Invalid remote URL");
  }
  if (parsed.protocol !== "https:") throw new Error("Remote URL must use HTTPS");
  if (parsed.username || parsed.password) throw new Error("Remote URL must not include credentials");
  return parsed.toString();
}

function ipfsFallbackUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = /\/ipfs\//i.exec(parsed.pathname);
    if (!match) return null;
    const suffix = parsed.pathname.slice(match.index) + parsed.search;
    return new URL(suffix, FALLBACK_IPFS_GATEWAY).toString();
  } catch {
    return null;
  }
}

async function fetchRemote(url: string, kind: "json" | "image", noCache: boolean): Promise<RemoteFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: noCache ? "no-store" : "default",
      headers: { Accept: kind === "json" ? "application/json" : "image/*" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Remote fetch HTTP ${response.status}`);
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (kind === "json") {
      if (!JSON_CONTENT_TYPES.has(contentType)) throw new Error("Remote metadata is not JSON");
      return { kind, contentType, text: await readResponseText(response, MAX_JSON_RESPONSE_BYTES) };
    }
    if (!IMAGE_CONTENT_TYPES.has(contentType)) throw new Error("Remote resource is not a supported image");
    const bytes = await readResponseBytes(response, MAX_IMAGE_BYTES);
    return { kind, contentType, base64: bytesToBase64(bytes) };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleRemoteFetch(url: unknown, kind: unknown, noCache = false): Promise<RemoteFetchResult> {
  if (kind !== "json" && kind !== "image") throw new Error("Unsupported remote fetch kind");
  const normalizedUrl = normalizeRemoteUrl(url);

  const candidates = [normalizedUrl];
  const fallbackUrl = ipfsFallbackUrl(normalizedUrl);
  if (fallbackUrl && fallbackUrl !== normalizedUrl) candidates.push(fallbackUrl);

  let lastError: unknown = new Error("Remote fetch failed");
  for (const candidate of candidates) {
    try {
      return await fetchRemote(candidate, kind, noCache);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
