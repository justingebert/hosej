import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { RallyStatus } from "@/types/models/rally";
import { getActiveRallies, createRallyByUser } from "@/lib/services/rally";
import { parseBody } from "@/lib/validation/parseBody";
import { CreateRallySchema } from "@/lib/validation/rally";

export const GET = withAuthAndErrors(
    async (
        req: NextRequest,
        {
            params,
            userId,
        }: AuthedContext<{
            params: { groupId: string };
        }>
    ) => {
        const { rallies, ...rest } = await getActiveRallies(userId, params.groupId);
        return NextResponse.json({
            ...rest,
            // App versions from before 2027 only know a finished Rally as "results".
            rallies: rallies.map((rally) => ({
                ...rally.toObject(),
                status: rally.status === RallyStatus.Completed ? "results" : rally.status,
            })),
        });
    }
);

export const POST = withAuthAndErrors(
    async (
        req: NextRequest,
        {
            params,
            userId,
        }: AuthedContext<{
            params: { groupId: string };
        }>
    ) => {
        const data = await parseBody(req, CreateRallySchema);
        await createRallyByUser(userId, params.groupId, data);
        return NextResponse.json({ message: "Rally created successfully" });
    }
);
