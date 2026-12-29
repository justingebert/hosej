import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { addPhotoboothPhoto } from "@/lib/services/photobooth";
import { AddPhotoboothPhotoSchema } from "@/lib/validation/photobooth";
import { parseBody } from "@/lib/validation/parseBody";

export const POST = withAuthAndErrors(
    async (
        req: NextRequest,
        { params, userId }: AuthedContext<{ params: { groupId: string; photoboothId: string } }>
    ) => {
        const photo = await parseBody(req, AddPhotoboothPhotoSchema);
        await addPhotoboothPhoto(userId, params.groupId, params.photoboothId, photo);
        return NextResponse.json({ message: "Photo added" });
    }
);
