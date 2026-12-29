import { ValidationError } from "@/lib/api/errorHandling";

/**
 * Throws unless an S3 key from a client lies in the given folder. Stored keys are
 * later turned into signed URLs without further checks, so saving a foreign key
 * would open someone else's photo. Only for keys being saved: older photos in the
 * database use other layouts.
 */
export function assertImageKeyInFolder(key: unknown, folder: string): asserts key is string {
    if (
        typeof key !== "string" ||
        key.length > 500 ||
        !key.startsWith(`${folder}/`) ||
        key.split("/").includes("..")
    ) {
        throw new ValidationError("Invalid image");
    }
}
