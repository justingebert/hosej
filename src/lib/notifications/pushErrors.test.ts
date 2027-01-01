// @vitest-environment node
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";

const { sendExpo, sendFirebase } = vi.hoisted(() => ({ sendExpo: vi.fn(), sendFirebase: vi.fn() }));

vi.mock("expo-server-sdk", () => ({
    Expo: class {
        static isExpoPushToken = () => true;
        chunkPushNotifications = (messages: unknown[]) => [messages];
        sendPushNotificationsAsync = sendExpo;
    },
}));
vi.mock("firebase-admin", () => ({
    default: { apps: [{}], messaging: () => ({ sendEachForMulticast: sendFirebase }) },
}));

import PushToken from "@/db/models/PushToken";
import User from "@/db/models/User";
import { notify } from "@/lib/integrations/expoPush";
import { NotificationEvent } from "@/lib/notifications/templates";
import { sendNotification } from "@/lib/sendNotification";
import { clearCollections, setupTestDb, teardownTestDb } from "@/test/db";
import { makeUser } from "@/test/factories";

// Everything in console.error goes to Sentry, and with its push token anybody can
// send a message to a phone.
describe("the log of a push that failed", () => {
    const logged = () => vi.mocked(console.error).mock.calls.map(String).join("\n");

    beforeAll(setupTestDb);
    afterAll(teardownTestDb);
    beforeEach(async () => {
        await clearCollections();
        vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it("shows only the end of an app's token", async () => {
        const token = "ExponentPushToken[abcdefghijklmnop]";
        const user = await makeUser();
        await PushToken.create({ token, userId: user._id, platform: "ios" });
        sendExpo.mockResolvedValue([
            { status: "error", message: `"${token}" is not registered`, details: {} },
        ]);

        await notify({ userIds: [user._id], prefKey: "questionNew", title: "t", body: "b" });

        expect(logged()).not.toContain("abcdefgh");
        expect(logged()).toContain("lmnop]");
        expect(logged()).toContain("is not registered");
    });

    it("shows only the end of a browser's token", async () => {
        const user = await makeUser();
        await User.updateOne({ _id: user._id }, { fcmToken: "firebase-token-123456" });
        sendFirebase.mockResolvedValue({
            responses: [{ success: false, error: new Error("not registered") }],
        });

        await sendNotification({
            event: NotificationEvent.QuestionNew,
            context: { groupName: "g" },
            userIds: [user._id],
        });

        expect(logged()).not.toContain("firebase-token");
        expect(logged()).toContain("123456");
    });
});
