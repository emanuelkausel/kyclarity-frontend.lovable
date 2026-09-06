const FALLBACK_REDIRECT = "/";
const MAX_REDIRECT_LENGTH = 2_048;
const MAX_DECODE_PASSES = 6;
const SECURITY_RELEVANT_ESCAPE = /%(25|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/gi;

function hasUnsafePathPrefix(value: string): boolean {
  return !value.startsWith("/")
    || value.startsWith("//")
    || value.startsWith("/\\");
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit <= 0x1f || codeUnit === 0x7f) return true;
  }
  return false;
}

function decodeSecurityRelevantEscapes(value: string): string {
  return value.replace(
    SECURITY_RELEVANT_ESCAPE,
    (_, hexadecimal: string) => String.fromCharCode(Number.parseInt(hexadecimal, 16)),
  );
}

/**
 * Accepts only an app-local absolute path. React Router also protects these
 * cases, but authentication redirects are a trust boundary and must fail
 * closed before a value reaches navigate().
 */
export function toSafeInternalRedirect(
  candidate: string | null | undefined,
): string {
  if (!candidate || candidate.length > MAX_REDIRECT_LENGTH || candidate !== candidate.trim()) {
    return FALLBACK_REDIRECT;
  }

  let decoded = candidate;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    if (
      hasUnsafePathPrefix(decoded)
      || decoded.includes("\\")
      || hasControlCharacter(decoded)
    ) {
      return FALLBACK_REDIRECT;
    }

    // Decode only separators, controls and nested percent signs. Fully decoding
    // would incorrectly reject a valid literal percent such as `/files/100%25`
    // on the next pass while adding no protection against external navigation.
    const next = decodeSecurityRelevantEscapes(decoded);

    if (next === decoded) {
      const base = new URL("https://kyclarity.invalid/");
      const resolved = new URL(candidate, base);
      return resolved.origin === base.origin ? candidate : FALLBACK_REDIRECT;
    }
    decoded = next;
  }

  // Excessively nested encoding is unnecessary for an internal route and can
  // conceal a path separator beyond the validation budget.
  return FALLBACK_REDIRECT;
}
