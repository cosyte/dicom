/**
 * The diagnostic-surface PHI gate: does a byte a sender authored reach a place
 * a consumer will log?
 *
 * Bound by the shared runner `assertNoDiagnosticPhiLeak` from
 * `@cosyte/test-utils`, not by a hand-rolled sweep. What it proves is narrow and
 * stated in that package's README; what it proves *here* is decided entirely by
 * the slot table below, which is the real deliverable.
 *
 * ## Why the slot table is the deliverable
 *
 * This package already had property tests that could not have failed. Their
 * generator blocked the leaking path three independent ways, and the third is
 * the one to remember: `TEXT_CHARACTERS` in `src/arbitraries/model.ts`
 * excludes the backslash "so each value stays one value", and
 * the backslash is exactly the byte `(0008,0005)` Specific Character Set splits
 * on before the leaking branch. `TAG_VR` also never generates `(0008,0005)` at
 * all, and no generator emits a Private Creator element, so two more leaking
 * factories were unreachable. A suite green over unreachable space is not
 * evidence.
 *
 * So the table below enumerates **every consumer-controlled position**, not the
 * ones that look like PHI: element values across the VRs, private creator tags,
 * transfer syntax and SOP class UIDs, character-set values, and multi-valued
 * elements **containing the backslash delimiter**. Every slot names the
 * diagnostic code it must reach, and the runner fails a slot whose code never
 * appeared.
 *
 * ## The marker alphabet, dealt with rather than assumed
 *
 * `PHI_MARKER_UNIT` is `ZqPhI7xK`, which is not valid in `UI` (PS3.5 section 6.2
 * allows digits and `.`) or in `CS` (upper case, digits, space, `_`) - the two
 * VRs most worth probing here. That matters only if the parser rejects or
 * normalizes the marker *before* the leaking branch, and it does not: Postel's
 * Law is the documented read-path posture, so no VR character set is validated
 * on parse. `(0008,0005)` terms are tested for **membership** in a closed table,
 * not for shape, and `(0002,0010)` is tested for membership in the supported
 * syntaxes; a marker misses both and reaches the branch verbatim.
 * `expectCode` on every slot is what turns that from an assumption into a
 * measurement, and {@link markerReachesTheModelVerbatim} pins the one case where
 * the parser does fold case (`(0028,0301)`, upper-cased before comparison) -
 * runner matching is case-insensitive, so a folded echo is still caught.
 *
 * ## Codes deliberately not slotted
 *
 * **Three** codes are declared in `DICOM_WARNING_CODES` with no emit site anywhere in
 * `src/`, so no input can carry a marker through any of them:
 * `DICOM_PIXEL_DATA_LENGTH_MISMATCH` and `DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR`
 * (whose factories exist and are unreachable) and
 * `DICOM_CHARSET_AMBIGUOUS_SEPARATOR` (which has no factory at all). They are
 * named here rather than silently omitted, because "the table skipped it" and
 * "the code cannot fire" are different facts and only the second is safe.
 *
 * ## What this table does NOT cover, stated because a gate believed to cover
 * more than it does is the failure it exists to prevent
 *
 * **`DicomParseError.snippet` is deprecated and always empty**, so it holds no
 * re-encoding for this runner to miss. `test/integration/fatal-diagnostic-surface.test.ts`
 * pins it empty on every fatal and on the strict channel.
 *
 * **A blind spot covers a Tier-3 `err.message`, and it is answered
 * elsewhere.** A tag is four document bytes rendered as hex and a declared length
 * is four rendered as a decimal, so a planted marker cannot reach either shape
 * and the runner cannot go red on one. `test/integration/fatal-diagnostic-surface.test.ts`
 * asks that question with a purpose-built detector that enumerates the
 * re-encodings instead of hunting a verbatim marker. Do not read a green run here
 * as covering it.
 *
 * **And it covered `report.*.contextPath`, which this file has swept from the
 * start.** `deidIdentifiers` pushes every segment into the sweep, so the field
 * looked covered; but a segment is `TAG[index]` and the tag half is a
 * re-encoding, so no marker could ever have reached it verbatim. The describe
 * block at the bottom of this file asks the question the runner cannot, with a
 * name-bearing payload, a mutation control and a conformant negative control.
 *
 * @module
 */

import { Buffer } from "node:buffer";

import {
  PHI_MARKER_UNIT,
  assertNoDiagnosticPhiLeak,
  type DiagnosticSlot,
} from "@cosyte/test-utils";
import { describe, expect, it } from "vitest";

import { type Dataset } from "../../src/dataset/dataset.js";
import { deidentify } from "../../src/deident/index.js";
import { type DeidentifyReport } from "../../src/deident/types.js";
import { type Tag, type VR } from "../../src/dictionary/types.js";
import { parseDicom } from "../../src/parser/index.js";
import { DICOM_WARNING_CODES, WARNING_MESSAGES } from "../../src/parser/warnings.js";
import { defineDicomProfile } from "../../src/profiles/index.js";
import { serializeDicom } from "../../src/serialize/serialize.js";
import { buildDicom } from "../_helpers/build-dicom.js";
import { bufferOf } from "../../src/dataset/bytes.js";

const TS_IMPLICIT_LE = "1.2.840.10008.1.2";
const TS_EXPLICIT_LE = "1.2.840.10008.1.2.1";

/** Pad to even length with the ASCII space DICOM uses for text VRs. */
function even(bytes: Buffer): Buffer {
  return bytes.length % 2 === 0 ? bytes : Buffer.concat([bytes, Buffer.from([0x20])]);
}

/** Latin-1 bytes for a value, padded to the even length PS3.5 section 7.1 requires. */
function val(text: string): Buffer {
  return even(Buffer.from(text, "latin1"));
}

/** A spec-clean filler element so a fixture is never a bare File Meta group. */
const FILLER = { tag: "00080060" as Tag, vr: "CS" as VR, value: val("CT") };

// ---------------------------------------------------------------------------
// Fixtures that `buildDicom` cannot express.
// ---------------------------------------------------------------------------

/**
 * An Explicit-LE `OB` element whose long-form header carries non-zero reserved
 * bytes between the VR and the 4-byte length. `buildDicom` always writes zeroes,
 * so the two bytes are poked in afterwards.
 */
function nonzeroReservedFixture(marker: string): Buffer {
  const buf = buildDicom({
    transferSyntax: TS_EXPLICIT_LE,
    elements: [{ tag: "00181020", vr: "OB" as VR, value: val(marker) }],
  });
  const obIdx = buf.lastIndexOf(Buffer.from("OB", "ascii"));
  if (obIdx <= 0 || obIdx + 3 >= buf.length) {
    throw new Error("nonzeroReservedFixture: OB header not located");
  }
  buf[obIdx + 3] = 0xff;
  return buf;
}

/**
 * A CP-246 fixture: a private `UN` element of undefined length whose value is an
 * Implicit-VR-LE sequence, so the parser descends it and emits
 * `DICOM_UN_PARSED_AS_SQ`. The marker sits in `(0010,0010)` inside the item, which
 * is only reachable through that descent.
 */
