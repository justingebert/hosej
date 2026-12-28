import { z } from "zod";
import { PairingKeySource, PairingMode, QuestionType } from "@/types/models/question";
import { PackType, QuestionPackStatus } from "@/types/models/questionPack";

export const UpdatePackSchema = z
    .object({
        status: z.enum(QuestionPackStatus).optional(),
        tags: z.array(z.string().min(1)).optional(),
    })
    .refine((v) => v.status !== undefined || v.tags !== undefined, {
        message: "At least one field (status or tags) must be provided",
    });

export const BulkCreateTemplatesSchema = z.object({
    packId: z.string().min(1, "packId is required"),
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    tags: z.array(z.string().min(1)).optional(),
    templates: z.array(
        z.object({
            category: z.string().min(1),
            questionType: z.enum(QuestionType),
            question: z.string().min(1),
            multiSelect: z.boolean().optional(),
            options: z.array(z.unknown()).optional(),
            pairing: z
                .object({
                    keySource: z.enum(PairingKeySource),
                    mode: z.enum(PairingMode),
                    keys: z.array(z.string()).optional(),
                    values: z.array(z.string()),
                })
                .optional(),
        })
    ),
});

/** The same upload with tasks for Rallies instead of questions. */
export const CreateRallyPackSchema = BulkCreateTemplatesSchema.extend({
    templates: z
        .array(
            z.object({
                task: z.string().trim().min(1).max(300),
                lengthInDays: z.number().int().min(1).max(14),
            })
        )
        .min(1),
});

export const GroupPacksQuerySchema = z.object({
    // Older versions of the app send nothing and only know questions.
    type: z.enum(PackType).default(PackType.Question),
});

export const AddPackToGroupSchema = z.object({
    packId: z.string().min(1, "packId is required"),
});
