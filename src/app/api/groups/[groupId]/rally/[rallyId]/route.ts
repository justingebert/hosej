import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getFinishedRally } from "@/lib/services/rally";

export const GET = withAuthAndErrors(
    async (
        req: NextRequest,
        { params, userId }: AuthedContext<{ params: { groupId: string; rallyId: string } }>
    ) => {
        const rally = await getFinishedRally(userId, params.groupId, params.rallyId);
        return NextResponse.json(rally);
    }
);
