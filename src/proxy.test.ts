// @vitest-environment node
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

function get(path: string) {
    return proxy(new NextRequest(`https://www.hosej.app${path}`));
}

describe("proxy without a login", () => {
    // NextAuth sends every failed sign-in here first; blocked, people see raw JSON.
    it("lets NextAuth's error route through", async () => {
        const res = await get("/api/auth/error?error=OAuthCallback");

        expect(res.headers.get("x-middleware-next")).toBe("1");
    });

    it("still refuses other API routes", async () => {
        const res = await get("/api/groups");

        expect(res.status).toBe(401);
    });
});
