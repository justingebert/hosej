import type { HydratedDocument, Types } from "mongoose";
import type { ToDTO } from "../common";
import type { UserDTO } from "./user";

export interface IRating {
    userId: Types.ObjectId | string;
    rating: number;
}

export interface ISong {
    _id: Types.ObjectId;
    appleMusicId?: string;
    /** Only older songs, from Spotify. */
    spotifyTrackId?: string;
    title: string;
    artist: string;
    album: string;
    coverImageUrl: string;
    previewUrl?: string;
    appleMusicUrl?: string;
    submittedBy: Types.ObjectId | string;
    ratings: IRating[];
}

export type createSong = Omit<ISong, "_id">;

export interface IJukebox {
    _id: Types.ObjectId;
    groupId: Types.ObjectId | string;
    /** The theme. */
    title?: string;
    /** Only themes from packs: which one it is. */
    templateId?: Types.ObjectId;
    active: boolean;
    songs: ISong[];
    /** Who got the point for rating everything. Only there when asked for with `select`. */
    ratedAll?: (Types.ObjectId | string)[];
    chat: Types.ObjectId;
    createdAt: Date;
}

export type JukeboxDocument = HydratedDocument<IJukebox>;

export type SongDocument = HydratedDocument<ISong>;

export type RatingDTO = ToDTO<IRating>;
export type SongDTO = ToDTO<ISong>;
export type JukeboxDTO = ToDTO<IJukebox>;

export interface IProcessedRatingDTO {
    userId: UserDTO;
    rating: number;
}

export interface IProcessedSongDTO extends Omit<SongDTO, "submittedBy" | "ratings"> {
    submittedBy: UserDTO;
    ratings: IProcessedRatingDTO[];
    avgRating: number | null;
    userHasRated: boolean;
}

export interface IJukeboxProcessedDTO extends Omit<JukeboxDTO, "songs"> {
    userHasSubmitted: boolean;
    songs: IProcessedSongDTO[];
}

export type IProcessedSong = IProcessedSongDTO;
export type IJukeboxProcessed = IJukeboxProcessedDTO;
