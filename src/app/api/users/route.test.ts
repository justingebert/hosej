import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { NextRequest } from "next/server";

const limit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rateLimit", async (original) => ({
    ...(await original<typeof import("@/lib/rateLimit")>()),
    authLimiter: { limit },
}));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { POST } from "./route";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

const createUser = () =>
    POST(
        new NextRequest("http://localhost/api/users", {
            method: "POST",
            body: JSON.stringify({
                deviceId: "11111111-1111-4111-8111-111111111111",
                userName: "Alice",
            }),
        }),
        {}
    );

describe("POST /api/users", () => {
    it("creates an account when the rate limiter is down", async () => {
        limit.mockRejectedValue(new Error("Upstash is down"));
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        expect((await createUser()).status).toBe(201);
        log.mockRestore();
    });

    it("answers 429 when somebody creates too many", async () => {
        limit.mockResolvedValue({ success: false, reset: Date.now() + 5000 });

        expect((await createUser()).status).toBe(429);
    });
});
