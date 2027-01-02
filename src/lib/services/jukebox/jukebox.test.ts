import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

const getSong = vi.hoisted(() => vi.fn());
vi.mock("@/lib/integrations/appleMusic", () => ({ getSong }));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup, makeJukebox } from "@/test/factories";
import { addSong, getJukebox, rateSong } from "./jukebox";
import Jukebox from "@/db/models/Jukebox";
import Group from "@/db/models/Group";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    vi.clearAllMocks();
});

const appleSong = {
    appleMusicId: "1440806053",
    title: "Test Song",
    artist: "Test Artist",
    album: "Test Album",
    coverImageUrl: "https://is1-ssl.mzstatic.com/a/600x600bb.jpg",
    previewUrl: "https://audio-ssl.itunes.apple.com/a.m4a",
    appleMusicUrl: "https://music.apple.com/de/album/a/1?i=1440806053",
};

describe("addSong", () => {
    beforeEach(() => {
        getSong.mockResolvedValue(appleSong);
    });

    it("adds a song to an active jukebox", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });
        const jukebox = await makeJukebox({ groupId: group._id, active: true });

        const result = await addSong(
            jukebox._id.toString(),
            group._id.toString(),
            user._id.toString(),
            "1440806053"
        );

        expect(result.songs).toHaveLength(1);
        expect(getSong).toHaveBeenCalledWith("1440806053");
        expect(result.songs[0]).toMatchObject(appleSong);
        expect(result.songs[0].submittedBy.toString()).toBe(user._id.toString());

        const reloaded = await Jukebox.findById(jukebox._id);
        expect(reloaded?.songs).toHaveLength(1);
    });

    it("takes one song when a person adds two at the same moment", async () => {
        const user = await makeUser();
        const { _id: groupId } = await makeGroup({ admin: user._id });
        const jukebox = await makeJukebox({ groupId, active: true });
        const add = () =>
            addSong(jukebox._id.toString(), groupId.toString(), user._id.toString(), "1440806053");

        const results = await Promise.allSettled([add(), add(), add()]);

        expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
        expect((await Jukebox.findById(jukebox._id).orFail()).songs).toHaveLength(1);
    });

    it("refuses a song that Apple doesn't have", async () => {
        getSong.mockResolvedValue(null);
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const jukebox = await makeJukebox({ groupId: group._id, active: true });

        await expect(
            addSong(jukebox._id.toString(), group._id.toString(), user._id.toString(), "1")
        ).rejects.toThrow(ValidationError);
        expect((await Jukebox.findById(jukebox._id).orFail()).songs).toHaveLength(0);
    });

    it("throws NotFoundError when jukebox not found", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            addSong(
                new Types.ObjectId().toString(),
                group._id.toString(),
                user._id.toString(),
                "1440806053"
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when jukebox is inactive", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const jukebox = await makeJukebox({ groupId: group._id, active: false });

        await expect(
            addSong(jukebox._id.toString(), group._id.toString(), user._id.toString(), "1440806053")
        ).rejects.toThrow(NotFoundError);
    });

    it("throws ConflictError when user already submitted a song", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const jukebox = await makeJukebox({
            groupId: group._id,
            active: true,
            songs: [
                {
                    spotifyTrackId: "existing",
                    title: "Existing",
                    artist: "A",
                    submittedBy: user._id,
                    ratings: [],
                },
            ],
        });

        await expect(
            addSong(jukebox._id.toString(), group._id.toString(), user._id.toString(), "1440806053")
        ).rejects.toThrow(ConflictError);
    });
});

