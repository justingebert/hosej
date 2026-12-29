import { z } from "zod";

export const AddPhotoboothPhotoSchema = z.object({
    backKey: z.string().min(1, "backKey is required"),
    frontKey: z.string().min(1, "frontKey is required"),
});
