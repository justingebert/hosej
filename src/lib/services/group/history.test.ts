import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";

vi.mock("@/lib/integrations/push", () => import("@/test/fakes/push"));
vi.mock("@/lib/integrations/storage", () => import("@/test/fakes/storage"));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeGroup, makeJukebox, makeQuestion, makeRally, makeUser } from "@/test/factories";
import Photobooth from "@/db/models/Photobooth";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import { ForbiddenError, NotFoundError } from "@/lib/api/errorHandling";
import { getFinishedRally } from "@/lib/services/rally";
import { QuestionType } from "@/types/models/question";
import { RallyStatus } from "@/types/models/rally";
import { getHistoryEntries } from "./history";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

const day = (number: number) => new Date(Date.UTC(2026, 11, number, 5));

async function setup() {
    const user = await makeUser();
    const group = await makeGroup({ admin: user._id, members: [{ user: user._id, name: "U" }] });
    const [userId, groupId] = [user._id.toString(), group._id.toString()];

    const photo = (imageKey: string, votes: number) => ({
        userId: user._id,
        imageKey,
        votes: Array.from({ length: votes }, () => ({ user: new Types.ObjectId() })),
    });
    const question = async (title: string, date: Date, overrides = {}) => {
        const { _id } = await makeQuestion({
            groupId: group._id,
            question: title,
            used: true,
            active: false,
            ...overrides,
        });
        await Question.updateOne({ _id }, { usedAt: date });
    };
    const rally = async (task: string, date: Date, submissions: unknown[], overrides = {}) => {
        const { _id } = await makeRally({
            groupId: group._id,
            task,
            status: RallyStatus.Completed,
            submissions,
            ...overrides,
        });
        await Rally.updateOne({ _id }, { votingEnd: date });
        return _id.toString();
    };
    const titles = async (filter = {}) =>
        (await getHistoryEntries(userId, groupId, { limit: 10, offset: 0, ...filter })).map(
            ({ title }) => title
        );
    return { userId, groupId, photo, question, rally, titles };
}

