import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

vi.mock("@/lib/integrations/push", () => import("@/test/fakes/push"));
vi.mock("@/lib/integrations/storage", () => import("@/test/fakes/storage"));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup, makeRally } from "@/test/factories";
import {
    getActiveRallies,
    processRallyStateTransitions,
    createRallyByUser,
    activateRallies,
    getSubmissions,
    addSubmission,
    voteOnSubmission,
} from "./rally";
import Rally from "@/db/models/Rally";
import Group from "@/db/models/Group";
import { getPushCalls, resetPushFake } from "@/test/fakes/push";
import { resetStorageFake } from "@/test/fakes/storage";
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError,
} from "@/lib/api/errorHandling";
import { RallyStatus } from "@/types/models/rally";
import ActivityEvent from "@/db/models/ActivityEvent";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { NotificationEvent } from "@/lib/notifications/templates";
import { SUBMITTED_RALLY_POINTS } from "@/lib/utils/POINT_CONFIG";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    resetPushFake();
    resetStorageFake();
    vi.clearAllMocks();
});

describe("getActiveRallies", () => {
    it("returns empty array when no active rallies exist", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        const result = await getActiveRallies(user._id.toString(), group._id.toString());

        expect(result.rallies).toEqual([]);
        expect(result.message).toBe("No active rallies");
    });

    it("returns the running rallies, not the waiting ones", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        await makeRally({ groupId: group._id, status: RallyStatus.Submission });
        await makeRally({ groupId: group._id, status: RallyStatus.Voting });
        await makeRally({ groupId: group._id, status: RallyStatus.Created });

        const result = await getActiveRallies(user._id.toString(), group._id.toString());

        expect(result.rallies).toHaveLength(2);
    });

    it("does not mutate rally state or send notifications", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Submission });

        await getActiveRallies(user._id.toString(), group._id.toString());

        const reloaded = await Rally.findById(rally._id);
        expect(reloaded?.status).toBe(RallyStatus.Submission);
        expect(getPushCalls()).toHaveLength(0);
    });

    it("says what comes next only when none is running", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            features: { rallies: { settings: { everyDays: null } } },
        });
        const next = async () =>
            (await getActiveRallies(user._id.toString(), group._id.toString())).next;

        await makeRally({ groupId: group._id, status: RallyStatus.Completed });
        expect(await next()).toBeNull();
        await makeRally({ groupId: group._id });
        expect(await next()).toEqual({ startsAt: null });
        await makeRally({ groupId: group._id, status: RallyStatus.Submission });
        expect(await next()).toBeNull();
    });

    it("throws when group doesn't exist", async () => {
        const user = await makeUser();

        await expect(
            getActiveRallies(user._id.toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });
});