describe("rateSong", () => {
    async function setupJukeboxWithSong(
        submitterId: Types.ObjectId,
        raters: Types.ObjectId[] = [],
        existingRatings: Array<{ userId: Types.ObjectId; rating: number }> = []
    ) {
        const group = await makeGroup({ members: raters.map((user) => ({ user })) });
        const jukebox = await makeJukebox({
            groupId: group._id,
            active: true,
            songs: [
                {
                    spotifyTrackId: "t",
                    title: "Song",
                    artist: "Artist",
                    submittedBy: submitterId,
                    ratings: existingRatings,
                },
            ],
        });
        return { group, jukebox, songId: jukebox.songs[0]._id as Types.ObjectId };
    }

    it("counts everyone's rating when several rate a song at the same moment", async () => {
        const raters = [await makeUser(), await makeUser(), await makeUser()];
        const { group, jukebox, songId } = await setupJukeboxWithSong(
            (await makeUser())._id,
            raters.map(({ _id }) => _id)
        );

        await Promise.all(
            raters.map(({ _id }) =>
                rateSong(
                    jukebox._id.toString(),
                    group._id.toString(),
                    songId.toString(),
                    _id.toString(),
                    50
                )
            )
        );

        const { songs } = await Jukebox.findById(jukebox._id).orFail();
        expect(songs[0].ratings).toHaveLength(3);
    });

    it("adds a rating to a song", async () => {
        const submitter = await makeUser();
        const rater = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong(submitter._id, [rater._id]);

        const result = await rateSong(
            jukebox._id.toString(),
            group._id.toString(),
            songId.toString(),
            rater._id.toString(),
            75
        );

        expect(result.song.ratings).toHaveLength(1);
        expect(result.song.ratings[0].rating).toBe(75);

        const reloaded = await Jukebox.findById(jukebox._id);
        expect(reloaded?.songs[0].ratings).toHaveLength(1);
        expect(reloaded?.songs[0].ratings[0].rating).toBe(75);
    });

    it("throws ValidationError for rating below 1", async () => {
        const submitter = await makeUser();
        const rater = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong(submitter._id);

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                songId.toString(),
                rater._id.toString(),
                0
            )
        ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for rating above 100", async () => {
        const submitter = await makeUser();
        const rater = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong(submitter._id);

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                songId.toString(),
                rater._id.toString(),
                101
            )
        ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for non-number rating", async () => {
        const submitter = await makeUser();
        const rater = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong(submitter._id);

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                songId.toString(),
                rater._id.toString(),
                "abc" as unknown as number
            )
        ).rejects.toThrow(ValidationError);
    });

    it("throws NotFoundError when jukebox not found", async () => {
        const rater = await makeUser();

        await expect(
            rateSong(
                new Types.ObjectId().toString(),
                new Types.ObjectId().toString(),
                new Types.ObjectId().toString(),
                rater._id.toString(),
                50
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when song not found", async () => {
        const rater = await makeUser();
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        const jukebox = await makeJukebox({ groupId: group._id, active: true, songs: [] });

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                new Types.ObjectId().toString(),
                rater._id.toString(),
                50
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("throws ConflictError when rating own song", async () => {
        const submitter = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong(submitter._id);

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                songId.toString(),
                submitter._id.toString(),
                50
            )
        ).rejects.toThrow(ConflictError);
    });

    it("throws ConflictError when user already rated", async () => {
        const submitter = await makeUser();
        const rater = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong(
            submitter._id,
            [rater._id],
            [{ userId: rater._id, rating: 60 }]
        );

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                songId.toString(),
                rater._id.toString(),
                50
            )
        ).rejects.toThrow(ConflictError);
    });

    it("refuses a jukebox that is over", async () => {
        const rater = await makeUser();
        const { group, jukebox, songId } = await setupJukeboxWithSong((await makeUser())._id);
        await Jukebox.updateOne({ _id: jukebox._id }, { active: false });

        await expect(
            rateSong(
                jukebox._id.toString(),
                group._id.toString(),
                songId.toString(),
                rater._id.toString(),
                50
            )
        ).rejects.toThrow("This Jukebox is over");
    });

    it("rejects a jukebox of another group", async () => {
        const submitter = await makeUser();
        const rater = await makeUser();
        const { jukebox, songId } = await setupJukeboxWithSong(submitter._id);
        const ownGroup = await makeGroup({ admin: rater._id });

        await expect(
            rateSong(
                jukebox._id.toString(),
                ownGroup._id.toString(),
                songId.toString(),
                rater._id.toString(),
                50
            )
        ).rejects.toThrow(NotFoundError);

        const reloaded = await Jukebox.findById(jukebox._id);
        expect(reloaded?.songs[0].ratings).toHaveLength(0);
    });
});

describe("points", () => {
    const pointsOf = async (groupId: Types.ObjectId, userId: Types.ObjectId) =>
        (await Group.findById(groupId).orFail()).members.find(({ user }) => user.equals(userId))!
            .points;
    const song = (submittedBy: Types.ObjectId) => ({ title: "S", artist: "A", submittedBy });

    async function setup(songs: (me: Types.ObjectId, other: Types.ObjectId) => unknown[]) {
        const [me, other] = [(await makeUser())._id, (await makeUser())._id];
        const group = await makeGroup({ admin: me, members: [{ user: me }, { user: other }] });
        const jukebox = await makeJukebox({
            groupId: group._id,
            active: true,
            songs: songs(me, other),
        });
        const ids = [jukebox._id.toString(), group._id.toString()] as const;
        const rate = async (index: number) => {
            const { songs: all } = await Jukebox.findById(jukebox._id).orFail();
            return rateSong(...ids, all[index]._id.toString(), me.toString(), 50);
        };
        return { ids, me, other, rate, points: () => pointsOf(group._id, me) };
    }

    it("gives one for a song", async () => {
        getSong.mockResolvedValue(appleSong);
        const { ids, me, points } = await setup(() => []);

        await addSong(...ids, me.toString(), "1440806053");

        expect(await points()).toBe(1);
    });

    it("gives one for the last song left to rate, your own doesn't count", async () => {
        const { rate, points } = await setup((me, other) => [song(other), song(me), song(other)]);

        expect((await rate(0)).points).toBe(0);
        expect((await rate(2)).points).toBe(1);
        expect(await points()).toBe(1);
    });

    it("gives it once, also when a song comes later", async () => {
        const { ids, other, rate, points } = await setup((_, other) => [song(other)]);
        await rate(0);
        await Jukebox.updateOne({ _id: ids[0] }, { $push: { songs: song(other) } });

        expect((await rate(1)).points).toBe(0);
        expect(await points()).toBe(1);
    });

    it("gives it once when the last two ratings arrive at the same moment", async () => {
        const { rate, points } = await setup((_, other) => [song(other), song(other)]);

        await Promise.all([rate(0), rate(1)]);

        expect(await points()).toBe(1);
    });
});

describe("getJukebox", () => {
    it("opens an old one with its scores, but not one of another group", async () => {
        const [me, other] = [await makeUser(), await makeUser()];
        const group = await makeGroup({ admin: me._id });
        const old = await makeJukebox({
            groupId: group._id,
            title: "Throwback",
            active: false,
            songs: [
                {
                    title: "S",
                    artist: "A",
                    submittedBy: other._id,
                    ratings: [
                        { userId: me._id, rating: 80 },
                        { userId: other._id, rating: 90 },
                    ],
                },
            ],
        });
        await makeJukebox({ groupId: group._id, active: true });
        const open = (groupId: Types.ObjectId) =>
            getJukebox(me._id.toString(), groupId.toString(), old._id.toString());

        expect(await open(group._id)).toMatchObject({
            title: "Throwback",
            active: false,
            userHasSubmitted: false,
            songs: [{ avgRating: 85, userHasRated: true }],
        });
        await expect(open((await makeGroup())._id)).rejects.toThrow(NotFoundError);
    });
});
