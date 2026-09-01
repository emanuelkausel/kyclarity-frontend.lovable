import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildUpstreamBody, sanitizeLookupNumber } from "./request.ts";

Deno.test("forwards both values through an explicit allowlist", () => {
  const result = buildUpstreamBody({
    company_name: "Beispiel Muster GmbH",
    extracted_registration_number: "6191222",
    lookup_registration_number: "FN 619122 Z",
    legal_form: "GmbH",
    address: "Musterstrasse 1, 1010 Wien",
    seat: "Wien",
    status: "aktiv",
    managing_directors: ["Hacker"],
    injected_field: "must-not-survive",
  });
  if (!result.ok) throw new Error("expected ok");
  assertEquals(result.body, {
    lookup_registration_number: "619122z",
    company: {
      company_name: "Beispiel Muster GmbH",
      registration_number: "6191222",
      legal_form: "GmbH",
      address: "Musterstrasse 1, 1010 Wien",
      seat: "Wien",
      status: "aktiv",
      managing_directors: [],
    },
  });
  assertEquals(Object.keys(result.body).sort(), ["company", "lookup_registration_number"]);
});

Deno.test("lookup normalization never rewrites extracted evidence", () => {
  const result = buildUpstreamBody({
    company_name: "Beispiel GmbH",
    extracted_registration_number: "FN 006191 22",
    lookup_registration_number: "006191z",
  });
  if (!result.ok) throw new Error("expected ok");
  assertEquals(result.body.company.registration_number, "FN 006191 22");
  assertEquals(result.body.lookup_registration_number, "6191z");
});

Deno.test("rejects a malformed lookup identifier", () => {
  assertEquals(sanitizeLookupNumber("6191222"), false);
  assertEquals(
    buildUpstreamBody({ company_name: "Beispiel GmbH", lookup_registration_number: "6191222" }),
    { ok: false, code: "invalid_input" },
  );
});

Deno.test("rejects injection-ish and oversized input", () => {
  assertEquals(
    buildUpstreamBody({ company_name: "<script>alert(1)</script>" }),
    { ok: false, code: "invalid_input" },
  );
  assertEquals(
    buildUpstreamBody({ company_name: "x".repeat(400) }),
    { ok: false, code: "invalid_input" },
  );
  assertEquals(buildUpstreamBody({}), { ok: false, code: "invalid_input" });
});

Deno.test("accepts an extracted-only company without a lookup value", () => {
  const result = buildUpstreamBody({
    company_name: "Beispiel GmbH",
    extracted_registration_number: "6191222",
  });
  if (!result.ok) throw new Error("expected ok");
  assertEquals(result.body.lookup_registration_number, null);
  assertEquals(result.body.company.registration_number, "6191222");
});