describe("processRallyStateTransitions", () => {
    // The job starts any time between 4:00 and 4:59 UTC.
    const night = (day: number, minute = 0) => new Date(Date.UTC(2027, 0, day, 4, minute));
    const statusOf = async (rally: { _id: unknown }) => (await Rally.findById(rally._id))?.status;
    const events = () => getPushCalls().map(({ event }) => event);

    async function groupWith(everyDays: number | null) {
        const user = await makeUser();
        const other = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [
                { user: user._id, name: "U" },
                { user: other._id, name: "O" },
            ],
            features: { rallies: { settings: { everyDays } } },
        });
        const run = (now: Date) => processRallyStateTransitions(group._id.toString(), now);
        /** What the page shows during the day after the job ran. */
        const onPage = async (now: Date) => {
            vi.useFakeTimers({ now, toFake: ["Date"] });
            try {
                const { rallies } = await getActiveRallies(
                    user._id.toString(),
                    group._id.toString()
                );
                return rallies.map(({ _id }) => _id.toString());
            } finally {
                vi.useRealTimers();
            }
        };
        const photo = { userId: other._id, imageKey: "k", votes: [] };
        return { group, run, photo, onPage };
    }

    it("silently returns when group not found", async () => {
        await expect(
            processRallyStateTransitions(new Types.ObjectId().toString())
        ).resolves.toBeUndefined();
    });

    it("does nothing when nothing is waiting or running", async () => {
        const { run } = await groupWith(7);
        await run(night(1));
        expect(getPushCalls()).toHaveLength(0);
    });

    it("runs a Rally from the first photo to the next Rally, one night at a time", async () => {
        const { group, run, photo, onPage } = await groupWith(7);
        const first = await makeRally({ groupId: group._id, lengthInDays: 3 });
        const second = await makeRally({ groupId: group._id, lengthInDays: 3 });

        await run(night(1, 50));
        expect(await statusOf(first)).toBe(RallyStatus.Submission);
        expect(await statusOf(second)).toBe(RallyStatus.Created);
        await Rally.updateOne({ _id: first._id }, { submissions: [photo] });

        await run(night(3, 59));
        expect(await statusOf(first)).toBe(RallyStatus.Submission);

        // Earlier in the hour than when it started, and still on time.
        await run(night(4, 5));
        expect(await statusOf(first)).toBe(RallyStatus.Voting);

        await run(night(5, 1));
        expect(await statusOf(first)).toBe(RallyStatus.Completed);
        expect((await Rally.findById(first._id))?.votingEnd).toEqual(night(5, 1));

        // Stays until the next one starts, a week after this one did.
        await run(night(7, 59));
        expect(await onPage(night(7, 59))).toEqual([first._id.toString()]);
        await run(night(8, 2));
        expect(await onPage(night(8, 2))).toEqual([second._id.toString()]);
        expect(await statusOf(second)).toBe(RallyStatus.Submission);

        expect(events()).toEqual([
            NotificationEvent.RallyStarted,
            NotificationEvent.RallyVoting,
            NotificationEvent.RallyResults,
            NotificationEvent.RallyStarted,
        ]);
    });

    it("changes nothing when the job runs twice in one night", async () => {
        const { group, run, photo } = await groupWith(7);
        const rally = await makeRally({
            groupId: group._id,
            status: RallyStatus.Submission,
            startTime: night(1),
            submissions: [photo],
        });
        await Rally.updateOne({ _id: rally._id }, { submissionEnd: night(4) });

        await run(night(4, 1));
        await run(night(4, 30));

        expect(await statusOf(rally)).toBe(RallyStatus.Voting);
        expect(events()).toEqual([NotificationEvent.RallyVoting]);
    });

    it("shows the winner for a day before the next one starts", async () => {
        const { group, run, photo, onPage } = await groupWith(7);
        // Ten days for photos: the next one was already due while it ran.
        const long = await makeRally({
            groupId: group._id,
            status: RallyStatus.Voting,
            startTime: night(1),
            submissions: [photo],
        });
        await Rally.updateOne({ _id: long._id }, { votingEnd: night(12) });
        const next = await makeRally({ groupId: group._id });

        await run(night(12));
        expect(await statusOf(long)).toBe(RallyStatus.Completed);
        expect(await statusOf(next)).toBe(RallyStatus.Created);
        expect(await onPage(night(12, 30))).toEqual([long._id.toString()]);

        await run(night(13));
        expect(await statusOf(next)).toBe(RallyStatus.Submission);
        expect(await onPage(night(13))).toEqual([next._id.toString()]);
    });

    it("shows a winner for the day even while another Rally runs", async () => {
        const { group, run, photo, onPage } = await groupWith(null);
        const running = await makeRally({
            groupId: group._id,
            status: RallyStatus.Submission,
            startTime: night(1),
        });
        await Rally.updateOne({ _id: running._id }, { submissionEnd: night(20) });
        const ending = await makeRally({
            groupId: group._id,
            status: RallyStatus.Voting,
            startTime: night(1),
            submissions: [photo],
        });
        await Rally.updateOne({ _id: ending._id }, { votingEnd: night(5) });

        await run(night(5));
        expect(await onPage(night(5, 30))).toEqual([running._id, ending._id].map(String));
        await run(night(6));
        expect(await onPage(night(6))).toEqual([running._id.toString()]);
    });

    it("forgets the activity of a Rally only when it left the page", async () => {
        const { group, run, photo } = await groupWith(7);
        const finished = await makeRally({
            groupId: group._id,
            status: RallyStatus.Voting,
            startTime: night(1),
            submissions: [photo],
        });
        await Rally.updateOne({ _id: finished._id }, { votingEnd: night(5) });
        await makeRally({ groupId: group._id });
        await ActivityEvent.create({
            groupId: group._id,
            type: ActivityType.RallyVote,
            feature: ActivityFeature.Rally,
            entityId: finished._id,
        });
        const news = () => ActivityEvent.countDocuments({ entityId: finished._id });

        await run(night(5));
        expect(await news()).toBe(1);
        await run(night(8));
        expect(await news()).toBe(0);
    });

    it("skips the vote when no photos came in", async () => {
        const { group, run, onPage } = await groupWith(7);
        const rally = await makeRally({
            groupId: group._id,
            status: RallyStatus.Submission,
            startTime: night(1),
        });
        await Rally.updateOne({ _id: rally._id }, { submissionEnd: night(4) });

        await run(night(4));

        expect(await statusOf(rally)).toBe(RallyStatus.Completed);
        expect(getPushCalls()).toHaveLength(0);
        expect(await onPage(night(4, 30))).toEqual([rally._id.toString()]);
        expect(await onPage(night(5))).toEqual([]);
    });

    it("starts none by itself when the group starts them by hand", async () => {
        const { group, run } = await groupWith(null);
        const rally = await makeRally({ groupId: group._id });
        await run(night(1));
        expect(await statusOf(rally)).toBe(RallyStatus.Created);
    });

    it("starts a Rally on its day, even next to another one or by hand", async () => {
        const { group, run } = await groupWith(null);
        const running = await makeRally({
            groupId: group._id,
            status: RallyStatus.Submission,
            startTime: night(1),
        });
        await Rally.updateOne({ _id: running._id }, { submissionEnd: night(9) });
        const dated = await makeRally({ groupId: group._id });
        await Rally.updateOne({ _id: dated._id }, { startOn: new Date("2027-01-05") });

        await run(night(4));
        expect(await statusOf(dated)).toBe(RallyStatus.Created);
        await run(night(5));
        expect(await statusOf(dated)).toBe(RallyStatus.Submission);
        expect(await statusOf(running)).toBe(RallyStatus.Submission);
    });

    it("never starts a dated Rally early", async () => {
        const { group, run } = await groupWith(7);
        const dated = await makeRally({ groupId: group._id });
        await Rally.updateOne({ _id: dated._id }, { startOn: new Date("2027-12-24") });
        await run(night(5));
        expect(await statusOf(dated)).toBe(RallyStatus.Created);
    });
});

