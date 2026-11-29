/**
 * Unit tests for the profile factory (`defineDicomProfile`), the canonical
 * private-key helpers (`canonicalPrivateKey` / `resolvePrivateTag`), and the
 * `DicomProfileDefinitionError` failure surface.
 *
 * These exercise the author-time layer in isolation - validation, `extends`
 * composition, immutability, and `describe()` - without touching the byte
 * parser. Private-creator strings used here are synthetic vendor schema
 * identifiers, never PHI.
 *
 * @module
 */

import { describe, expect, it } from "vitest";

import {
  defineDicomProfile,
  DICOM_PROFILE_ERROR_CODES,
  DicomProfileDefinitionError,
  DICOM_WARNING_CODES,
} from "../../src/index.js";
import { canonicalPrivateKey, resolvePrivateTag } from "../../src/profiles/lookup.js";

describe("defineDicomProfile: name + option-key validation", () => {
  it("throws on an empty / whitespace name", () => {
    expect(() => defineDicomProfile({ name: "" })).toThrow(DicomProfileDefinitionError);
    expect(() => defineDicomProfile({ name: "   " })).toThrow(/non-empty string/);
  });

  it("throws on an unknown top-level option key", () => {
    // @ts-expect-error - deliberately passing an unknown key to hit the guard.
    expect(() => defineDicomProfile({ name: "x", privateTag: {} })).toThrow(
      /Unknown defineDicomProfile option "privateTag"/,
    );
  });

  it("attaches the offending profile name to the error (when known)", () => {
    try {
      // @ts-expect-error - unknown key on a named profile.
      defineDicomProfile({ name: "acme", bogus: 1 });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DicomProfileDefinitionError);
      expect((err as DicomProfileDefinitionError).profileName).toBe("acme");
    }
  });

  it("leaves profileName undefined when the name itself is invalid", () => {
    try {
      defineDicomProfile({ name: "" });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as DicomProfileDefinitionError).profileName).toBeUndefined();
    }
  });
});

describe("defineDicomProfile: warning-code validation", () => {
  it("throws on an unknown escalate code", () => {
    expect(() =>
      // @ts-expect-error - not a member of the DicomWarningCode union.
      defineDicomProfile({ name: "x", escalate: ["NOPE"] }),
    ).toThrow(/escalate lists unknown warning code "NOPE"/);
  });

  it("throws a coded DicomProfileDefinitionError", () => {
    try {
      defineDicomProfile({ name: "" });
      expect.unreachable("an empty name is refused");
    } catch (err) {
      expect(err).toBeInstanceOf(DicomProfileDefinitionError);
      expect((err as DicomProfileDefinitionError).code).toBe(
        DICOM_PROFILE_ERROR_CODES.DICOM_PROFILE_INVALID_DEFINITION,
      );
    }
  });

  it("throws on an unknown expect code", () => {
    expect(() =>
      // @ts-expect-error - not a member of the DicomWarningCode union.
      defineDicomProfile({ name: "x", expect: ["ALSO_NOPE"] }),
    ).toThrow(/expect lists unknown warning code "ALSO_NOPE"/);
  });

  it("throws on an unknown code under the deprecated suppress name", () => {
    expect(() =>
      // @ts-expect-error - not a member of the DicomWarningCode union.
      defineDicomProfile({ name: "x", suppress: ["ALSO_NOPE"] }),
    ).toThrow(/suppress lists unknown warning code "ALSO_NOPE"/);
  });

  it("throws when a code is both escalated and expected", () => {
    expect(() =>
      defineDicomProfile({
        name: "x",
        escalate: [DICOM_WARNING_CODES.DICOM_VR_MISMATCH],
        expect: [DICOM_WARNING_CODES.DICOM_VR_MISMATCH],
      }),
    ).toThrow(/both escalates and expects/);
  });

  it("accepts disjoint escalate / expect sets", () => {
    const p = defineDicomProfile({
      name: "x",
      escalate: [DICOM_WARNING_CODES.DICOM_VR_MISMATCH],
      expect: [DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED],
    });
    expect(p.escalations.has(DICOM_WARNING_CODES.DICOM_VR_MISMATCH)).toBe(true);
    expect(p.expectations.has(DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED)).toBe(true);
  });

  it("merges the deprecated suppress list into expectations, and suppressions is the same set", () => {
    const p = defineDicomProfile({
      name: "x",
      expect: [DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED],
      suppress: [DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE],
    });
    expect([...p.expectations].sort()).toStrictEqual(
      [
        DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE,
        DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED,
      ].sort(),
    );
    expect(p.suppressions).toBe(p.expectations);
  });
});

