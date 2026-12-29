import { vi } from "vitest";

/**
 * An empty localStorage for one test. Node's own `localStorage` global, undefined
 * without a storage file, hides the one jsdom brings.
 */
export function stubLocalStorage() {
    const { jsdom } = globalThis as unknown as { jsdom: { window: Window } };
    const storage = jsdom.window.localStorage;
    storage.clear();
    vi.stubGlobal("localStorage", storage);
}