describe("createRallyByUser", () => {
    it("creates a rally with chat and awards points", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U", points: 0 }],
        });

        await createRallyByUser(user._id.toString(), group._id.toString(), {
            task: "Take a photo",
            lengthInDays: 3,
        });

        const rally = await Rally.findOne({ groupId: group._id });
        expect(rally?.task).toBe("Take a photo");
        expect(rally?.chat).toBeTruthy();

        const reloaded = await Group.findById(group._id);
        expect(reloaded?.members[0].points).toBeGreaterThan(0);
    });

    it("throws ValidationError when task is missing", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        await expect(
            createRallyByUser(user._id.toString(), group._id.toString(), {
                task: "",
                lengthInDays: 3,
            })
        ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError when lengthInDays is missing", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        await expect(
            createRallyByUser(user._id.toString(), group._id.toString(), {
                task: "Test",
                lengthInDays: 0,
            })
        ).rejects.toThrow(ValidationError);
    });

    it("throws ForbiddenError when user not in group", async () => {
        const owner = await makeUser();
        const outsider = await makeUser();
        const group = await makeGroup({
            admin: owner._id,
            members: [{ user: owner._id, name: "O" }],
        });

        await expect(
            createRallyByUser(outsider._id.toString(), group._id.toString(), {
                task: "Test",
                lengthInDays: 3,
            })
        ).rejects.toThrow(ForbiddenError);
    });
});

