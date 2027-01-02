import dbConnect from "@/db/dbConnect";
import Jukebox from "@/db/models/Jukebox";
import User from "@/db/models/User";
import Group from "@/db/models/Group";
import type { createSong, IJukebox, IRating, ISong } from "@/types/models/jukebox";
import type { IUser } from "@/types/models/user";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { getSong } from "@/lib/integrations/appleMusic";
import { recordActivity } from "@/lib/services/activity";
import { addPointsToMember } from "@/lib/services/group";
import { ADDED_SONG_POINTS, RATED_ALL_SONGS_POINTS } from "@/lib/utils/POINT_CONFIG";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { resolveAvatarUrl } from "@/lib/services/user/user";
import type { QueryFilter } from "mongoose";

// ─── Query helpers ───────────────────────────────────────────

function processSongs(
    songs: (ISong & { submittedBy: IUser; ratings: (IRating & { userId: IUser })[] })[],
    userId: string
) {
    return songs
        .map((song) => {
            const sortedRatings = [...song.ratings].sort((a, b) => b.rating - a.rating);

            const avgRating =
                sortedRatings.length > 0
                    ? sortedRatings.reduce((acc, r) => acc + r.rating, 0) / sortedRatings.length
                    : null;

            const userHasRated = sortedRatings.some(
                (rating) => String(rating.userId._id) === userId
            );

            return {
                ...song,
                ratings: sortedRatings,
                avgRating,
                userHasRated: String(song.submittedBy?._id) === userId ? true : userHasRated,
            };
        })
        .sort((a, b) => {
            if (!a.userHasRated && b.userHasRated) return -1;
            if (a.userHasRated && !b.userHasRated) return 1;
            if (a.avgRating === null && b.avgRating !== null) return 1;
            if (a.avgRating !== null && b.avgRating === null) return -1;
            if (a.avgRating === null && b.avgRating === null) return 0;
            return b.avgRating! - a.avgRating!;
        });
}

// ─── Public API ──────────────────────────────────────────────

/** The latest one. A list, because groups once had several at the same time. */
export async function getJukeboxes(
    userId: string,
    groupId: string,
    options?: { isActive?: boolean }
) {
    return findJukeboxes(userId, {
        groupId,
        ...(options?.isActive !== undefined && { active: options.isActive }),
    });
}

/** Also an old one, opened from the history. */
export async function getJukebox(userId: string, groupId: string, jukeboxId: string) {
    const [jukebox] = await findJukeboxes(userId, { groupId, _id: jukeboxId });
    if (!jukebox) throw new NotFoundError("Jukebox not found");
    return jukebox;
}

async function findJukeboxes(userId: string, query: QueryFilter<IJukebox>) {
    const jukeboxes = await Jukebox.find(query)
        .sort({ createdAt: -1 })
        .limit(1)
        .populate<{
            songs: (ISong & { submittedBy: IUser; ratings: (IRating & { userId: IUser })[] })[];
        }>([
            {
                path: "songs.submittedBy",
                model: User,
                select: "_id username avatar",
            },
            {
                path: "songs.ratings.userId",
                model: User,
                select: "_id username avatar",
            },
        ])
        .lean();

    // Collect every unique avatar key across submitters + raters and resolve once.
    const avatarKeys = new Set<string>();
    for (const jukebox of jukeboxes) {
        for (const song of jukebox.songs) {
            if (song.submittedBy?.avatar) avatarKeys.add(song.submittedBy.avatar);
            for (const r of song.ratings) {
                if (r.userId?.avatar) avatarKeys.add(r.userId.avatar);
            }
        }
    }
    const avatarUrlByKey = new Map<string, string>();
    await Promise.all(
        Array.from(avatarKeys).map(async (key) => {
            const url = await resolveAvatarUrl(key);
            if (url) avatarUrlByKey.set(key, url);
        })
    );
    const attachAvatar = <T extends { avatar?: string; avatarUrl?: string }>(u: T): T => {
        if (u?.avatar) u.avatarUrl = avatarUrlByKey.get(u.avatar);
        return u;
    };
    for (const jukebox of jukeboxes) {
        for (const song of jukebox.songs) {
            if (song.submittedBy) attachAvatar(song.submittedBy);
            for (const r of song.ratings) {
                if (r.userId) attachAvatar(r.userId);
            }
        }
    }

    return jukeboxes.map((jukebox) => {
        const userHasSubmitted = jukebox.songs.some(
            (song) => String(song.submittedBy?._id) === userId
        );

        return {
            ...jukebox,
            songs: processSongs(jukebox.songs, userId),
            userHasSubmitted,
        };
    });
}

