import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getPhotobooth } from "@/lib/services/photobooth";

export const GET = withAuthAndErrors(
    async (
        _req,
        { params, userId }: AuthedContext<{ params: { groupId: string; photoboothId: string } }>
    ) => {
        const photobooth = await getPhotobooth(userId, params.groupId, params.photoboothId);
        return NextResponse.json({ photobooth });
    }
);