function cp246Fixture(marker: string): Buffer {
  const value = val(marker);
  const pnHeader = Buffer.alloc(8);
  pnHeader.writeUInt16LE(0x0010, 0);
  pnHeader.writeUInt16LE(0x0010, 2);
  pnHeader.writeUInt32LE(value.length, 4);
  const itemBody = Buffer.concat([pnHeader, value]);
  const itemHeader = Buffer.alloc(8);
  itemHeader.writeUInt16LE(0xfffe, 0);
  itemHeader.writeUInt16LE(0xe000, 2);
  itemHeader.writeUInt32LE(itemBody.length, 4);
  const seqDelim = Buffer.alloc(8);
  seqDelim.writeUInt16LE(0xfffe, 0);
  seqDelim.writeUInt16LE(0xe0dd, 2);
  seqDelim.writeUInt32LE(0, 4);
  const unElement = Buffer.concat([
    Buffer.from([0x09, 0x00, 0x00, 0x10]),
    Buffer.from("UN", "ascii"),
    Buffer.from([0x00, 0x00]),
    Buffer.from([0xff, 0xff, 0xff, 0xff]),
    itemHeader,
    itemBody,
    seqDelim,
  ]);
  const fmTsValue = Buffer.from(`${TS_EXPLICIT_LE}\0`, "ascii");
  const fmTsLen = Buffer.alloc(2);
  fmTsLen.writeUInt16LE(fmTsValue.length, 0);
  const fmTs = Buffer.concat([
    Buffer.from([0x02, 0x00, 0x10, 0x00, 0x55, 0x49]),
    fmTsLen,
    fmTsValue,
  ]);
  const fmGroupLenValue = Buffer.alloc(4);
  fmGroupLenValue.writeUInt32LE(fmTs.length, 0);
  const fmGroupLen = Buffer.concat([
    Buffer.from([0x02, 0x00, 0x00, 0x00, 0x55, 0x4c, 0x04, 0x00]),
    fmGroupLenValue,
  ]);
  return Buffer.concat([
    Buffer.alloc(128, 0x00),
    Buffer.from("DICM", "ascii"),
    fmGroupLen,
    fmTs,
    unElement,
  ]);
}

/**
 * The given-name bytes of the three ISO 2022 slots, all synthetic. Each carries
 * JIS X 0208 `3B 33 45 44`, the ideographic family name of PS3.5 2026d Example
 * H.3-1, behind a different fault: an escape sequence the `(0008,0005)` does not
 * declare, an escape sequence neither PS3.3 table carries (`ESC $ ( Q`, JIS X
 * 0213), and no switch back to ISO-IR 6 before the value ends.
 */
const ISO_2022_UNDECLARED_TAIL = Buffer.from([
  0x1b, 0x24, 0x42, 0x3b, 0x33, 0x45, 0x44, 0x1b, 0x28, 0x42,
]);
const ISO_2022_UNDECODABLE_TAIL = Buffer.from([0x1b, 0x24, 0x28, 0x51, 0x3b, 0x33, 0x45, 0x44]);
const ISO_2022_NOT_RESET_TAIL = Buffer.from([0x1b, 0x24, 0x42, 0x3b, 0x33, 0x45, 0x44]);

/**
 * A `(0010,0010)` Patient's Name under a multi-valued `(0008,0005)`: the planted
 * marker is the family name, in ISO-IR 6, and `tail` is the given name.
 */
