import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { ForbiddenError } from "@/lib/api/errorHandling";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { isGlobalAdmin } from "@/lib/services/user/admin";
import { createRallyPack } from "@/lib/services/question";
import { parseBody } from "@/lib/validation/parseBody";
import { CreateRallyPackSchema } from "@/lib/validation/admin";

export const POST = withAuthAndErrors(async (req: NextRequest, { userId }: AuthedContext) => {
    if (!(await isGlobalAdmin(userId))) throw new ForbiddenError("Global admin access required");

    const { packId, templates, ...meta } = await parseBody(req, CreateRallyPackSchema);
    const result = await createRallyPack(packId, templates, meta);

    return NextResponse.json({ success: true, packId, ...result }, { status: 201 });
});
