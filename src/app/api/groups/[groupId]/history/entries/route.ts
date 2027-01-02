import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getHistoryEntries } from "@/lib/services/group";
import { HistoryEntriesQuerySchema } from "@/lib/validation/groups";
import { parseQuery } from "@/lib/validation/parseBody";

/** Questions, Rallies, Photobooths and Jukeboxes. `/history` stays questions only, for the web and older apps. */
export const GET = withAuthAndErrors(
    async (
        req: NextRequest,
        { params, userId }: AuthedContext<{ params: { groupId: string } }>
    ) => {
        const query = parseQuery(req.nextUrl.searchParams, HistoryEntriesQuerySchema);
        const entries = await getHistoryEntries(userId, params.groupId, query);
        return NextResponse.json({ entries });
    }
);
