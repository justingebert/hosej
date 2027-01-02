/**
 * Gives the songs from before Apple Music what Apple has for them: the preview, the link and the ID.
 * Everything else about a song stays as it is. Only shows what it would do, until you add --write.
 *
 * Back up first: npm run db:backup
 * Usage: npx tsx --env-file=.env.local scripts/add-apple-music.ts [--write]
 * For another database, put its MONGODB_URI in front of the command.
 */
import mongoose from "mongoose";
import dbConnect from "@/db/dbConnect";
import Jukebox from "@/db/models/Jukebox";
import { searchSongs } from "@/lib/integrations/appleMusic";

const write = process.argv.includes("--write");

const letters = (text: string) =>
    text
        .toLowerCase()
        .replace(/&/g, "and")
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}]/gu, "");

/** Spotify and Apple name the guests in different ways. */
const version = (title: string) => letters(title.replace(/[([](feat|ft|with)\.? .*?[)\]]/gi, ""));

/** Also without "(Live)" or "- Radio Edit". */
const anyVersion = (title: string) => letters(title.replace(/\(.*?\)|\[.*?\]| - .*$/g, ""));

const firstArtist = (artist: string) => letters(artist.split(/,| & | feat/i)[0]);

async function findSong({ title, artist }: { title: string; artist: string }) {
    const songs = (await searchSongs(`${title} ${artist.split(",")[0]}`)).filter((song) =>
        letters(song.artist).includes(firstArtist(artist))
    );
    return (
        songs.find((song) => version(song.title) === version(title)) ??
        songs.find((song) => anyVersion(song.title) === anyVersion(title))
    );
}

async function main() {
    await dbConnect();
    console.warn(`Database: ${mongoose.connection.host}/${mongoose.connection.name}`);

    const jukeboxes = await Jukebox.find({ "songs.0": { $exists: true } }, { songs: 1 }).lean();
    const open = jukeboxes.flatMap(({ _id, songs }) =>
        songs.filter((song) => !song.appleMusicId).map((song) => ({ jukebox: _id, song }))
    );

    let found = 0;
    async function add({ jukebox, song }: (typeof open)[number]) {
        const match = await findSong(song);
        if (!match) {
            console.warn(`Not found: ${song.title} / ${song.artist}`);
            return;
        }
        found++;
        if (version(match.title) !== version(song.title)) {
            console.warn(`Another version: ${song.title} -> ${match.title} / ${match.artist}`);
        }
        if (!write) return;
        const { appleMusicId, previewUrl, appleMusicUrl } = match;
        await Jukebox.updateOne(
            { _id: jukebox, "songs._id": song._id },
            {
                $set: {
                    "songs.$.appleMusicId": appleMusicId,
                    "songs.$.appleMusicUrl": appleMusicUrl,
                    ...(previewUrl && { "songs.$.previewUrl": previewUrl }),
                },
            }
        );
    }
    // One at a time, or Apple Music gets too many questions, and its open search finds less.
    for (const entry of open) await add(entry);
    console.warn(`${found} of ${open.length} found${write ? " and saved" : ", nothing saved"}`);
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