function iso2022NameFixture(charset: string, familyName: string, tail: Buffer): Buffer {
  return buildDicom({
    transferSyntax: TS_EXPLICIT_LE,
    elements: [
      { tag: "00080005", vr: "CS" as VR, value: val(charset) },
      {
        tag: "00100010",
        vr: "PN" as VR,
        value: even(Buffer.concat([Buffer.from(`${familyName}^`, "latin1"), tail])),
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// The model selectors. Both are required by the runner, and both are the place
// a wrong answer turns the whole suite green over nothing.
// ---------------------------------------------------------------------------

/**
 * Every diagnostic collection the model exposes, and there are **two**.
 *
 * `Dataset.warnings` is the structural-parse array. The second is easy to miss:
 * VR decode is lazy and post-parse, so a decode-time deviation cannot be folded
 * into the frozen `Dataset.warnings` and rides on `Element.value.warnings`
 * instead (`src/dataset/vr/types.ts`). The VR-decode-time codes, the ISO 2022
 * charset codes among them, live only there, and the registry's size is
 * deliberately not written here: it was wrong
 * in this sentence ("twenty-six" against twenty-nine) before this change made it
 * thirty, and the locked snapshot in `test/property/` measures it every run.
 * Reading `.value` here is what forces the lazy decode, so a selector
 * that only walked `ds.warnings` would report green for the entire value
 * decode surface.
 */
function allDiagnostics(parsed: { readonly dataset: Dataset }): readonly unknown[] {
  const out: unknown[] = [...parsed.dataset.warnings];
  const walk = (ds: Dataset): void => {
    for (const el of ds.elements()) {
      const decoded = el.value as { readonly warnings?: readonly unknown[] };
      out.push(...(decoded.warnings ?? []));
      for (const item of el.items ?? []) walk(item);
    }
  };
  walk(parsed.dataset);
  return out;
}

/**
 * Every **structural identifier** string the model carries: the fields a
 * downstream package would interpolate to describe a location. Enumerated from
 * the exported type definitions rather than from memory, because a list
 * assembled by intuition is how the sibling slice shipped an unbounded field
 * past two rounds of review. The full field-by-field accounting, including which
 * fields are deliberately absent because the model legitimately carries them as
 * data, is in `docs-content/spec-notes-tolerance.md`.
 *
 * Present: `Element.tag`, `Element.vr`, `Element.privateCreator`,
 * `Element.specificCharacterSet[]`, `FileMeta.transferSyntaxUID`,
 * `FileMetaRawElement.tag` / `.vr`, recursively through `Element.items`.
 *
 * Absent, as data rather than identifiers: `Element.rawBytes`, `Element.value`,
 * `FileMeta.mediaStorageSOPClassUID` / `.mediaStorageSOPInstanceUID` /
 * `.implementationClassUID` / `.implementationVersionName` /
 * `.sourceApplicationEntityTitle` / `.fileMetaInformationVersion`,
 * `FileMetaRawElement.value`.
 */
function modelIdentifiers(parsed: { readonly dataset: Dataset }): readonly string[] {
  const out: string[] = [];
  const fm = parsed.dataset.fileMeta;
  if (fm !== undefined) {
    out.push(fm.transferSyntaxUID);
    for (const extra of fm.extraElements ?? []) out.push(extra.tag, extra.vr);
  }
  const walk = (ds: Dataset): void => {
    for (const el of ds.elements()) {
      out.push(el.tag, el.vr);
      if (el.privateCreator !== undefined) out.push(el.privateCreator);
      out.push(...(el.specificCharacterSet ?? []));
      for (const item of el.items ?? []) walk(item);
    }
  };
  walk(parsed.dataset);
  return out;
}

const parse = (raw: Buffer): { readonly dataset: Dataset } => ({ dataset: parseDicom(raw) });
const parseStrict = (raw: Buffer): { readonly dataset: Dataset } => ({
  dataset: parseDicom(raw, { strict: true }),
});

// ---------------------------------------------------------------------------
// The slot table.
// ---------------------------------------------------------------------------

const PARSE_SLOTS: readonly DiagnosticSlot<Buffer>[] = [
  {
    name: "(0002,0010) TransferSyntaxUID [UI]",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        skipTransferSyntaxUID: true,
        fileMetaExtraElements: [{ tag: "00020010", vr: "UI", value: val(m) }],
        elements: [],
      }),
    expectCode: "DICOM_UNSUPPORTED_TRANSFER_SYNTAX",
  },
  {
    name: "(0008,0005) SpecificCharacterSet [CS], sole value",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080005", vr: "CS" as VR, value: val(m) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_UNSUPPORTED_CHARSET,
  },
  {
    name: "(0008,0005) SpecificCharacterSet [CS], SECOND value after the backslash delimiter",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080005", vr: "CS" as VR, value: val(`ISO_IR 100\\${m}`) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_UNSUPPORTED_CHARSET,
  },
  {
    name: "(0008,0005) SpecificCharacterSet [CS], FIRST value before the backslash delimiter",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080005", vr: "CS" as VR, value: val(`${m}\\ISO_IR 100`) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_UNSUPPORTED_CHARSET,
  },
  {
    name: "(0009,0010) Private Creator [LO], no active profile",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_IMPLICIT_LE,
        elements: [
          { tag: "00090010", vr: "LO" as VR, value: val(m) },
          { tag: "00091001", vr: "UN" as VR, value: val("X") },
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR,
  },
  {
    name: "(0009,1001) private data element value, no creator registered",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_IMPLICIT_LE,
        elements: [{ tag: "00091001", vr: "UN" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_PRIVATE_TAG_NO_CREATOR,
  },
  {
    name: "(0010,0010) PatientName value under an on-wire VR the dictionary disagrees with",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00100010", vr: "LO" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_VR_MISMATCH,
  },
  {
    name: "(0010,0020) PatientID [LO], odd declared length",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00100020", vr: "LO" as VR, value: Buffer.from(`${m}X`, "latin1") }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED,
  },
  {
    name: "(0008,0018) SOPInstanceUID [UI], SPACE-padded",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080018", vr: "UI" as VR, value: Buffer.from(`${m}  `, "latin1") }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_UI_TRAILING_SPACE,
  },
  {
    name: "(0008,0060) Modality [CS], non-ASCII byte in an ASCII-only VR",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080060", vr: "CS" as VR, value: Buffer.from(`${m}\xe9 `, "latin1") }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_NON_ASCII_IN_ASCII_VR,
  },
  {
    name: "(0020,0013) InstanceNumber [IS], not a base-10 integer",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00200013", vr: "IS" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_IS_NONINTEGER_VALUE,
  },
  {
    name: "(0008,0020) StudyDate [DA], non-canonical form",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080020", vr: "DA" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DA_LEGACY_FORMAT,
  },
  {
    name: "(0040,A120) DateTime [DT], malformed UTC offset",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "0040A120", vr: "DT" as VR, value: val(`20240101120000+${m}`) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DT_NONSTANDARD_OFFSET,
  },
  {
    name: "(0008,1030) StudyDescription [LO], behind a UTF-8 BOM",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "00081030",
            vr: "LO" as VR,
            value: even(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(m, "latin1")])),
          },
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_BOM_IN_TEXT_VR,
  },
  // : one slot per ISO 2022 code-extension code. The marker IS the patient's
  // family name, decoded into `Element.value` ahead of the bytes that raise the
  // code, so a factory that interpolated the value would carry it.
  {
    name: "(0010,0010) PatientName [PN], ISO 2022 escape for a set (0008,0005) does not declare",
    plant: (m) => iso2022NameFixture("\\ISO 2022 IR 149", m, ISO_2022_UNDECLARED_TAIL),
    expectCode: DICOM_WARNING_CODES.DICOM_CHARSET_ESCAPE_UNDECLARED,
  },
  {
    name: "(0010,0010) PatientName [PN], ISO 2022 escape sequence in neither PS3.3 table",
    plant: (m) => iso2022NameFixture("\\ISO 2022 IR 87", m, ISO_2022_UNDECODABLE_TAIL),
    expectCode: DICOM_WARNING_CODES.DICOM_CHARSET_BYTES_UNDECODABLE,
  },
  {
    name: "(0010,0010) PatientName [PN], ISO 2022 G0 not switched back at the end of the value",
    plant: (m) => iso2022NameFixture("\\ISO 2022 IR 87", m, ISO_2022_NOT_RESET_TAIL),
    expectCode: DICOM_WARNING_CODES.DICOM_CHARSET_EXTENSION_NOT_RESET,
  },
  {
    name: "(0010,0020) PatientID [LO], NUL-padded where SPACE is expected",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00100020", vr: "LO" as VR, value: Buffer.from(`${m}\0\0`, "latin1") }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_TRAILING_NULL_IN_TEXT_VR,
  },
  {
    name: "(0040,A730) ContentSequence item value, undefined length under Explicit VR",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "0040A730",
            undefinedLength: true,
            items: [{ elements: [{ tag: "00100010", vr: "PN" as VR, value: val(m) }] }],
          },
        ],
      }),
    // Conformant (PS3.5 2026c section 7.1.2), so the reader raises nothing here:
    // the slot stays so a diagnostic that did come back would be swept.
    expectCode: null,
  },
  {
    name: "(0040,A730) ContentSequence, value in the item beside an empty item",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "0040A730",
            undefinedLength: true,
            items: [
              { elements: [] },
              { elements: [{ tag: "00100010", vr: "PN" as VR, value: val(m) }] },
            ],
          },
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_EMPTY_ITEM_IN_SEQUENCE,
  },
  {
    // The marker IS the undescended value. Under Implicit VR LE `(0008,1115)`
    // resolves to `SQ` from PS3.6, so a defined-length value that is not an item
    // stream refuses the descent and warns - and the bytes it refused are the
    // planted ones, which is the only shape that proves the refusal path cannot
    // echo them.
    name: "(0008,1115) ReferencedSeriesSequence, defined length, value is not an item stream",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_IMPLICIT_LE,
        elements: [{ tag: "00081115", vr: "SQ" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_SQ_NOT_DESCENDED,
  },
  {
    // The marker IS the element the clamp keeps out of the item. An item inside
    // a defined-length `SQ` over-declares by exactly this element's on-wire size,
    // which is what used to make the item swallow it; the warning that now fires
    // reports the bytes that remained inside the sequence, withholds the Item's
    // own declared length, and must not reach for the marker either way.
    name: "(0010,0020) PatientID [LO] after an item over-declaring by exactly its size",
    plant: (m) => {
      const value = val(m);
      // Explicit VR short form: tag(4) + VR(2) + length(2) + value.
      const onWire = 8 + value.length;
      return buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "00081115",
            items: [
              {
                declaredLengthDelta: onWire,
                elements: [{ tag: "00080008", vr: "CS" as VR, value: Buffer.from("ORIGINAL") }],
              },
            ],
          },
          { tag: "00100020", vr: "LO" as VR, value },
        ],
      });
    },
    expectCode: DICOM_WARNING_CODES.DICOM_ITEM_CROSSES_SEQUENCE_END,
  },
  {
    // The marker IS the element that lands on top of another one. The item
    // UNDER-declares by exactly its trailing element's on-wire size, so that
    // element is read as an element of the enclosing Data Set - where the root
    // already holds `(0010,0020)`, and the newcomer replaces it. The tag the
    // collision is about is composed from bytes the file placed inside a value,
    // so `DICOM_DUPLICATE_TAG_IN_DATA_SET` names no tag at all; this is the slot
    // that proves a planted marker cannot reach the message either.
    name: "(0010,0020) PatientID [LO] ejected out of an under-declaring item onto the root's own tag",
    plant: (m) => {
      const value = val(m);
      const onWire = 8 + value.length;
      return buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          { tag: "00100020", vr: "LO" as VR, value: val("MRN-11111") },
          {
            tag: "0040A730",
            declaredLengthDelta: -onWire,
            items: [
              {
                declaredLengthDelta: -onWire,
                elements: [
                  { tag: "00080008", vr: "CS" as VR, value: Buffer.from("ORIGINAL") },
                  { tag: "00100020", vr: "LO" as VR, value },
                ],
              },
            ],
          },
        ],
      });
    },
    expectCode: DICOM_WARNING_CODES.DICOM_DUPLICATE_TAG_IN_DATA_SET,
  },
  {
    name: "(0010,0020) PatientID [LO] beside a retired (0008,0000) group length",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          { tag: "00080000", vr: "UL" as VR, value: Buffer.from([4, 0, 0, 0]) },
          { tag: "00100020", vr: "LO" as VR, value: val(m) },
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_GROUP_LENGTH_IN_DATASET,
  },
  {
    name: "(0018,1020) SoftwareVersions [OB] with non-zero reserved header bytes",
    plant: nonzeroReservedFixture,
    expectCode: DICOM_WARNING_CODES.DICOM_NONZERO_RESERVED_BYTES,
  },
  {
    name: "(0010,0020) PatientID [LO] in a file with no preamble",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        skipPreamble: true,
        elements: [{ tag: "00100020", vr: "LO" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE,
  },
  {
    name: "(0002,0013) ImplementationVersionName [SH], File Meta group length omitted",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        fileMetaGroupLength: "omit",
        implementationVersionName: m,
        elements: [FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_FILE_META_GROUP_LENGTH_MISSING,
  },
  {
    name: "(0002,0013) ImplementationVersionName [SH], File Meta group length wrong",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        fileMetaGroupLength: "wrong",
        implementationVersionName: m,
        elements: [FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_FILE_META_GROUP_LENGTH_MISMATCH,
  },
  {
    name: "(0009,1000) UN undefined length, value inside the CP-246 inner item",
    plant: cp246Fixture,
    expectCode: DICOM_WARNING_CODES.DICOM_UN_PARSED_AS_SQ,
  },
  // The other three transfer syntaxes, and encapsulated pixel data. Explicit VR
  // Big Endian byte-swaps, Deflated inflates through zlib and re-emits every
  // inner warning through a second chokepoint, and encapsulated fragments take
  // a different descent entirely: each is a distinct path to the same
  // diagnostics, and none of them was reachable from the table's first draft.
  {
    name: "(0010,0020) PatientID [LO] under Explicit VR Big Endian, odd length",
    plant: (m) =>
      buildDicom({
        transferSyntax: "1.2.840.10008.1.2.2",
        elements: [{ tag: "00100020", vr: "LO" as VR, value: Buffer.from(`${m}X`, "latin1") }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED,
  },
  {
    name: "(0010,0020) PatientID [LO] under Deflated Explicit VR LE, odd length",
    plant: (m) =>
      buildDicom({
        transferSyntax: "1.2.840.10008.1.2.1.99",
        elements: [{ tag: "00100020", vr: "LO" as VR, value: Buffer.from(`${m}X`, "latin1") }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED,
  },
  {
    // `expectCode` is `null` here on purpose, and the reason is worth more than
    // the slot. A fragment carrying the marker raises no warning at all, and
    // this fixture raises none: its empty Basic Offset Table is the conformant
    // encoding PS3.5 2026c section A.4 makes decoders accept, so it no longer
    // raises `DICOM_EMPTY_ITEM_IN_SEQUENCE`. Naming a code would satisfy
    // the runner while proving nothing about the marker's own path, which is
    // the substitution `expectCode` exists to prevent. Reach is proven instead
    // by `markerReachesTheModelVerbatim`, which asserts the fragment bytes
    // arrive on the element; the slot below is the one code this path emits.
    name: "(7FE0,0010) encapsulated pixel data fragment",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "7FE00010",
            undefinedLength: true,
            encapsulatedPixelData: true,
            encapsulatedFragments: [Buffer.alloc(0), val(m)],
            items: [],
          },
        ],
      }),
    expectCode: null,
  },
  {
    // : the same fragment under a section A.4 syntax, with the stream ending
    // on the marker's fragment and no Sequence Delimitation Item after it, so
    // the code this path emits is raised with the marker as the last bytes read.
    name: "(7FE0,0010) encapsulated pixel data fragment, no Sequence Delimitation Item",
    plant: (m) =>
      buildDicom({
        transferSyntax: "1.2.840.10008.1.2.4.50",
        elements: [
          {
            tag: "7FE00010",
            undefinedLength: true,
            encapsulatedPixelData: true,
            encapsulatedFragments: [Buffer.alloc(0), val(m)],
            omitSequenceDelim: true,
            items: [],
          },
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED,
  },
  {
    // Cut mid-value of the element carrying the marker, so the failure and the
    // planted bytes are in the same place. The fatal comes from the dataset
    // reader running past the buffer end; the File Meta group is intact. An
    // earlier draft of this slot was named for a truncated File Meta group and
    // did not have one.
    name: "(0010,0020) PatientID [LO] in a file cut mid-value, reaching a Tier-3 fatal",
    plant: (m) => {
      const whole = buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [FILLER, { tag: "00100020", vr: "LO", value: val(m) }],
      });
      // Six bytes, not a fraction of the value: the long probe's value is 32 KiB
      // and the short probe's is eight, so a proportional cut would delete the
      // element outright in one case and the whole file in the other.
      return whole.subarray(0, whole.length - 6);
    },
    expectCode: "DICOM_INVALID_FILE_META",
  },
  // ---------------------------------------------------------------------
  // File Meta typed fields. All four reach no diagnostic at all: File Meta is
  // projected by `parseFileMeta` with no VR decode and no validation, so there
  // is no code for `expectCode` to name and `null` is the honest answer rather
  // than a shortcut. Their reach is proven a stronger way instead, by
  // `markerReachesTheModelVerbatim` below, which asserts for each of the four
  // that the planted marker is literally the value of the model field: a probe
  // that lands ON the surface under test cannot have been ignored. They stay in
  // the table because the runner still sweeps every diagnostic and every model
  // identifier for them, which is what proves a File Meta value never reaches
  // either.
  // ---------------------------------------------------------------------
  {
    name: "(0002,0002) MediaStorageSOPClassUID [UI]",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        mediaStorageSOPClassUID: m,
        elements: [FILLER],
      }),
    expectCode: null,
  },
  {
    name: "(0002,0003) MediaStorageSOPInstanceUID [UI]",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        mediaStorageSOPInstanceUID: m,
        elements: [FILLER],
      }),
    expectCode: null,
  },
  {
    name: "(0002,0012) ImplementationClassUID [UI]",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        implementationClassUID: m,
        elements: [FILLER],
      }),
    expectCode: null,
  },
  {
    name: "(0002,0016) SourceApplicationEntityTitle [AE]",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        fileMetaExtraElements: [{ tag: "00020016", vr: "AE", value: val(m) }],
        elements: [FILLER],
      }),
    expectCode: null,
  },
];

