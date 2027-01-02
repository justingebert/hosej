import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { isUserInGroup } from "@/lib/services/group";
import { getJukebox } from "@/lib/services/jukebox";

export const GET = withAuthAndErrors(
    async (
        _req: NextRequest,
        { params, userId }: AuthedContext<{ params: { groupId: string; jukeboxId: string } }>
    ) => {
        await isUserInGroup(userId, params.groupId);
        return NextResponse.json(await getJukebox(userId, params.groupId, params.jukeboxId));
    }
);
