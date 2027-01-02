import type { Types } from "mongoose";
import type { ToDTO } from "../common";

export enum PackStatus {
    Active = "active",
    Deprecated = "deprecated",
    Archived = "archived",
}

/** What a pack is made of. Packs without a type are from before Rally packs. */
export enum PackType {
    Question = "question",
    Rally = "rally",
    Jukebox = "jukebox",
}

export interface IPack {
    _id: Types.ObjectId;
    packId: string;
    type: PackType;
    name: string;
    description: string;
    category: string;
    tags: string[];
    /** How many questions, tasks in a Rally pack or themes in a Jukebox pack. */
    questionCount: number;
    status: PackStatus;
    createdAt: Date;
}

export type PackDTO = ToDTO<IPack>;