describe("activateRallies", () => {
    it("starts the oldest one that waits", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "A" }],
        });
        const pending = await makeRally({ groupId: group._id, status: RallyStatus.Created });

        const result = await activateRallies(admin._id.toString(), group._id.toString());

        const reloaded = await Rally.findById(pending._id);
        expect(reloaded?.status).toBe(RallyStatus.Submission);
        expect(reloaded?.startTime).toBeInstanceOf(Date);
        expect(reloaded?.submissionEnd).toBeInstanceOf(Date);
        expect(result.rallies).toHaveLength(1);
    });

    it("takes what members wrote before anything from a pack, and stays with one pick", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "A" }],
        });
        const waiting = { groupId: group._id, status: RallyStatus.Created };
        const fromPack = () => makeRally({ ...waiting, templateId: new Types.ObjectId() });
        for (let i = 0; i < 5; i++) await fromPack();
        const own = await makeRally(waiting);
        const activate = () => activateRallies(admin._id.toString(), group._id.toString());

        const [first] = (await activate()).rallies;
        expect(first._id).toEqual(own._id);

        // Two people at the same moment: still only one Rally from the pack.
        await Rally.updateOne({ _id: own._id }, { status: RallyStatus.Completed });
        await Promise.all([activate(), activate()]);
        const running = await Rally.find({
            groupId: group._id,
            status: RallyStatus.Submission,
        });
        expect(running).toHaveLength(1);
        expect(running[0].templateId).toBeDefined();
    });

    it("starts none while one is running", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "A" }],
        });
        await makeRally({ groupId: group._id, status: RallyStatus.Submission });
        await makeRally({ groupId: group._id, status: RallyStatus.Created });

        const result = await activateRallies(admin._id.toString(), group._id.toString());

        expect(result.rallies).toHaveLength(1);
        const stillCreated = await Rally.find({
            groupId: group._id,
            status: RallyStatus.Created,
        });
        expect(stillCreated).toHaveLength(1);
    });

    it("lets a non-admin member activate", async () => {
        const admin = await makeUser();
        const member = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "A" },
                { user: member._id, name: "M" },
            ],
        });
        const pending = await makeRally({ groupId: group._id, status: RallyStatus.Created });

        const result = await activateRallies(member._id.toString(), group._id.toString());

        expect(result.rallies).toHaveLength(1);
        const reloaded = await Rally.findById(pending._id);
        expect(reloaded?.status).toBe(RallyStatus.Submission);
    });

    it("tells everyone but the person who started it, and gives them full days", async () => {
        const admin = await makeUser();
        const member = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "A" },
                { user: member._id, name: "M" },
            ],
        });
        await makeRally({ groupId: group._id, lengthInDays: 1 });

        const { rallies } = await activateRallies(admin._id.toString(), group._id.toString());

        expect(getPushCalls()).toHaveLength(1);
        expect(getPushCalls()[0].event).toBe(NotificationEvent.RallyStarted);
        expect(getPushCalls()[0].userIds?.map(String)).toEqual([member._id.toString()]);
        const { startTime, submissionEnd } = rallies[0];
        const hours = (submissionEnd!.getTime() - startTime!.getTime()) / 3_600_000;
        expect(hours).toBeGreaterThan(24);
        expect(hours).toBeLessThanOrEqual(52);
    });

    it("replaces the finished one and leaves dated ones alone", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        const finished = await makeRally({
            groupId: group._id,
            status: RallyStatus.Completed,
            submissions: [{ userId: admin._id, imageKey: "k", votes: [] }],
        });
        await Rally.updateOne({ _id: finished._id }, { votingEnd: new Date("2026-01-01") });
        const onPage = async () => {
            const page = await getActiveRallies(admin._id.toString(), group._id.toString());
            return page.rallies.map(({ _id }) => _id.toString());
        };
        const dated = await makeRally({ groupId: group._id });
        await Rally.updateOne({ _id: dated._id }, { startOn: new Date("2099-12-24") });
        const start = () => activateRallies(admin._id.toString(), group._id.toString());

        expect((await start()).rallies).toHaveLength(0);
        expect(await onPage()).toEqual([finished._id.toString()]);

        await makeRally({ groupId: group._id });
        expect((await start()).rallies).toHaveLength(1);
        expect(await onPage()).not.toContain(finished._id.toString());
        expect((await Rally.findById(dated._id))?.status).toBe(RallyStatus.Created);
    });

    it("rejects a user outside the group", async () => {
        const admin = await makeUser();
        const outsider = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "A" }],
        });

        await expect(
            activateRallies(outsider._id.toString(), group._id.toString())
        ).rejects.toThrow(ForbiddenError);
    });
});

