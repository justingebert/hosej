import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getGroupsWithActivity } from "@/lib/services/activity";

export const GET = withAuthAndErrors(async (req: NextRequest, { userId }: AuthedContext) => {
    const withPhotobooth = req.nextUrl.searchParams.get("photobooth") === "1";
    const activity = await getGroupsWithActivity(userId, { withPhotobooth });
    return NextResponse.json(activity);
});
