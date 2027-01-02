import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/integrations/push", () => import("@/test/fakes/push"));
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/integrations/expoPush", () => ({ notify }));

import { clearCollections, setupTestDb, teardownTestDb } from "@/test/db";
import { makeGroup, makeJukebox, makeUser } from "@/test/factories";
import { getPushCalls, resetPushFake } from "@/test/fakes/push";
import ActivityEvent from "@/db/models/ActivityEvent";
import Chat from "@/db/models/Chat";
import Group from "@/db/models/Group";
import Jukebox from "@/db/models/Jukebox";
import { ConflictError, ForbiddenError } from "@/lib/api/errorHandling";
import { recordActivity } from "@/lib/services/activity";
import { createJukeboxPack } from "@/lib/services/question";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { getNextJukebox, startDueJukebox, startJukeboxByHand } from "./start";

beforeAll(async () => {
    await setupTestDb();
    // Its index keeps a group from having two.
    await Jukebox.init();
});
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    resetPushFake();
    vi.clearAllMocks();
});

const at = (iso: string) => new Date(iso);
const JOB = at("2027-02-10T04:20:00Z");

async function setup(settings = {}) {
    const [me, other] = [(await makeUser())._id, (await makeUser())._id];
    const { _id } = await makeGroup({
        admin: me,
        members: [{ user: me }, { user: other }],
        features: { jukebox: { settings } },
    });
    const userId = me.toString();
    const groupId = _id.toString();
    return {
        userId,
        groupId,
        other: other.toString(),
        job: async (now = JOB) => startDueJukebox(await Group.findById(_id).orFail(), now),
        byHand: (ending?: string) => startJukeboxByHand(userId, groupId, ending),
        run: async (title: string, createdAt: Date) =>
            (await makeJukebox({ groupId: _id, title, active: true, createdAt }))._id.toString(),
        running: async () =>
            (await Jukebox.find({ groupId, active: true })).map(({ title }) => title),
        all: async () =>
            (await Jukebox.find({ groupId }).sort({ _id: 1 })).map(({ title }) => title),
    };
}

describe("startDueJukebox", () => {
    it.each([
        [7, "2027-02-03T04:59:00Z", "2027-02-04T04:00:00Z"],
        [14, "2027-01-27T04:59:00Z", "2027-01-28T04:00:00Z"],
        [30, "2027-01-11T04:59:00Z", "2027-01-12T04:00:00Z"],
    ])(
        "starts the next one after %i days, and not a day earlier",
        async (everyDays, due, early) => {
            const ready = await setup({ everyDays, theme: "New" });
            await ready.run("Old", at(due));
            const waiting = await setup({ everyDays, theme: "New" });
            await waiting.run("Old", at(early));

            await ready.job();
            await waiting.job();

            expect(await ready.running()).toEqual(["New"]);
            expect(await ready.all()).toEqual(["Old", "New"]);
            expect(await waiting.all()).toEqual(["Old"]);
        }
    );

    it("leaves a group alone that starts them by hand", async () => {
        const group = await setup({ everyDays: null });
        await group.job();
        await group.run("Old", at("2020-01-01"));
        await group.job();

        expect(await group.all()).toEqual(["Old"]);
    });

    it("starts one where none is running, with a chat", async () => {
        const group = await setup();
        await group.job();

        const jukebox = await Jukebox.findOne({ groupId: group.groupId, active: true }).orFail();
        expect(jukebox.title).toBe("Recommended");
        const chat = await Chat.findById(jukebox.chat).orFail();
        expect([chat.entityModel, chat.entity]).toEqual(["Jukebox", jukebox._id]);
    });

    it.each([
        ["with one running", true],
        ["with none running", false],
    ])("starts only one when it runs twice at the same moment, %s", async (_, withOne) => {
        const group = await setup({ theme: "New" });
        if (withOne) await group.run("Old", at("2027-01-01"));

        await Promise.all([group.job(), group.job(), group.job()]);

        expect(await group.all()).toEqual(withOne ? ["Old", "New"] : ["New"]);
        expect(getPushCalls()).toHaveLength(1);
    });

    it("tells everyone the theme, on the web and in the app", async () => {
        const group = await setup({ theme: "Throwback" });
        await group.job();

        const members = [group.userId, group.other];
        const [push] = getPushCalls();
        expect([push.title, push.body]).toEqual(["New Jukebox 🎶", "Throwback"]);
        expect(push.userIds?.map(String)).toEqual(members);
        expect(notify).toHaveBeenCalledOnce();
        expect(notify.mock.calls[0][0]).toMatchObject({
            context: { theme: "Throwback" },
            prefKey: "jukeboxNew",
            data: { type: "jukeboxNew", groupId: group.groupId },
        });
    });
});

