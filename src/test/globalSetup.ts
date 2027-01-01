import { MongoMemoryServer } from "mongodb-memory-server";

let mongod: MongoMemoryServer | undefined;

export async function setup() {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();

    process.env.NEXTAUTH_SECRET ??= "test-secret";
    process.env.AUTH_GOOGLE_ID ??= "test-google-id";
    process.env.AUTH_GOOGLE_SECRET ??= "test-google-secret";
    process.env.FIREBASE_SERVICE_ACCOUNT ??= JSON.stringify({ project_id: "test" });
    process.env.AWS_REGION ??= "eu-central-1";
    process.env.AWS_BUCKET_NAME ??= "test-bucket";
    process.env.APPLE_MUSIC_KEY_ID ??= "test-key";
    process.env.APPLE_MUSIC_TEAM_ID ??= "test-team";
    process.env.APPLE_MUSIC_PRIVATE_KEY ??= "test-private-key";
    process.env.CRON_SECRET ??= "test-cron-secret";
}

export async function teardown() {
    await mongod?.stop();
}
