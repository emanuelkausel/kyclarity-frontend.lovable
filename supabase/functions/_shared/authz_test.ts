import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import {
  authorizeJobAccess,
  buildJobInsert,
  parseBearerToken,
  verifyInternalSecret,
} from "./authz.ts";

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

Deno.test("missing or malformed Authorization header yields no token", () => {
  assertEquals(parseBearerToken(null), null);
  assertEquals(parseBearerToken(""), null);
  assertEquals(parseBearerToken("Bearer   "), null);
  assertEquals(parseBearerToken("Bearer abc.def"), "abc.def");
});

Deno.test("owner id cannot be injected by the client", () => {
  const clientPayload = { user_id: USER_B, owner_id: USER_B, status: "completed" };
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
