import { describe, expect, it } from "vitest";
import { UpdateGroupSchema } from "./groups";
import { AddSongSchema } from "./jukebox";
import { PushTokenSchema, RegisterPushTokenSchema } from "./users";

describe("size limits of what is stored", () => {
    const song = {
        spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC",
        title: "Song",
        artist: "Artist",
        coverImageUrl: `https://i.scdn.co/image/${"a".repeat(40)}`,
    };

    it("takes a song as Spotify describes it", () => {
        expect(AddSongSchema.safeParse(song).success).toBe(true);
    });

    it.each(["spotifyTrackId", "coverImageUrl"])("refuses a song with a huge %s", (field) => {
        expect(AddSongSchema.safeParse({ ...song, [field]: "a".repeat(1000) }).success).toBe(false);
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

    it("limits the packs of a group", () => {
        const packs = (list: string[]) =>
            UpdateGroupSchema.safeParse({ features: { questions: { settings: { packs: list } } } })
                .success;
        expect(packs(Array.from({ length: 50 }, (_, i) => `starterpack-v${i}-de`))).toBe(true);
        expect(packs(["a".repeat(1000)])).toBe(false);
        expect(packs(Array.from({ length: 1001 }, String))).toBe(false);
    });
});
