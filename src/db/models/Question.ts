import mongoose from "mongoose";
import type { IAddedOption, IAnswer, IQuestion } from "@/types/models/question";
import { PairingKeySource, PairingMode, QuestionType } from "@/types/models/question";

const pairingSchema = new mongoose.Schema(
    {
        keySource: { type: String, enum: Object.values(PairingKeySource), required: true },
        mode: { type: String, enum: Object.values(PairingMode), required: true },
        keys: { type: [String], required: false },
        values: { type: [String], required: true },
    },
    { _id: false }
);

const answerSchema = new mongoose.Schema<IAnswer>({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    response: { type: mongoose.Schema.Types.Mixed, required: true }, // Can be a string, object, etc.
    time: { type: Date, default: Date.now },
});

const addedOptionSchema = new mongoose.Schema<IAddedOption>(
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        option: { type: String, required: true },
    },
    { _id: false }
);

const questionSchema = new mongoose.Schema<IQuestion>({
    groupId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Group",
        required: true,
    },
    category: { type: String },
    questionType: {
        type: String,
        enum: Object.values(QuestionType),
        required: true,
    },
    question: { type: String, required: true },
    image: { type: String, required: false },
    multiSelect: { type: Boolean, default: false },
    options: { type: mongoose.Schema.Types.Mixed, required: false },
    allowNewOptions: { type: Boolean },
    addedOptions: [addedOptionSchema],
    answers: [answerSchema],
    rating: {
        good: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
        ok: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
        bad: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    },
    pairing: { type: pairingSchema, required: false },
    used: { type: Boolean, default: false },
    active: { type: Boolean, default: false },
    usedAt: { type: Date },
    submittedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: false,
        default: null,
    },
    templateId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "QuestionTemplate",
        required: false,
    },
    chat: { type: mongoose.Schema.Types.ObjectId, ref: "Chat" },
    createdAt: { type: Date, default: Date.now },
});

questionSchema.index({ groupId: 1, active: 1 });

const Question =
    (mongoose.models.Question as mongoose.Model<IQuestion>) ||
    mongoose.model<IQuestion>("Question", questionSchema);

export default Question;