describe("the theme", () => {
    const themes = (...names: string[]) => names.map((theme) => ({ theme }));

    it("comes from the packs, each once, then it is the group's own", async () => {
        await createJukeboxPack("a-v1-en", themes("A1", "A2", "Childhood"));
        await createJukeboxPack("b-v1-en", themes("B1"));
        await createJukeboxPack("not-added-v1-en", themes("X"));
        const group = await setup({
            everyDays: null,
            theme: "Recommended",
            packs: ["a-v1-en", "b-v1-en"],
        });
        // As in a new group, which starts with a theme that is also in the pack.
        let running = await group.run("Childhood", at("2027-01-01"));
        for (let i = 0; i < 5; i++) {
            await group.byHand(running);
            const next = await Jukebox.findOne({ groupId: group.groupId, active: true }).orFail();
            running = next._id.toString();
        }

        const [first, ...others] = await group.all();
        expect(first).toBe("Childhood");
        expect(others.slice(0, 3).sort()).toEqual(["A1", "A2", "B1"]);
        expect(others.slice(3)).toEqual(["Recommended", "Recommended"]);
    });
});

describe("startJukeboxByHand", () => {
    it("ends the running one, and tells everyone but who started it", async () => {
        const group = await setup({ everyDays: null, theme: "New" });
        const old = await group.run("Old", new Date());

        await group.byHand(old);

        expect(await group.running()).toEqual(["New"]);
        expect(getPushCalls()[0].userIds?.map(String)).toEqual([group.other]);
    });

    it("doesn't end the new one on a second tap", async () => {
        const group = await setup({ everyDays: null, theme: "New" });
        const old = await group.run("Old", new Date());

        await Promise.all([group.byHand(old), group.byHand(old)]);
        await group.byHand(old);
        // From a page that was loaded while none was running.
        await group.byHand();

        expect(await group.all()).toEqual(["Old", "New"]);
    });

    it("is only for groups that start them by hand, and for members", async () => {
        const group = await setup({ everyDays: 7 });
        await expect(group.byHand()).rejects.toThrow(ConflictError);

        const outsider = (await makeUser())._id.toString();
        await expect(startJukeboxByHand(outsider, group.groupId)).rejects.toThrow(ForbiddenError);
        expect(await group.all()).toEqual([]);
    });

    it("leaves a Jukebox of another group and its news alone", async () => {
        const group = await setup({ everyDays: null });
        const elsewhere = await setup();
        const theirs = await elsewhere.run("Theirs", new Date());
        await recordActivity({
            groupId: elsewhere.groupId,
            type: ActivityType.JukeboxActivated,
            feature: ActivityFeature.Jukebox,
            entityId: theirs,
        });

        await group.byHand(theirs);

        expect(await elsewhere.running()).toEqual(["Theirs"]);
        expect(await ActivityEvent.countDocuments({ entityId: theirs })).toBe(1);
    });
});

describe("getNextJukebox", () => {
    const now = at("2027-02-10T18:00:00Z");

    it("says the day, the next night when that is over, or nothing for by hand", async () => {
        const weekly = await setup({ everyDays: 7 });
        const next = ({ userId, groupId }: typeof weekly) => getNextJukebox(userId, groupId, now);

        expect(await next(weekly)).toEqual({ startsAt: at("2027-02-11T04:00:00Z") });
        await weekly.run("Now", at("2027-02-08T04:30:00Z"));
        expect(await next(weekly)).toEqual({ startsAt: at("2027-02-15T04:00:00Z") });
        expect(await next(await setup({ everyDays: null }))).toEqual({ startsAt: null });
    });
});
