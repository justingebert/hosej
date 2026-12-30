// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withErrorHandling } from "@/lib/api/errorHandling";
import { parseBody } from "./parseBody";

vi.mock("@/db/dbConnect", () => ({ default: vi.fn() }));

const route = withErrorHandling(async (req: NextRequest) =>
    NextResponse.json(await parseBody(req, z.object({ name: z.string() })))
);
const post = (body?: string) =>
    route(new NextRequest("http://localhost", { method: "POST", body }), {});

describe("parseBody", () => {
    it("reads the body", async () => {
        expect(await (await post('{"name":"Alex"}')).json()).toEqual({ name: "Alex" });
    });

    it.each(["{broken", ""])("refuses %j as the sender's mistake, not as ours", async (body) => {
        const logged = vi.spyOn(console, "error");
        expect((await post(body)).status).toBe(400);
        expect(logged).not.toHaveBeenCalled();
    });
});
