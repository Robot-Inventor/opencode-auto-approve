import type { JevFetch } from "./jev-client";

interface FetchCall {
    init: RequestInit | undefined;
    input: string | URL | Request;
}

const HTTP_OK = 200;
const TEST_KEY = "test-key";

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const createJsonResponse = (body: unknown, status = HTTP_OK): Response =>
    new Response(JSON.stringify(body), {
        headers: {
            "Content-Type": "application/json"
        },
        status
    });

const createRawJsonResponse = (body: string, status = HTTP_OK): Response =>
    new Response(body, {
        headers: {
            "Content-Type": "application/json"
        },
        status
    });

const createFetch = (
    respond: (init?: RequestInit) => Response | Promise<Response>,
    calls: FetchCall[] = []
): JevFetch => {
    const fetchImpl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        calls.push({
            init,
            input
        });

        return Promise.resolve(respond(init));
    };

    return fetchImpl;
};

const parseRequestBody = (init?: RequestInit): Record<string, unknown> => {
    if (typeof init?.body !== "string") throw new Error("request body was not a string");

    const parsed: unknown = JSON.parse(init.body);

    if (!isRecord(parsed)) throw new Error("request body was not a JSON object");

    return parsed;
};

export { TEST_KEY, createFetch, createJsonResponse, createRawJsonResponse, isRecord, parseRequestBody, type FetchCall };
