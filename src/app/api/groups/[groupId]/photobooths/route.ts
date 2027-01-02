import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getLatestPhotobooth, getNextPhotobooth } from "@/lib/services/photobooth";

export const GET = withAuthAndErrors(
    async (_req, { params, userId }: AuthedContext<{ params: { groupId: string } }>) => {
        const [photobooth, next] = await Promise.all([
            getLatestPhotobooth(userId, params.groupId),
            getNextPhotobooth(userId, params.groupId),
        ]);
        return NextResponse.json({ photobooth, next });
    }
);
