import { expect, it, vi, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";

let userId = "";
vi.mock("@/lib/auth/getAuthToken", () => ({
    resolveAuthToken: async () => ({ token: { userId }, source: "web" }),
}));
const search = vi.hoisted(() => vi.fn(async (_query: string): Promise<object[]> => []));
vi.mock("@/lib/integrations/appleMusic", () => ({ searchSongs: search }));

import { setupTestDb, teardownTestDb } from "@/test/db";
import { makeGroup, makeUser } from "@/test/factories";
import { GET } from "./route";

beforeAll(setupTestDb);
afterAll(teardownTestDb);

async function setup() {
    const user = await makeUser();
    userId = user._id.toString();
    const group = await makeGroup({ admin: user._id });
    return (q: string) =>
        GET(new NextRequest(`http://localhost/?q=${encodeURIComponent(q)}`), {
            params: Promise.resolve({ groupId: group._id.toString() }),
        });
}

it("searches for the first 200 letters", async () => {
    const find = await setup();

    expect((await find("Bohemian Rhapsody")).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("Bohemian Rhapsody");

    // An emoji is two units long and must not be cut in half.
    expect((await find("🎵".repeat(300))).status).toBe(200);
    expect(search).toHaveBeenLastCalledWith("🎵".repeat(200));
});

it("answers in the form that old versions of the phone app read", async () => {
    const find = await setup();
    const song = {
        appleMusicId: "1",
        title: "Title",
        artist: "Artist",
        album: "Album",
        coverImageUrl: "https://is1-ssl.mzstatic.com/a/600x600bb.jpg",
        previewUrl: "https://audio-ssl.itunes.apple.com/a.m4a",
        appleMusicUrl: "https://music.apple.com/de/album/a/1?i=1",
    };
    search.mockResolvedValueOnce([song, { ...song, coverImageUrl: "" }]);

    const { tracks } = await (await find("Title")).json();

    expect(tracks.items[0]).toEqual({
        id: "1",
        name: "Title",
        artists: [{ name: "Artist" }],
        album: { name: "Album", images: [{ url: song.coverImageUrl }] },
        previewUrl: song.previewUrl,
    });
    expect(tracks.items[1].album.images).toEqual([]);
});
