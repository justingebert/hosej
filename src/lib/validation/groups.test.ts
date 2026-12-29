import { describe, it, expect } from "vitest";
import { UpdateGroupSchema } from "./groups";

const update = (settings: object) =>
    UpdateGroupSchema.safeParse({ features: { questions: { settings } } });

describe("UpdateGroupSchema, questions", () => {
    it("takes one to three a day", () => {
        expect(update({ questionCount: 3 }).data).toEqual({
            features: { questions: { settings: { questionCount: 3 } } },
        });
        expect(update({ questionCount: 4 }).success).toBe(false);
        expect(update({ questionCount: 0 }).success).toBe(false);
    });
});
