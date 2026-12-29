/**
 * Where a link may send someone: `target`, or `fallback` if that would leave this site.
 * `origin` is the site, like "https://www.hosej.app".
 */
export function ownTarget(
    target: string | null | undefined,
    origin: string,
    fallback: string
): string {
    if (!target || !/^(\/|https?:\/\/)/.test(target)) return fallback;
    try {
        // Read like a browser does, to which "/\\example.com" is another site. A path with
        // two slashes at its start would be one too, once it is used without the origin.
        const url = new URL(target, origin);
        return url.origin === origin && !url.pathname.startsWith("//") ? target : fallback;
    } catch {
        return fallback;
    }
}

/** Where to go after signing in, from the page's `callbackUrl`. */
export const ownCallbackUrl = (callbackUrl: string | null | undefined) =>
    ownTarget(callbackUrl, typeof window === "undefined" ? "" : window.location.origin, "/groups");
