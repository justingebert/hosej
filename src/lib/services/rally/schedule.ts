import type { RallyDocument } from "@/types/models/rally";

/**
 * Rallies only move when the daily job runs, so their times are counted in job
 * runs, not in hours. On the free Vercel plan the job starts any time between
 * 4:00 and 4:59 UTC: comparing the exact time would cost a whole day whenever it
 * starts a little earlier than the day before.
 */
const JOB_HOUR_UTC = 4;

const utcDay = (date: Date, plusDays = 0, hour = 0) =>
    new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + plusDays, hour)
    );

export const startOfDay = (date: Date): Date => utcDay(date);

/** When the job runs, `days` days after `date`. */
export const jobRun = (date: Date, days: number): Date => utcDay(date, days, JOB_HOUR_UTC);

/** Has the day of `end` come? */
export const isDue = (end: Date | null, now: Date): boolean => !!end && now >= startOfDay(end);

/** The next time the job runs, seen from `now`. */
export function nextJobRun(now: Date): Date {
    const today = jobRun(now, 0);
    return now < today ? today : jobRun(now, 1);
}

/**
 * When the next Rally starts. `null` in `startsAt` means that the group starts
 * them by hand; no result at all means that nothing is waiting.
 */
export function nextStart({
    waiting,
    lastStart,
    everyDays,
    now,
}: {
    waiting: Pick<RallyDocument, "startOn">[];
    /** When the group's latest Rally started. */
    lastStart: Date | null;
    /** `null`: by hand. */
    everyDays: number | null;
    now: Date;
}): { startsAt: Date | null } | null {
    if (waiting.length === 0) return null;

    const soonest = nextJobRun(now);
    const notBefore = (date: Date) => (date > soonest ? date : soonest);
    const dates = waiting.flatMap(({ startOn }) =>
        startOn ? [notBefore(jobRun(startOn, 0))] : []
    );

    if (waiting.some(({ startOn }) => !startOn)) {
        if (everyDays === null) return { startsAt: null };
        dates.push(lastStart ? notBefore(jobRun(lastStart, everyDays)) : soonest);
    }
    return { startsAt: dates.reduce((first, date) => (date < first ? date : first)) };
}
