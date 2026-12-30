import type { NextRequest } from "next/server";
import type { ZodSchema } from "zod";
import { ValidationError } from "@/lib/api/errorHandling";

export async function parseBody<T>(req: NextRequest, schema: ZodSchema<T>): Promise<T> {
    const raw = await req.json().catch(() => {
        throw new ValidationError("The request isn't valid JSON");
    });
    return schema.parse(raw);
}

export function parseQuery<T>(searchParams: URLSearchParams, schema: ZodSchema<T>): T {
    const obj: Record<string, string> = {};
    searchParams.forEach((value, key) => {
        obj[key] = value;
    });
    return schema.parse(obj);
}
