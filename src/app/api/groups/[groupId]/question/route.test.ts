import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { Types } from "mongoose";
import { NextRequest } from "next/server";

let userId = "";
vi.mock("@/lib/auth/getAuthToken", () => ({
    resolveAuthToken: async () => ({ token: { userId }, source: "web" }),
}));
vi.mock("@/lib/integrations/storage", () => import("@/test/fakes/storage"));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeGroup, makeQuestion, makeUser } from "@/test/factories";
import Question from "@/db/models/Question";
import { POST } from "./route";
import { POST as activate } from "./activate/route";
import * as questionRoute from "./[questionId]/route";

beforeAll(setupTestDb);
afterAll(teardownTestDb);

let groupId: Types.ObjectId;
beforeEach(async () => {
    await clearCollections();
    const user = await makeUser();
    userId = user._id.toString();
    groupId = (await makeGroup({ admin: user._id }))._id;
});

const send = (handler: typeof POST, body?: object) =>
    handler(
        new NextRequest("http://localhost", { method: "POST", body: JSON.stringify(body ?? {}) }),
        { params: Promise.resolve({ groupId: groupId.toString() }) }
    );

/** What the app sends. */
const question = {
    category: "Daily",
    questionType: "custom",
    question: "Tea or milk?",
    multiSelect: false,
    options: ["Tea", "Milk"],
};
const create = (changes: object = {}) => send(POST, { ...question, ...changes });

describe("POST /api/groups/[groupId]/question", () => {
    it("stores whoever is signed in as the author", async () => {
        const somebodyElse = (await makeUser())._id.toString();

        expect((await create({ submittedBy: somebodyElse })).status).toBe(201);
        expect((await create()).status).toBe(201);

        const authors = (await Question.find()).map((q) => q.submittedBy?.toString());
        expect(authors).toEqual([userId, userId]);
    });

    it("gives a rating the numbers that the app shows", async () => {
        expect((await create({ questionType: "rating", options: ["x"] })).status).toBe(201);

        const stored = await Question.findOne().orFail();
        expect(stored.options).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    });
});

describe("a question that exists", () => {
    it("can't be changed", () => {
        expect(Object.keys(questionRoute)).toEqual(["GET"]);
    });
});

describe("POST /api/groups/[groupId]/question/activate", () => {
    const wait = async (count: number) => {
        for (let i = 0; i < count; i++) await makeQuestion({ groupId });
    };
    const open = () => Question.countDocuments({ groupId, active: true });
    const used = () => Question.countDocuments({ groupId, used: true });

    it("opens the next question when none is open", async () => {
        await wait(3);

        expect(await (await send(activate)).json()).toEqual({ activated: 1 });
        expect([await open(), await used()]).toEqual([1, 1]);
    });

    it("changes nothing while one is open", async () => {
        await wait(3);

        for (let i = 0; i < 3; i++) {
            expect(await (await send(activate)).json()).toEqual({ activated: 1 });
        }
        expect([await open(), await used()]).toEqual([1, 1]);
    });

    it("ends none when someone else starts one at the same moment", async () => {
        await wait(3);
        await send(activate);
        // What this request saw just before the other one was done.
        vi.spyOn(Question, "countDocuments").mockResolvedValueOnce(0);

        await send(activate);

        expect(await open()).toBe(await used());
    });

    it("says so when nothing is left", async () => {
        expect(await (await send(activate)).json()).toEqual({ activated: 0 });
    });
});
