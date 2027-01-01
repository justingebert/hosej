import crypto from "crypto";
import { env } from "@/env";

export interface AppleSong {
    appleMusicId: string;
    title: string;
    artist: string;
    album: string;
    coverImageUrl: string;
    /** 30 seconds of sound. Some songs have none. */
    previewUrl?: string;
    appleMusicUrl: string;
}

interface SongResource {
    id: string;
    attributes: {
        name: string;
        artistName: string;
        albumName: string;
        artwork?: { url: string };
        previews?: { url: string }[];
        url: string;
    };
}

interface OpenSearchSong {
    trackId: number;
    trackName: string;
    artistName: string;
    collectionName?: string;
    artworkUrl100?: string;
    previewUrl?: string;
    trackViewUrl: string;
}

const CATALOG = "https://api.music.apple.com/v1/catalog/de";
const HOUR = 60 * 60;

let token = "";
let tokenExpiresAt = 0;

/** Apple wants a token that we sign ourselves with our key. */
function getToken() {
    const now = Math.floor(Date.now() / 1000);
    if (now < tokenExpiresAt - HOUR) return token;

    const { APPLE_MUSIC_KEY_ID, APPLE_MUSIC_TEAM_ID, APPLE_MUSIC_PRIVATE_KEY } = env;
    if (!APPLE_MUSIC_KEY_ID || !APPLE_MUSIC_TEAM_ID || !APPLE_MUSIC_PRIVATE_KEY) {
        throw new Error("The key for Apple Music is missing");
    }

    tokenExpiresAt = now + 24 * HOUR;
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
    const content = [
        encode({ alg: "ES256", kid: APPLE_MUSIC_KEY_ID }),
        encode({ iss: APPLE_MUSIC_TEAM_ID, iat: now, exp: tokenExpiresAt }),
    ].join(".");
    const signature = crypto.sign("sha256", Buffer.from(content), {
        // In a settings file the line breaks are often written as \n.
        key: APPLE_MUSIC_PRIVATE_KEY.replace(/\\n/g, "\n"),
        dsaEncoding: "ieee-p1363",
    });
    token = `${content}.${signature.toString("base64url")}`;
    return token;
}

const ask = (path: string) =>
    fetch(`${CATALOG}${path}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
        signal: AbortSignal.timeout(8000),
    });

/**
 * Apple's open search, with the same songs under the same ids. For the minutes in which
 * some of Apple's servers refuse every token (FB25810322). Not always, because it only
 * takes about 20 questions a minute.
 */
async function askOpenSearch(path: string): Promise<AppleSong[]> {
    // Every time means that the key is wrong.
    console.warn("Apple Music refused the token, asking the open search");
    const response = await fetch(`https://itunes.apple.com${path}&country=de&entity=song`, {
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Apple's open search failed: ${response.status}`);

    const { results }: { results: OpenSearchSong[] } = await response.json();
    return results.map((song) => ({
        appleMusicId: String(song.trackId),
        title: song.trackName,
        artist: song.artistName,
        album: song.collectionName ?? "",
        coverImageUrl: song.artworkUrl100?.replace("100x100", "600x600") ?? "",
        previewUrl: song.previewUrl,
        appleMusicUrl: song.trackViewUrl,
    }));
}

function toSong({ id, attributes }: SongResource): AppleSong {
    return {
        appleMusicId: id,
        title: attributes.name,
        artist: attributes.artistName,
        album: attributes.albumName,
        coverImageUrl: attributes.artwork?.url.replace("{w}x{h}", "600x600") ?? "",
        previewUrl: attributes.previews?.[0]?.url,
        appleMusicUrl: attributes.url,
    };
}

export async function searchSongs(query: string): Promise<AppleSong[]> {
    const params = new URLSearchParams({ types: "songs", limit: "20", term: query });
    const response = await ask(`/search?${params}`);
    if (response.status === 401) {
        return askOpenSearch(`/search?${new URLSearchParams({ limit: "20", term: query })}`);
    }
    if (!response.ok) throw new Error(`Apple Music search failed: ${response.status}`);

    const { results } = await response.json();
    return (results.songs?.data ?? []).map(toSong);
}

/** null when Apple doesn't have the song, or not any more. */
export async function getSong(appleMusicId: string): Promise<AppleSong | null> {
    const response = await ask(`/songs/${encodeURIComponent(appleMusicId)}`);
    if (response.status === 404) return null;
    if (response.status === 401) {
        return (await askOpenSearch(`/lookup?id=${encodeURIComponent(appleMusicId)}`))[0] ?? null;
    }
    if (!response.ok) throw new Error(`Apple Music song failed: ${response.status}`);

    const { data } = await response.json();
    return data[0] ? toSong(data[0]) : null;
}
