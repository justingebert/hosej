import mongoose from "mongoose";
import { PackType, PackStatus, type IPack } from "@/types/models/pack";

const packSchema = new mongoose.Schema<IPack>({
    packId: { type: String, required: true },
    type: { type: String, enum: Object.values(PackType), default: PackType.Question },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    category: { type: String, default: "" },
    tags: { type: [String], default: [] },
    questionCount: { type: Number, default: 0 },
    status: {
        type: String,
        enum: Object.values(PackStatus),
        default: PackStatus.Active,
        required: true,
    },
    createdAt: { type: Date, default: Date.now },
});

packSchema.index({ packId: 1 }, { unique: true });
packSchema.index({ status: 1 });
packSchema.index({ tags: 1 });

const Pack =
    (mongoose.models.Pack as mongoose.Model<IPack>) ||
    // The collection keeps the name from when there were only question packs.
    mongoose.model<IPack>("Pack", packSchema, "questionpacks");

export default Pack;
