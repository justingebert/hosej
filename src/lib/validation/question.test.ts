import { describe, expect, it } from "vitest";
import { VoteOnQuestionSchema } from "./question";

describe("VoteOnQuestionSchema", () => {
    const parse = (newOption?: unknown) =>
        VoteOnQuestionSchema.safeParse({ response: ["A"], newOption });

    it("trims a new option", () => {
        expect(parse(" Juice ").data?.newOption).toBe("Juice");
        expect(parse().success).toBe(true);
    });

    it("takes 1 to 150 letters", () => {
        expect(parse(` ${"a".repeat(150)} `).success).toBe(true);
        expect(parse("a".repeat(151)).success).toBe(false);
        expect(parse("  ").success).toBe(false);
        expect(parse(3).success).toBe(false);
    });
});