/** A profile that recognizes one creator, so an unrecognized one degrades and warns. */
const PROBE_PROFILE = defineDicomProfile({
  name: "probe",
  privateTags: {
    "PROBE KNOWN 01": { "0009XX01": { vr: "LO", keyword: "ProbeThing", name: "Probe Thing" } },
  },
});

const PROFILE_SLOTS: readonly DiagnosticSlot<Buffer>[] = [
  {
    name: "(0009,0010) Private Creator [LO], active profile does not recognize it",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_IMPLICIT_LE,
        elements: [
          { tag: "00090010", vr: "LO" as VR, value: val(m) },
          { tag: "00091001", vr: "UN" as VR, value: val("X") },
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_PRIVATE_CREATOR_UNKNOWN,
  },
];

// ---------------------------------------------------------------------------
// The de-identify surface. `deidentify` is the product's "safe to share"
// promise, so its output dataset AND its report are swept as one model.
// ---------------------------------------------------------------------------

interface DeidSurface {
  readonly dataset: Dataset;
  readonly report: DeidentifyReport;
}

function deidentifySurface(raw: Buffer): DeidSurface {
  const { dataset, report } = deidentify(parseDicom(raw));
  return { dataset, report };
}

function deidDiagnostics(parsed: DeidSurface): readonly unknown[] {
  return [...allDiagnostics(parsed), ...parsed.report.warnings];
}

/**
 * Structural identifiers on the de-identified model, plus every identifier the
 * report composes: the per-attribute tag, keyword, sequence context path and
 * repeating-group mask, the removed private tags, and the active option names.
 *
 * `report.uidMap` is deliberately absent **from this sweep**, because its keys
 * are the source UIDs read out of the file, kept so a caller can make UID
 * replacement consistent across a study. That is data the report must carry to
 * do its job, not an identifier the parser composed, and the docs now say so
 * instead of calling the whole report value-free.
 *
 * **🩺 It is not the only part of the report that is not value-free, and this
 * docstring used to say it was.** {@link DeidentifyReport} carries the list, and
 * one of the entries on it - `contextPath` - is swept here and **cannot go red
 * here**, because a tag is a re-encoding and this runner hunts verbatim markers.
 * That is measured in "report contextPath is not structural" at the bottom of
 * this file. Sweeping a field is not the same as covering it.
 */
function deidIdentifiers(parsed: DeidSurface): readonly string[] {
  const out: string[] = [...modelIdentifiers(parsed)];
  for (const attr of parsed.report.attributes) {
    out.push(attr.tag, attr.keyword, attr.action, attr.applied);
    out.push(...(attr.contextPath ?? []));
    if (attr.repeatingGroup !== undefined) out.push(attr.repeatingGroup);
  }
  out.push(...parsed.report.removedPrivateTags, ...parsed.report.retained);
  // `embeddedAttributes` is composed the same way and is swept the same way. Its
  // `hidden` tags come from four bytes that were sitting *inside a value*, which
  // is exactly the position this table exists to distrust: if a swallowed
  // element's tag bytes were ever echoed as anything but a composed 8-hex-char
  // tag, this is where it would show.
  for (const found of parsed.report.embeddedAttributes) {
    out.push(found.tag, found.vr, ...found.hidden, ...(found.contextPath ?? []));
  }
  // The unregistered-element record carries a byte offset and, when nested, a
  // context path; the path is the only string on it, so it is what is swept.
  for (const removed of parsed.report.unregisteredElementRemovals) {
    out.push(...(removed.contextPath ?? []));
  }
  return out;
}

/**
 * A root-level element whose Value Length over-declares by exactly the on-wire
 * size of the `(0010,0020)` Patient ID that follows it, so the Patient ID is
 * swallowed into the `(0008,0008)` value and `deidentify` empties the carrier
 * rather than keeping it. **No sequence is involved**, which is the whole point
 * of the shape: the marker is inside another attribute's value, at the root.
 */
function swallowedAttributeFixture(marker: string): Buffer {
  const value = val(marker);
  return buildDicom({
    transferSyntax: TS_EXPLICIT_LE,
    elements: [
      {
        tag: "00080008",
        vr: "CS",
        value: val("ORIGINAL"),
        // 8-byte Explicit VR LE short-form header + the value that follows.
        declaredLengthDelta: 8 + value.length,
      },
      { tag: "00100020", vr: "LO", value },
    ],
  });
}

/** Pixel Data present with a Burned In Annotation value that is not `"NO"`. */
function burnedInFixture(marker: string): Buffer {
  return buildDicom({
    transferSyntax: TS_EXPLICIT_LE,
    elements: [
      { tag: "00280301", vr: "CS" as VR, value: val(marker) },
      { tag: "7FE00010", vr: "OW" as VR, value: val("\0\0") },
    ],
  });
}

const DEID_SLOTS: readonly DiagnosticSlot<Buffer>[] = [
  {
    name: "deidentify: (0008,0005) SpecificCharacterSet [CS] carried onto the shared dataset",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080005", vr: "CS" as VR, value: val(m) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_UNSUPPORTED_CHARSET,
  },
  {
    name: "deidentify: (0028,0301) BurnedInAnnotation [CS]",
    plant: burnedInFixture,
    expectCode: DICOM_WARNING_CODES.DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED,
  },
  {
    name: "deidentify: (0010,0020) PatientID [LO] swallowed into a kept (0008,0008) [CS] value",
    plant: swallowedAttributeFixture,
    expectCode: DICOM_WARNING_CODES.DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED,
  },
  {
    // The marker is in the one attribute this package KEEPS the sender's bytes
    // in - (0012,0063) is not in Table E.1-1 - so the value really does reach
    // de-identified output. That is disclosed by
    // `DICOM_DEIDENT_METHOD_PRIOR_RETAINED`, and this slot is what stops the
    // disclosure from quoting what it discloses.
    name: "deidentify: (0012,0063) DeidentificationMethod [LO] kept from the source file",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00120063", vr: "LO" as VR, value: val(m) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_PRIOR_RETAINED,
  },
  {
    // The other half of the same attribute: under a VR that is not `LO` the
    // prior value is REPLACED rather than kept, so the marker is gone from the
    // output and the only thing left that could quote it is the disclosure of
    // its own removal. A diagnostic about a dropped value is itself a PHI
    // surface - that is `dicom#55`'s finding, and this slot is where the new code
    // pays it.
    name: "deidentify: (0012,0063) DeidentificationMethod under a non-LO VR, replaced",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00120063", vr: "SH" as VR, value: val(m) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_NOT_LO,
  },
  {
    // The (0012,0064) sibling of the (0012,0063) slot
    // above: a prior Item's Code Meaning is a sender byte no Table E.1-1 rule
    // inspects, so it is KEPT into de-identified output, and this slot stops the
    // disclosure of that retention from quoting what it discloses.
    name: "deidentify: (0012,0064) DeidentificationMethodCodeSequence prior Item Code Meaning [LO], kept",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "00120064",
            items: [
              {
                elements: [
                  { tag: "00080100", vr: "SH" as VR, value: val("99001") },
                  { tag: "00080102", vr: "SH" as VR, value: val("99SYN") },
                  { tag: "00080104", vr: "LO" as VR, value: val(m) },
                ],
              },
            ],
          },
          FILLER,
        ],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED,
  },
  {
    // A (0012,0064) under a VR other than SQ is not Items
    // this run can add to, so it is REPLACED; the marker leaves the output and
    // the only thing left that could quote it is the disclosure of its removal.
    name: "deidentify: (0012,0064) DeidentificationMethodCodeSequence under a non-SQ VR, replaced",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00120064", vr: "LO" as VR, value: val(m) }, FILLER],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED,
  },
  {
    // The unregistered element removal T5. `(4854,4F53)` has no PS3.6 2026d row and no Table E.1-1
    // row, so it is REMOVED; the marker leaves the output and the only thing
    // left that could quote it is the disclosure of its removal.
    name: "deidentify: (4854,4F53) unregistered standard element [LO], removed",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [FILLER, { tag: "48544F53", vr: "LO" as VR, value: val(m) }],
      }),
    expectCode: DICOM_WARNING_CODES.DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED,
  },
  // The three slots below name no code, and unlike the File Meta four they
  // cannot: the attributes they plant into are deleted by Annex E, so there is
  // nothing left to warn about. That also means they cannot go red here, and
  // saying so is the point. What actually proves those removals is the
  // "de-identified bytes" block at the end of this file, which serializes the
  // result and searches the bytes; these slots add only the report sweep.
  {
    name: "deidentify: (0010,0010) PatientName [PN], an attribute Annex E removes",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00100010", vr: "PN" as VR, value: val(m) }],
      }),
    expectCode: null,
  },
  {
    name: "deidentify: (0002,0003) MediaStorageSOPInstanceUID [UI], remapped into report.uidMap",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        mediaStorageSOPInstanceUID: m,
        elements: [FILLER],
      }),
    expectCode: null,
  },
  {
    name: "deidentify: (6000,4000) OverlayComments, removed by the repeating-group mask",
    plant: (m) =>
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "60004000", vr: "LT" as VR, value: val(m) }],
      }),
    expectCode: null,
  },
];

