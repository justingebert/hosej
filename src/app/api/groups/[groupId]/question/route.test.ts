import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { Types } from "mongoose";
import { NextRequest } from "next/server";

let userId = "";
vi.mock("@/lib/auth/getAuthToken", () => ({
    resolveAuthToken: async () => ({ token: { userId }, source: "web" }),
}));
vi.mock("@/lib/integrations/storage", () => import("@/test/fakes/storage"));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeGroup, makeUser } from "@/test/factories";
import Question from "@/db/models/Question";
import { POST } from "./route";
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
});

describe("a question that exists", () => {
    it("can't be changed", () => {
        expect(Object.keys(questionRoute)).toEqual(["GET"]);
    });
});
