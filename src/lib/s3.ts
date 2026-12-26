import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "@/env";

export const s3 = new S3Client({
    region: env.AWS_REGION,
    // Only set for local development, where docker-compose.yml runs the storage. The
    // SDK reads the address itself, but the bucket has to go in the path, not the host.
    forcePathStyle: !!process.env.AWS_ENDPOINT_URL_S3,
});

export async function generateSignedUrl(s3Key: string, expiresIn: number = 180) {
    s3Key = s3Key.replace(/^\/+/, "");
    const command = new GetObjectCommand({
        Bucket: env.AWS_BUCKET_NAME,
        Key: s3Key,
        ResponseCacheControl: "max-age=86400, public",
    });

    try {
        const url = await getSignedUrl(s3, command, { expiresIn });
        return { key: s3Key, url };
    } catch (error: any) {
        console.error(`Failed to generate pre-signed URL for ${s3Key}`, error);
        throw new Error(`Failed to generate pre-signed URL: ${error.message}`);
    }
}
