import { z } from "zod";

// An app or a page that was open during the change may still send a Spotify ID.
const AppleMusicId = z
    .string("Search for the song again")
    .regex(/^\d{1,20}$/, "Search for the song again");

/**
 * Only which song it is: title, cover and sound come from Apple. Old versions of the phone app send
 * Apple's ID as `spotifyTrackId`, together with a title and a cover that nobody reads.
 */
export const AddSongSchema = z
    .object({ appleMusicId: z.unknown().optional(), spotifyTrackId: z.unknown().optional() })
    .transform((body) => body.appleMusicId ?? body.spotifyTrackId)
    .pipe(AppleMusicId);

export const RateSongSchema = z.object({
    rating: z.number().int().min(1).max(100),
});
