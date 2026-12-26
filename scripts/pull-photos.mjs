/**
 * Copies the real photos into the local storage from docker-compose.yml. Only reads from
 * the real bucket, and skips photos that are already there.
 * Usage: npm run photos:pull            all photos
 *        npm run photos:pull -- user/   only profile pictures
 */
import {
    GetObjectCommand,
    PutObjectCommand,
    S3Client,
    paginateListObjectsV2,
} from "@aws-sdk/client-s3";

const env = process.env;
const missing = [
    "PROD_AWS_BUCKET_NAME",
    "PROD_AWS_ACCESS_KEY_ID",
    "PROD_AWS_SECRET_ACCESS_KEY",
    "AWS_ENDPOINT_URL_S3",
].filter((name) => !env[name]);
if (missing.length > 0) throw new Error(`Missing in .env.local: ${missing.join(", ")}`);

const real = new S3Client({
    region: env.AWS_REGION,
    // Said here, or it would take the local address from AWS_ENDPOINT_URL_S3.
    endpoint: `https://s3.${env.AWS_REGION}.amazonaws.com`,
    credentials: {
        accessKeyId: env.PROD_AWS_ACCESS_KEY_ID,
        secretAccessKey: env.PROD_AWS_SECRET_ACCESS_KEY,
    },
});
const local = new S3Client({
    region: env.AWS_REGION,
    endpoint: env.AWS_ENDPOINT_URL_S3,
    forcePathStyle: true,
    credentials: { accessKeyId: "dev", secretAccessKey: "dev" },
});

async function list(client, Bucket) {
    const sizes = new Map();
    for await (const page of paginateListObjectsV2(
        { client },
        { Bucket, Prefix: process.argv[2] }
    )) {
        for (const { Key, Size } of page.Contents ?? []) sizes.set(Key, Size);
    }
    return sizes;
}

const [there, here] = await Promise.all([
    list(real, env.PROD_AWS_BUCKET_NAME),
    list(local, env.AWS_BUCKET_NAME),
]);
const todo = [...there].filter(([key, size]) => size > 0 && here.get(key) !== size);
const megabytes = Math.round(todo.reduce((sum, [, size]) => sum + size, 0) / 1024 / 1024);
console.log(`${there.size} photos, ${todo.length} to copy (${megabytes} MB)`);

async function copyNext() {
    for (let next = todo.pop(); next; next = todo.pop()) {
        const [Key] = next;
        const { Body, ContentType } = await real.send(
            new GetObjectCommand({ Bucket: env.PROD_AWS_BUCKET_NAME, Key })
        );
        await local.send(
            new PutObjectCommand({
                Bucket: env.AWS_BUCKET_NAME,
                Key,
                Body: await Body.transformToByteArray(),
                ContentType,
            })
        );
    }
}
await Promise.all(Array.from({ length: 8 }, copyNext));
console.log("Done");