describe("defineDicomProfile: private-dictionary validation + normalization", () => {
  it("throws on an empty private-creator key", () => {
    expect(() =>
      defineDicomProfile({
        name: "x",
        privateTags: { "": { "0019XX10": { vr: "DS", keyword: "k", name: "n" } } },
      }),
    ).toThrow(/empty private-creator key/);
  });

  it("throws on a malformed private-tag key", () => {
    expect(() =>
      defineDicomProfile({
        name: "x",
        privateTags: { ACME: { "00191010": { vr: "DS", keyword: "k", name: "n" } } },
      }),
    ).toThrow(/invalid private-tag key/);
  });

  it("throws on an invalid VR", () => {
    expect(() =>
      defineDicomProfile({
        name: "x",
        // @ts-expect-error - "ZZ" is not a VR.
        privateTags: { ACME: { "0019XX10": { vr: "ZZ", keyword: "k", name: "n" } } },
      }),
    ).toThrow(/invalid VR "ZZ"/);
  });

  it("throws when keyword/name are not strings", () => {
    expect(() =>
      defineDicomProfile({
        name: "x",
        // @ts-expect-error - keyword/name omitted; runtime guard must catch it.
        privateTags: { ACME: { "0019XX10": { vr: "DS" } } },
      }),
    ).toThrow(/must supply string "keyword" and "name"/);
  });

  it("normalizes a lowercase private-tag key to uppercase on store", () => {
    const p = defineDicomProfile({
      name: "x",
      privateTags: { ACME: { "0019xx10": { vr: "DS", keyword: "k", name: "n" } } },
    });
    const inner = p.privateDictionary.get("ACME");
    expect(inner?.has("0019XX10")).toBe(true);
  });
});

describe("defineDicomProfile: extends composition", () => {
  const base = defineDicomProfile({
    name: "base",
    description: "base desc",
    escalate: [DICOM_WARNING_CODES.DICOM_VR_MISMATCH],
    expect: [DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED],
    privateTags: { ACME: { "0019XX10": { vr: "DS", keyword: "base", name: "base" } } },
  });

  it("merges a single parent's lineage, codes, and dictionary", () => {
    const child = defineDicomProfile({ name: "child", extends: base });
    expect(child.lineage).toEqual(["base", "child"]);
    expect(child.escalations.has(DICOM_WARNING_CODES.DICOM_VR_MISMATCH)).toBe(true);
    expect(child.expectations.has(DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED)).toBe(true);
    expect(child.privateDictionary.get("ACME")?.get("0019XX10")?.keyword).toBe("base");
  });

  it("inherits the parent description when the child declares none", () => {
    const child = defineDicomProfile({ name: "child", extends: base });
    expect(child.description).toBe("base desc");
  });

  it("child description wins over the parent's", () => {
    const child = defineDicomProfile({ name: "child", description: "own", extends: base });
    expect(child.description).toBe("own");
  });

  it("child dictionary entry wins on a (creator, key) collision", () => {
    const child = defineDicomProfile({
      name: "child",
      extends: base,
      privateTags: { ACME: { "0019XX10": { vr: "LO", keyword: "child", name: "child" } } },
    });
    expect(child.privateDictionary.get("ACME")?.get("0019XX10")?.keyword).toBe("child");
    expect(child.privateDictionary.get("ACME")?.get("0019XX10")?.vr).toBe("LO");
  });

  it("de-duplicates lineage across multiple parents sharing an ancestor", () => {
    const left = defineDicomProfile({ name: "left", extends: base });
    const right = defineDicomProfile({ name: "right", extends: base });
    const grand = defineDicomProfile({ name: "grand", extends: [left, right] });
    expect(grand.lineage).toEqual(["base", "left", "right", "grand"]);
  });

  it("does not repeat a name a parent's lineage already carries", () => {
    // A refinement published under the name of the profile it extends.
    const refined = defineDicomProfile({ name: "base", extends: base });
    expect(refined.lineage).toEqual(["base"]);
  });

  it("takes the description of the first parent that declares one, skipping those that do not", () => {
    const silent = defineDicomProfile({ name: "silent" });
    const child = defineDicomProfile({ name: "child", extends: [silent, base] });
    expect(silent.description).toBeUndefined();
    expect(child.description).toBe("base desc");
  });

  it("detects a contradiction introduced by composition (parent escalates, child expects)", () => {
    expect(() =>
      defineDicomProfile({
        name: "child",
        extends: base,
        expect: [DICOM_WARNING_CODES.DICOM_VR_MISMATCH],
      }),
    ).toThrow(/both escalates and expects/);
  });
});

