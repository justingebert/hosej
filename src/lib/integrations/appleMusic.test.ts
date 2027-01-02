// @vitest-environment node
import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { publicKey, privateKey } = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { generateKeyPairSync } = require("crypto") as typeof import("crypto");
    return generateKeyPairSync("ec", {
        namedCurve: "P-256",
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
});
vi.mock("@/env", () => ({
    env: {
        APPLE_MUSIC_KEY_ID: "KEY",
        APPLE_MUSIC_TEAM_ID: "TEAM",
        // As it stands in a settings file, on one line.
        APPLE_MUSIC_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
    },
}));

import { getSong, searchSongs } from "./appleMusic";

const resource = {
    id: "1440806053",
    attributes: {
        name: "Bohemian Rhapsody",
        artistName: "Queen",
        albumName: "A Night at the Opera",
        artwork: { url: "https://is1-ssl.mzstatic.com/image/a.jpg/{w}x{h}bb.jpg" },
        previews: [{ url: "https://audio-ssl.itunes.apple.com/a.m4a" }],
        url: "https://music.apple.com/de/album/a/1?i=1440806053",
    },
};
const song = {
    appleMusicId: "1440806053",
    title: "Bohemian Rhapsody",
    artist: "Queen",
    album: "A Night at the Opera",
    coverImageUrl: "https://is1-ssl.mzstatic.com/image/a.jpg/600x600bb.jpg",
    previewUrl: "https://audio-ssl.itunes.apple.com/a.m4a",
    appleMusicUrl: "https://music.apple.com/de/album/a/1?i=1440806053",
};

const fetchMock = vi.fn<typeof fetch>();
const answer = (status: number, body: unknown = {}) =>
    new Response(JSON.stringify(body), { status });

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
});

it("searches and signs the request with our key", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { results: { songs: { data: [resource] } } }));

    expect(await searchSongs("böhmian & co")).toEqual([song]);

    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).searchParams.get("term")).toBe("böhmian & co");
    const token = new Headers(options?.headers).get("Authorization")!.replace("Bearer ", "");
    const [header, payload, signature] = token.split(".");
    const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
    expect(read(header)).toEqual({ alg: "ES256", kid: "KEY" });
    expect(read(payload).iss).toBe("TEAM");
    expect(
        crypto.verify(
            "sha256",
            Buffer.from(`${header}.${payload}`),
            { key: publicKey, dsaEncoding: "ieee-p1363" },
            Buffer.from(signature, "base64url")
        )
    ).toBe(true);
});

it("finds nothing", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { results: {} }));
    expect(await searchSongs("qqqqq")).toEqual([]);
});

it("gets one song, also without a cover or a preview", async () => {
    const { artwork: _artwork, previews: _previews, ...attributes } = resource.attributes;
    fetchMock.mockResolvedValueOnce(answer(200, { data: [resource] }));
    fetchMock.mockResolvedValueOnce(answer(200, { data: [{ ...resource, attributes }] }));

    expect(await getSong("1440806053")).toEqual(song);
    expect(await getSong("1440806053")).toEqual({
        ...song,
        coverImageUrl: "",
        previewUrl: undefined,
    });
});

it("says when Apple doesn't have the song", async () => {
    fetchMock.mockResolvedValueOnce(answer(404));
    expect(await getSong("1")).toBeNull();
});

// 401: refuses a token that is fine, 429: too many questions, 500: is down.
describe.each([401, 429, 500])("when Apple Music answers with %i", (broken) => {
    beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));

    const track = {
        trackId: 1440806053,
        trackName: "Bohemian Rhapsody",
        artistName: "Queen",
        collectionName: "A Night at the Opera",
        artworkUrl100: "https://is1-ssl.mzstatic.com/image/a.jpg/100x100bb.jpg",
        previewUrl: song.previewUrl,
        trackViewUrl: song.appleMusicUrl,
    };
    const open = (status: number, results: object[] = []) =>
        fetchMock.mockImplementation(async (url) =>
            String(url).startsWith("https://itunes.apple.com/")
                ? answer(status, { results })
                : answer(broken)
        );

    it("finds the same songs in the open search", async () => {
        open(200, [track]);
        expect(await searchSongs("böhmian & co")).toEqual([song]);
        const url = new URL(String(fetchMock.mock.lastCall![0]));
        expect(url.searchParams.get("term")).toBe("böhmian & co");

        expect(await getSong("1440806053")).toEqual(song);
        expect(String(fetchMock.mock.lastCall![0])).toContain("id=1440806053");
    });

    it("says when the open search doesn't have the song", async () => {
        open(200);
        expect(await searchSongs("qqqqq")).toEqual([]);
        expect(await getSong("1")).toBeNull();
    });

    it("fails when that is down too", async () => {
        open(403);
        await expect(searchSongs("a")).rejects.toThrow("403");
        await expect(getSong("1")).rejects.toThrow("403");
    });
});
