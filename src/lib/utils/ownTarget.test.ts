import { describe, expect, it } from "vitest";
import { ownTarget } from "./ownTarget";

const origin = "https://www.hosej.app";
const target = (to?: string | null) => ownTarget(to, origin, "/groups");

describe("ownTarget", () => {
    it.each(["/", "/groups/1?a=b#c", "/join/abc", `${origin}/groups`, origin, "/a//b"])(
        "keeps %s",
        (to) => expect(target(to)).toBe(to)
    );

    it.each([
        "//example.com",
        "/\\example.com",
        "\\\\example.com",
        "/\t/example.com",
        "/..//example.com",
        `${origin}//example.com`,
        "https://example.com",
        "http://www.hosej.app",
        `${origin}.example.com`,
        `${origin}@example.com`,
        "https:example.com",
        "javascript:alert(1)",
        "data:text/html,a",
        `blob:${origin}/a`,
        "https://",
        "",
        null,
        undefined,
    ])("goes to the fallback instead of %j", (to) => expect(target(to)).toBe("/groups"));

    it("goes to the fallback while there is no window", () => {
        expect(ownTarget("https://example.com", "", "/groups")).toBe("/groups");
    });
});
