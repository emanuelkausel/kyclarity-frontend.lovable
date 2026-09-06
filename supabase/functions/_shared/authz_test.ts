import {
  authorizeJobAccess,
  buildJobInsert,
  isJobPayloadScrubbed,
  parseBearerToken,
  parseJobPayloadRetention,
  verifyInternalSecret,
} from "./authz.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`expected ${expectedJson}, received ${actualJson}`);
  }
}

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";

Deno.test("same user may read own job", () => {
  assertEquals(authorizeJobAccess({ user_id: USER_A }, USER_A), "ok");
});

Deno.test("different user is denied without leaking existence", () => {
  assertEquals(authorizeJobAccess({ user_id: USER_B }, USER_A), "not_found");
});

Deno.test("unknown job is indistinguishable from unauthorized job", () => {
  assertEquals(authorizeJobAccess(null, USER_A), "not_found");
  assertEquals(authorizeJobAccess(undefined, USER_A), "not_found");
});

Deno.test("legacy ownerless jobs fail closed", () => {
  assertEquals(authorizeJobAccess({ user_id: null }, USER_A), "not_found");
  assertEquals(authorizeJobAccess({}, USER_A), "not_found");
});

Deno.test("TTL-scrubbed operational rows fail closed as expired payloads", () => {
  assertEquals(isJobPayloadScrubbed(null), false);
  assertEquals(isJobPayloadScrubbed({}), false);
  assertEquals(isJobPayloadScrubbed({ payload_scrubbed_at: null }), false);
  assertEquals(
    isJobPayloadScrubbed({ payload_scrubbed_at: "2026-09-04T12:00:00Z" }),
    true,
  );
  assertEquals(isJobPayloadScrubbed({ payload_scrubbed_at: false }), true);
});

Deno.test("retention RPC result is a closed boolean boundary", () => {
  assertEquals(parseJobPayloadRetention(true), true);
  assertEquals(parseJobPayloadRetention(false), false);
  assertEquals(parseJobPayloadRetention(null), null);
  assertEquals(parseJobPayloadRetention("true"), null);
  assertEquals(parseJobPayloadRetention(1), null);
});

Deno.test("Bearer parsing accepts one bounded RFC 6750-style credential", () => {
  assertEquals(parseBearerToken("Bearer abc.def"), "abc.def");
  assertEquals(parseBearerToken("bearer abc_DEF-123~+/=="), "abc_DEF-123~+/==");
  assertEquals(parseBearerToken("Bearer token===="), "token====");
  assertEquals(
    parseBearerToken(`Bearer ${"a".repeat(4096)}`),
    "a".repeat(4096),
  );
});

Deno.test("missing, ambiguous, or malformed Authorization headers fail closed", () => {
  assertEquals(parseBearerToken(null), null);
  assertEquals(parseBearerToken(""), null);
  assertEquals(parseBearerToken("Bearer   "), null);
  assertEquals(parseBearerToken("abc.def"), null);
  assertEquals(parseBearerToken("Basic abc.def"), null);
  assertEquals(parseBearerToken(" Bearer abc.def"), null);
  assertEquals(parseBearerToken("Bearer abc.def "), null);
  assertEquals(parseBearerToken("Bearer\tabc.def"), null);
  assertEquals(parseBearerToken("Bearer abc.def, Bearer other"), null);
  assertEquals(parseBearerToken("Bearer abc.def\r\nX-Injected: value"), null);
  assertEquals(parseBearerToken("Bearer abc%2Edef"), null);
  assertEquals(parseBearerToken("Bearer täst"), null);
  assertEquals(parseBearerToken(`Bearer ${"a".repeat(4097)}`), null);
});

Deno.test("owner id cannot be injected by the client", () => {
  const clientPayload = {
    user_id: USER_B,
    owner_id: USER_B,
    status: "completed",
  };
  const insert = buildJobInsert(USER_A, 2);
  assertEquals(insert.user_id, USER_A);
  assertEquals(insert.status, "queued");
  assertEquals(insert.file_count, 2);
  assertEquals(Object.keys(insert).sort(), ["file_count", "status", "user_id"]);
  // The client payload is never merged in.
  assertEquals((insert as Record<string, unknown>).owner_id, undefined);
  assertEquals(insert.user_id === clientPayload.user_id, false);
});

Deno.test("internal secret check fails closed", () => {
  assertEquals(verifyInternalSecret(null, "s3cret-value"), false);
  assertEquals(verifyInternalSecret("", "s3cret-value"), false);
  assertEquals(verifyInternalSecret("wrong", "s3cret-value"), false);
  assertEquals(verifyInternalSecret("s3cret-value", ""), false);
  assertEquals(verifyInternalSecret("s3cret-value", undefined), false);
  assertEquals(verifyInternalSecret("s3cret-value", "s3cret-value"), true);
});
