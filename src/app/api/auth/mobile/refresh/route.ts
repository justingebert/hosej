import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { withErrorHandling } from "@/lib/api/errorHandling";
import { parseBody } from "@/lib/validation/parseBody";
import { MobileRefreshSchema } from "@/lib/validation/users";
import { refreshMobileAuthBody } from "@/lib/services/user/user";

// POST /api/auth/mobile/refresh — mint a fresh short-lived access token from an
// opaque refresh token. The app calls this on launch and after a 401. Idempotent:
// the refresh token doesn't rotate, so retrying a lost response is safe.
export const POST = withErrorHandling(async (req: NextRequest) => {
    const { refreshToken } = await parseBody(req, MobileRefreshSchema);
    const body = await refreshMobileAuthBody(refreshToken);
    countAppVersion(req);
    return NextResponse.json(body, { status: 200 });
});

/**
 * Every app start comes by here, so this shows which versions are still in use, and
 * when code for old ones can go. Those from before 31 December 2026 don't say and
 * count as "unknown".
 */
function countAppVersion(req: NextRequest) {
    const client = new URLSearchParams(req.headers.get("x-hosej-client") ?? "");
    const value = (name: string) => client.get(name)?.slice(0, 40) ?? "unknown";
    Sentry.metrics.count("app.start", 1, {
        attributes: {
            platform: value("platform"),
            date: value("date"),
            update: value("update"),
        },
    });
}
