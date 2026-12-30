import { z } from "zod";

export const AddSongSchema = z.object({
    spotifyTrackId: z.string().regex(/^[A-Za-z0-9]{22}$/, "Not a Spotify track"),
    title: z.string().min(1, "title is required").max(300),
    artist: z.string().min(1, "artist is required").max(300),
    album: z.string().max(300).optional(),
    // Everybody's phone loads the cover, so it only comes from Spotify.
    coverImageUrl: z
        .string()
        .max(500)
        .regex(/^(https:\/\/i\.scdn\.co\/.*)?$/, "Not a cover from Spotify")
        .optional(),
});

export const RateSongSchema = z.object({
    rating: z.number().int().min(1).max(100),
});
