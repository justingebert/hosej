import { type NextRequest, NextResponse } from "next/server";
import { isUserInGroup } from "@/lib/services/group";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { startQuestions } from "@/lib/services/question";

export const POST = withAuthAndErrors(
    async (
        req: NextRequest,
        { params, userId }: AuthedContext<{ params: { groupId: string } }>
    ) => {
        const { groupId } = params;
        await isUserInGroup(userId, groupId);

        const activated = await startQuestions(groupId);

        return NextResponse.json({ activated }, { status: 200 });
    }
);
