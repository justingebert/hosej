import { isUserInGroup } from "@/lib/services/group";
import { searchSongs } from "@/lib/integrations/appleMusic";
import { ValidationError } from "@/lib/api/errorHandling";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";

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
        const { groupId } = params;
        const { searchParams } = new URL(req.url);
        const query = searchParams.get("q");

        if (!query) {
            throw new ValidationError("Missing search query parameter");
        }

        await isUserInGroup(userId, groupId);
        // By character, so that no emoji is cut in half.
        const songs = await searchSongs([...query].slice(0, 200).join(""));

        // The form Spotify answers in, which old versions of the phone app read.
        const items = songs.map((song) => ({
            id: song.appleMusicId,
            name: song.title,
            artists: [{ name: song.artist }],
            album: {
                name: song.album,
                images: song.coverImageUrl ? [{ url: song.coverImageUrl }] : [],
            },
            previewUrl: song.previewUrl,
        }));
        return NextResponse.json({ tracks: { items } });
    }
);
