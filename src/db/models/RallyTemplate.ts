import mongoose from "mongoose";
import type { IRallyTemplate } from "@/types/models/rallyTemplate";

const rallyTemplateSchema = new mongoose.Schema<IRallyTemplate>({
    packId: { type: String, required: true },
    task: { type: String, required: true },
    lengthInDays: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now },
});

rallyTemplateSchema.index({ packId: 1 });

const RallyTemplate =
    (mongoose.models.RallyTemplate as mongoose.Model<IRallyTemplate>) ||
    mongoose.model<IRallyTemplate>("RallyTemplate", rallyTemplateSchema);

export default RallyTemplate;
