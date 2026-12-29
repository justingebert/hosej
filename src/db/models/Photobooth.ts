import mongoose from "mongoose";
import type { IPhotobooth, IPhotoboothPhoto } from "@/types/models/photobooth";

const photoSchema = new mongoose.Schema<IPhotoboothPhoto>({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    username: { type: String },
    backKey: { type: String, required: true },
    frontKey: { type: String, required: true },
    sentAt: { type: Date, required: true },
});

const photoboothSchema = new mongoose.Schema<IPhotobooth>({
    groupId: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true },
    startedAt: { type: Date, required: true },
    closesAt: { type: Date, required: true },
    photos: [photoSchema],
    chat: { type: mongoose.Schema.Types.ObjectId, ref: "Chat" },
});

photoboothSchema.index({ groupId: 1, startedAt: -1 });

const Photobooth =
    (mongoose.models.Photobooth as mongoose.Model<IPhotobooth>) ||
    mongoose.model<IPhotobooth>("Photobooth", photoboothSchema);

export default Photobooth;
