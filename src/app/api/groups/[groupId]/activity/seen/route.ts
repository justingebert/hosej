import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isUserInGroup } from "@/lib/services/group";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { markFeatureSeen } from "@/lib/services/activity";
import { parseBody } from "@/lib/validation/parseBody";

const REQUIRED = "feature is required (question, rally, jukebox or photobooth)";
const SeenSchema = z.object({ feature: z.string({ error: REQUIRED }).min(1, REQUIRED) });

export const POST = withAuthAndErrors(
    async (
        req: NextRequest,
        { params, userId }: AuthedContext<{ params: { groupId: string } }>
    ) => {
        const { groupId } = params;
        await isUserInGroup(userId, groupId);

        const { feature } = await parseBody(req, SeenSchema);

        const lastSeenAt = await markFeatureSeen(groupId, userId, feature);
        return NextResponse.json({ feature, lastSeenAt });
    }
);
