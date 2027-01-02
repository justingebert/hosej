import { describe, expect, it } from "vitest";
import { nextPhotoboothAt, roughly } from "./surprise";

const TUESDAY = new Date("2026-12-29T13:20:00Z");
const first = () => 0;
const last = () => 0.9999;
const range = (perWeek: number, now: Date) =>
    [first, last].map((random) => nextPhotoboothAt(perWeek, now, random)?.toISOString());

describe("nextPhotoboothAt", () => {
    it("is never when the group wants none", () => {
        expect(nextPhotoboothAt(0, TUESDAY)).toBeNull();
    });

    it("comes in the next part of the week", () => {
        // Twice a week: Monday to Wednesday and Thursday to Sunday.
        expect(range(2, TUESDAY)).toEqual(["2026-12-31T09:00:00.000Z", "2027-01-03T20:44:00.000Z"]);
        // Three times: from Monday, from Wednesday and from Friday.
        expect(range(3, TUESDAY)).toEqual(["2026-12-30T09:00:00.000Z", "2026-12-31T20:44:00.000Z"]);
    });

    it("goes on in the week after", () => {
        const sunday = new Date("2027-01-03T20:00:00Z");
        expect(range(2, sunday)).toEqual(["2027-01-04T09:00:00.000Z", "2027-01-06T20:44:00.000Z"]);
        expect(range(1, TUESDAY)).toEqual(["2027-01-04T09:00:00.000Z", "2027-01-10T20:44:00.000Z"]);
    });

    it("comes every day when it is daily", () => {
        expect(range(7, TUESDAY)).toEqual(["2026-12-30T09:00:00.000Z", "2026-12-30T20:44:00.000Z"]);
    });

    it("knows summer time, and that the day in Berlin starts before the one in UTC", () => {
        // The clocks change on 28 March 2027.
        const saturday = new Date("2027-03-27T12:00:00Z");
        expect(range(7, saturday)).toEqual([
            "2027-03-28T08:00:00.000Z",
            "2027-03-28T19:44:00.000Z",
        ]);
        const wednesdayAtNight = new Date("2027-07-06T22:30:00Z");
        expect(range(7, wednesdayAtNight)[0]).toBe("2027-07-08T08:00:00.000Z");
    });

    it("is always between 10:00 and 21:45, and always later", () => {
        for (let i = 0; i < 500; i++) {
            const now = new Date(TUESDAY.getTime() + i * 17 * 60 * 60 * 1000);
            const next = nextPhotoboothAt((i % 7) + 1, now)!;
            const time = next.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin" });
            expect(next > now).toBe(true);
            expect(time >= "10:00:00" && time < "21:45:00").toBe(true);
        }
    });
});

describe("roughly", () => {
    it("only says which week", () => {
        const in2 = (next: string) => roughly(new Date(next), 2, TUESDAY);
        expect(in2("2026-12-29T19:00:00Z")).toBe("thisWeek");
        expect(in2("2027-01-03T20:44:00Z")).toBe("thisWeek");
        expect(in2("2027-01-04T09:00:00Z")).toBe("nextWeek");
    });

    it("says the day when it is daily, because that is no surprise", () => {
        const daily = (next: string) => roughly(new Date(next), 7, TUESDAY);
        expect(daily("2026-12-29T19:00:00Z")).toBe("today");
        expect(daily("2026-12-30T09:00:00Z")).toBe("tomorrow");
    });

    it("goes by the days in Berlin", () => {
        // Already Monday there.
        const now = new Date("2027-01-03T23:30:00Z");
        expect(roughly(new Date("2027-01-04T09:00:00Z"), 2, now)).toBe("thisWeek");
        expect(roughly(new Date("2027-01-04T09:00:00Z"), 7, now)).toBe("today");
    });
});
