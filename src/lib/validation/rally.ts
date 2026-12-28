import { z } from "zod";

export const CreateRallySchema = z.object({
    task: z.string().min(1, "task is required").max(300),
    lengthInDays: z.number().int().min(1).max(365),
    /** "2027-12-24" */
    startOn: z.iso
        .date()
        .transform((day) => new Date(day))
        .refine((day) => day > new Date(), "startOn has to be after today")
        .optional(),
});

export const AddRallySubmissionSchema = z.object({
    imageKey: z.string().min(1, "imageKey is required"),
});
