// test/smoke/esm/index.mjs
//
// ESM smoke harness - runs against the built dist/ artifacts.
// Invoked by scripts/smoke.ts via spawnSync('node', [...]); no package install.
// See test/smoke/README.md for the harness shape and intent.

import {
  Dictionary,
  VERSION,
  parseDicom,
  serializeDicom,
  deidentify,
  defineDicomProfile,
  profiles,
  makeUidRemapper,
  DEFAULT_UID_ROOT,
  DEIDENTIFY_OPTIONS,
  DEIDENTIFY_ERROR_CODES,
  DicomDeidentifyError,
  DICOM_WARNING_CODES,
  DICOM_FATAL_CODES,
  SERIALIZE_ERROR_CODES,
  VALUE_ERROR_CODES,
} from "../../../dist/index.mjs";
import assert from "node:assert/strict";

assert.strictEqual(typeof VERSION, "string", "VERSION export missing or wrong type");
assert.ok(VERSION.length > 0, "VERSION is empty");

// Dictionary.lookup by tag
const pnByTag = Dictionary.lookup("00100010");
assert.ok(pnByTag, "Dictionary.lookup('00100010') returned undefined");
assert.strictEqual(pnByTag.keyword, "PatientName", "PN keyword mismatch");
assert.ok(Array.isArray(pnByTag.vr), "vr should be a readonly array");
assert.ok(pnByTag.vr.includes("PN"), "PN VR missing from vr array");

// Dictionary.lookup by keyword (lookup works both ways)
const pnByKeyword = Dictionary.lookup("PatientName");
assert.ok(pnByKeyword, "Dictionary.lookup('PatientName') returned undefined");
assert.strictEqual(pnByKeyword.tag, "00100010", "tag-from-keyword mismatch");

// Dictionary.byKeyword (narrower call)
const studyUid = Dictionary.byKeyword("StudyInstanceUID");
assert.ok(studyUid, "Dictionary.byKeyword('StudyInstanceUID') returned undefined");
assert.strictEqual(studyUid.tag, "0020000D", "StudyInstanceUID tag mismatch");

// Dictionary.uid
const ts = Dictionary.uid("1.2.840.10008.1.2.1");
assert.ok(ts, "Dictionary.uid for Explicit VR LE returned undefined");
assert.strictEqual(ts.name, "Explicit VR Little Endian", "TS name mismatch");
assert.strictEqual(ts.type, "TransferSyntax", "TS type mismatch");

// Undefined on a miss, never a throw
assert.strictEqual(Dictionary.lookup("ZZZ_NOT_REAL"), undefined);
assert.strictEqual(Dictionary.uid("not-a-uid"), undefined);

// The entry points are callable functions on the published surface.
for (const fn of [parseDicom, serializeDicom, deidentify, defineDicomProfile, makeUidRemapper]) {
  assert.strictEqual(typeof fn, "function", "expected a callable export");
}

// Profiles: five built-ins, each a frozen Profile with a private-dictionary Map.
assert.strictEqual(Object.keys(profiles).length, 5, "expected 5 built-in profiles");
for (const key of ["ge", "siemens", "philips", "strict", "lenient"]) {
  assert.ok(profiles[key], `profiles.${key} missing`);
  assert.strictEqual(typeof profiles[key].name, "string", `profiles.${key}.name not a string`);
  assert.strictEqual(
    typeof profiles[key].privateDictionary.get,
    "function",
    `profiles.${key}.privateDictionary is not a Map`,
  );
}
const customProfile = defineDicomProfile({ name: "smoke-test", extends: profiles.strict });
assert.strictEqual(customProfile.name, "smoke-test", "defineDicomProfile name mismatch");
assert.strictEqual(typeof customProfile.describe, "function", "Profile.describe missing");

// UID remapper: deterministic, content-derived, rooted at 2.25.
assert.strictEqual(DEFAULT_UID_ROOT, "2.25", "DEFAULT_UID_ROOT mismatch");
const remap = makeUidRemapper();
assert.strictEqual(remap.map("1.2.3"), remap.map("1.2.3"), "UID remap not deterministic");
assert.ok(remap.map("1.2.3").startsWith("2.25."), "UID remap not rooted at 2.25");

// De-identify options + error taxonomy.
assert.ok(DEIDENTIFY_OPTIONS.includes("RetainUIDs"), "RetainUIDs option missing");
assert.strictEqual(
  DEIDENTIFY_ERROR_CODES.DICOM_DEIDENT_INVALID_OPTIONS,
  "DICOM_DEIDENT_INVALID_OPTIONS",
  "error code mismatch",
);
const dErr = new DicomDeidentifyError("smoke", "DICOM_DEIDENT_INVALID_OPTIONS");
assert.ok(dErr instanceof Error, "DicomDeidentifyError not an Error");
assert.strictEqual(
  dErr.code,
  "DICOM_DEIDENT_INVALID_OPTIONS",
  "DicomDeidentifyError.code mismatch",
);

// Stable code registries present on the published surface.
assert.strictEqual(
  DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE,
  "DICOM_MISSING_PREAMBLE",
  "warning code mismatch",
);
assert.strictEqual(DICOM_FATAL_CODES.DICOM_NOT_PART_10, "DICOM_NOT_PART_10", "fatal code mismatch");
assert.strictEqual(
  SERIALIZE_ERROR_CODES.DICOM_SERIALIZE_MISSING_TRANSFER_SYNTAX,
  "DICOM_SERIALIZE_MISSING_TRANSFER_SYNTAX",
  "serialize error code mismatch",
);
assert.strictEqual(
  VALUE_ERROR_CODES.DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE,
  "DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE",
  "value error code mismatch",
);

console.log("[smoke:esm] OK - VERSION=" + VERSION + " PN=" + pnByTag.keyword + " TS=" + ts.name);
