import mongoose from "mongoose";
import type { IJukebox, IRating, ISong } from "@/types/models/jukebox";

const RatingSchema = new mongoose.Schema<IRating>({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    rating: {
        type: Number,
        required: true,
        min: 1,
        max: 100,
    },
});

const SongSchema = new mongoose.Schema<ISong>({
    appleMusicId: {
        type: String,
    },
    // Older songs are from Spotify and have only this.
    spotifyTrackId: {
        type: String,
    },
    title: {
        type: String,
        required: true,
    },
    artist: {
        type: String,
        required: true,
    },
    album: {
        type: String,
    },
    coverImageUrl: {
        type: String,
    },
    previewUrl: {
        type: String,
    },
    appleMusicUrl: {
        type: String,
    },
    submittedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    ratings: [RatingSchema],
});

const jukeboxSchema = new mongoose.Schema<IJukebox>({
    groupId: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true },
    title: { type: String },
    active: { type: Boolean, default: false },
    songs: [SongSchema],
    chat: { type: mongoose.Schema.Types.ObjectId, ref: "Chat" },
    createdAt: { type: Date, default: Date.now },
});

jukeboxSchema.index({ groupId: 1, active: 1 });

const Jukebox =
    (mongoose.models.Jukebox as mongoose.Model<IJukebox>) ||
    mongoose.model<IJukebox>("Jukebox", jukeboxSchema);

export default Jukebox;
