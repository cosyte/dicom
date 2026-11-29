/**
 * Public-API stability snapshot for `DICOM_WARNING_CODES` and `DICOM_FATAL_CODES`, via the
 * shared `@cosyte/test-utils` `sortedCodeSet` helper.
 *
 * The set of codes the parser can emit (warnings) or throw (fatals) is part of
 * the package's PUBLIC contract: consumers narrow on `warning.code` / `err.code`,
 * so renaming or removing a code is a BREAKING change. Snapshotting the full
 * sorted code set turns any such change into a failing test with a readable diff
 * - a deliberate tripwire. Updating the snapshot (`vitest -u`) is the explicit
 * acknowledgement that the public surface changed and a changeset / version bump
 * is owed (the v0.0.x ladder treats a code rename as breaking).
 *
 * `sortedCodeSet` returns the registry's values in a localeless, deterministic
 * order, so the snapshot is identical across machines and only changes when a
 * code is genuinely added, removed, or renamed.
 *
 * @module
 */

import { describe, expect, it } from "vitest";
import { sortedCodeSet } from "@cosyte/test-utils";

import { DICOM_FATAL_CODES, DICOM_WARNING_CODES } from "../../src/index.js";

describe("dicom public API: DICOM_WARNING_CODES surface is stable", () => {
  it("the sorted set of Tier-2 warning codes matches the locked snapshot", () => {
    expect(sortedCodeSet(DICOM_WARNING_CODES)).toMatchInlineSnapshot(`
      [
        "DICOM_BOM_IN_TEXT_VR",
        "DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED",
        "DICOM_CHARSET_AMBIGUOUS_SEPARATOR",
        "DICOM_CHARSET_ASSUMED",
        "DICOM_CHARSET_BYTES_UNDECODABLE",
        "DICOM_CHARSET_ESCAPE_UNDECLARED",
        "DICOM_CHARSET_EXTENSION_NOT_RESET",
        "DICOM_DA_LEGACY_FORMAT",
        "DICOM_DEIDENT_DATES_NOT_TRANSFORMED",
        "DICOM_DEIDENT_DICOMDIR_FILE_SET_NOT_DISCHARGED",
        "DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED",
        "DICOM_DEIDENT_FILE_META_REPLACED",
        "DICOM_DEIDENT_GROUP_0004_REMOVED",
        "DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED",
        "DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED",
        "DICOM_DEIDENT_METHOD_NOT_ADDED",
        "DICOM_DEIDENT_METHOD_NOT_LO",
        "DICOM_DEIDENT_METHOD_PRIOR_RETAINED",
        "DICOM_DEIDENT_METHOD_VALUE_OVER_LENGTH",
        "DICOM_DEIDENT_PRIVATE_CARRIER_NOT_AUDITABLE",
        "DICOM_DEIDENT_PRIVATE_DECLARATION_NOT_RESOLVED",
        "DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE",
        "DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE",
        "DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED",
        "DICOM_DIRECTORY_OFFSET_DEFLATED",
        "DICOM_DIRECTORY_OFFSET_MALFORMED",
        "DICOM_DIRECTORY_OFFSET_UNRESOLVED",
        "DICOM_DIRECTORY_RECORD_REVISITED",
        "DICOM_DT_NONSTANDARD_OFFSET",
        "DICOM_DUPLICATE_FILE_META_ELEMENT",
        "DICOM_DUPLICATE_TAG_IN_DATA_SET",
        "DICOM_EMPTY_ITEM_IN_SEQUENCE",
        "DICOM_FILE_META_GROUP_LENGTH_MISMATCH",
        "DICOM_FILE_META_GROUP_LENGTH_MISSING",
        "DICOM_GROUP_LENGTH_IN_DATASET",
        "DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR",
        "DICOM_IS_NONINTEGER_VALUE",
        "DICOM_ITEM_CROSSES_SEQUENCE_END",
        "DICOM_MISSING_PREAMBLE",
        "DICOM_NONZERO_RESERVED_BYTES",
        "DICOM_NON_ASCII_IN_ASCII_VR",
        "DICOM_ODD_LENGTH_VALUE_PADDED",
        "DICOM_PARSE_STOPPED_BEFORE_TAG",
        "DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED",
        "DICOM_PIXEL_DATA_LENGTH_MISMATCH",
        "DICOM_PRIVATE_CREATOR_UNKNOWN",
        "DICOM_PRIVATE_TAG_NO_CREATOR",
        "DICOM_SQ_NOT_DESCENDED",
        "DICOM_TRAILING_NULL_IN_TEXT_VR",
        "DICOM_UI_TRAILING_SPACE",
        "DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR",
        "DICOM_UNSUPPORTED_CHARSET",
        "DICOM_UN_PARSED_AS_SQ",
        "DICOM_VR_MISMATCH",
      ]
    `);
  });

  it("DICOM_WARNING_CODES keys equal their values (registry self-consistency)", () => {
    for (const [k, v] of Object.entries(DICOM_WARNING_CODES)) expect(k).toBe(v);
  });
});

describe("dicom public API: DICOM_FATAL_CODES surface is stable", () => {
  it("the sorted set of Tier-3 fatal codes matches the locked snapshot", () => {
    expect(sortedCodeSet(DICOM_FATAL_CODES)).toMatchInlineSnapshot(`
      [
        "DICOM_EMPTY_INPUT",
        "DICOM_HEADER_LIMIT_REACHED",
        "DICOM_INVALID_FILE_META",
        "DICOM_INVALID_OPTION",
        "DICOM_INVALID_SOURCE",
        "DICOM_NOT_PART_10",
        "DICOM_UNSUPPORTED_TRANSFER_SYNTAX",
      ]
    `);
  });

  it("there are exactly 7 fatal codes", () => {
    expect(Object.keys(DICOM_FATAL_CODES)).toHaveLength(7);
  });

  it("DICOM_FATAL_CODES keys equal their values (registry self-consistency)", () => {
    for (const [k, v] of Object.entries(DICOM_FATAL_CODES)) expect(k).toBe(v);
  });
});
