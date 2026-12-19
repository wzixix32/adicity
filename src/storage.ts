export type StorageAreaName = "local" | "session";

export function createStorageKey<T>(key: string, area: StorageAreaName = "local") {
  return {
    key,
    async get(): Promise<T | undefined> {
      const result = await browser.storage[area].get(key);
      return result[key] as T | undefined;
    },
    async set(value: T): Promise<void> {
      await browser.storage[area].set({ [key]: value });
    },
    async remove(): Promise<void> {
      await browser.storage[area].remove(key);
    },
  };
}
