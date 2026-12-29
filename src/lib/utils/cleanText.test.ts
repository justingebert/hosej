import { describe, expect, it } from "vitest";
import { cleanText } from "./cleanText";

describe("cleanText", () => {
    it.each([
        "Tea",
        "Käse & Brötchen",
        "constructor",
        "3 > 2, oder?",
        "Привет",
        // Emojis are often several characters, held together by invisible ones.
        "👨‍👩‍👧 Family",
        "❤️🏳️‍🌈1️⃣",
        "🏴󠁧󠁢󠁥󠁮󠁧󠁿 England",
        "👍🏽",
    ])("keeps %s", (text) => expect(cleanText(text)).toBe(text));

    it.each([
        ["outer spaces", "  Tea ", "Tea"],
        ["line breaks and tabs", "a\r\n\n\tb\u2028c", "a b c"],
        ["several spaces", "a   b", "a b"],
        ["invisible characters", "T\u200bea\u200d\u2060\ufeff\u00ad\ufe0f", "Tea"],
        ["characters that turn the text around", "\u202eabc\u2066", "abc"],
        ["control characters", "a\u0000b", "a b"],
        ["letters built from two parts", "Ka\u0308se", "Käse"],
        ["a joiner after an emoji", "🍵\u200d", "🍵"],
    ])("tidies up %s", (_, text, clean) => expect(cleanText(text)).toBe(clean));

    it.each(["", " \n", "\u200b", "\u3164", "\u2800", "\u200d \u2060"])(
        "leaves nothing of a text nobody can see",
        (text) => expect(cleanText(text)).toBe("")
    );
});
