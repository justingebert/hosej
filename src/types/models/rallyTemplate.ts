import type { Types } from "mongoose";

/** One task of a Rally pack. */
export interface IRallyTemplate {
    _id: Types.ObjectId;
    packId: string;
    task: string;
    lengthInDays: number;
    createdAt: Date;
}
