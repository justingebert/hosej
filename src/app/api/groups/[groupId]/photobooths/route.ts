import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getLatestPhotobooth } from "@/lib/services/photobooth";

export const GET = withAuthAndErrors(
    async (_req, { params, userId }: AuthedContext<{ params: { groupId: string } }>) => {
        const photobooth = await getLatestPhotobooth(userId, params.groupId);
        return NextResponse.json({ photobooth });
    }
);
