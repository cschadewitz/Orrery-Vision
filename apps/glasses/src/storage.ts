export interface KeyValue {
  get(key: string): Promise<string>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface HostStorage {
  getLocalStorage(key: string): Promise<string>;
  setLocalStorage(key: string, value: string): Promise<boolean>;
}

/** Prefer the Even host store, and keep a WebView localStorage copy beside it. */
export function createStorage(host: HostStorage): KeyValue {
  return {
    async get(key) {
      try {
        const value = await host.getLocalStorage(key);
        if (value) return value;
      } catch {
        /* simulator builds differ on whether the host store is ready */
      }
      try {
        return localStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    },
    async set(key, value) {
      try {
        await host.setLocalStorage(key, value);
      } catch {
        /* fall through to the WebView store */
      }
      try {
        localStorage.setItem(key, value);
      } catch {
        /* private mode */
      }
    },
    async delete(key) {
      try {
        await host.setLocalStorage(key, "");
      } catch {
        /* ignore */
      }
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    },
  };
}
