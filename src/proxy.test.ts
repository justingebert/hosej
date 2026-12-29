// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

const { crons, schedules = {} } = JSON.parse(readFileSync("vercel.json", "utf8")) as {
    crons: { path: string }[];
    schedules?: Record<string, { path: string }>;
};
const timed = [...crons, ...Object.values(schedules)].map(({ path }) => path);

function get(path: string) {
    return proxy(new NextRequest(`https://www.hosej.app${path}`));
}

describe("proxy without a login", () => {
    // NextAuth sends every failed sign-in here first; blocked, people see raw JSON.
    it("lets NextAuth's error route through", async () => {
        const res = await get("/api/auth/error?error=OAuthCallback");

        expect(res.headers.get("x-middleware-next")).toBe("1");
    });

    // They come from Vercel without a login, and check their own secret.
    it.each(timed)("lets %s through to its route", async (path) => {
        const res = await get(path);

        expect(res.headers.get("x-middleware-next")).toBe("1");
    });

    it("still refuses other API routes", async () => {
        const res = await get("/api/groups");

        expect(res.status).toBe(401);
    });
});

describe("proxy with rate limits", () => {
    async function getWithLimit(limit: () => Promise<{ success: boolean; reset: number }>) {
        vi.resetModules();
        vi.doMock("@/lib/rateLimit", async (importOriginal) => ({
            ...(await importOriginal<typeof import("@/lib/rateLimit")>()),
            rateLimitEnabled: true,
            authLimiter: { limit },
        }));
        const { proxy } = await import("./proxy");
        vi.doUnmock("@/lib/rateLimit");
        return proxy(new NextRequest("https://www.hosej.app/api/auth/session"));
    }

    it("refuses what is over the limit", async () => {
        const res = await getWithLimit(async () => ({ success: false, reset: Date.now() }));

        expect(res.status).toBe(429);
    });

    it("lets requests through when Upstash fails", async () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await getWithLimit(async () => {
            throw new Error("ERR max requests");
        });

        expect(res.headers.get("x-middleware-next")).toBe("1");
        expect(report).toHaveBeenCalledOnce();
    });
});
