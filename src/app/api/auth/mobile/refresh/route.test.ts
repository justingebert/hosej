// @vitest-environment node
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { NextRequest } from "next/server";

const count = vi.hoisted(() => vi.fn());
vi.mock("@sentry/nextjs", () => ({ metrics: { count }, captureMessage: vi.fn() }));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser } from "@/test/factories";
import { createMobileSession } from "@/lib/services/user/mobileSession";
import { POST } from "./route";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    count.mockClear();
});

const refresh = (refreshToken: string, client?: string) =>
    POST(
        new NextRequest("http://localhost", {
            method: "POST",
            body: JSON.stringify({ refreshToken }),
            headers: client ? { "x-hosej-client": client } : {},
        }),
        {}
    );
const signIn = async () => (await createMobileSession((await makeUser())._id)).refreshToken;
const counted = () => count.mock.calls.map(([, , { attributes }]) => attributes);

describe("POST /api/auth/mobile/refresh", () => {
    it("counts which version of the app is in use", async () => {
        const token = await signIn();
        const response = await refresh(token, "platform=ios&date=2026-12-30&update=abc");

        expect(response.status).toBe(200);
        expect(counted()).toEqual([{ platform: "ios", date: "2026-12-30", update: "abc" }]);
    });

    it("counts versions from before they said which one they are", async () => {
        await refresh(await signIn(), "mobile");
        await refresh(await signIn());

        const unknown = { platform: "unknown", date: "unknown", update: "unknown" };
        expect(counted()).toEqual([unknown, unknown]);
    });

    it("keeps what it counts short, whatever is sent", async () => {
        await refresh(await signIn(), `platform=${"x".repeat(5000)}`);

        expect(counted()[0].platform).toHaveLength(40);
    });

    it("counts nobody who isn't signed in", async () => {
        expect((await refresh("made-up".repeat(5), "platform=ios")).status).toBe(401);
        expect(count).not.toHaveBeenCalled();
    });
});
