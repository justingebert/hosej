import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/integrations/push", () => import("@/test/fakes/push"));
vi.mock("@/lib/services/question", async (original) => {
    const actual = await original<typeof import("@/lib/services/question")>();
    return { ...actual, activateSmartQuestions: vi.fn(actual.activateSmartQuestions) };
});

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeGroup, makeQuestion, makeRally } from "@/test/factories";
import { env } from "@/env";
import Jukebox from "@/db/models/Jukebox";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import { activateSmartQuestions, startQuestions } from "@/lib/services/question";
import { RallyStatus } from "@/types/models/rally";
import { GET } from "./route";

const TODAY = new Date("2026-03-10T04:20:00.000Z");
const TOMORROW = new Date("2026-03-11T04:10:00.000Z");

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
});
afterEach(() => vi.useRealTimers());

const runJob = async () => {
    const headers = { authorization: `Bearer ${env.CRON_SECRET}` };
    const response = await GET(new NextRequest("http://localhost/api/cron", { headers }), {});
    expect(response.status).toBe(200);
};

/** A group with three questions and a Rally waiting, and a Jukebox that starts today. */
async function makeWaitingGroup() {
    const group = await makeGroup({
        features: { jukebox: { settings: { activationDays: [TODAY.getDate()] } } },
    });
    for (const question of ["1", "2", "3"]) {
        await makeQuestion({
            groupId: group._id,
            question,
            createdAt: new Date(`2026-03-0${question}`),
        });
    }
    await makeRally({ groupId: group._id });
    return group._id;
}

const openQuestions = async () =>
    (await Question.find({ active: true })).map(({ question }) => question);

describe("GET /api/cron", () => {
    it("changes nothing when it runs again on the same day", async () => {
        await makeWaitingGroup();

        await runJob();
        await runJob();

        expect(await openQuestions()).toEqual(["1"]);
        expect(await Jukebox.countDocuments()).toBe(1);
    });

    it("runs once when it is started twice at the same moment", async () => {
        await makeWaitingGroup();

        await Promise.all([runJob(), runJob()]);

        expect(await openQuestions()).toEqual(["1"]);
        expect(await Jukebox.countDocuments()).toBe(1);
    });

    it("opens the next question the day after", async () => {
        await makeWaitingGroup();

        await runJob();
        vi.setSystemTime(TOMORROW);
        await runJob();

        expect(await openQuestions()).toEqual(["2"]);
    });

    it("still has its day when somebody opened a question by hand", async () => {
        const groupId = await makeWaitingGroup();

        await startQuestions(groupId.toString());
        await runJob();

        expect(await openQuestions()).toEqual(["2"]);
    });

    it("starts the Jukebox and the Rally when the questions fail", async () => {
        await makeWaitingGroup();
        vi.mocked(activateSmartQuestions).mockRejectedValueOnce(new Error("no questions today"));
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        await runJob();

        expect(await Jukebox.countDocuments({ active: true })).toBe(1);
        expect(await Rally.countDocuments({ status: RallyStatus.Submission })).toBe(1);
        expect(log).toHaveBeenCalledOnce();
        log.mockRestore();
    });
});
