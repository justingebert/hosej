import type { Types } from "mongoose";
import type { ToDTO } from "../common";

export enum QuestionPackStatus {
    Active = "active",
    Deprecated = "deprecated",
    Archived = "archived",
}

/** What a pack is made of. Packs without a type are from before Rally packs. */
export enum PackType {
    Question = "question",
    Rally = "rally",
}

export interface IQuestionPack {
    _id: Types.ObjectId;
    packId: string;
    type: PackType;
    name: string;
    description: string;
    category: string;
    tags: string[];
    /** How many questions, or tasks in a Rally pack. */
    questionCount: number;
    status: QuestionPackStatus;
    createdAt: Date;
}

export type QuestionPackDTO = ToDTO<IQuestionPack>;