// ---------------------------------------------------------------------------

// One `it` per slot, deliberately. The runner stops at the first violation, so
// a single call over the whole table reports one leaking slot and hides the
// rest. Run per slot, the base commit named every leak in one pass, which is
// what a table is for.

describe("PHI: the diagnostic surface", () => {
  it.each(PARSE_SLOTS.map((slot) => [slot.name, slot] as const))("%s", (_name, slot) => {
    assertNoDiagnosticPhiLeak({
      slots: [slot],
      parse,
      parseStrict,
      getDiagnostics: allDiagnostics,
      getModelIdentifiers: modelIdentifiers,
    });
  });

  it.each(PROFILE_SLOTS.map((slot) => [slot.name, slot] as const))("%s", (_name, slot) => {
    assertNoDiagnosticPhiLeak({
      slots: [slot],
      parse: (raw: Buffer) => ({ dataset: parseDicom(raw, { profile: PROBE_PROFILE }) }),
      parseStrict: (raw: Buffer) => ({
        dataset: parseDicom(raw, { strict: true, profile: PROBE_PROFILE }),
      }),
      getDiagnostics: allDiagnostics,
      getModelIdentifiers: modelIdentifiers,
    });
  });

  it.each(DEID_SLOTS.map((slot) => [slot.name, slot] as const))("%s", (_name, slot) => {
    assertNoDiagnosticPhiLeak({
      slots: [slot],
      parse: deidentifySurface,
      parseStrict: null,
      getDiagnostics: deidDiagnostics,
      getModelIdentifiers: deidIdentifiers,
    });
  });
});