describe("getHistoryEntries", () => {
    it("mixes questions and finished Rallies by day, page by page", async () => {
        const { photo, question, rally, titles } = await setup();
        await question("Q20", day(20));
        await rally("R21", day(21), [photo("a", 0)]);
        await question("Q22", day(22));
        await rally("R23", day(23), [photo("b", 1)]);

        expect(await titles()).toEqual(["R23", "Q22", "R21", "Q20"]);
        expect(await titles({ limit: 3 })).toEqual(["R23", "Q22", "R21"]);
        expect(await titles({ limit: 3, offset: 3 })).toEqual(["Q20"]);
    });

    it("shows a Rally with the photo that got the most votes", async () => {
        const { userId, groupId, photo, rally } = await setup();
        const id = await rally("R", day(1), [photo("a", 1), photo("best", 3), photo("c", 2)]);

        const [entry] = await getHistoryEntries(userId, groupId, { limit: 10, offset: 0 });
        expect(entry).toEqual({
            type: "rally",
            _id: id,
            title: "R",
            date: day(1),
            photo: { _id: expect.any(String), url: "https://fake-s3.example.com/best" },
        });
    });

    it("leaves out what is running, waiting, without photos or from another group", async () => {
        const { photo, question, rally, titles } = await setup();
        await question("Today's", day(28), { active: true });
        await question("Not asked yet", day(28), { used: false });
        await rally("Voting", day(29), [photo("a", 1)], { status: RallyStatus.Voting });
        await rally("No photos", day(20), []);
        await rally("Elsewhere", day(20), [photo("a", 1)], { groupId: new Types.ObjectId() });

        expect(await titles()).toEqual([]);
    });

    it("filters by kind, text and who wrote it", async () => {
        const { userId, photo, question, rally, titles } = await setup();
        await question("Best cat?", day(1), {
            questionType: QuestionType.Text,
            submittedBy: new Types.ObjectId(userId),
        });
        await question("Best dog?", day(2));
        await rally("Best photo of a cat", day(3), [photo("a", 1)]);

        expect(await titles({ kinds: ["rally"] })).toEqual(["Best photo of a cat"]);
        expect(await titles({ kinds: [QuestionType.Text] })).toEqual(["Best cat?"]);
        expect(await titles({ kinds: ["rally", QuestionType.Text] })).toEqual([
            "Best photo of a cat",
            "Best cat?",
        ]);
        expect(await titles({ search: "CAT" })).toEqual(["Best photo of a cat", "Best cat?"]);
        expect(await titles({ search: ".*" })).toEqual([]);
        // Nobody sees who wrote a Rally.
        expect(await titles({ writtenBy: [userId] })).toEqual(["Best cat?"]);
    });

    it("adds finished Photobooths with photos, for apps that ask for them", async () => {
        const { userId, groupId, question, titles } = await setup();
        await question("Q20", day(20));
        const photos = ["a", "b", "c", "d"].map((backKey) => ({
            userId: new Types.ObjectId(),
            backKey,
            frontKey: `${backKey}-selfie`,
            sentAt: day(21),
        }));
        const make = (start: number, sent: typeof photos) =>
            Photobooth.create({
                groupId,
                startedAt: day(start),
                closesAt: day(start + 1),
                photos: sent,
            });
        const { _id } = await make(21, photos);
        await make(18, []);
        await make(28, photos);
        const all = { limit: 10, offset: 0, photobooth: true };
        const entries = (filter = {}) =>
            getHistoryEntries(userId, groupId, { ...all, ...filter }, day(28));

        const [entry, ...others] = await entries();
        expect(entry).toEqual({
            type: "photobooth",
            _id: _id.toString(),
            title: "Photobooth",
            date: day(21),
            photos: ["a", "b", "c"].map((key) => ({
                _id: expect.any(String),
                url: `https://fake-s3.example.com/${key}`,
            })),
        });
        expect(others.map(({ title }) => title)).toEqual(["Q20"]);

        expect(await entries({ kinds: ["photobooth"] })).toHaveLength(1);
        expect(await entries({ kinds: ["rally"] })).toEqual([]);
        expect(await entries({ search: "photob" })).toHaveLength(1);
        expect(await entries({ search: "zebra" })).toEqual([]);
        expect(await entries({ writtenBy: [userId] })).toEqual([]);
        expect(await titles()).toEqual(["Q20"]);
    });

    it("adds ended Jukeboxes with songs, for apps that ask for them", async () => {
        const { userId, groupId, question, titles } = await setup();
        await question("Q20", day(20));
        const make = (title: string | undefined, start: number, songs: number, active = false) =>
            makeJukebox({
                groupId: new Types.ObjectId(groupId),
                title,
                active,
                createdAt: day(start),
                songs: Array.from({ length: songs }, () => ({
                    title: "S",
                    artist: "A",
                    submittedBy: new Types.ObjectId(),
                })),
            });
        const { _id } = await make("Best song for a long drive", 18, 2);
        await make("Empty", 19, 0);
        await make("Running", 21, 1, true);

        const all = { limit: 10, offset: 0, jukebox: true };
        expect((await getHistoryEntries(userId, groupId, all))[1]).toEqual({
            type: "jukebox",
            _id: _id.toString(),
            title: "Best song for a long drive",
            date: day(18),
        });

        expect(await titles()).toEqual(["Q20"]);
        const withJukebox = (filter = {}) => titles({ jukebox: true, ...filter });
        expect(await withJukebox()).toEqual(["Q20", "Best song for a long drive"]);
        expect(await withJukebox({ kinds: ["jukebox"] })).toEqual(["Best song for a long drive"]);
        expect(await withJukebox({ kinds: ["rally"] })).toEqual([]);
        expect(await withJukebox({ search: "DRIVE" })).toEqual(["Best song for a long drive"]);
        expect(await withJukebox({ writtenBy: [userId] })).toEqual([]);
    });

    it("is for members only", async () => {
        const { groupId } = await setup();
        const outsider = (await makeUser())._id.toString();
        await expect(
            getHistoryEntries(outsider, groupId, { limit: 10, offset: 0 })
        ).rejects.toThrow(ForbiddenError);
    });
});

describe("getFinishedRally", () => {
    it("opens a finished Rally, not one people still vote in", async () => {
        const { userId, groupId, photo, rally } = await setup();
        const finished = await rally("Done", day(1), [photo("a", 1)]);
        const voting = await rally("Voting", day(1), [photo("a", 1)], {
            status: RallyStatus.Voting,
        });

        expect((await getFinishedRally(userId, groupId, finished)).task).toBe("Done");
        await expect(getFinishedRally(userId, groupId, voting)).rejects.toThrow(NotFoundError);
        const outsider = (await makeUser())._id.toString();
        await expect(getFinishedRally(outsider, groupId, finished)).rejects.toThrow(ForbiddenError);
    });
});
