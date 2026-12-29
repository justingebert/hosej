import { afterEach, describe, expect, it, vi } from "vitest";

describe("env", () => {
    afterEach(() => vi.unstubAllEnvs());

    const load = (vercelEnv: string | undefined, url: string | undefined) => {
        vi.resetModules();
        vi.stubEnv("VERCEL_ENV", vercelEnv);
        vi.stubEnv("UPSTASH_REDIS_REST_URL", url);
        vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
        return import("./env");
    };

    it("needs the rate limits in production", async () => {
        await expect(load("production", undefined)).rejects.toThrow("UPSTASH_REDIS_REST_URL");
        await expect(load("production", "https://example.com")).resolves.toBeTruthy();
    });

    it.each(["preview", undefined])("runs without them elsewhere (%s)", async (vercelEnv) => {
        await expect(load(vercelEnv, undefined)).resolves.toBeTruthy();
    });
});
