// @vitest-environment node
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { Account, User as NextAuthUser } from "next-auth";
import type { JWT } from "next-auth/jwt";

vi.mock("next/headers", () => ({
    cookies: vi.fn(async () => ({ get: () => undefined, delete: () => undefined })),
}));

import User from "@/db/models/User";
import { jwtCallback } from "@/lib/auth/callbacks";
import { clearCollections, setupTestDb, teardownTestDb } from "@/test/db";

const account = { provider: "google", providerAccountId: "g-1" } as Account;

/** What NextAuth puts into the cookie by itself when somebody signs in. */
const nextAuthToken = (profile: { name?: string; email?: string; image?: string }) =>
    ({ sub: "g-1", name: profile.name, email: profile.email, picture: profile.image }) as JWT;

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

describe("the web cookie", () => {
    const profile = { name: "Alice", email: "alice@example.com", image: "https://example.com/a" };

    it("holds no email, name or picture from Google", async () => {
        const token = await jwtCallback({
            token: nextAuthToken(profile),
            user: { id: "g-1", ...profile } as NextAuthUser,
            account,
            trigger: "signIn",
        });

        expect(JSON.stringify(token)).not.toContain("example.com");
        expect(token).not.toHaveProperty("name");
        expect(token.username).toBe("Alice");
    });

    it("loses them when somebody who signed in before comes back", async () => {
        const signedIn = { ...nextAuthToken(profile), userId: "u-1", createdAt: "2026-01-01" };

        const token = await jwtCallback({ token: signedIn });

        expect(token).toEqual({ sub: "g-1", userId: "u-1", createdAt: "2026-01-01" });
    });
});

describe("the first sign-in with Google", () => {
    it("works for a Google account without a name", async () => {
        const token = await jwtCallback({
            token: nextAuthToken({}),
            user: { id: "g-1" } as NextAuthUser,
            account,
            trigger: "signIn",
        });

        expect(token.username).toBe("New user");
        expect(token.needsNameSetup).toBe(true);
        expect(await User.countDocuments({ googleId: "g-1" })).toBe(1);
    });
});
