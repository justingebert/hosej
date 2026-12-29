import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

async function open(path: string, origin = "https://www.hosej.app") {
    const res = await GET(new NextRequest(`${origin}${path}`), {
        params: Promise.resolve({ code: "flyer" }),
    });
    return res.headers.get("location");
}
const utm = "utm_source=flyer&utm_medium=qr&utm_campaign=launch";

describe("GET /r/[code]", () => {
    it.each(["https://www.hosej.app", "https://hosej.vercel.app"])(
        "stays on %s",
        async (origin) => {
            expect(await open("/r/flyer", origin)).toBe(`${origin}/?${utm}`);
            expect(await open("/r/flyer?to=/join/abc", origin)).toBe(`${origin}/join/abc?${utm}`);
            expect(await open("/r/flyer?to=//example.com", origin)).toBe(`${origin}/?${utm}`);
            expect(await open("/r/flyer?to=/%5Cexample.com", origin)).toBe(`${origin}/?${utm}`);
        }
    );
});
