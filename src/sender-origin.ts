type MessageSenderLike = {
  origin?: unknown;
  url?: unknown;
  tab?: { url?: unknown } | undefined;
};

/**
 * Resolve the sender origin from the frame that actually sent the message.
 * `sender.origin` is available in Chromium; Firefox exposes `sender.url`.
 * `sender.tab.url` is only a last-resort fallback because it describes the
 * top-level tab rather than the sending frame.
 */
export function senderOrigin(sender: MessageSenderLike | null | undefined): string {
  for (const candidate of [sender?.origin, sender?.url, sender?.tab?.url]) {
    if (typeof candidate !== "string" || !candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.origin !== "null") return url.origin;
    } catch {
      // Try the next candidate when a runtime does not expose a parseable URL.
    }
  }
  return "";
}
