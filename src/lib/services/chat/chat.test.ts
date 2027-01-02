import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

// after() only works inside a Next.js request; these tests call the service directly.
vi.mock("next/server", async (importOriginal) => ({
    ...(await importOriginal<typeof import("next/server")>()),
    after: () => {},
}));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup, makeChat } from "@/test/factories";
import { createChatForEntity, getChatByIdForGroup, addMessageToGroupChat } from "./chat";
import Chat from "@/db/models/Chat";
import User from "@/db/models/User";
import { NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { EntityModel } from "@/types/models/chat";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

describe("createChatForEntity", () => {
    it("creates and persists a chat with entity data", async () => {
        const group = await makeGroup();
        const entityId = new Types.ObjectId();

        const result = await createChatForEntity(group._id, entityId, EntityModel.Question);

        expect(result.entity.toString()).toBe(entityId.toString());
        expect(result.entityModel).toBe(EntityModel.Question);
        expect(result.messages).toHaveLength(0);

        const stored = await Chat.findById(result._id);
        expect(stored?.entity.toString()).toBe(entityId.toString());
    });

    it("passes the correct entity model for Rally", async () => {
        const group = await makeGroup();
        const entityId = new Types.ObjectId();

        const result = await createChatForEntity(group._id, entityId, EntityModel.Rally);

        expect(result.entityModel).toBe(EntityModel.Rally);
    });
});

describe("getChatByIdForGroup", () => {
    it("returns a chat when it belongs to the requested group", async () => {
        const group = await makeGroup();
        const user = await makeUser({ username: "TestUser" });
        const chat = await makeChat({
            group: group._id,
            messages: [{ user: user._id, message: "Hello" }],
        });

        const result = await getChatByIdForGroup(group._id.toString(), chat._id.toString());

        expect(result._id.toString()).toBe(chat._id.toString());
        const msgUser = result.messages[0].user as unknown as { username: string };
        expect(msgUser.username).toBe("TestUser");
    });

    it("says who wrote a message, and nothing else about them", async () => {
        const group = await makeGroup();
        const user = await makeUser({ username: "Ada", groups: [group._id], avatar: "user/a" });
        const gone = await makeUser({ username: "Bo (deleted)" });
        await User.updateOne({ _id: gone._id }, { deletedAt: new Date(0) });
        const chat = await makeChat({
            group: group._id,
            messages: [user, gone].map(({ _id }) => ({ user: _id, message: "Hello" })),
        });

        const result = await getChatByIdForGroup(group._id.toString(), chat._id.toString());

        const sent = JSON.parse(JSON.stringify(result));
        expect(sent.messages.map((message: { user: object }) => message.user)).toEqual([
            { _id: user._id.toString(), username: "Ada" },
            {
                _id: gone._id.toString(),
                username: "Bo (deleted)",
                deletedAt: "1970-01-01T00:00:00.000Z",
            },
        ]);
    });

    it("throws NotFoundError when the chat belongs to another group", async () => {
        const realGroup = await makeGroup();
        const urlGroup = await makeGroup();
        const chat = await makeChat({ group: realGroup._id });

        await expect(
            getChatByIdForGroup(urlGroup._id.toString(), chat._id.toString())
        ).rejects.toThrow(NotFoundError);
    });
});

describe("addMessageToGroupChat", () => {
    it("adds a message when the chat belongs to the requested group", async () => {
        const user = await makeUser();
        const group = await makeGroup();
        const chat = await makeChat({ group: group._id });

        const result = await addMessageToGroupChat(
            group._id.toString(),
            chat._id.toString(),
            user._id.toString(),
            "Hello!"
        );

        expect(result.message).toBe("Hello!");

        const reloaded = await Chat.findById(chat._id);
        expect(reloaded?.messages).toHaveLength(1);
    });

    it("trims the message before saving", async () => {
        const user = await makeUser();
        const group = await makeGroup();
        const chat = await makeChat({ group: group._id });

        await addMessageToGroupChat(
            group._id.toString(),
            chat._id.toString(),
            user._id.toString(),
            "  Hello!  "
        );

        const reloaded = await Chat.findById(chat._id);
        expect(reloaded?.messages[0].message).toBe("Hello!");
    });

    it.each(["", "   ", null, undefined])("throws ValidationError for %j", async (message) => {
        const user = await makeUser();
        const group = await makeGroup();
        const chat = await makeChat({ group: group._id });

        await expect(
            addMessageToGroupChat(
                group._id.toString(),
                chat._id.toString(),
                user._id.toString(),
                message as string
            )
        ).rejects.toThrow(ValidationError);
    });

    it("lets nobody fill a chat alone", async () => {
        const [ada, bo] = [await makeUser(), await makeUser()];
        const group = await makeGroup();
        const chat = await makeChat({
            group: group._id,
            messages: Array.from({ length: 39 }, () => ({
                user: ada._id,
                message: "a".repeat(5000),
            })),
        });
        const send = (user: typeof ada, message: string) =>
            addMessageToGroupChat(
                group._id.toString(),
                chat._id.toString(),
                user._id.toString(),
                message
            );

        await expect(send(ada, "a".repeat(5000))).rejects.toThrow(ValidationError);
        await send(ada, "One more");
        await send(bo, "a".repeat(5000));

        expect((await Chat.findById(chat._id).orFail()).messages).toHaveLength(41);
    });

    it("throws NotFoundError when the chat belongs to another group", async () => {
        const user = await makeUser();
        const realGroup = await makeGroup();
        const urlGroup = await makeGroup();
        const chat = await makeChat({ group: realGroup._id });

        await expect(
            addMessageToGroupChat(
                urlGroup._id.toString(),
                chat._id.toString(),
                user._id.toString(),
                "Hello!"
            )
        ).rejects.toThrow(NotFoundError);
    });
});
