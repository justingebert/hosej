import { describe, it, expect } from "vitest";
import { UpdateGroupSchema } from "./groups";

const update = (settings: object) =>
    UpdateGroupSchema.safeParse({ features: { questions: { settings } } });

describe("UpdateGroupSchema, questions", () => {
    it("takes each setting on its own, as the web app and older apps send them", () => {
        expect(update({ questionCount: 3 }).data).toEqual({
            features: { questions: { settings: { questionCount: 3 } } },
        });
        expect(update({ packQuestions: "never" }).data).toEqual({
            features: { questions: { settings: { packQuestions: "never" } } },
        });
    });

    it("rejects more than three a day and unknown choices", () => {
        expect(update({ questionCount: 4 }).success).toBe(false);
        expect(update({ questionCount: 0 }).success).toBe(false);
        expect(update({ packQuestions: "sometimes" }).success).toBe(false);
    });
});
