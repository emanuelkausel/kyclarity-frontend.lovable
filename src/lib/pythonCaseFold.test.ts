import { describe, expect, it } from "vitest";

import {
  NEWER_ECMASCRIPT_CASE_OVERRIDE_COUNT,
  POST_UNICODE_15_ALPHANUMERIC_RANGE_COUNT,
  POST_UNICODE_15_COMPATIBILITY_CHARACTER_COUNT,
  PYTHON_CASE_FOLD_OVERRIDE_COUNT,
  PYTHON_CASE_FOLD_UNICODE_VERSION,
  pythonCaseFold,
  pythonUnicode15AlphanumericOnly,
  pythonUnicode15Nfkc,
  pythonUnicode15WordTokens,
} from "./pythonCaseFold";

describe("Python-compatible Unicode case folding", () => {
  it("ships the complete Python 3.12 / Unicode 15 override table", () => {
    expect(PYTHON_CASE_FOLD_UNICODE_VERSION).toBe("15.0.0");
    expect(PYTHON_CASE_FOLD_OVERRIDE_COUNT).toBe(297);
    expect(NEWER_ECMASCRIPT_CASE_OVERRIDE_COUNT).toBe(55);
    expect(POST_UNICODE_15_ALPHANUMERIC_RANGE_COUNT).toBe(51);
    expect(POST_UNICODE_15_COMPATIBILITY_CHARACTER_COUNT).toBe(37);
  });

  it.each([
    ["Straße", "strasse"],
    ["ẖ", "h\u0331"],
    ["ᾲ", "ὰι"],
    ["ﬃ", "ffi"],
    ["Ꮳ", "Ꮳ"],
    ["ꮳ", "Ꮳ"],
    ["ı", "ı"],
  ])("matches Python casefold for %s", (source, expected) => {
    expect(pythonCaseFold(source)).toBe(expected);
  });

  it("pins NFKC and alphanumeric classification to Python's Unicode 15 data", () => {
    const newerCompatibilityLetter = "\uA7F1";
    const newerCompatibilityDigit = "\u{1CCD6}";
    const newerLetter = "\u{105C0}";

    expect(pythonUnicode15Nfkc(`A${newerCompatibilityLetter}B`)).toBe(
      `A${newerCompatibilityLetter}B`,
    );
    expect(pythonUnicode15Nfkc(`1${newerCompatibilityDigit}2`)).toBe(
      `1${newerCompatibilityDigit}2`,
    );
    expect(pythonUnicode15WordTokens(`a_${newerLetter}b`)).toBe("a_ b");
    expect(pythonUnicode15AlphanumericOnly(`a_${newerLetter}b`)).toBe("ab");
  });
});
