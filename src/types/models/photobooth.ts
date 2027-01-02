import type { HydratedDocument, Types } from "mongoose";

/** What one person sent: the back camera first, their selfie right after. */
export interface IPhotoboothPhoto {
    _id: Types.ObjectId;
    userId: Types.ObjectId;
    username: string;
    backKey: string;
    frontKey: string;
    sentAt: Date;
}

/**
 * A Photobooth: everyone in the group is asked at the same surprise time. It is
 * open for photos until `closesAt`.
 */
export interface IPhotobooth {
    _id: Types.ObjectId;
    groupId: Types.ObjectId;
    startedAt: Date;
    closesAt: Date;
    photos: IPhotoboothPhoto[];
    chat: Types.ObjectId;
}

export type PhotoboothDocument = HydratedDocument<IPhotobooth>;

/** When the next one comes, as much as people may know. */
export type NextPhotobooth = "today" | "tomorrow" | "thisWeek" | "nextWeek";

/** GET /photobooths. Photos and chat only once you may see them, `sentBy` always. */
export type PhotoboothView = {
    _id: Types.ObjectId;
    startedAt: Date;
    closesAt: Date;
    /** Who has sent a photo, in that order. */
    sentBy: Types.ObjectId[];
    photos:
        | {
              _id: Types.ObjectId;
              userId: Types.ObjectId;
              username: string;
              backUrl: string;
              frontUrl: string;
              sentAt: Date;
          }[]
        | null;
    chat: Types.ObjectId | null;
};
