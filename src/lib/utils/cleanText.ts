// Whole emojis come first: many are held together by characters that are invisible on
// their own. U+2800 is an empty Braille sign. TypeScript's target is too old for /…/v.
const EMOJI_OR_INVISIBLE = new RegExp(
    "(\\p{RGI_Emoji})|[\\p{Default_Ignorable_Code_Point}\\p{Cf}\\u2800]",
    "gv"
);

/** A text for one line, without anything invisible, so two that look the same are the same. */
export function cleanText(text: string): string {
    return text
        .normalize("NFC")
        .replace(EMOJI_OR_INVISIBLE, (_, emoji?: string) => emoji ?? "")
        .replace(/[\s\p{Cc}]+/gu, " ")
        .trim();
}