describe("PHI: the probes reach what they claim to", () => {
  /**
   * The positive control for the four `expectCode: null` File Meta slots, and
   * for the marker-alphabet question. A marker that the parser rejected or
   * normalized before it mattered would prove nothing, so each is asserted to
   * arrive on the model **verbatim**, invalid `UI` / `CS` characters and all.
   */
  it("markerReachesTheModelVerbatim", () => {
    const m = PHI_MARKER_UNIT;

    const fm = parseDicom(
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        mediaStorageSOPClassUID: m,
        mediaStorageSOPInstanceUID: m,
        implementationClassUID: m,
        fileMetaExtraElements: [{ tag: "00020016", vr: "AE", value: val(m) }],
        elements: [FILLER],
      }),
    ).fileMeta;
    expect(fm?.mediaStorageSOPClassUID).toBe(m);
    expect(fm?.mediaStorageSOPInstanceUID).toBe(m);
    expect(fm?.implementationClassUID).toBe(m);
    expect(fm?.sourceApplicationEntityTitle).toBe(m);

    // CS: lower case is not in the `CS` repertoire, and nothing folds or rejects
    // it on the way in. The element's own bytes still hold the marker verbatim,
    // which is what proves the probe reached the branch; what the branch then
    // puts on the model is the bound.
    const cs = parseDicom(
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [{ tag: "00080005", vr: "CS" as VR, value: val(`ISO_IR 100\\${m}`) }, FILLER],
      }),
    );
    // Encapsulated pixel data: the fragment bytes arrive on the element, which
    // is the reach the `expectCode: null` fragment slot relies on.
    const encapsulated = parseDicom(
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          {
            tag: "7FE00010",
            undefinedLength: true,
            encapsulatedPixelData: true,
            encapsulatedFragments: [Buffer.alloc(0), val(m)],
            items: [],
          },
        ],
      }),
    );
    expect(bufferOf(encapsulated.get("7FE00010")?.rawBytes)?.toString("latin1")).toContain(m);

    expect(bufferOf(cs.get("00080005")?.rawBytes)?.toString("latin1")).toContain(m);
    expect(cs.get("00080060")?.specificCharacterSet).toStrictEqual(["ISO_IR 100", "<withheld>"]);
    expect(cs.warnings.map((w) => w.code)).toContain(DICOM_WARNING_CODES.DICOM_UNSUPPORTED_CHARSET);

    // The private-creator bound, both directions: withheld with no profile,
    // verbatim when the active profile's overlay names the creator.
    const privateFile = (creator: string): Buffer =>
      buildDicom({
        transferSyntax: TS_IMPLICIT_LE,
        elements: [
          { tag: "00090010", vr: "LO" as VR, value: val(creator) },
          { tag: "00091001", vr: "UN" as VR, value: val("X") },
        ],
      });
    expect(parseDicom(privateFile(m)).get("00091001")?.privateCreator).toBe("<withheld>");
    expect(
      parseDicom(privateFile("PROBE KNOWN 01"), { profile: PROBE_PROFILE }).get("00091001")
        ?.privateCreator,
    ).toBe("PROBE KNOWN 01");
    expect(
      parseDicom(privateFile(m), { profile: PROBE_PROFILE }).get("00091001")?.privateCreator,
    ).toBe("<withheld>");
  });

  it("every warning message is exactly its registry entry with structural tokens filled in", () => {
    // The `transform` property, copied deliberately: it is the one design in the
    // audited set that could not be defeated by a cleverer plant, because it
    // compares the message to the registry rather than searching it for a
    // marker. Any interpolation of anything else, from any slot, breaks the
    // shape match regardless of what was planted.
    const templates = Object.values(WARNING_MESSAGES).map((template) => {
      const escaped = template.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      const pattern = escaped
        .replace(/\\\{tag\\\}/gu, "(?:[0-9A-F]{8}|<withheld>)")
        .replace(/\\\{vr2?\\\}/gu, "(?:[A-Z]{2}|<withheld>)")
        .replace(/\\\{n2?\\\}/gu, "\\d+");
      return new RegExp(`^${pattern}$`, "u");
    });

    for (const slot of [...PARSE_SLOTS, ...PROFILE_SLOTS]) {
      let parsed: { readonly dataset: Dataset };
      try {
        parsed = { dataset: parseDicom(slot.plant(PHI_MARKER_UNIT), { profile: PROBE_PROFILE }) };
      } catch {
        continue; // a fatal has no warnings to compare
      }
      for (const diagnostic of allDiagnostics(parsed)) {
        const { message } = diagnostic as { readonly message: string };
        expect(
          templates.some((t) => t.test(message)),
          `no registry template matches ${JSON.stringify(message)}`,
        ).toBe(true);
      }
    }
  });

  const ISO_2022_CODES: readonly string[] = [
    DICOM_WARNING_CODES.DICOM_CHARSET_ESCAPE_UNDECLARED,
    DICOM_WARNING_CODES.DICOM_CHARSET_BYTES_UNDECODABLE,
    DICOM_WARNING_CODES.DICOM_CHARSET_EXTENSION_NOT_RESET,
  ];
  const ISO_2022_SLOTS = PARSE_SLOTS.filter(
    (slot) => slot.expectCode !== null && ISO_2022_CODES.includes(slot.expectCode),
  );

  it("the table has one slot per ISO 2022 code", () => {
    expect(ISO_2022_SLOTS.map((slot) => slot.expectCode)).toStrictEqual(ISO_2022_CODES);
  });

  it.each(ISO_2022_SLOTS.map((slot) => [slot.name, slot] as const))(
    "mutation control: %s goes red when its warning interpolates the value",
    (_name, slot) => {
      // The mutation a careless factory would make: append the decoded value to
      // the message of the code this slot raises. A slot that stayed green under
      // it would prove nothing about the real factory.
      expect(() => {
        assertNoDiagnosticPhiLeak({
          slots: [slot],
          parse,
          parseStrict: null,
          getDiagnostics: (parsed) =>
            allDiagnostics(parsed).map((diagnostic) => {
              const w = diagnostic as { readonly code: string; readonly message: string };
              if (w.code !== slot.expectCode) return diagnostic;
              const value = parsed.dataset.get("00100010")?.value;
              return { ...w, message: `${w.message} ${JSON.stringify(value)}` };
            }),
          getModelIdentifiers: modelIdentifiers,
        });
      }).toThrow(/leaked into/u);
    },
  );

  it("each ISO 2022 code rides on the value once, however often it fires, as its bare registry message", () => {
    // Five repetitions of a segment that raises all three codes: an escape
    // sequence neither table carries, then an undeclared ESC $ B whose name
    // component ends at a lone ^ without switching back.
    const segment = Buffer.from([
      0x1b, 0x24, 0x28, 0x51, 0x30, 0x21, 0x1b, 0x24, 0x42, 0x3b, 0x33, 0x45, 0x44, 0x5e,
    ]);
    const ds = parseDicom(
      buildDicom({
        transferSyntax: TS_EXPLICIT_LE,
        elements: [
          { tag: "00080005", vr: "CS" as VR, value: val("\\ISO 2022 IR 149") },
          {
            tag: "00100010",
            vr: "PN" as VR,
            value: even(
              Buffer.concat([
                Buffer.from(`${PHI_MARKER_UNIT}^`, "latin1"),
                ...Array.from({ length: 5 }, () => segment),
              ]),
            ),
          },
        ],
      }),
    );
    const value = ds.get("00100010")?.value;
    const warnings = value !== undefined && "warnings" in value ? (value.warnings ?? []) : [];
    expect(warnings.map((w) => w.code).sort()).toStrictEqual([...ISO_2022_CODES].sort());
    for (const w of warnings) {
      expect(w.message).toBe(
        WARNING_MESSAGES[w.code].replace("{tag}", "00100010").replace("{vr}", "PN"),
      );
    }
    // Decode is lazy: none of the three reaches the frozen parse-time array, and
    // `{ strict: true }` has nothing of theirs to escalate.
    expect(ds.warnings.some((w) => ISO_2022_CODES.includes(w.code))).toBe(false);
    expect(
      () =>
        parseDicom(
          buildDicom({
            transferSyntax: TS_EXPLICIT_LE,
            elements: [
              { tag: "00080005", vr: "CS" as VR, value: val("\\ISO 2022 IR 149") },
              { tag: "00100010", vr: "PN" as VR, value: even(segment) },
            ],
          }),
          { strict: true },
        ).get("00100010")?.value,
    ).not.toThrow();
  });

  it("the sweep can actually fail: a deliberately leaking parser is caught", () => {
    // Constructed control, not a borrowed one. A control that happens not to
    // contain what is hunted returns clean and proves nothing.
    expect(() => {
      assertNoDiagnosticPhiLeak({
        slots: PARSE_SLOTS.slice(1, 2),
        parse,
        parseStrict: null,
        getDiagnostics: (parsed) => [
          ...allDiagnostics(parsed),
          {
            code: "CONTROL",
            message: bufferOf(parsed.dataset.get("00080005")?.rawBytes)?.toString("latin1"),
          },
        ],
        getModelIdentifiers: modelIdentifiers,
      });
    }).toThrow(/leaked into/u);
  });
});