export async function addSong(
    jukeboxId: string,
    groupId: string,
    userId: string,
    appleMusicId: string
) {
    const jukebox = await Jukebox.findOne({ _id: jukeboxId, groupId, active: true });
    if (!jukebox) {
        throw new NotFoundError("Jukebox not found");
    }

    const song = await getSong(appleMusicId);
    if (!song) throw new ValidationError("This song isn’t available any more");

    const newSong: createSong = { ...song, submittedBy: userId, ratings: [] };

    const updated = await Jukebox.findOneAndUpdate(
        { _id: jukeboxId, "songs.submittedBy": { $ne: userId } },
        { $push: { songs: newSong } },
        { returnDocument: "after" }
    );
    if (!updated) throw new ConflictError("You have already submitted a song to this jukebox");
    await addPoints(groupId, userId, ADDED_SONG_POINTS);

    recordActivity({
        groupId,
        actorUser: userId,
        type: ActivityType.JukeboxSongAdded,
        feature: ActivityFeature.Jukebox,
        entityId: jukeboxId,
        meta: { title: song.title, artist: song.artist },
    }).catch((err) => console.error("Activity log failed", err));

    return updated;
}

async function addPoints(groupId: string, userId: string, points: number) {
    await addPointsToMember(await Group.findById(groupId).orFail(), userId, points);
}

/** `points`: 1 when that was the last song left to rate, once per Jukebox. */
export async function rateSong(
    jukeboxId: string,
    groupId: string,
    songId: string,
    userId: string,
    rating: number
): Promise<{ song: ISong; points: number }> {
    if (typeof rating !== "number" || rating <= 0 || rating > 100) {
        throw new ValidationError("Rating must be a number between 1 and 100");
    }

    const jukebox = await Jukebox.findOne({ _id: jukeboxId, groupId });
    if (!jukebox) {
        throw new NotFoundError("Jukebox not found");
    }
    if (!jukebox.active) {
        throw new ConflictError("This Jukebox is over");
    }

    const song = jukebox.songs.find((s: ISong) => s._id.toString() === songId);
    if (!song) {
        throw new NotFoundError("Song not found");
    }

    if (song.submittedBy.toString() === userId) {
        throw new ConflictError("You cannot rate your own song");
    }

    const updated = await Jukebox.findOneAndUpdate(
        {
            _id: jukeboxId,
            songs: { $elemMatch: { _id: songId, "ratings.userId": { $ne: userId } } },
        },
        { $push: { "songs.$.ratings": { userId, rating } } },
        { returnDocument: "after" }
    );
    if (!updated) throw new ConflictError("User has already rated this song");

    recordActivity({
        groupId,
        actorUser: userId,
        type: ActivityType.JukeboxRated,
        feature: ActivityFeature.Jukebox,
        entityId: jukeboxId,
        meta: { songId },
    }).catch((err) => console.error("Activity log failed", err));

    // Only when no song of somebody else is left without their rating. Who is in the list already
    // changes nothing, so it counts once.
    const { modifiedCount } = await Jukebox.updateOne(
        {
            _id: jukeboxId,
            songs: {
                $not: {
                    $elemMatch: {
                        submittedBy: { $ne: userId },
                        "ratings.userId": { $ne: userId },
                    },
                },
            },
        },
        { $addToSet: { ratedAll: userId } }
    );
    const points = modifiedCount === 1 ? RATED_ALL_SONGS_POINTS : 0;
    if (points > 0) await addPoints(groupId, userId, points);

    return { song: updated.songs.find((s: ISong) => s._id.toString() === songId)!, points };
}
