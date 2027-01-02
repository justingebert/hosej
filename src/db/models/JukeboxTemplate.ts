import mongoose from "mongoose";
import type { IJukeboxTemplate } from "@/types/models/jukeboxTemplate";

const jukeboxTemplateSchema = new mongoose.Schema<IJukeboxTemplate>({
    packId: { type: String, required: true },
    theme: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
});

jukeboxTemplateSchema.index({ packId: 1 });

const JukeboxTemplate =
    (mongoose.models.JukeboxTemplate as mongoose.Model<IJukeboxTemplate>) ||
    mongoose.model<IJukeboxTemplate>("JukeboxTemplate", jukeboxTemplateSchema);

export default JukeboxTemplate;
