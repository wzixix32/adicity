import * as adicityMetadata from "../metadata";
import * as adicityImageStore from "../image-store";
import { IMAGE_FAILURE_TTL_MS, MAX_CACHED_IMAGES } from "../constants";
import { clearAddFormSecrets, clearSettingsSecrets, clearUnlockPasswordField } from "./ui";
export const imageLoadTokens = new WeakMap<HTMLImageElement, number>();

export const cachedImages = new Map<string, { objectUrl: string }>();

export const pendingImages = new Map<string, Promise<string>>();

export const failedImages = new Map<string, number>();

export const invalidatedImages = new Set<string>();

export const imageObjectUrls = new Set<string>();

export let imageTrimScheduled = false;

export let imageCacheGeneration = 0;

window.addEventListener("pagehide", () => {
  for (const objectUrl of imageObjectUrls) URL.revokeObjectURL(objectUrl);
  imageObjectUrls.clear();
  cachedImages.clear();
  pendingImages.clear();
  failedImages.clear();
  invalidatedImages.clear();
  clearUnlockPasswordField();
  clearAddFormSecrets();
  clearSettingsSecrets();
});

/** @param {...(string | null | undefined)} sources */
export function invalidateCachedImage(...sources: (string | null | undefined)[]) {
  for (const source of sources) {
    if (typeof source !== "string" || !source || source.startsWith("data:")) continue;
    cachedImages.delete(source);
    pendingImages.delete(source);
    failedImages.delete(source);
    invalidatedImages.add(source);
  }
}

/** @param {string} objectUrl */
export function imageObjectUrlInUse(objectUrl: string) {
  return Array.from(document.querySelectorAll("img")).some((img) => img.getAttribute("src") === objectUrl);
}

export function trimImageCache() {
  while (cachedImages.size > MAX_CACHED_IMAGES) {
    const oldest = cachedImages.entries().next().value;
    if (!oldest) return;
    const [source, entry] = oldest;
    cachedImages.delete(source);
    if (!imageObjectUrlInUse(entry.objectUrl)) {
      imageObjectUrls.delete(entry.objectUrl);
      URL.revokeObjectURL(entry.objectUrl);
    }
  }
}

export function scheduleImageCacheTrim() {
  if (imageTrimScheduled) return;
  imageTrimScheduled = true;
  window.setTimeout(() => {
    imageTrimScheduled = false;
    trimImageCache();
  }, 0);
}

export async function clearImageCache() {
  imageCacheGeneration += 1;
  for (const source of cachedImages.keys()) invalidatedImages.add(source);
  cachedImages.clear();
  pendingImages.clear();
  failedImages.clear();
  await adicityImageStore.clearImageStore();
}

export function loadImageObjectUrl(source: string): Promise<string> {
  const cached = cachedImages.get(source);
  if (cached) {
    cachedImages.delete(source);
    cachedImages.set(source, cached);
    return Promise.resolve(cached.objectUrl);
  }
  const failedAt = failedImages.get(source);
  if (failedAt && Date.now() - failedAt < IMAGE_FAILURE_TTL_MS) {
    return Promise.reject(new Error("Image failed recently"));
  }
  const pending = pendingImages.get(source);
  if (pending) return pending;
  const noCache = invalidatedImages.delete(source);
  const generation = imageCacheGeneration;
  let promise: Promise<string>;
  const blobPromise = (async () => {
    if (!noCache) {
      try {
        const stored = await adicityImageStore.getImageBlob(source);
        if (stored) return { blob: stored, persist: false };
      } catch {
        // Persistent cache failures must not block network loading.
      }
    }
    let blob;
    try {
      blob = await adicityMetadata.fetchSafeImageBlob(source, { noCache });
    } catch (error) {
      if (noCache) {
        try {
          const stored = await adicityImageStore.getImageBlob(source);
          if (stored) return { blob: stored, persist: false };
        } catch {
          // Ignore persistent cache failures and surface the network error.
        }
      }
      throw error;
    }
    return { blob, persist: true };
  })();
  promise = blobPromise
    .then(async ({ blob, persist }) => {
      if (persist && generation === imageCacheGeneration && pendingImages.get(source) === promise) {
        try {
          await adicityImageStore.storeImageBlob(source, blob);
          if (generation !== imageCacheGeneration) {
            await adicityImageStore.deleteImages([source]);
          }
        } catch {
          // Persistent cache failures must not block display.
        }
      }
      const objectUrl = URL.createObjectURL(blob);
      imageObjectUrls.add(objectUrl);
      if (pendingImages.get(source) === promise) {
        pendingImages.delete(source);
        failedImages.delete(source);
        cachedImages.set(source, { objectUrl });
        scheduleImageCacheTrim();
      }
      return objectUrl;
    })
    .catch((error) => {
      if (pendingImages.get(source) === promise) {
        pendingImages.delete(source);
        failedImages.set(source, Date.now());
      }
      throw error;
    });
  pendingImages.set(source, promise);
  return promise;
}

/** @param {HTMLImageElement} img @param {string | null} source @param {string} fallback */
export function setSafeImageSource(img: HTMLImageElement, source: string | null, fallback: string) {
  const token = (imageLoadTokens.get(img) || 0) + 1;
  imageLoadTokens.set(img, token);
  img.onload = null;
  img.onerror = null;
  img.decoding = "async";
  if (!source) {
    img.src = fallback;
    return;
  }
  if (source.startsWith("data:")) {
    img.onerror = () => {
      if (imageLoadTokens.get(img) !== token) return;
      img.src = fallback;
    };
    img.src = source;
    return;
  }
  loadImageObjectUrl(source)
    .then((objectUrl) => {
      if (imageLoadTokens.get(img) !== token) return;
      img.onerror = () => {
        if (imageLoadTokens.get(img) !== token) return;
        const cached = cachedImages.get(source);
        if (cached?.objectUrl === objectUrl) cachedImages.delete(source);
        failedImages.set(source, Date.now());
        invalidatedImages.add(source);
        void adicityImageStore.deleteImages([source]).catch(() => undefined);
        img.src = fallback;
      };
      img.src = objectUrl;
    })
    .catch(() => {
      if (imageLoadTokens.get(img) !== token) return;
      img.src = fallback;
    });
}
