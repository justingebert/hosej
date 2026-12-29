import { expect, it, vi, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";

let userId = "";
vi.mock("@/lib/auth/getAuthToken", () => ({
    resolveAuthToken: async () => ({ token: { userId }, source: "web" }),
}));
const search = vi.hoisted(() => vi.fn(async (_query: string) => ({ tracks: { items: [] } })));
vi.mock("@/lib/integrations/spotify", () => ({ searchSpotifyTracks: search }));

import { setupTestDb, teardownTestDb } from "@/test/db";
import { makeGroup, makeUser } from "@/test/factories";
import { GET } from "./route";

beforeAll(setupTestDb);
afterAll(teardownTestDb);

it("searches for the first 200 letters", async () => {
    const user = await makeUser();
    userId = user._id.toString();
    const group = await makeGroup({ admin: user._id });
    const find = (q: string) =>
        GET(new NextRequest(`http://localhost/?q=${encodeURIComponent(q)}`), {
            params: Promise.resolve({ groupId: group._id.toString() }),
        });

    expect((await find("Bohemian Rhapsody")).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("Bohemian Rhapsody");

    // An emoji is two units long and must not be cut in half.
    expect((await find("🎵".repeat(300))).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("🎵".repeat(200));
});
