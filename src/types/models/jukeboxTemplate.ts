import type { Types } from "mongoose";

/** One theme of a Jukebox pack. */
export interface IJukeboxTemplate {
    _id: Types.ObjectId;
    packId: string;
    theme: string;
    createdAt: Date;
}
