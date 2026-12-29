import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import dbConnect from "@/db/dbConnect";
import { assertCronAuth } from "@/lib/api/cronAuth";
import { withErrorHandling } from "@/lib/api/errorHandling";
import { startDuePhotobooths } from "@/lib/services/photobooth";

/** Called every 15 minutes during the day, see "schedules" in vercel.json. */
export const GET = withErrorHandling(async (req: NextRequest) => {
    assertCronAuth(req);
    await dbConnect();
    await startDuePhotobooths();
    return NextResponse.json({ message: "ok" });
});