describe("defineDicomProfile: immutability + describe()", () => {
  it("freezes the returned profile and its inner collections", () => {
    const p = defineDicomProfile({
      name: "x",
      privateTags: { ACME: { "0019XX10": { vr: "DS", keyword: "k", name: "n" } } },
    });
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.escalations)).toBe(true);
    expect(Object.isFrozen(p.expectations)).toBe(true);
    expect(Object.isFrozen(p.privateDictionary)).toBe(true);
    expect(Object.isFrozen(p.privateDictionary.get("ACME"))).toBe(true);
  });

  it("describe() renders a deterministic one-line summary", () => {
    const p = defineDicomProfile({
      name: "demo",
      escalate: [DICOM_WARNING_CODES.DICOM_VR_MISMATCH],
      expect: [DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED],
      privateTags: {
        ACME: {
          "0019XX10": { vr: "DS", keyword: "a", name: "a" },
          "0019XX11": { vr: "DS", keyword: "b", name: "b" },
        },
      },
    });
    expect(p.describe?.()).toBe(
      'profile "demo"; lineage [demo]; escalations 1; expected 1; private 2 tag(s) across 1 creator(s)',
    );
  });
});

describe("canonicalPrivateKey + resolvePrivateTag", () => {
  it("collapses the file-assigned block byte to the XX placeholder", () => {
    expect(canonicalPrivateKey("00291010")).toBe("0029XX10");
    expect(canonicalPrivateKey("0029ff20")).toBe("0029XX20");
  });

  it("resolves a known (creator, block, element) triple regardless of block byte", () => {
    const p = defineDicomProfile({
      name: "x",
      privateTags: { "ACME HDR": { "0029XX10": { vr: "OB", keyword: "blob", name: "Blob" } } },
    });
    // Block 0x10 and block 0xFF both map to the same canonical key.
    expect(resolvePrivateTag(p, "00291010", "ACME HDR")?.vr).toBe("OB");
    expect(resolvePrivateTag(p, "0029ff10", "ACME HDR")?.vr).toBe("OB");
  });

  it("returns undefined for an unknown creator or unmapped element", () => {
    const p = defineDicomProfile({
      name: "x",
      privateTags: { "ACME HDR": { "0029XX10": { vr: "OB", keyword: "blob", name: "Blob" } } },
    });
    expect(resolvePrivateTag(p, "00291010", "OTHER")).toBeUndefined();
    expect(resolvePrivateTag(p, "00291099", "ACME HDR")).toBeUndefined();
  });
});
