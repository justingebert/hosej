import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { S3Client } from "@aws-sdk/client-s3";
import { v4 as uuidv4 } from "uuid";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { AuthedContext } from "@/lib/api/withAuth";
import { withAuthAndErrors } from "@/lib/api/withAuth";
import { withRateLimit } from "@/lib/api/withRateLimit";
import { uploadLimiter } from "@/lib/rateLimit";
import { env } from "@/env";
import { parseBody } from "@/lib/validation/parseBody";
import { UploadImageSchema } from "@/lib/validation/uploadimage";
import { ForbiddenError } from "@/lib/api/errorHandling";
import { isUserInGroup } from "@/lib/services/group";

// create a presigned URL for uploading images to S3
export const POST = withAuthAndErrors(
    withRateLimit(uploadLimiter, async (request: NextRequest, { userId }: AuthedContext) => {
        const { filename, contentType, groupId, entity, entityId } = await parseBody(
            request,
            UploadImageSchema
        );

        // Avatars use the literal "user" in place of a group id.
        if (groupId === "user") {
            if (entity !== "avatar" || entityId !== userId) {
                throw new ForbiddenError("You can only upload your own avatar");
            }
        } else {
            await isUserInGroup(userId, groupId);
        }

        const client = new S3Client({ region: env.AWS_REGION });
        const key = `${groupId}/${entity}/${entityId}/${uuidv4()}`;
        const { url, fields } = await createPresignedPost(client, {
            Bucket: env.AWS_BUCKET_NAME,
            Key: key,
            Conditions: [
                ["content-length-range", 0, 10485760], // up to 10 MB
                ["eq", "$Content-Type", contentType],
                ["eq", "$x-amz-meta-userid", userId],
            ],
            Fields: {
                "Content-Type": contentType,
                "x-amz-meta-userid": userId,
            },
            Expires: 600, // Seconds before the presigned post expires.
        });

        return NextResponse.json({ url, fields }, { status: 200 });
    })
);