describe("getSubmissions", () => {
    it("returns submissions with presigned URLs sorted by votes", async () => {
        const admin = await makeUser();
        const submitter1 = await makeUser();
        const submitter2 = await makeUser();
        const voter1 = await makeUser();
        const voter2 = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "A" }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Voting });
        rally.submissions.push(
            {
                userId: submitter1._id,
                imageKey: "group1/rally/r1/photo1.jpg",
                votes: [{ user: voter1._id, time: new Date() }],
            } as any,

            {
                userId: submitter2._id,
                imageKey: "group1/rally/r1/photo2.jpg",
                votes: [
                    { user: voter1._id, time: new Date() },
                    { user: voter2._id, time: new Date() },
                ],
            } as any
        );
        await rally.save();

        const result = await getSubmissions(
            admin._id.toString(),
            group._id.toString(),
            rally._id.toString()
        );

        expect(result).toHaveLength(2);
        expect((result[0].votes as unknown[]).length).toBe(2);
        expect((result[1].votes as unknown[]).length).toBe(1);
        expect(result[0].imageUrl).toBe("https://fake-s3.example.com/group1/rally/r1/photo2.jpg");
    });

    it("returns only your own photo until voting starts", async () => {
        const user = await makeUser();
        const other = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const rally = await makeRally({
            groupId: group._id,
            status: RallyStatus.Submission,
            submissions: [
                { userId: user._id, imageKey: "mine", votes: [] },
                { userId: other._id, imageKey: "theirs", votes: [] },
            ],
        });

        const result = await getSubmissions(
            user._id.toString(),
            group._id.toString(),
            rally._id.toString()
        );

        expect(result.map(({ imageKey }) => imageKey)).toEqual(["mine"]);
    });

    it("throws NotFoundError when rally doesn't exist", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        await expect(
            getSubmissions(
                user._id.toString(),
                group._id.toString(),
                new Types.ObjectId().toString()
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("does not reveal photos of another group's rally", async () => {
        const user = await makeUser();
        const ownGroup = await makeGroup({ admin: user._id });
        const otherGroup = await makeGroup();
        const rally = await makeRally({ groupId: otherGroup._id, status: RallyStatus.Voting });

        await expect(
            getSubmissions(user._id.toString(), ownGroup._id.toString(), rally._id.toString())
        ).rejects.toThrow(NotFoundError);
    });
});

describe("addSubmission", () => {
    it("adds a submission and awards points", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U", points: 0 }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Submission });

        const result = await addSubmission(
            user._id.toString(),
            group._id.toString(),
            rally._id.toString(),
            `${group._id}/rally/${rally._id}/photo`
        );

        expect(result.submissions).toHaveLength(1);
        expect(result.submissions[0].imageKey).toBe(`${group._id}/rally/${rally._id}/photo`);

        const reloadedGroup = await Group.findById(group._id);
        expect(reloadedGroup?.members[0].points).toBeGreaterThan(0);
    });

    it("takes one photo when a person sends two at the same moment", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Submission });
        const send = (photo: string) =>
            addSubmission(
                user._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                `${group._id}/rally/${rally._id}/${photo}`
            );

        const results = await Promise.allSettled([send("a"), send("b")]);

        expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
        expect((await Rally.findById(rally._id).orFail()).submissions).toHaveLength(1);
        expect((await Group.findById(group._id).orFail()).members[0].points).toBe(
            SUBMITTED_RALLY_POINTS
        );
    });

    it("throws ValidationError when imageKey is missing", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Submission });

        await expect(
            addSubmission(user._id.toString(), group._id.toString(), rally._id.toString(), "")
        ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError when rally is not in submission phase", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Voting });

        await expect(
            addSubmission(
                user._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                `${group._id}/rally/${rally._id}/photo`
            )
        ).rejects.toThrow(ValidationError);
    });

    it("throws ConflictError when user already submitted", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Submission });
        rally.submissions.push({
            userId: user._id,
            imageKey: "group1/rally/r1/existing.jpg",
            votes: [],
        } as any);
        await rally.save();

        await expect(
            addSubmission(
                user._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                `${group._id}/rally/${rally._id}/new`
            )
        ).rejects.toThrow(ConflictError);
    });

    it("rejects a rally of another group", async () => {
        const user = await makeUser();
        const ownGroup = await makeGroup({ admin: user._id });
        const otherGroup = await makeGroup();
        const rally = await makeRally({ groupId: otherGroup._id, status: RallyStatus.Submission });

        await expect(
            addSubmission(
                user._id.toString(),
                ownGroup._id.toString(),
                rally._id.toString(),
                `${ownGroup._id}/rally/${rally._id}/photo`
            )
        ).rejects.toThrow(NotFoundError);

        const reloaded = await Rally.findById(rally._id);
        expect(reloaded?.submissions).toHaveLength(0);
    });

    it("rejects a photo stored under another group", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const otherGroup = await makeGroup();
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Submission });

        await expect(
            addSubmission(
                user._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                `${otherGroup._id}/rally/${new Types.ObjectId()}/photo`
            )
        ).rejects.toThrow(ValidationError);
    });
});

