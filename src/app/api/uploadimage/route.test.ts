import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";
import { NextRequest } from "next/server";

let userId = "";
vi.mock("@/lib/auth/getAuthToken", () => ({
    resolveAuthToken: async () => ({ token: { userId }, source: "web" }),
}));
// Presigning needs AWS credentials; echo the key back like S3's form fields do.
vi.mock("@aws-sdk/s3-presigned-post", () => ({
    createPresignedPost: async (_client: unknown, { Key }: { Key: string }) => ({
        url: "https://bucket.example.com",
        fields: { key: Key },
    }),
}));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeGroup, makeUser } from "@/test/factories";
import { POST } from "./route";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    userId = (await makeUser())._id.toString();
});

function requestUpload(target: { groupId: string; entity: string; entityId: string }) {
    return POST(
        new NextRequest("http://localhost/api/uploadimage", {
            method: "POST",
            body: JSON.stringify({ filename: "a.jpg", contentType: "image/jpeg", ...target }),
        }),
        {}
    );
}

describe("POST /api/uploadimage", () => {
    it("lets a member upload to their group", async () => {
        const group = await makeGroup({ admin: new Types.ObjectId(userId) });

        const res = await requestUpload({
            groupId: group._id.toString(),
            entity: "rally",
            entityId: "r1",
        });

        expect(res.status).toBe(200);
        expect((await res.json()).fields.key).toMatch(new RegExp(`^${group._id}/rally/r1/`));
    });

    it("refuses uploads to a group the user is not in", async () => {
        const group = await makeGroup();

        const res = await requestUpload({
            groupId: group._id.toString(),
            entity: "rally",
            entityId: "r1",
        });

        expect(res.status).toBe(403);
    });

    it("lets a user upload their own avatar", async () => {
        const res = await requestUpload({ groupId: "user", entity: "avatar", entityId: userId });

        expect(res.status).toBe(200);
        expect((await res.json()).fields.key).toMatch(new RegExp(`^user/avatar/${userId}/`));
    });

    it("refuses uploads to another user's avatar", async () => {
        const res = await requestUpload({
            groupId: "user",
            entity: "avatar",
            entityId: new Types.ObjectId().toString(),
        });

        expect(res.status).toBe(403);
    });
});
