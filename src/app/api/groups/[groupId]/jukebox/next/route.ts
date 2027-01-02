import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { getJukeboxes, getNextJukebox, startJukeboxByHand } from "@/lib/services/jukebox";
import { StartJukeboxSchema } from "@/lib/validation/jukebox";
import { parseBody } from "@/lib/validation/parseBody";

type Context = AuthedContext<{ params: { groupId: string } }>;

export const GET = withAuthAndErrors(async (_req: NextRequest, { params, userId }: Context) =>
    NextResponse.json(await getNextJukebox(userId, params.groupId))
);

/** Start the next one by hand. Answers with what is running then, like GET /jukebox. */
export const POST = withAuthAndErrors(async (req: NextRequest, { params, userId }: Context) => {
    const { jukeboxId } = await parseBody(req, StartJukeboxSchema);
    await startJukeboxByHand(userId, params.groupId, jukeboxId);
    return NextResponse.json(await getJukeboxes(userId, params.groupId, { isActive: true }));
});
