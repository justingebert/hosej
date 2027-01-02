import { describe, expect, it } from "vitest";
import { UpdateGroupSchema } from "./groups";
import { AddSongSchema } from "./jukebox";
import { PushTokenSchema, RegisterPushTokenSchema } from "./users";

describe("size limits of what is stored", () => {
    it("takes a song by Apple's ID, and nothing else about it", () => {
        expect(AddSongSchema.parse({ appleMusicId: "1440806053" })).toBe("1440806053");
        // Old versions of the phone app
        expect(
            AddSongSchema.parse({
                spotifyTrackId: "1440806053",
                title: "Song",
                artist: "Artist",
                coverImageUrl: "https://evil.example/pixel.gif",
            })
        ).toBe("1440806053");
    });

    it.each([
        ["no ID", {}],
        ["an ID from Spotify", { spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC" }],
        ["an ID that isn't one", { appleMusicId: "../../evil" }],
        ["a huge ID", { appleMusicId: "1".repeat(1000) }],
    ])("refuses a song with %s", (_, body) => {
        const { error } = AddSongSchema.safeParse(body);
        expect(error?.issues[0].message).toBe("Search for the song again");
    });

    it("limits push tokens", () => {
        const expo = (length: number) =>
            RegisterPushTokenSchema.safeParse({
                token: `ExponentPushToken[${"a".repeat(length)}]`,
                platform: "ios",
            }).success;
        expect([expo(22), expo(5000)]).toEqual([true, false]);

        const web = (length: number) =>
            PushTokenSchema.safeParse({ token: "a".repeat(length) }).success;
        expect([web(142), web(5000)]).toEqual([true, false]);
    });

    it("limits the theme of the Jukebox and how often it starts", () => {
        const jukebox = (settings: object) =>
            UpdateGroupSchema.safeParse({ features: { jukebox: { settings } } }).success;
        expect([7, 14, 30, null].map((everyDays) => jukebox({ everyDays }))).not.toContain(false);
        expect([0, 91, "7"].map((everyDays) => jukebox({ everyDays }))).not.toContain(true);
        expect(["a", "a".repeat(40)].map((theme) => jukebox({ theme }))).not.toContain(false);
        expect(["", "  ", "a".repeat(41)].map((theme) => jukebox({ theme }))).not.toContain(true);
    });

    it("limits the packs of a group", () => {
        const packs = (list: string[]) =>
            UpdateGroupSchema.safeParse({ features: { questions: { settings: { packs: list } } } })
                .success;
        expect(packs(Array.from({ length: 50 }, (_, i) => `starterpack-v${i}-de`))).toBe(true);
        expect(packs(["a".repeat(1000)])).toBe(false);
        expect(packs(Array.from({ length: 1001 }, String))).toBe(false);
    });
});
