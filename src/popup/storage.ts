export interface PopupStorage {
  getLocal(key: string): Promise<any>;
  setLocal(key: string, value: any): Promise<void>;
  getSession(keys: string | string[]): Promise<Record<string, any>>;
  removeSession(keys: string | string[]): Promise<void>;
}

export const storage: PopupStorage = (() => {
  const api = browser.storage;
  if (api?.local && api?.session) {
    return {
      async getLocal(key: string) {
        const res = await api.local.get(key);
        return res[key];
      },
      async setLocal(key: string, val: any) {
        await api.local.set({ [key]: val });
      },
      async getSession(keys: string | string[]) {
        return api.session.get(keys) as Promise<Record<string, any>>;
      },
      async removeSession(keys: string | string[]) {
        await api.session.remove(keys);
      },
    };
  }
  return {
    async getLocal(key: string) {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    },
    async setLocal(key: string, val: any) {
      localStorage.setItem(key, JSON.stringify(val));
    },
    async getSession(keys: string | string[]) {
      const out: Record<string, any> = {};
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        const raw = sessionStorage.getItem(key);
        if (raw !== null) out[key] = JSON.parse(raw);
      }
      return out;
    },
    async removeSession(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        sessionStorage.removeItem(key);
      }
    },
  };
})();
