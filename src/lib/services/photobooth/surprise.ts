import type { NextPhotobooth } from "@/types/models/photobooth";

/**
 * When a group's next Photobooth starts. The week, from Monday, is cut into as many
 * parts as the group wants photobooths, and each part gets one at a random time. So they
 * are spread over the week and still come as a surprise.
 */
const TIME_ZONE = "Europe/Berlin";
const FIRST_MINUTE = 10 * 60;
/** The last check of the day is at 21:45. */
const LAST_MINUTE = 21 * 60 + 45;
const DAY_MS = 24 * 60 * 60 * 1000;

const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
});

/** The clock in Berlin at that moment, written down as if it were UTC. */
function clockOf(date: Date): Date {
    const part = Object.fromEntries(
        local.formatToParts(date).map(({ type, value }) => [type, Number(value)])
    );
    return new Date(Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute));
}

/** The other way round. Right between 10:00 and 22:00, where the clocks never change. */
function fromClock(clock: Date): Date {
    const offset = clockOf(clock).getTime() - clock.getTime();
    return new Date(clock.getTime() - offset);
}

/** `null` when the group wants none. `random` gives a number from 0 to just under 1. */
export function nextPhotoboothAt(
    perWeek: number,
    now: Date,
    random: () => number = Math.random
): Date | null {
    if (perWeek === 0) return null;

    const today = clockOf(now);
    const weekday = (today.getUTCDay() + 6) % 7;
    const firstDayOf = (part: number) => Math.floor((part * 7) / perWeek);

    // The part after the one we are in. After the last one comes next week's first.
    let part = 1;
    while (firstDayOf(part) <= weekday) part++;

    const days = firstDayOf(part + 1) - firstDayOf(part);
    const day = firstDayOf(part) + Math.floor(random() * days);
    const minute = FIRST_MINUTE + Math.floor(random() * (LAST_MINUTE - FIRST_MINUTE));

    return fromClock(
        new Date(
            Date.UTC(
                today.getUTCFullYear(),
                today.getUTCMonth(),
                today.getUTCDate() - weekday + day,
                0,
                minute
            )
        )
    );
}

/**
 * All that people may know about the next one: the week, because its day and time are
 * the surprise. When it is daily, the day is none.
 */
export function roughly(next: Date, perWeek: number, now: Date): NextPhotobooth {
    const [nextDay, today] = [next, now].map((date) =>
        Math.floor(clockOf(date).getTime() / DAY_MS)
    );
    if (perWeek === 7) return nextDay <= today ? "today" : "tomorrow";

    // Day 0 was a Thursday, and weeks start on Monday.
    const weekOf = (day: number) => Math.floor((day + 3) / 7);
    return weekOf(nextDay) <= weekOf(today) ? "thisWeek" : "nextWeek";
}
