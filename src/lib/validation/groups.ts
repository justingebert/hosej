import { z } from "zod";
import { GROUP_LANGUAGES } from "@/types/models/group";
import { QuestionType } from "@/types/models/question";

const EveryDays = z.number().int().min(1).max(90).nullable();

const JukeboxSettingsSchema = z
    .object({
        everyDays: EveryDays,
        theme: z.string().trim().min(1).max(40),
        concurrent: z
            .array(z.string().trim().min(1).max(40))
            .min(1)
            .max(3)
            .refine((names) => new Set(names.map((n) => n.toLowerCase())).size === names.length, {
                message: "Jukebox names must be unique",
            }),
        activationDays: z
            .array(z.number().int().min(0).max(28))
            .transform((days) => Array.from(new Set(days)).sort((a, b) => a - b)),
    })
    .partial();

const GroupFeaturesSchema = z
    .object({
        questions: z.object({
            settings: z
                .object({
                    questionCount: z.number().int().min(1).max(3),
                    packs: z.array(z.string().max(100)).max(1000).optional(),
                })
                .partial()
                .optional(),
        }),
        rallies: z.object({
            settings: z
                .object({
                    everyDays: EveryDays,
                    rallyCount: z.number().int().min(1).max(3),
                    rallyGapDays: z.number().int().min(0),
                })
                .partial()
                .optional(),
        }),
        jukebox: z.object({
            settings: JukeboxSettingsSchema.optional(),
        }),
        photobooth: z.object({
            settings: z
                .object({ perWeek: z.number().int().min(0).max(7) })
                .partial()
                .optional(),
        }),
    })
    .partial();

export const CreateGroupSchema = z.object({
    name: z.string().min(1, "Group name is required").max(100),
    language: z.enum(GROUP_LANGUAGES).optional(),
});

export const UpdateGroupSchema = z.object({
    name: z.string().min(1).max(100).optional(),
    features: GroupFeaturesSchema.optional(),
});

export const GroupHistoryQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(1000).default(1000),
    offset: z.coerce.number().int().min(0).default(0),
    search: z.string().max(200).optional(),
    // Multi-select filters arrive comma-separated (parseQuery flattens repeated
    // params to one value, so `?questionType=text,custom` is the only encoding
    // that survives). Empty/absent → undefined.
    questionType: z
        .string()
        .optional()
        .transform((value) => (value ? value.split(",").filter(Boolean) : undefined))
        .pipe(z.array(z.enum(QuestionType)).optional()),
    submittedBy: z
        .string()
        .optional()
        .transform((value) => (value ? value.split(",").filter(Boolean) : undefined)),
});

/** Comma-separated, see above. */
const list = z
    .string()
    .optional()
    .transform((value) => value?.split(",").filter(Boolean) ?? []);

/** "1", or left out. */
const flag = z
    .literal("1")
    .optional()
    .transform((value) => value === "1");

export const HistoryEntriesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).default(0),
    search: z.string().max(200).optional(),
    kinds: list.pipe(
        z.array(z.union([z.enum(QuestionType), z.enum(["rally", "photobooth", "jukebox"])]))
    ),
    writtenBy: list.pipe(z.array(z.string().regex(/^[0-9a-f]{24}$/i))),
    // Older apps can't open these.
    photobooth: flag,
    jukebox: flag,
});