describe("voteOnSubmission", () => {
    async function setupVotingRally(submitterId: Types.ObjectId, voterId: Types.ObjectId) {
        const group = await makeGroup({
            admin: voterId,
            members: [
                { user: voterId, name: "V" },
                { user: submitterId, name: "S" },
            ],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Voting });
        rally.submissions.push({
            userId: submitterId,
            imageKey: "group1/rally/r1/photo.jpg",
            votes: [],
        } as any);
        await rally.save();
        return { group, rally, submissionId: rally.submissions[0]._id as Types.ObjectId };
    }

    it("adds a vote atomically and awards points", async () => {
        const submitter = await makeUser();
        const voter = await makeUser();
        const { group, rally, submissionId } = await setupVotingRally(submitter._id, voter._id);

        await voteOnSubmission(
            voter._id.toString(),
            group._id.toString(),
            rally._id.toString(),
            submissionId.toString()
        );

        const reloaded = await Rally.findById(rally._id);
        expect(reloaded?.submissions[0].votes).toHaveLength(1);
        expect(reloaded?.submissions[0].votes[0].user.toString()).toBe(voter._id.toString());

        const reloadedGroup = await Group.findById(group._id);
        const voterMember = reloadedGroup?.members.find(
            (m) => m.user.toString() === voter._id.toString()
        );
        expect(voterMember?.points).toBeGreaterThan(0);
    });

    it("throws ConflictError when user votes on own submission", async () => {
        const user = await makeUser();
        const { group, rally, submissionId } = await setupVotingRally(user._id, user._id);

        await expect(
            voteOnSubmission(
                user._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                submissionId.toString()
            )
        ).rejects.toThrow(ConflictError);
    });

    it("throws ConflictError on duplicate vote", async () => {
        const submitter = await makeUser();
        const voter = await makeUser();
        const { group, rally, submissionId } = await setupVotingRally(submitter._id, voter._id);

        await voteOnSubmission(
            voter._id.toString(),
            group._id.toString(),
            rally._id.toString(),
            submissionId.toString()
        );

        await expect(
            voteOnSubmission(
                voter._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                submissionId.toString()
            )
        ).rejects.toThrow(ConflictError);
    });

    it("allows one vote per Rally, not one per photo", async () => {
        const submitter = await makeUser();
        const third = await makeUser();
        const voter = await makeUser();
        const { group, rally, submissionId } = await setupVotingRally(submitter._id, voter._id);
        rally.submissions.push({ userId: third._id, imageKey: "k", votes: [] } as any);
        await rally.save();
        const vote = (id: unknown) =>
            voteOnSubmission(
                voter._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                String(id)
            );

        await vote(rally.submissions[1]._id);
        await expect(vote(submissionId)).rejects.toThrow(ConflictError);

        const reloaded = await Rally.findById(rally._id);
        expect(reloaded?.submissions.map(({ votes }) => votes.length)).toEqual([0, 1]);
    });

    it("throws ValidationError when voting is not open", async () => {
        const submitter = await makeUser();
        const voter = await makeUser();
        const { group, rally, submissionId } = await setupVotingRally(submitter._id, voter._id);
        rally.status = RallyStatus.Submission;
        await rally.save();

        await expect(
            voteOnSubmission(
                voter._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                submissionId.toString()
            )
        ).rejects.toThrow(ValidationError);
    });

    it("throws NotFoundError when rally doesn't exist", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        await expect(
            voteOnSubmission(
                user._id.toString(),
                group._id.toString(),
                new Types.ObjectId().toString(),
                new Types.ObjectId().toString()
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when submission doesn't exist", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const rally = await makeRally({ groupId: group._id, status: RallyStatus.Voting });

        await expect(
            voteOnSubmission(
                user._id.toString(),
                group._id.toString(),
                rally._id.toString(),
                new Types.ObjectId().toString()
            )
        ).rejects.toThrow(NotFoundError);
    });
});
