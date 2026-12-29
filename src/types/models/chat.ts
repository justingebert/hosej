import type { HydratedDocument, Types } from "mongoose";
import type { ToDTO } from "@/types/common";

export interface IMessage {
    user: Types.ObjectId | string;
    message: string;
    createdAt: Date;
}

export enum EntityModel {
    Question = "Question",
    Rally = "Rally",
    Jukebox = "Jukebox",
    Photobooth = "Photobooth",
}

export interface IChat {
    _id: Types.ObjectId;
    group: Types.ObjectId;
    messages: IMessage[];
    entity: Types.ObjectId;
    entityModel: EntityModel;
    createdAt: Date;
    /** Last time a chat push was sent for this chat — drives the per-burst throttle. */
    lastNotifiedAt?: Date;
}

export type ChatDocument = HydratedDocument<IChat>;

export type ChatDTO = ToDTO<IChat>;