describe("PHI: the de-identified bytes", () => {
  const m = PHI_MARKER_UNIT;

  it("a removed attribute's value is gone from the serialized output", () => {
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: val(m) },
        { tag: "00101001", vr: "PN" as VR, value: val(m) },
        FILLER,
      ],
    });
    const { dataset } = deidentify(parseDicom(raw));
    expect(bufferOf(serializeDicom(dataset)).includes(Buffer.from(m, "latin1"))).toBe(false);
  });

  it("a private element's value and its creator are gone from the serialized output", () => {
    const raw = buildDicom({
      transferSyntax: TS_IMPLICIT_LE,
      elements: [
        { tag: "00090010", vr: "LO" as VR, value: val(m) },
        { tag: "00091001", vr: "UN" as VR, value: val(m) },
        FILLER,
      ],
    });
    const { dataset } = deidentify(parseDicom(raw));
    expect(bufferOf(serializeDicom(dataset)).includes(Buffer.from(m, "latin1"))).toBe(false);
  });

  it("an overlay comment matched only by the repeating-group mask is gone too", () => {
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [{ tag: "60004000", vr: "LT" as VR, value: val(m) }, FILLER],
    });
    const { dataset } = deidentify(parseDicom(raw));
    expect(bufferOf(serializeDicom(dataset)).includes(Buffer.from(m, "latin1"))).toBe(false);
  });

  it("a value nested in a kept sequence is gone from the serialized output", () => {
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        {
          tag: "00081115",
          items: [{ elements: [{ tag: "00100010", vr: "PN" as VR, value: val(m) }] }],
        },
        FILLER,
      ],
    });
    const { dataset } = deidentify(parseDicom(raw));
    expect(bufferOf(serializeDicom(dataset)).includes(Buffer.from(m, "latin1"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// `contextPath`: the identifier this file's own runner cannot go red on.
// ---------------------------------------------------------------------------

/**
 * Synthetic and deliberately fake. `dicom#55` paid a blocker for a pinning test that
 * was **vacuous by fixture** - its payload carried no name, so nothing it
 * asserted could have caught the leak it was written for.
 *
 * 18 bytes, so it needs no pad, and its last four bytes before the fabricated
 * header start on an **even** ASCII code, which is what keeps the resulting
 * group number even. An odd group would be read as a private tag and leave down
 * the already-disclosed `removedPrivateTags` route instead of this one.
 */
const CONTEXT_NAME = "MRS BRAIN SMITHSON";

/** Same shape, different surname: the mutation control for the pin below. */
const CONTEXT_NAME_CONTROL = "MRS BRAIN DAVIDSON";

function u16(value: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(value);
  return b;
}
function u32(value: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value);
  return b;
}

/**
 * An `LO` carrier holding `name` followed by a well-formed `SQ` header and one
 * item, whose declared Value Length stops **four bytes short of that header**.
 *
 * So the reader finishes the carrier inside the name, resynchronizes onto the
 * last four bytes of the surname as a tag, reads `SQ` as their VR, and descends
 * a sequence the sender never wrote. Nothing about the fabricated header is
 * distinguishable from one a sender did write - that is the same permanent fact
 * `unauditableSequences[].tag` is disclosed under - so this is a measurement of
 * what gets published, not a proposal to detect it.
 */
function fabricatedSequenceInsideAValue(name: string): Buffer {
  const inner = Buffer.concat([
    u16(0x0010),
    u16(0x0020),
    Buffer.from("LO", "ascii"),
    u16(6),
    Buffer.from("MRN-1 ", "ascii"),
  ]);
  const item = Buffer.concat([u16(0xfffe), u16(0xe000), u32(inner.length), inner]);
  const sqHeader = Buffer.concat([Buffer.from("SQ", "ascii"), u16(0), u32(item.length)]);
  const payload = Buffer.concat([Buffer.from(name, "latin1"), sqHeader, item]);
  return buildDicom({
    transferSyntax: TS_EXPLICIT_LE,
    elements: [
      { tag: "00100010", vr: "PN" as VR, value: val("ROOT^PATIENT") },
      {
        tag: "00081080",
        vr: "LO" as VR,
        value: payload,
        declaredLengthDelta: name.length - 4 - payload.length,
      },
    ],
  });
}

/**
 * The four wire bytes an 8-hex-char tag was composed from.
 *
 * This is the whole reason the shared `assertNoDiagnosticPhiLeak` runner cannot
 * answer this question: it hunts a **verbatim** marker, and a tag is a
 * re-encoding, and `contextPath` sat inside that blind spot with nothing
 * asking about it.
 */
function tagToWireBytes(tag: string): string {
  const b = Buffer.alloc(4);
  b.writeUInt16LE(parseInt(tag.slice(0, 4), 16), 0);
  b.writeUInt16LE(parseInt(tag.slice(4, 8), 16), 2);
  return b.toString("latin1");
}

/** The first `contextPath` segment on any finding in the report. */
function firstContextSegment(raw: Buffer): string | undefined {
  const { report } = deidentify(parseDicom(raw));
  return report.attributes.find((a) => a.contextPath !== undefined)?.contextPath?.[0];
}

/**
 * ## ▶ WHAT THIS BLOCK MEASURES SINCE the unregistered element removal, AND WHAT IT USED TO
 *
 * Through that item it measured the fabricated `(5348,4E4F)` header being
 * DESCENDED: `contextPath: ["53484E4F[0]"]` on the report with no diagnostic at
 * all, and `"HSON"` re-emitted into output stamped `(0012,0062) = YES`. That tag
 * has no PS3.6 2026d row and no Table E.1-1 row, so the unregistered-element
 * rule now removes the fabricated Sequence whole, before anything reads its VR
 *, and the rows below assert that instead. **It is a statement about
 * this fixture's shape and not a bound on the field**: a Sequence this run does
 * descend still contributes whatever tag the wire gave it, which is what
 * `DeidentifiedAttribute.contextPath` discloses.
 */
describe("PHI: report contextPath and the fabricated Sequence header", () => {
  it("the unregistered element removal : the fixture still fabricates (5348,4E4F) out of the surname, with items", () => {
    // The precondition every row below rests on: the PARSE still produces the
    // shape, so a clean de-identified result is the rule's doing, not the fixture's.
    const ds = parseDicom(fabricatedSequenceInsideAValue(CONTEXT_NAME));
    expect(ds.get("53484E4F")?.vr).toBe("SQ");
    expect(ds.get("53484E4F")?.items?.[0]?.has("00100020")).toBe(true);
    // Not "a tag that happens to look odd": these are the document's own bytes,
    // recovered by writing the two halves back the way the parser read them.
    expect(tagToWireBytes("53484E4F")).toBe("HSON");
    expect(CONTEXT_NAME).toContain("HSON");
    expect(ds.warnings).toEqual([]);
  });

  it("the unregistered element removal : removes it whole, so no contextPath segment names it", () => {
    const ds = parseDicom(fabricatedSequenceInsideAValue(CONTEXT_NAME));
    const { report } = deidentify(ds);

    expect(firstContextSegment(fabricatedSequenceInsideAValue(CONTEXT_NAME))).toBeUndefined();
    expect(report.unregisteredElementRemovals).toEqual([
      { byteOffset: ds.get("53484E4F")?.byteOffset },
    ]);
    // One diagnostic, the once-per-run disclosure, and nothing for its contents.
    expect(report.warnings.map((w) => w.code)).toEqual([
      DICOM_WARNING_CODES.DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED,
    ]);
    expect(report.undefinedVrElements).toEqual([]);
    expect(report.embeddedAttributes).toEqual([]);
    expect(report.unauditableSequences).toEqual([]);
    expect(report.removedPrivateTags).toEqual([]);
  });

  it("the unregistered element removal : and no rendering of the fabricated tag is on the report", () => {
    const { report } = deidentify(parseDicom(fabricatedSequenceInsideAValue(CONTEXT_NAME)));
    const rendered = JSON.stringify(report, (_key, value: unknown) =>
      value instanceof Map ? [...(value as Map<unknown, unknown>).entries()] : value,
    );
    for (const form of ["53484E4F", "53484e4f", "(5348,4E4F)", "(5348,4e4f)", "HSON"]) {
      expect(rendered, form).not.toContain(form);
    }
  });

  it("the unregistered element removal : the de-identified OBJECT no longer re-emits the header, or the name inside it", () => {
    const { dataset } = deidentify(parseDicom(fabricatedSequenceInsideAValue(CONTEXT_NAME)));
    const out = serializeDicom(dataset);

    expect([...dataset.elements()].map((el) => el.tag)).not.toContain("53484E4F");
    expect(bufferOf(out).includes(Buffer.from("HSON", "latin1"))).toBe(false);
    expect(bufferOf(out).includes(Buffer.from("MRN-1", "latin1"))).toBe(false);
    expect(bufferOf(dataset.get("00120062")?.rawBytes)?.toString("latin1")).toBe("YES");
  });

  it("the unregistered element removal mutation control: serialized WITHOUT de-identification, both are in the bytes", () => {
    // Proves the byte searches above can go red: the same serializer and the same
    // search, on the parsed object the rule never touched, and on the control
    // surname, whose fabricated tag tracks the payload.
    for (const [name, wire] of [
      [CONTEXT_NAME, "HSON"],
      [CONTEXT_NAME_CONTROL, "DSON"],
    ] as const) {
      const out = serializeDicom(parseDicom(fabricatedSequenceInsideAValue(name)));
      expect(bufferOf(out).includes(Buffer.from(wire, "latin1")), name).toBe(true);
      expect(bufferOf(out).includes(Buffer.from("MRN-1", "latin1")), name).toBe(true);
    }
    expect(tagToWireBytes("53444E4F")).toBe("DSON");
    expect(parseDicom(fabricatedSequenceInsideAValue(CONTEXT_NAME_CONTROL)).has("53444E4F")).toBe(
      true,
    );
  });

  it("but on a conformant file the segment is the tag the sender wrote", () => {
    // The negative control, and the reason the remedy is a corrected claim and
    // not a withheld field: on every well-formed file this is exactly the audit
    // information the field exists to carry.
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        {
          tag: "00081115",
          items: [{ elements: [{ tag: "00100020", vr: "LO" as VR, value: val("MRN-1") }] }],
        },
        FILLER,
      ],
    });

    expect(parseDicom(raw).warnings).toEqual([]);
    expect(firstContextSegment(raw)).toBe("00081115[0]");
  });

  it("and the fabricated tag never reaches attributes[].tag, which IS bound", () => {
    // `attributes[].tag` is only populated for a tag Annex E carries a row for -
    // membership in a closed table - so the fabricated header is absent from it.
    // The unregistered element removal moved the second half: the nested `(0010,0020)` is no
    // longer audited, because the Sequence carrying it is removed whole and not
    // walked ("none for anything inside it").
    const { report } = deidentify(parseDicom(fabricatedSequenceInsideAValue(CONTEXT_NAME)));

    expect(report.attributes.map((a) => a.tag)).not.toContain("53484E4F");
    expect(report.attributes.map((a) => a.tag)).not.toContain("00100020");
  });
});
