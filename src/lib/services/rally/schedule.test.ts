import { describe, expect, it } from "vitest";
import { nextStart } from "./schedule";

const at = (iso: string) => new Date(iso);
const now = at("2027-01-10T18:00:00Z");
const anyTime = { startOn: null };
const on = (day: string) => ({ startOn: at(day) });

describe("nextStart", () => {
    const next = (
        waiting: { startOn: Date | null }[],
        everyDays: number | null,
        lastStart: Date | null = null
    ) => nextStart({ waiting, everyDays, lastStart, now });

    it("is nothing when nothing is waiting", () => {
        expect(next([], 7)).toBeNull();
    });

    it("counts from the last start, whatever the minute it started", () => {
        expect(next([anyTime], 7, at("2027-01-07T04:59:00Z"))).toEqual({
            startsAt: at("2027-01-14T04:00:00Z"),
        });
    });

    it("is the next night when that day is over or there was none before", () => {
        const tomorrow = { startsAt: at("2027-01-11T04:00:00Z") };
        expect(next([anyTime], 7, at("2026-12-01T04:00:00Z"))).toEqual(tomorrow);
        expect(next([anyTime], 7)).toEqual(tomorrow);
    });

    it("is up to the group when it starts them by hand", () => {
        expect(next([anyTime, on("2027-02-01")], null)).toEqual({ startsAt: null });
    });

    it("knows Rallies with a day of their own", () => {
        const day = { startsAt: at("2027-02-01T04:00:00Z") };
        expect(next([on("2027-02-01")], null)).toEqual(day);
        expect(next([on("2027-02-01"), anyTime], 30, at("2027-01-09T04:00:00Z"))).toEqual(day);
    });
});
