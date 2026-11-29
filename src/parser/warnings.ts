/**
 * Tier-2 warning registry and factories for the `@cosyte/dicom` parser
 * pipeline.
 *
 * Two rules govern it:
 *   - `DICOM_WARNING_CODES` is a frozen `as const` registry carrying every code
 *     this package defines, including the ones no stage emits yet, so the
 *     schema is stable for consumers.
 *   - Exactly one named factory per actively-emitted code; each factory
 *     carries its own JSDoc + `@example` and returns a typed
 *     `DicomParseWarning`.
 *
 * Consumers compare `warning.code === DICOM_WARNING_CODES.<CODE>` to narrow and
 * react; the parser uses the factories here so message templates, payload
 * shape, and positional context stay consistent across stages.
 *
 * @module
 */

import { type Tag, type VR } from "../dictionary/types.js";
import { renderTag, renderVr } from "./tokens.js";
import { type DicomPosition } from "./types.js";

/**
 * Stable string codes for every Tier-2 warning the parser may emit.
 *
 * The registry is frozen via `as const` so TypeScript infers the exact
 * string-literal union for `DicomWarningCode`, at no run-time cost. The set is
 * open: a release can add a code, and a code once published keeps its name.
 * Reserved codes that no stage emits yet carry inline comments naming the
 * stage that will.
 *
 * @example
 * ```ts
 * import { parseDicom, DICOM_WARNING_CODES } from "@cosyte/dicom";
 * const ds = parseDicom(buf);
 * if (ds.warnings.some((w) => w.code === DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE)) {
 *   // handle bare File Meta input
 * }
 * ```
 */
export const DICOM_WARNING_CODES = {
  // === The parser actively emits these (alphabetical within prefix) ===
  DICOM_DIRECTORY_OFFSET_DEFLATED: "DICOM_DIRECTORY_OFFSET_DEFLATED",
  DICOM_DIRECTORY_OFFSET_MALFORMED: "DICOM_DIRECTORY_OFFSET_MALFORMED",
  DICOM_DIRECTORY_OFFSET_UNRESOLVED: "DICOM_DIRECTORY_OFFSET_UNRESOLVED",
  DICOM_DIRECTORY_RECORD_REVISITED: "DICOM_DIRECTORY_RECORD_REVISITED",
  DICOM_DUPLICATE_FILE_META_ELEMENT: "DICOM_DUPLICATE_FILE_META_ELEMENT",
  DICOM_DUPLICATE_TAG_IN_DATA_SET: "DICOM_DUPLICATE_TAG_IN_DATA_SET",
  DICOM_EMPTY_ITEM_IN_SEQUENCE: "DICOM_EMPTY_ITEM_IN_SEQUENCE",
  DICOM_FILE_META_GROUP_LENGTH_MISMATCH: "DICOM_FILE_META_GROUP_LENGTH_MISMATCH",
  DICOM_FILE_META_GROUP_LENGTH_MISSING: "DICOM_FILE_META_GROUP_LENGTH_MISSING",
  DICOM_GROUP_LENGTH_IN_DATASET: "DICOM_GROUP_LENGTH_IN_DATASET",
  DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR: "DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR",
  DICOM_ITEM_CROSSES_SEQUENCE_END: "DICOM_ITEM_CROSSES_SEQUENCE_END",
  DICOM_MISSING_PREAMBLE: "DICOM_MISSING_PREAMBLE",
  DICOM_NONZERO_RESERVED_BYTES: "DICOM_NONZERO_RESERVED_BYTES",
  DICOM_ODD_LENGTH_VALUE_PADDED: "DICOM_ODD_LENGTH_VALUE_PADDED",
  DICOM_PARSE_STOPPED_BEFORE_TAG: "DICOM_PARSE_STOPPED_BEFORE_TAG",
  DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED: "DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED",
  DICOM_PIXEL_DATA_LENGTH_MISMATCH: "DICOM_PIXEL_DATA_LENGTH_MISMATCH",
  DICOM_PRIVATE_TAG_NO_CREATOR: "DICOM_PRIVATE_TAG_NO_CREATOR",
  DICOM_SQ_NOT_DESCENDED: "DICOM_SQ_NOT_DESCENDED",
  DICOM_UN_PARSED_AS_SQ: "DICOM_UN_PARSED_AS_SQ",
  DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR: "DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR",
  DICOM_VR_MISMATCH: "DICOM_VR_MISMATCH",

  // === VR-decode-time codes (declared here; the lazy value decoders fire them) ===
  DICOM_BOM_IN_TEXT_VR: "DICOM_BOM_IN_TEXT_VR",
  DICOM_DA_LEGACY_FORMAT: "DICOM_DA_LEGACY_FORMAT",
  DICOM_DT_NONSTANDARD_OFFSET: "DICOM_DT_NONSTANDARD_OFFSET",
  DICOM_IS_NONINTEGER_VALUE: "DICOM_IS_NONINTEGER_VALUE",
  DICOM_NON_ASCII_IN_ASCII_VR: "DICOM_NON_ASCII_IN_ASCII_VR",
  DICOM_TRAILING_NULL_IN_TEXT_VR: "DICOM_TRAILING_NULL_IN_TEXT_VR",
  DICOM_UI_TRAILING_SPACE: "DICOM_UI_TRAILING_SPACE",

  // === Charset-decode codes (declared here; the text decoders fire them) ===
  DICOM_CHARSET_AMBIGUOUS_SEPARATOR: "DICOM_CHARSET_AMBIGUOUS_SEPARATOR",
  DICOM_CHARSET_ASSUMED: "DICOM_CHARSET_ASSUMED",
  DICOM_CHARSET_BYTES_UNDECODABLE: "DICOM_CHARSET_BYTES_UNDECODABLE",
  DICOM_CHARSET_ESCAPE_UNDECLARED: "DICOM_CHARSET_ESCAPE_UNDECLARED",
  DICOM_CHARSET_EXTENSION_NOT_RESET: "DICOM_CHARSET_EXTENSION_NOT_RESET",
  DICOM_UNSUPPORTED_CHARSET: "DICOM_UNSUPPORTED_CHARSET",

  // === Declared here, emitted elsewhere or not yet emitted at all ===
  DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED: "DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_DATES_NOT_TRANSFORMED: "DICOM_DEIDENT_DATES_NOT_TRANSFORMED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_DICOMDIR_FILE_SET_NOT_DISCHARGED: "DICOM_DEIDENT_DICOMDIR_FILE_SET_NOT_DISCHARGED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED: "DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_FILE_META_REPLACED: "DICOM_DEIDENT_FILE_META_REPLACED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_GROUP_0004_REMOVED: "DICOM_DEIDENT_GROUP_0004_REMOVED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED: "DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED: "DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_METHOD_NOT_ADDED: "DICOM_DEIDENT_METHOD_NOT_ADDED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_METHOD_NOT_LO: "DICOM_DEIDENT_METHOD_NOT_LO", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_METHOD_PRIOR_RETAINED: "DICOM_DEIDENT_METHOD_PRIOR_RETAINED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_METHOD_VALUE_OVER_LENGTH: "DICOM_DEIDENT_METHOD_VALUE_OVER_LENGTH", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_PRIVATE_CARRIER_NOT_AUDITABLE: "DICOM_DEIDENT_PRIVATE_CARRIER_NOT_AUDITABLE", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_PRIVATE_DECLARATION_NOT_RESOLVED: "DICOM_DEIDENT_PRIVATE_DECLARATION_NOT_RESOLVED", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE: "DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE: "DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE", // emitted by deidentify(), never by the parser
  DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED: "DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED", // emitted by deidentify(), never by the parser
  DICOM_PRIVATE_CREATOR_UNKNOWN: "DICOM_PRIVATE_CREATOR_UNKNOWN", // emitted only when a profile is active
} as const;

/**
 * Discriminant type for `DicomParseWarning.code`, and for
 * `DicomParseError.code` when a warning is escalated. Narrowing by this
 * code guarantees a typo-free comparison against the `DICOM_WARNING_CODES`
 * registry.
 *
 * **Treat the union as open.** The registry gains codes between releases,
 * and each addition widens this union, so a `switch` that lists every
 * current member stops compiling, or silently misses the new code, on an
 * upgrade. Handle the codes you care about by name and give the `switch` a
 * `default` branch for the rest.
 *
 * @example
 * ```ts
 * import type { DicomParseWarning, DicomWarningCode } from "@cosyte/dicom";
 * function describe(w: DicomParseWarning): string {
 *   const code: DicomWarningCode = w.code;
 *   switch (code) {
 *     case "DICOM_MISSING_PREAMBLE":
 *       return "preamble missing";
 *     default:
 *       return `warning: ${code}`;
 *   }
 * }
 * ```
 */
export type DicomWarningCode = (typeof DICOM_WARNING_CODES)[keyof typeof DICOM_WARNING_CODES];

/**
 * Data shape for every Tier-2 warning emitted by the parser. Warnings are
 * plain data (distinct from `DicomParseError`, which is a thrown `Error`
 * subclass) so they can be safely accumulated into `Dataset.warnings` and
 * passed to `onWarning` callbacks.
 *
 * A warning carries no byte of the input, and neither does the
 * `DicomParseError` a strict-mode escalation throws in its place.
 *
 * @example
 * ```ts
 * import type { DicomParseWarning } from "@cosyte/dicom";
 * const w: DicomParseWarning = {
 *   code: "DICOM_MISSING_PREAMBLE",
 *   message: "No DICM magic at offset 128.",
 *   position: { byteOffset: 0 },
 * };
 * ```
 */
export interface DicomParseWarning {
  readonly code: DicomWarningCode;
  readonly message: string;
  readonly position: DicomPosition;
  /**
   * `true` when the active profile lists `code` as expected (`defineDicomProfile`'s `expect`). The
   * warning is still recorded and still passed to `onWarning`; a profile never removes one.
   * Absent on a warning no profile expected.
   */
  readonly expected?: boolean;
  /** The name of the profile that expected this warning. Present exactly when `expected` is. */
  readonly profile?: string;
}

/**
 * The frozen message registry: one entry per {@link DicomWarningCode}, and the only
 * place a warning's prose exists.
 *
 * **This is the whole PHI control, and it is structural rather than a
 * discipline.** The audited defect across the `@cosyte/*` parsers had exactly
 * one distinguishing property: *does the warning factory take a value parameter
 * at all?* Everything that leaked did; `astm`, `transform` and `fhir`, the three
 * that were genuinely prevented, do not. So no factory below accepts a string
 * read out of the document. A template's only substitutions are
 * {@link WarningTokens}, whose fields are a `Tag`, a `VR` and numbers - each
 * either composed by this parser or checked against a closed set before it is
 * rendered, so a document byte has no path into a message even if a future call
 * site passes one by mistake.
 *
 * A token a check refuses renders as {@link WITHHELD} rather than being echoed
 * or dropped, so a message never silently loses a field it claims to carry.
 *
 * **🛑 THE `{n}` SLOTS ARE NOT ALL ALIKE, AND THE RULE THAT SEPARATES THEM IS THE
 * ONE THIS REGISTRY LOST A DEFECT TO.** A number may be rendered when this parser
 * **derived** it - a count it kept, an offset it counted. A number it read
 * **verbatim out of a header it may be reading out of frame** is four (or one)
 * document bytes wearing a decimal, reversible with one typed read, and the
 * bound available for it is the factory signature rather than a check: a raw
 * number has neither a shape nor a membership to test. `renderTag` and
 * `renderVr` are checks; there is no `renderLength` and there must not be one.
 *
 * **🛑 "A REMAINDER THE BUFFER BOUNDS" USED TO BE ON THAT DERIVED LIST. IT IS
 * RETRACTED, AND IT COST THE EIGHTH INSTANCE OF
 * THE DIAGNOSTIC PHI-RESIDUALS DEFECT.** {@link itemCrossesSequenceEnd} rendered
 * `endLimit - cursor.position`, kept under `buffer.length` by a conjunct at its
 * emit site. That number is the enclosing **sequence's** declared Value Length
 * less the bytes of that sequence already consumed, so an addition returns the
 * header's own field: measured, a fabricated length reading `"SO\0\0"` rendered
 * `20299` and `20299 + 8` is `20307`, whose low two bytes are two letters of a
 * planted surname. **A wire number shifted by a constant the reader can compute
 * is the wire number, and bounding a rendering's MAGNITUDE bounds nothing about
 * its CONTENT.** The shift is 8 - the Item header, PS3.5 2026c 7.1.1's 4-byte
 * tag plus 7.5.1's 4-byte Item Length - **only when the crossing item is the
 * sequence's first**; with one 24-byte item ahead of it the same fixture renders
 * `20275`. Measured both ways, because "less 8" as a universal was refused.
 *
 * ## The exceptions, and the surfaces that point here instead of copying them
 *
 * **🔴 THE RULE IS NOT UNIFORMLY APPLIED, AND SAYING SO IS THE POINT - A GRADED
 * PASS REFUSED THE DRAFT THAT STATED IT AS AN ABSOLUTE.** They are named rather
 * than counted, because a count in prose is the thing this package deletes.
 * `README.md`, `docs-content/limitations.md`, `docs-content/troubleshooting.md`,
 * `docs-content/spec-notes-tolerance.md` and `DicomParseOptions.strict`'s JSDoc point
 * here and restate nothing, because a copy is a claim that goes stale on its
 * own. **That is a statement about the consumer surfaces and not about the
 * repo:** this repository's own notes and a pending changeset each argue the
 * same exception in full, deliberately, because they are the record of the
 * changes that took it rather than live documentation.
 *
 * - {@link fileMetaGroupLengthMismatch}'s `{n}` is a raw declared length and
 *   stays, because `parseFileMeta` reads it in a frame nothing can
 *   desynchronize. Its own JSDoc carries the argument and the measurement.
 *
 * That bullet is the whole list.
 *
 * **{@link undefinedVrNotAuditable}, {@link sequenceNotAuditable} and
 * {@link itemCrossesSequenceEnd} used to be exempt and are not any more.** The
 * first two rendered `Element.rawBytes.length` - the declared Value Length for a
 * value-only element, declared-plus-header for a full-span one
 * (`isFullSpanElement`), and document-derived either way, so a fabricated header
 * carrying `"SO\0\0"` rendered `20307`. The third is the shifted case above. All
 * three slots are bound out of the factory signatures now. The first two numbers
 * still exist on `report.unauditableSequences[].byteLength` and
 * `report.undefinedVrElements[].byteLength`, which are **model fields on a type
 * whose own docs say it is not a value-free surface** - a different surface from
 * a registry message, and deliberately not changed here. The third has no model
 * field and is simply gone.
 *
 * Three codes are declared and never emitted by this build:
 * `DICOM_CHARSET_AMBIGUOUS_SEPARATOR`, `DICOM_PIXEL_DATA_LENGTH_MISMATCH` and
 * `DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR`.
 * They still carry a registry entry so the record stays total over
 * `DicomWarningCode`, which is what makes "every message comes from here" checkable
 * by the type system rather than by reading.
 *
 * @internal
 */
export const WARNING_MESSAGES: Readonly<Record<DicomWarningCode, string>> = Object.freeze({
  DICOM_MISSING_PREAMBLE: "No DICM magic at offset 128; falling back to offset-0 dataset.",
  DICOM_FILE_META_GROUP_LENGTH_MISSING:
    "(0002,0000) FileMetaInformationGroupLength missing; scanning forward to first non-(0002,xxxx) element.",
  DICOM_FILE_META_GROUP_LENGTH_MISMATCH:
    "(0002,0000) FileMetaInformationGroupLength declared {n} bytes; actual File Meta group size is {n2} bytes. Trusting actual.",
  DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR:
    "Element ({tag}) uses undefined length (0xFFFFFFFF) under an Explicit VR transfer syntax.",
  // The declared length is gone from this string and the reason is measured, not
  // cautious: this code fires on ANY element header, including one a lying Value
  // Length upstream composed out of somebody's value, and it then rendered four
  // payload bytes as {tag} and four more as the decimal {n} - eight consecutive
  // bytes of a name in one message. See `oddLengthValuePadded`.
  DICOM_ODD_LENGTH_VALUE_PADDED:
    "Element ({tag}) has an odd declared length; cursor advanced by one padding byte to maintain alignment. The declared length is withheld; the byte offset identifies the element.",
  DICOM_VR_MISMATCH:
    "Element ({tag}) on-wire VR is {vr2}; dictionary lists {vr}. Trusting on-wire VR.",
  // No tag, and the reason is the one `nonzeroReservedBytes` states: this code's
  // three siblings below fire only on an ODD group, and an odd group is the one
  // class of tag no closed table this library holds can ever vouch for. See
  // `privateTagNoCreator`.
  DICOM_PRIVATE_TAG_NO_CREATOR:
    "A private element has no Private Creator registered for its block; treating as VR=UN. Its tag is withheld; the byte offset identifies the element.",
  // No tag, and it is the membership bound in `renderTag` that made the slot
  // dead rather than a judgment here: this code fires on a (gggg,0000), the
  // element number is a constant of the code, and PS3.6 carries a literal row
  // for exactly one such tag - (0002,0000), which is File Meta and never
  // reaches this code. So every tag this slot could ever have rendered was one
  // no closed table names, leaving the group number as sixteen free bits of a
  // header that may itself be fabricated. See `groupLengthInDataset`.
  DICOM_GROUP_LENGTH_IN_DATASET:
    "A retired Group Length element (gggg,0000) was encountered in the dataset; preserved as-is. Its group number is withheld; the byte offset identifies the element.",
  // The tag is deliberately absent, and this is the only *parser* message where
  // that is true. See `nonzeroReservedBytes`. Kept terse for the same reason the
  // de-identify messages are: it is emitted once per element, and element count
  // is attacker-chosen.
  // 🩺 THE TWO BYTE VALUES ARE GONE FOR THE REASON THE TAG WAS ALREADY GONE, AND
  // LEAVING THEM MADE THAT BOUND HALF A BOUND. This code's trigger is "these two
  // bytes are not what PS3.5 7.1.2 says they must be", so the header may not be
  // a header - and then the reserved pair is two bytes from inside some
  // element's value, printed as two decimals that reverse with no work at all.
  // Measured on a name-bearing payload across six under-declare deltas. See
  // `nonzeroReservedBytes`.
  DICOM_NONZERO_RESERVED_BYTES:
    "Non-zero reserved bytes between VR and length; ignoring. Their two values are withheld with the tag; the byte offset identifies the element.",
  DICOM_SQ_NOT_DESCENDED:
    "Element ({tag}) resolved to VR=SQ from the dictionary but its defined-length value is not a valid item stream; kept as opaque bytes and NOT descended, so nothing nested inside it is visible to navigation, and deidentify() cannot audit it. See DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE.",
  DICOM_UN_PARSED_AS_SQ:
    "Element ({tag}) has VR=UN with undefined length; descended as Implicit VR LE sequence per CP-246.",
  DICOM_EMPTY_ITEM_IN_SEQUENCE: "Sequence ({tag}) contains an empty item (length=0); tolerated.",
  // Neither the tag nor the replaced element's value is here, and the tag's
  // absence is specific to this code rather than caution. See
  // `duplicateTagInDataSet`. Short by measurement rather than by intention: one
  // is raised per collision and the collision count is chosen by the input, so a
  // 400-character draft was measured at 50 M characters over a 1 MiB file and
  // cut. The reasoning lives in the factory's JSDoc, not in the string.
  DICOM_DUPLICATE_TAG_IN_DATA_SET:
    "A Data Element carrying a tag this Data Set already holds replaced the earlier one at this byte offset; that element's value is not in the parsed object. PS3.5 7.1 and 7.5.1. Tag withheld.",
  // The tag is deliberately absent for the same reason as the code above, and
  // the surviving copy is named because the File Meta group resolves a repeat
  // the OPPOSITE way round to a Data Set: first copy wins here, last read wins
  // there. Short for the same measured reason - one is raised per repeat and the
  // repeat count is chosen by the input.
  // 🛑 NO SPEC CITATION HERE, AND ITS ABSENCE IS DELIBERATE. A draft ended this
  // string "PS3.5 7.1.", which asserts that section's "at most once in a Data
  // Set" governs the File Meta group - the applicability this code states it
  // cannot establish, because PS3.10 governs that group and is not vendored
  // here. Under `{ strict: true }` this string is also the thrown message, so an
  // unqualified citation there is the claim, not a footnote. Do not put it back.
  DICOM_DUPLICATE_FILE_META_ELEMENT:
    "A File Meta Data Element repeats a (0002,xxxx) tag the group already carries; the copy at this byte offset is not in the parsed File Meta, and the FIRST copy of that tag is the one projected. Tag withheld.",
  // No value and no length: the prior value is the file's own text. The tag is a
  // constant of this code rather than composed from input, as in the two
  // (0002,0000) messages above.
  DICOM_DEIDENT_METHOD_NOT_ADDED:
    "The De-identification Method this run recorded could not be added beside the value (0012,0063) already carried without exceeding the largest Value Length that VR can encode, so the earlier value was replaced (PS3.15 E.1.1). The replaced text is not in the output.",
  // No value, no length AND NO VR. The VR is two bytes read from the file, and a
  // fabricated header makes those two bytes document content - the shape that
  // put "ITHS" into DICOM_NONZERO_RESERVED_BYTES. Naming the VR here would read
  // as harmless and is exactly the same defect.
  DICOM_DEIDENT_METHOD_NOT_LO:
    "The (0012,0063) value the source file carried is encoded under a Value Representation other than LO, which is not a De-identification Method this run can add its own text to (PS3.15 E.1.1), so the earlier value was replaced. The replaced text is not in the output. The text and the VR are both withheld from this message.",
  // No value and no length, for the same reason as the code above: the retained
  // text is the file's own. The tag is a constant of this code.
  DICOM_DEIDENT_METHOD_PRIOR_RETAINED:
    "A De-identification Method (0012,0063) value the source file already carried was kept beside the one this run recorded, as PS3.15 E.1.1 requires. That attribute is not in Table E.1-1, so no rule in this run inspected, audited or redacted those bytes: if the sender wrote identifying text there it is in the de-identified output, under (0012,0062) = YES. The text is withheld from this message.",
  // No value, no length, no count AND NO ORIGIN. 64 is a constant of the VR, not
  // a measurement over input; the offending Value's own length IS a measurement
  // over input and is the number the diagnostic PHI-residuals fix bound out of six
  // other messages. How many Values are over is the same kind of number, and
  // which one of them the caller supplied versus which the file did is not
  // decidable when the two are equal.
  //
  // 🛑 AND IT SAYS "LONGER THAN 64 BYTES", NOT "OVER THE MAXIMUM". A graded pass
  // refuted the draft that called 64 bytes "the largest an LO Value may be under
  // a single-byte repertoire": PS3.5 6.2 specifies these lengths "in characters
  // rather than bytes" and excludes Code Extension escape sequences from the
  // count, so a conformant 64-character Value can exceed 64 bytes under a
  // single-byte repertoire too. The message states what was measured.
  DICOM_DEIDENT_METHOD_VALUE_OVER_LENGTH:
    "The De-identification Method (0012,0063) this run wrote carries a Value longer than 64 bytes. PS3.5 Table 6.2-1 bounds an LO Value at 64 characters, per Value and not per Value Field, and PS3.5 6.2 specifies that length in characters rather than bytes and excludes Code Extension escape sequences from the count: a Value of 64 bytes or fewer can never carry more than 64 characters, but a longer one is not necessarily over the maximum. This run never shortens, splits or truncates a Value it did not compose: a caller-supplied method, and a value the source file already carried, are both written through as given. A receiver that enforces the VR may reject the attribute that records the de-identification. The value, its length, how many Values are over and which of them came from where are all withheld from this message.",
  // Once per run, and no value, no count and no VR: the kept Items are the
  // file's own bytes, and how many there were is a count over input. The tags in
  // the text are constants of this code. It is the (0012,0064) sibling of
  // DICOM_DEIDENT_METHOD_PRIOR_RETAINED and deliberately not that code widened:
  // that one's published meaning names (0012,0063).
  DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED:
    "One or more Items of a De-identification Method Code Sequence (0012,0064) the source file already carried were kept, in their original order, ahead of the codes this run added, as PS3.15 E.1.1 requires. Neither that attribute nor the Code Value, Coding Scheme Designator and Code Meaning inside its Items has a Table E.1-1 row, so those bytes are in the output as the sender wrote them, under (0012,0062) = YES, and no code in them was checked against CID 7050. If your source may put identifying text there, read (0012,0064) off the de-identified dataset and decide for yourself. The Items' content and their count are withheld from this message.",
  // Once per run. No value, no length AND NO VR, for the reason
  // DICOM_DEIDENT_METHOD_NOT_LO states: the VR is two bytes read from the file,
  // and a fabricated header makes them document content. The text names both
  // unreadable shapes so that which one fired is not disclosed by the wording.
  DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED:
    "The De-identification Method Code Sequence (0012,0064) the source file carried was not a Sequence of Items this run could read (it was not encoded as SQ, or its Items were not parsed), so there were no Items to add this run's codes to (PS3.15 E.1.1) and the attribute was replaced with this run's codes alone. The replaced bytes are not in the output; if you need them, read (0012,0064) off the source dataset before de-identifying. Their content and their VR are both withheld from this message.",
  // BOTH of the disagreeing length fields are deliberately absent, and the
  // second one is the eighth instance of the diagnostic PHI-residuals defect: the
  // remaining-bytes count this string used to carry was the enclosing sequence's
  // declared Value Length less the bytes of that sequence already consumed. See
  // `itemCrossesSequenceEnd`.
  DICOM_ITEM_CROSSES_SEQUENCE_END:
    "Item ({tag}) declares a length reaching past its enclosing sequence's declared end, so it reads the enclosing Data Set's bytes. The file's two length fields disagree (PS3.5 7.5.1 and 7.5.2 govern them); the item's is used. Both declared lengths are withheld; the byte offset locates the item.",
  // Declared but not emitted by this build. The declared length is bound out
  // anyway: it is a raw 32-bit read off a header, so activating this code later
  // with the slot still here would ship the leak this change closed one code
  // over. `{n2}` stays - it is the product this parser computed from the image
  // description attributes, not a number it read. The tag is a constant.
  DICOM_PIXEL_DATA_LENGTH_MISMATCH:
    "(7FE0,0010) PixelData declared length does not match the computed {n2} bytes. The declared length is withheld; the byte offset identifies the element.",
  // No slot at all. The fragments are the sender's encoded pixels, their lengths
  // are 32-bit wire reads, and how many were read is a count over input, so none
  // of the three has a place here. The tags are constants of this code, and the
  // byte offset is the Pixel Data element's own header, which this parser
  // counted. See `pixelDataFragmentsNotDelimited`.
  // The tag goes through `renderTag`, so only a tag PS3.6 carries a literal row
  // for is printed, and a private or unknown one reads as withheld. The tag the
  // caller asked to stop before is not echoed: the caller has it already. See
  // `parseStoppedBeforeTag`.
  DICOM_PARSE_STOPPED_BEFORE_TAG:
    "The parse stopped before the top-level element ({tag}), as DicomParseOptions.stopBeforeTag asked: that element and every element after it in the top-level Data Set were not read. The byte offset locates the element.",
  DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED:
    "Encapsulated Pixel Data (7FE0,0010) reaches the end of the bytes being read without the Sequence Delimitation Item (FFFE,E0DD) PS3.5 2026c A.4 requires after its last fragment, so the fragments read from it may not be all the sender wrote. No fragment byte, length or count is reproduced here; the byte offset locates the Pixel Data element.",
  DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR:
    "A private element under Implicit VR LE has no VR override; falling back to UN. Its tag is withheld; the byte offset identifies the element.",
  DICOM_PRIVATE_CREATOR_UNKNOWN:
    "A private element has a Private Creator the active profile's private dictionary does not name; falling back to UN. The creator string is not reproduced here - read the (gggg,00EE) element if you need it. Its tag is withheld; the byte offset identifies the element.",
  DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED:
    "Pixel Data is present and Burned In Annotation is not 'NO'; this metadata-only de-identifier cannot inspect or clean pixels. Recognizable text may remain burned into the image.",
  // No tag, no count and no value, and none of the three is caution. This code is
  // raised ONCE PER RUN rather than once per element, so there is no element to
  // name and no attacker-chosen multiplier on the string: the tags are on
  // report.fileMetaElementsDropped, where a caller can read them beside the
  // total. It fires on a perfectly CONFORMANT file - a Sending AE Title is a
  // legal (0002,xxxx) element - which is why the tags are not here: the
  // withholding must not depend on the input being malformed.
  DICOM_DEIDENT_FILE_META_REPLACED:
    "The File Meta Information group of the de-identified output describes this de-identifying application, not the source file (PS3.15 E.1.1). The Source Application Entity Title and the source's implementation identity are gone, and every (0002,xxxx) element this library does not model was dropped rather than re-emitted, so the byte-for-byte File Meta round trip does NOT hold for this output. See report.fileMetaElementsDropped for what went and how many.",
  // Once per run, for the same reason and with the same consequence: no tag, no
  // count, no context path. report.group0004Removals names the elements it could
  // fit and report.group0004RemovalCount is the complete total.
  DICOM_DEIDENT_GROUP_0004_REMOVED:
    "Data Elements with a Group Number of 0004 were removed from this object, as PS3.15 E.1.1 requires of any SOP Instance or DICOM File other than a DICOMDIR File. Their tags and count are withheld from this message; see report.group0004Removals and report.group0004RemovalCount.",
  // 🩺 Once per run, on the option set alone, and NOT on Dataset.warnings. The
  // trigger is a choice the caller made rather than anything in the file, so
  // there is no element to name, no count and no context path; every token below
  // is a clause reference or a published option name. It states the half of
  // PS3.15 E.3.6 this library does not perform, which is the half a recipient
  // reading MODIFIED would otherwise assume was performed.
  DICOM_DEIDENT_DATES_NOT_TRANSFORMED:
    "The Retain Longitudinal Temporal Information With Modified Dates Option was active, so this run resolved Table E.1-1's modified-dates column and wrote (0028,0303) = MODIFIED. It did NOT modify any date or time value: PS3.15 E.3.6 also requires the dates themselves to be modified and the manner of modification to be described in a Conformance Statement, and this library performs no date transformation and states no Conformance Statement. The MODIFIED declaration is true only if you transformed the dates yourself; if you did not, the output makes a claim nobody performed.",
  // Once per run. The SOP Class UID that selected this branch is a constant of
  // the code (it is the one value that reaches it), so it is written out; nothing
  // else about the file is.
  DICOM_DEIDENT_DICOMDIR_FILE_SET_NOT_DISCHARGED:
    "This object declares Media Storage SOP Class UID 1.2.840.10008.1.3.10 (Media Storage Directory Storage), so PS3.15 E.1.1's carve-out applies and its (0004,xxxx) Data Elements were NOT removed. Two File-set clauses of that bullet were NOT discharged by this run: no DICOMDIR was created from the de-identified DICOM Files it references, and no non-de-identified DICOMDIR File was removed from the File-set. This library has no view of a File-set, so both are yours to do. Do not treat this output as a File-set-conformant DICOMDIR.",
  // No slot. The four codes below fire on a DICOMDIR's offset attributes, whose
  // values are raw 32-bit wire reads, and on records whose keys are the
  // sender's own, so neither an offset, a record index nor a key has a place
  // here. `position.byteOffset` locates the attribute (a root one at its
  // element header, a record's at that record's Item tag) and
  // `position.contextPath` names which attribute of which record; both are
  // structure this parser counted.
  DICOM_DIRECTORY_OFFSET_UNRESOLVED:
    "A DICOMDIR offset attribute names no Item of the Directory Record Sequence (0004,1220): it is not the file offset of any Directory Record's (FFFE,E000) Item tag (PS3.3 F.3.2.2), so no record was resolved from it and the tree does not follow it. serializeDicom refuses to write it. The offset's value is withheld; the byte offset and context path locate the attribute.",
  DICOM_DIRECTORY_OFFSET_MALFORMED:
    "A DICOMDIR offset attribute's Value Length is not 4, so its value is not one 32-bit unsigned integer (UL, VM 1) and no record was resolved from it. serializeDicom refuses to write it. The value and its length are withheld; the byte offset and context path locate the attribute.",
  DICOM_DIRECTORY_RECORD_REVISITED:
    "Following a DICOMDIR offset attribute would reach a Directory Record already reached in this walk, so that record is in the tree once and the walk did not follow the offset again. The offset's value is withheld; the byte offset and context path locate the attribute.",
  DICOM_DIRECTORY_OFFSET_DEFLATED:
    "This DICOMDIR is encoded in Deflated Explicit VR Little Endian and carries a non-zero Directory Record offset. A byte position inside a deflated stream names no Item a reader can seek to, so no record was resolved from any offset; PS3.10 8.6 requires a DICOMDIR File to use Explicit VR Little Endian. serializeDicom refuses to write it. The byte offset is where the deflated stream begins.",
  DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED:
    "Element ({tag}) {vr} was kept by the action table, but its value ends with {n} whole Data Element(s) - an over-declared Value Length swallowed what followed it. Emptied rather than kept, because the action table cannot see an attribute encoded inside a value. report.embeddedAttributes names the ones this run acts on that also have a literal Table E.1-1 row, which may be none of them.",
  // Deliberately short, for the reason the two codes below it are short: one is
  // raised per removed private element and the element count is chosen by the
  // input.
  //
  // 🩺 NO BYTE COUNT, AND THAT IS NOT CAUTION - IT IS THE SAME BOUND TAKEN
  // OUT OF THE TWO CODES BELOW. `Element.rawBytes.length` EQUALS the Value
  // Length read off the element header, so on a header an under-declared length
  // upstream composed out of somebody's value the decimal is four document
  // bytes. The tag survives because `renderTag` is a membership test against
  // PS3.6's registry, and a private tag - which every element raising this code
  // carries - renders `<withheld>` there. See `privateCarrierNotAuditable`.
  //
  // 🛑 IT SAID "KEPT" UNTIL THE RUN STOPPED KEEPING THE VALUE, AND THE CODE
  // NAME IS UNCHANGED WHILE THE MEANING IS NOT. Through `0.0.19` this reported a
  // value the run SHIPPED unexamined; it now reports one the run REMOVED
  // unexamined. A consumer narrowing on the code keeps compiling and has to
  // re-read what it means - which is why the wording states the outcome
  // outright and why the published code SET did not move.
  DICOM_DEIDENT_PRIVATE_CARRIER_NOT_AUDITABLE:
    "Element ({tag}) is a Private Attribute a profile vouched for under RetainSafePrivate whose value this run did not enumerate, so any Data Set encoded inside it could not be audited (PS3.15 E.3.10 vouches for the Attribute, not for a Data Set nested in its value; E.1.1). REMOVED rather than retained. The byte count is withheld; see report.unenumerablePrivateRemovals.",
  // Deliberately short, and one per Item: the Item count is chosen by the
  // input.
  //
  // 🩺 NOT ONE TOKEN OF THE ITEM IS ECHOED, AND EVERY FIELD THAT WOULD BE IS A
  // DOCUMENT VALUE. The Item's own values are what failed to resolve: a Private
  // Creator Reference (0008,0302) is an LO the sender wrote, a Private Group
  // Reference (0008,0301) is a group number read off the wire, and a Block
  // Identifying Information Status (0008,0303) that reaches this code is by
  // construction outside the closed set PS3.3 C.12.1 enumerates, so no
  // membership test can stand behind it. The two tags in the text are constants
  // of this code rather than substitutions. `position.byteOffset` locates the
  // (0008,0300) element and is a position this parser counted.
  DICOM_DEIDENT_PRIVATE_DECLARATION_NOT_RESOLVED:
    "An Item of Private Data Element Characteristics Sequence (0008,0300) does not resolve to a block of Private Data Elements reserved in this Data Set, so nothing was retained on account of it (PS3.15 E.3.10; PS3.3 C.12.1). Its declared values are withheld: they are the sender's own and are what failed to resolve.",
  // Deliberately short. One of these is raised per un-auditable element, so a
  // long message is multiplied by an element count the input controls; the
  // reasoning belongs in the docs, not in a string repeated thousands of times.
  // 🛑 IT DOES NOT SAY "is VR=SQ", AND THAT IS NOT A WORDING PREFERENCE. One of
  // its two producers is an element the profile declares a Sequence while the
  // wire says UN or OB, so naming a VR here would state a fact about the file
  // that the file contradicts - on the one channel this class designates.
  // The recorded byte count is gone from this string, and the reason is the same
  // one that took the declared length out of `DICOM_ODD_LENGTH_VALUE_PADDED`:
  // `Element.rawBytes.length` EQUALS the Value Length off the element header, so
  // when that header is fabricated the decimal is four document bytes. See
  // `sequenceNotAuditable`. `report.unauditableSequences[].byteLength` still
  // carries it, on a type documented as not value-free.
  DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE:
    "Element ({tag}) is a Sequence carrier with no parsed items, so its recorded bytes could not be audited (PS3.15 E.1.1); emptied. The byte count is withheld; see report.unauditableSequences.",
  // Deliberately short for the same reason as the code above: one per element,
  // and the element count is chosen by the input.
  //
  // NEITHER THE TAG NOR THE VR NOR THE BYTE COUNT IS ECHOED, and that is
  // specific to this code rather than caution. Every other factory's {tag} is
  // composed from a real Data Element header; the condition that raises THIS one
  // is that the header was fabricated from bytes inside some element's value, so
  // its four tag bytes, its two VR bytes AND its four length bytes are document
  // content. `renderTag` is a membership test against PS3.6's registry and would
  // refuse this one - but a slot that has to rely on that is a slot a future
  // call site can still be handed, so the withholding stays at the call site
  // where it does not depend on a table. The length had no table to fall back on
  // at all: the message withheld the two fields a renderer could check and then
  // printed the one it could not, which is the shape this code was already
  // written to refuse.
  // The byte offset locates the element instead, and is a position this parser
  // counted rather than anything the document said.
  DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE:
    "An element at byte offset {n2} carries an on-wire VR that is not one of the 34 PS3.5 6.2 defines, so its value bytes are not a Value Field this library decoded; emptied (PS3.15 E.1.1). Its tag, VR and byte count are withheld: an earlier under-declared length can make them fragments of some element's value. See report.undefinedVrElements.",
  // 🩺 Once per run, and NO TAG, NO VR, NO COUNT AND NO CONTEXT PATH, for the
  // reason DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE withholds them: the trigger is
  // "no PS3.6 row carries this tag", which is exactly what four bytes read out of
  // some element's value look like, so the tag may BE document content. There is
  // no membership table for a renderer to fall back on here either, because the
  // condition is the absence of one. The records are on
  // report.unregisteredElementRemovals (capped, byte offsets only) and the true
  // total is on report.unregisteredElementRemovalCount. It fires on a CONFORMANT
  // newer-edition file too, which is the over-redaction the message states.
  DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED:
    "Non-private Data Elements whose tags this build's PS3.6 2026d registry does not carry, and which Table E.1-1 does not list, were removed at every depth: a Standard Attribute newer than this build, or one its sender invented, can carry identifying information no Table E.1-1 row names (PS3.15 E.1.1). A conformant attribute from a later edition is removed too. Their tags, VRs and count are withheld from this message; see report.unregisteredElementRemovals and report.unregisteredElementRemovalCount.",
  DICOM_BOM_IN_TEXT_VR: "Element ({tag}) {vr} value begins with a UTF-8 BOM; stripped on decode.",
  DICOM_TRAILING_NULL_IN_TEXT_VR:
    "Element ({tag}) {vr} value has a trailing NULL pad where SPACE is expected; trimmed.",
  DICOM_UI_TRAILING_SPACE:
    "Element ({tag}) UI value is SPACE-padded; UI requires NULL padding (PS3.5 §6.2). Trimmed.",
  DICOM_NON_ASCII_IN_ASCII_VR:
    "Element ({tag}) {vr} is an ASCII-only VR but contains non-ASCII bytes; decoded as Latin-1 best-effort.",
  DICOM_IS_NONINTEGER_VALUE:
    "Element ({tag}) IS value is not a base-10 integer; surfaced as null with raw bytes preserved.",
  DICOM_DA_LEGACY_FORMAT:
    "Element ({tag}) DA value is not in canonical YYYYMMDD form; decoded best-effort, raw preserved.",
  DICOM_DT_NONSTANDARD_OFFSET:
    "Element ({tag}) DT value has a non-standard UTC offset; decoded best-effort, raw preserved.",
  DICOM_UNSUPPORTED_CHARSET:
    "(0008,0005) Specific Character Set value {n} names a defined term this build does not support; decoding text as UTF-8 best-effort. The term is not reproduced here - read the element if you need it.",
  // The tag goes through `renderTag`. The set the caller named is not echoed: the caller has it
  // already, and `Element.specificCharacterSet` names it. See `charsetAssumed`.
  // Stryker disable StringLiteral: static, this registry is built once at import and the mutation run does not reload it; test/dataset/vr/charset-fallback.test.ts holds the message
  DICOM_CHARSET_ASSUMED:
    "Element ({tag}) is the first text value read under the character set DicomParseOptions.fallbackCharacterSet names, because (0008,0005) Specific Character Set is absent or empty for it (or, with fallbackCharacterSetForUnknown, names a term this build does not decode), where PS3.5 would read the default repertoire ISO-IR 6. Every text value read the same way after it reads under that set too; raw bytes preserved. The byte offset locates the element.",
  // Stryker restore StringLiteral
  DICOM_CHARSET_AMBIGUOUS_SEPARATOR:
    "(0008,0005) Specific Character Set value {n} is ambiguous under the active code extensions; decoding text as UTF-8 best-effort.",
  // The three ISO 2022 code-extension codes take a tag and a VR and nothing
  // else. The escape sequence, the set it names and the characters around it
  // are all value bytes, so none of them has a slot here.
  DICOM_CHARSET_ESCAPE_UNDECLARED:
    "Element ({tag}) {vr} value switches character set with an ISO 2022 escape sequence for a set that (0008,0005) Specific Character Set does not declare; decoded in the set the escape sequence names.",
  DICOM_CHARSET_BYTES_UNDECODABLE:
    "Element ({tag}) {vr} value holds bytes no designated character set decodes (an unrecognized escape sequence, a byte with no set designated for it, or a code its set does not define); they read as U+FFFD in the decoded value. Raw bytes preserved.",
  DICOM_CHARSET_EXTENSION_NOT_RESET:
    "Element ({tag}) {vr} value ends a line, a value or a name component without switching back to the (0008,0005) Value 1 character set (PS3.5 6.1.2.5.3); decoded as written, and what follows decodes from Value 1.",
});

/**
 * The substitutions a registry template may take. Every field is structural by
 * construction, and the type is the enforcement: there is no `string` field, so
 * a decoded value cannot be passed to a factory even by accident.
 *
 * @internal
 */
interface WarningTokens {
  /**
   * An 8-hex-char tag this parser composed from the element header's four bytes,
   * checked against PS3.6's element registry before rendering.
   */
  readonly tag?: Tag;
  /** A VR, checked against the closed 34-VR set before rendering. */
  readonly vr?: VR;
  /** A second VR, for the code that reports a dictionary/on-wire divergence. */
  readonly vr2?: VR;
  /**
   * A count, index or byte span **this parser derived**. Never a length or a
   * byte value read verbatim off a header - see the registry's note above; those
   * are bound out of the factory signature instead, because a raw number has
   * neither a shape nor a membership a renderer could test. **Nor one of those
   * shifted by an amount the reader can compute**, which is the same number with
   * an addition in front of it and is what the eighth instance of
   * the diagnostic PHI-residuals defect shipped as.
   */
  readonly n?: number;
  /** A second such number. */
  readonly n2?: number;
}

/**
 * The single construction point for every Tier-2 warning: look the message up
 * in {@link WARNING_MESSAGES} and substitute only checked structural tokens.
 *
 * @internal
 */
function build(
  code: DicomWarningCode,
  position: DicomPosition,
  tokens: WarningTokens = {},
): DicomParseWarning {
  const message = WARNING_MESSAGES[code]
    .replace("{tag}", renderTag(tokens.tag))
    .replace("{vr2}", renderVr(tokens.vr2))
    .replace("{vr}", renderVr(tokens.vr))
    .replace("{n2}", String(tokens.n2 ?? 0))
    .replace("{n}", String(tokens.n ?? 0));
  return { code, message, position };
}

/**
 * Build a `DICOM_MISSING_PREAMBLE` warning. Emitted once per parse when no
 * `DICM` magic is present at offset 128 and `stripPreamble` is `"tolerate"`.
 *
 * @example
 * ```ts
 * const w = missingPreamble({ byteOffset: 0 });
 * ```
 *
 * @internal
 */
export function missingPreamble(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE, position);
}

/**
 * Build a `DICOM_FILE_META_GROUP_LENGTH_MISSING` warning. Emitted when the
 * File Meta group does not start with `(0002,0000)
 * FileMetaInformationGroupLength` - the parser falls back to scanning
 * forward until the first non-`(0002,xxxx)` element.
 *
 * @example
 * ```ts
 * const w = fileMetaGroupLengthMissing({ byteOffset: 132, fileMeta: true });
 * ```
 *
 * @internal
 */
export function fileMetaGroupLengthMissing(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_FILE_META_GROUP_LENGTH_MISSING, position);
}

/**
 * Build a `DICOM_FILE_META_GROUP_LENGTH_MISMATCH` warning. Emitted when
 * `(0002,0000)` declares a byte count that does not match the actual size
 * of the File Meta group; the parser trusts the actual size.
 *
 * ## `{n}` is a raw declared length and it STAYS. The asymmetry is structural
 *
 * {@link oddLengthValuePadded} and {@link nonzeroReservedBytes} lose theirs
 * because the header those numbers come off may itself be four bytes of somebody
 * else's value - a lying Value Length upstream leaves the reader mid-value.
 * **There is no upstream here.** `parseFileMeta` is called exactly once per
 * parse, from `parseDicom`, at the post-`DICM` offset, and it is never nested;
 * `(0002,0000)` is the first element it reads or this code does not fire at all
 * (the absence raises `DICOM_FILE_META_GROUP_LENGTH_MISSING` instead). So
 * `declared` is the Value Field of the group-length attribute itself, read at a
 * structurally determined offset, and no Data Set value can be read into that
 * position. It is the same argument {@link duplicateFileMetaElement} makes for
 * its offset being file-absolute.
 *
 * Measured rather than argued alone: the desynchronized-read sweep over both
 * transfer syntaxes and ten under-declare deltas reaches this code zero times.
 * `{n2}` is `consumedAfterGroupLength`, a byte count this parser kept.
 *
 * @example
 * ```ts
 * const w = fileMetaGroupLengthMismatch({ byteOffset: 132, fileMeta: true }, 200, 208);
 * ```
 *
 * @internal
 */
export function fileMetaGroupLengthMismatch(
  position: DicomPosition,
  declared: number,
  actual: number,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_FILE_META_GROUP_LENGTH_MISMATCH, position, {
    n: declared,
    n2: actual,
  });
}

/**
 * Build a `DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR` warning. The code stays in the
 * registry, but the reader no longer emits it: it used to fire for every `SQ`
 * of undefined length under an Explicit VR transfer syntax, which PS3.5 2026c
 * section 7.1.2 allows ("Undefined Lengths may be used for Data Elements having
 * the Value Representation (VR) Sequence of Items (SQ) and Unknown (UN)"), so
 * every one was a false report. An undefined length the standard does not allow
 * under Explicit VR is refused with a thrown `DICOM_INVALID_FILE_META`, as before.
 *
 * @example
 * ```ts
 * const w = undefinedLengthInExplicitVr({ byteOffset: 512 }, "0040A730");
 * ```
 *
 * @internal
 */
export function undefinedLengthInExplicitVr(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_UNDEFINED_LENGTH_IN_EXPLICIT_VR, position, { tag });
}

/**
 * Build a `DICOM_ODD_LENGTH_VALUE_PADDED` warning. Emitted when an element's
 * declared length is odd and the parser pads forward by one byte to keep
 * cursor alignment.
 *
 * ## 🛑 THE DECLARED LENGTH IS BOUND OUT OF THIS SIGNATURE AND MUST NOT COME BACK
 *
 * This is the code the fifth instance of the diagnostic PHI-residuals defect was
 * measured on, and it rendered **eight consecutive payload bytes in one
 * message** - the worst of the six the item's sweeps found. An `ST` carrier
 * holding `"MR BRAIN SMITHSON "` whose Value Length under-declares by 12
 * desynchronizes the Explicit VR LE reader onto a fabricated header whose
 * declared length happens to be odd, and this message printed `4E495320`
 * (`"IN S"`) in `{tag}` beside the decimal `542003027` (`"SON "`) in `{n}`. At
 * delta -16 the pair is `42204152` (`" BRA"`) and `1213483341` (`"MITH"`).
 *
 * The two halves have **different** remedies, and that is the whole shape of
 * the rule:
 *
 * - `{tag}` survives, because `renderTag` is a **membership** test now - PS3.6's
 *   registry either carries a literal row for the tag or it does not, and
 *   `4E495320` is not one of the 5,221 it does. On a well-formed file the tag a
 *   consumer wants is still printed.
 * - `{n}` cannot survive, because **a raw length has neither a shape nor a
 *   membership to test**. There is no set of "lengths PS3.6 names". So the bound
 *   is the signature, exactly as in {@link itemCrossesSequenceEnd},
 *   {@link nonzeroReservedBytes} and every Tier-3 message in `./fatals.ts`: the
 *   factory cannot be handed the value, so no future call site can put it back
 *   without changing this signature.
 *
 * **What it costs, stated rather than minimized.** On a well-formed file the
 * message no longer says *how* odd the length was. The element is in the Data
 * Set under the tag this message still prints, its `rawBytes` carry the value
 * the length described, and `position.byteOffset` locates the header.
 *
 * @example
 * ```ts
 * const w = oddLengthValuePadded({ byteOffset: 240 }, "00100010");
 * ```
 *
 * @internal
 */
export function oddLengthValuePadded(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED, position, { tag });
}

/**
 * Build a `DICOM_VR_MISMATCH` warning. Emitted when an Explicit VR element's
 * on-wire VR is none of the VRs the data dictionary lists for that tag, so a
 * tag listed as "OB or OW" or "US or SS" takes either without a warning.
 * `dictVR` is the first VR the dictionary lists. The parser trusts the on-wire
 * VR (Postel's Law) but flags the divergence.
 *
 * @example
 * ```ts
 * const w = vrMismatch({ byteOffset: 300 }, "00100010", "PN", "LO");
 * ```
 *
 * @internal
 */
export function vrMismatch(
  position: DicomPosition,
  tag: Tag,
  dictVR: VR,
  fileVR: VR,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_VR_MISMATCH, position, { tag, vr: dictVR, vr2: fileVR });
}

/**
 * Build a `DICOM_PRIVATE_TAG_NO_CREATOR` warning. Emitted when a private
 * element `(gggg,EEFF)` is encountered without a preceding Private Creator
 * `(gggg,00EE)` registration in the same group (PS3.5 §7.8.1).
 *
 * ## 🛑 THE TAG IS BOUND OUT OF THIS SIGNATURE AND MUST NOT COME BACK
 *
 * It shipped here as a `{tag}` slot through `0.0.13` and was measured leaking:
 * an `ST` carrier holding `"MR BRAIN SMITHSON "` whose Value Length
 * under-declares by 12 desynchronizes the Implicit VR LE reader onto a
 * fabricated header at `(4E49,5320)` - `"IN S"` in wire order, four letters from
 * inside the name - and `resolveImplicitVr` calls that odd group a private
 * element, so this message rendered it, because `renderTag` was a shape check
 * then and a shape check cannot refuse a fabricated tag; identical remedy and
 * identical reasoning to {@link nonzeroReservedBytes},
 * {@link itemCrossesSequenceEnd}, {@link duplicateTagInDataSet} and
 * {@link duplicateFileMetaElement}.
 *
 * **What is different here, and it is why this one is a bound rather than a
 * product call.** The other five are bound because their *trigger* implies the
 * header may be fabricated. This code's trigger does not: plenty of conformant
 * senders write a private element with no creator, and on those files the tag
 * was real. The bound holds anyway, from the tag's own class rather than from
 * the trigger - **this code fires only on an ODD group, and an odd group is
 * precisely the class of tag no closed table this library holds can vouch for.**
 * PS3.6's registry is even-group; a `DicomProfile`'s private dictionary is keyed by a
 * creator string this code fires because it does not have. `renderVr` may render
 * a VR because membership in the 34 is checkable; there is no such check
 * available for a private tag, ever.
 *
 * **`renderTag` is a membership test now and would withhold every tag this code
 * could carry, and the signature bound still stands.** The two are not
 * alternatives. A renderer refuses what a published table does not name; the
 * absence of a slot refuses what a future edition might start naming, and it
 * survives a call site being added by someone who has not read this paragraph.
 *
 * **What it costs, stated rather than minimized.** On a well-formed file the tag
 * this message used to carry was the sender's own private tag number, and it is
 * no longer in the message. It has not left the object: the element is in the
 * Data Set under that tag, and `position.byteOffset` - a count this parser kept -
 * locates the header. That is the same trade {@link duplicateTagInDataSet}
 * makes, with the same frame-of-reference caveat on the offset.
 *
 * @example
 * ```ts
 * const w = privateTagNoCreator({ byteOffset: 800 });
 * ```
 *
 * @internal
 */
export function privateTagNoCreator(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_PRIVATE_TAG_NO_CREATOR, position);
}

/**
 * Build a `DICOM_GROUP_LENGTH_IN_DATASET` warning. Emitted when a `(gggg,0000)`
 * Group Length element is encountered outside the File Meta group - the
 * standard retired group-length elements in PS3.5 §7.2 but real-world
 * encoders still emit them.
 *
 * ## The tag is bound out of this signature, and the membership rule is what
 * emptied the slot rather than a judgment taken here
 *
 * `renderTag` renders a tag PS3.6's registry carries a literal row for.
 * Group Length elements were retired, and the registry carries exactly one row
 * ending `0000` - `(0002,0000)` FileMetaInformationGroupLength, which is File
 * Meta and never reaches this code. So **every** tag this slot could ever have
 * rendered was one no closed table names, measured over this repo's own suite:
 * four distinct tags reached it and all four withheld.
 *
 * A slot that can never render is worse than no slot: it invites a future call
 * site to pass a tag and leaves the reader thinking one is available. And the
 * sixteen bits it would carry are not free of the leak this item is about - the
 * element number is a constant of the code, so the whole tag is the group
 * number, off a header a lying Value Length upstream may have fabricated.
 *
 * @example
 * ```ts
 * const w = groupLengthInDataset({ byteOffset: 400 });
 * ```
 *
 * @internal
 */
export function groupLengthInDataset(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_GROUP_LENGTH_IN_DATASET, position);
}

/**
 * Build a `DICOM_NONZERO_RESERVED_BYTES` warning. Emitted when an Explicit
 * VR long-form header has non-zero bytes in its 2-byte reserved field
 * (between VR and the 4-byte length).
 *
 * ## It takes no tag, uniquely among the parser's factories
 *
 * `WarningTokens`' "structural by construction" property has to be kept at the
 * call site wherever the trigger is itself "these bytes are not what they claim
 * to be" - `renderTag` was a shape check when this bound was taken, and a shape
 * check cannot refuse a fabricated tag. **That is exactly this code's trigger**,
 * and the signature bound outlives `renderTag` becoming a membership test. PS3.5 §7.1.2 requires those
 * two bytes to be `0x0000`; a header where they are not may not be a header at
 * all, in which case the four bytes this message would call a tag are four bytes
 * of some element's value.
 *
 * Measured, on a name-bearing payload: an `ST` carrier holding
 * `"MR BRAIN SMITHSON "` whose Value Length under-declares by 6 desynchronizes
 * the reader onto a fabricated header at `(4854,4F53)` - `"THSO"` in wire order,
 * four letters of the surname - and the old message rendered it. An earlier
 * release paid a blocker for the identical mistake in
 * `report.undefinedVrElements[].tag`; the
 * remedy is the same one, and so is the reason it is not a guard: the honestly
 * written case and the fabricated case are indistinguishable here, so the tag is
 * withheld on both rather than on a guess. `position.byteOffset` locates the
 * element and is a count the parser kept.
 *
 * ## 🛑 THE TWO BYTE VALUES ARE BOUND OUT OF THIS SIGNATURE TOO, AND THAT IS THE
 * SIXTH INSTANCE OF THIS ITEM
 *
 * They shipped here through `0.0.14` as `{n}` and `{n2}`, on the reasoning that
 * "an input-derived number is the prescribed shape here, and a re-rendered slice
 * of input is not, however short". **That reasoning was wrong, and it was wrong
 * against this factory's own argument two paragraphs up.** The bytes are not
 * *derived* from input; they *are* input - the two bytes at `headerStart + 6` -
 * and printing them as decimals is a re-encoding a reader reverses by looking at
 * them. The tag was withheld here because the header may not be a header; the
 * reserved pair comes off that same header.
 *
 * Measured on a name-bearing payload, `"MR BRAIN SMITHSON "` under Explicit VR
 * LE: six under-declare deltas each put two letters of the name into this
 * message, `-8` through `-18` (`" N"`, `"SO"`, `"TH"`, `"MI"`, `" S"`, `"IN"`).
 * The shipped PHI detector could not see it - it hunts four-byte windows as tags
 * and as 32-bit decimals and two-byte windows as VRs, and nothing hunted a
 * **single** byte as a decimal. A detector that has never looked for a shape has
 * not cleared it.
 *
 * The endianness paragraph this replaces is retired with the slots: there is no
 * longer a pair to compose, so there is no endianness to pick.
 *
 * @example
 * ```ts
 * const w = nonzeroReservedBytes({ byteOffset: 500 });
 * ```
 *
 * @internal
 */
export function nonzeroReservedBytes(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_NONZERO_RESERVED_BYTES, position);
}

/**
 * Build a `DICOM_UN_PARSED_AS_SQ` warning. Emitted when a `VR=UN` element
 * with undefined length is successfully descended as an Implicit VR LE
 * sequence (the CP-246 fallback).
 *
 * The message says the element *has* `VR=UN` rather than *declared* it, and
 * that distinction is load-bearing on one of the two paths that raise this: an
 * Explicit VR syntax carries `UN` on the wire, but under Implicit VR LE the
 * `UN` is *resolved*, often because the element's Data Set never claimed the
 * private block (PS3.5 section 7.8.1). Saying "declared" there would tell a
 * consumer the sender wrote something it did not.
 *
 * The earlier message printed the literal string `"UN"` in its tag slot,
 * because the descent primitive is handed a byte range rather than a tag. The
 * tag is not unavailable, though: both call sites hold it, so it is threaded
 * through rather than dropped.
 *
 * @example
 * ```ts
 * const w = unParsedAsSq({ byteOffset: 600 }, "0040A730");
 * ```
 *
 * @internal
 */
export function unParsedAsSq(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_UN_PARSED_AS_SQ, position, { tag });
}

/**
 * Build a `DICOM_SQ_NOT_DESCENDED` warning. Emitted when a **defined-length**
 * element whose VR was resolved to `SQ` from the dictionary under Implicit VR LE
 * turns out not to hold a valid `(FFFE,E000)` item stream, so the parser keeps
 * the declared byte range as an opaque value instead of descending it.
 *
 * The asymmetry against Explicit VR is the reason this is a warning rather than
 * the Tier-3 fatal that path raises. Under Explicit VR the sender wrote `SQ` on
 * the wire, so bytes that are not items are a contradiction in the file. Under
 * Implicit VR LE there is no VR on the wire at all: `SQ` is this parser's
 * inference from PS3.6, and a defined length leaves a complete alternative
 * reading (the value is exactly `length` bytes) that undefined length does not.
 * Failing the whole object over an inference the file never made would lose
 * patient, study and modality to recover nothing.
 *
 * It is a warning rather than silence for the opposite reason: an undescended
 * sequence is invisible to `deidentify()`, which recurses only into a sequence
 * whose `items` the parser materialized. A caller that is about to share the
 * file needs to be told the audit did not reach inside this element - and
 * `deidentify()` needs to be told too, which is why it now **empties** such an
 * element rather than passing its bytes through
 * (`DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE`). The warning is what stops that
 * emptying being a silent drop. `RetainSafePrivate` plus a profile used to
 * exempt a private `SQ` from it; it no longer does.
 *
 * **Do not read it as "the sender is at fault".** It usually is, but the same
 * refusal is raised for a *conformant* file whose sequences nest deeper than
 * this library's own `NESTING_DEPTH_LIMIT` - PS3.5 sets no nesting bound, so
 * that limit is ours, not the standard's.
 *
 * **`ds.warnings` is uncapped, and this message is emitted once per refused
 * element**, so a crafted file multiplies its length by an element count the
 * input chooses. That unboundedness is pre-existing and shared with every other
 * parser warning; the length is why this text is kept terse and defers the
 * reasoning to `DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE` and the docs instead of
 * restating it.
 *
 * @example
 * ```ts
 * const w = sqNotDescended({ byteOffset: 320 }, "00081115");
 * ```
 *
 * @internal
 */
export function sqNotDescended(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_SQ_NOT_DESCENDED, position, { tag });
}

/**
 * Build a `DICOM_ITEM_CROSSES_SEQUENCE_END` warning. Emitted when a
 * defined-length `(FFFE,E000)` Item inside a defined-length `SQ` being read **in
 * place** declares a length reaching past the end that `SQ` declared, so the
 * item's value read takes bytes belonging to the enclosing Data Set.
 *
 * PS3.5 2026c section 7.5.2 "Delimitation of The Sequence of Items" makes the
 * `SQ` element's Value Length "the total length resulting from the sequence of
 * zero or more items conveyed by this Data Element"; section 7.5.1 governs the
 * Item's own length field. A malformed file makes the two disagree, and this
 * warning is the disclosure of that disagreement, not a decision about it: the
 * reader follows the Item's field, which is what every released version does.
 *
 * **It does not fire wherever the two merely differ.** `endLimit <
 * buffer.length` is required, so it fires only where the disagreement is
 * consequential - an item reaching into a larger Data Set's bytes. A sequence
 * handed a slice cut at its declared end (`tryParseDefinedLengthSq`,
 * `tryParseUnAsSq`), an undefined-length sequence, and a sequence that is the
 * last thing in its buffer all have nothing to reach into.
 *
 * **Provenance:** both citations are traced, not stated. PS3.5 2026c section
 * 7.5.2's "This length shall include the total length resulting from the
 * sequence of zero or more items conveyed by this Data Element" and section
 * 7.5.1 "Item Encoding Rules" are read from the SHA-pinned `vendor/nema/part05/`
 * and each occurs once in that document. Neither clause says what a decoder must
 * do when the two disagree, so no reading is derived from either: this code only
 * reports the contradiction.
 *
 * ## Slots, and what is input
 *
 * `{tag}` carries the Item tag `FFFEE000`, matching {@link emptyItemInSequence}:
 * a constant this parser recognized, not four bytes echoed back. It is the only
 * slot left.
 *
 * `position.byteOffset` is the item header's offset **in the buffer
 * `parseSequence` was handed**, which is the file for a root-level sequence and
 * the enclosing item's slice for a nested one. It is frame-dependent for the
 * same reason `Element.byteOffset` is, and neither documents a
 * frame-of-reference contract. Measured and pinned rather than described.
 *
 * **🛑 THE ITEM'S DECLARED LENGTH IS BOUND OUT OF THIS SIGNATURE AND MUST NOT
 * COME BACK. A DIAGNOSTIC ABOUT A LENGTH FIELD THAT LIES IS ITSELF A PHI
 * SURFACE.** It shipped here as a `{n}` slot and was refused. The condition that
 * raises this code is precisely "these length fields are not what they claim to
 * be", so the Item's 32-bit Value Length can be four bytes of somebody's value:
 * measured, an item header fabricated over the payload `"SMITHSON"` rendered it
 * as the decimal **1414090067**, `"SMIT"` in wire order, losslessly reversible
 * with one `readUInt32LE` - and it is emitted **above** the truncation guard, so
 * the message reaches `onWarning` on a file the parse then refuses. Identical
 * remedy and identical reasoning to {@link nonzeroReservedBytes}:
 * where `renderTag` and `renderVr` each check membership in a closed set and a
 * raw length has no such set to check, the bound has to be **the signature**
 * rather than a branch. The
 * factory cannot be handed the value, so no future call site can put it back
 * without changing this signature.
 *
 * ## 🛑 THE REMAINING-BYTES COUNT IS BOUND OUT TOO, AND IT IS THE EIGHTH INSTANCE
 *
 * Through `0.0.14` a third parameter carried
 * `Math.max(0, endLimit - cursor.position)` into a `{n2}` slot reading "`{n2}`
 * bytes remained inside the sequence", and both the code comment and a pinning
 * test said it was safe **because the emit site's `endLimit < buffer.length`
 * conjunct bounds it by the buffer**. That defense is retracted.
 *
 * `endLimit` is `valueStart + explicitLength`, the enclosing **sequence's**
 * declared Value Length off its own header, and `cursor.position` is the
 * crossing item's header start plus 8. So the rendered count is that declared
 * length **less the bytes of the sequence already consumed**, and an addition
 * the reader can compute reverses it. Bounding a number's magnitude bounds
 * nothing about its content.
 *
 * **🛑 THE SHIFT IS 8 ONLY WHEN THE CROSSING ITEM IS THE SEQUENCE'S FIRST, AND
 * "LESS 8" AS A UNIVERSAL WAS REFUSED BY A GRADED PASS.** On the first item
 * `itemHeaderStart === valueStart`, so the shift is just the Item header - 8
 * bytes, PS3.5 2026c section 7.1.1's 4-byte tag plus section 7.5.1's 4-byte Item
 * Length. Put one 24-byte item ahead of it and the same fixture renders `20275`
 * against the same declared `20307`, a shift of 32. The reversal is not harder,
 * it is just a different addition: `position.byteOffset` names the item header
 * and the sequence's own start is in the parsed object.
 *
 * **Its pinning test and its defense were both green BY FIXTURE**, which is the
 * transferable half. They only ever fabricated the sequence length out of four
 * **printable** bytes; every such window exceeds 538,976,288, so `endLimit`
 * landed past the buffer and the conjunct refused. A length that big is
 * unreachable by construction, because the buffer has to hold that many bytes -
 * so every fabricated length that reaches this library has zero high-order bytes
 * and a SHORT decimal. Measured on the reachable class, with the parse
 * **surviving** so the message lands on `ds.warnings`: `"SO"` rendered 20299 of
 * a declared 20307, `"ON"` 20039 of 20047, `"TH"` 18508 of 18516, each low pair
 * two letters of a planted surname.
 *
 * The remedy is this signature, for the third time in one lineage: the factory
 * takes no parameter for it, so no call site can put it back. There is no model
 * field carrying the number, so unlike the two `deidentify()` codes nothing
 * publishes it any more. A consumer that wants the remainder has
 * `position.byteOffset` and the parsed sequence.
 *
 * ## Two things it does NOT do
 *
 * **`profiles.strict` does not escalate it.** The `{ strict: true }` option
 * does, through the `makeEmitter` chokepoint, but the preset's escalation list
 * is unchanged: adding a code to a shipped preset moves every `profiles.strict`
 * consumer's parse and is a measured behavior change of its own, not a side
 * effect of adding a code. Pinned by a test.
 *
 * **It is not bounded, and "at most one per sequence" is not a bound.** The
 * shape does hold - an overrunning item consumes to its own declared end and the
 * item loop then exits - but a file is free to carry as many sequences as it can
 * encode, and `ds.warnings` is uncapped. That is the pre-existing,
 * package-wide posture for parser warnings rather than anything new here. Pinned
 * by a test that asserts the growth rather than a cap.
 *
 * @example
 * ```ts
 * const w = itemCrossesSequenceEnd({ byteOffset: 320 }, "FFFEE000");
 * ```
 *
 * @internal
 */
export function itemCrossesSequenceEnd(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_ITEM_CROSSES_SEQUENCE_END, position, { tag });
}

/**
 * Build a `DICOM_EMPTY_ITEM_IN_SEQUENCE` warning. Emitted when an
 * `(FFFE,E000) Item` marker has length 0 - tolerated but flagged
 * as it usually signals a sender bug.
 *
 * @example
 * ```ts
 * const w = emptyItemInSequence({ byteOffset: 700 }, "0040A730");
 * ```
 *
 * @internal
 */
export function emptyItemInSequence(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_EMPTY_ITEM_IN_SEQUENCE, position, { tag });
}

/**
 * Build a `DICOM_PARSE_STOPPED_BEFORE_TAG` warning. Emitted once, by a parse
 * given `DicomParseOptions.stopBeforeTag`, when it reaches the first top-level Data
 * Element whose tag is at or after the one asked for, and stops there. Nothing
 * from that element on is read, so the Dataset holds only the elements before
 * it.
 *
 * @remarks
 * This is the parse doing what it was asked, not a deviation in the file, so it
 * is the one code that is never escalated: `{ strict: true }` and a profile's
 * `escalations` both leave it a warning. A profile may still mark it expected;
 * the parse stops either way.
 *
 * The `{tag}` slot is the tag of the element the parse stopped before, read off
 * the wire and rendered through `renderTag`: a tag PS3.6 carries a literal row
 * for is printed, any other reads as withheld. `position.byteOffset` is that
 * element's header offset, counted by this parser, in the frame the top-level
 * Data Set is read in (the inflated stream under Deflated Explicit VR Little
 * Endian, with `deflated: true`).
 *
 * @example
 * ```ts
 * const w = parseStoppedBeforeTag({ byteOffset: 1024 }, "7FE00010");
 * ```
 *
 * @internal
 */
export function parseStoppedBeforeTag(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_PARSE_STOPPED_BEFORE_TAG, position, { tag });
}

/**
 * Build a `DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED` warning. Emitted when the
 * Item stream of encapsulated Pixel Data `(7FE0,0010)` ends with the bytes being
 * read, after its last whole Item (or before any Item at all), and no Sequence
 * Delimitation Item `(FFFE,E0DD)` was found.
 *
 * @remarks
 * PS3.5 2026c section A.4 ends every encapsulated Pixel Data stream with that
 * Item, so this code cannot fire on a conformant file, and it is safe under the
 * `{ strict: true }` escalation every Tier-2 code takes. The reading is kept
 * (Postel): the Data Set's metadata is intact, and every whole fragment that was
 * read is on the element. What the caller is told is that the fragment list may
 * be short, because nothing in the stream says where the sender meant it to end.
 * A fragment that is itself cut short is not this code: it is the Tier-3
 * `DICOM_INVALID_FILE_META` for a fragment declaring more bytes than remain.
 *
 * **The factory takes a position and nothing else.** The fragments are the
 * sender's encoded pixels, their lengths are 32-bit wire reads and the number of
 * fragments read is a count over input, so none of them has a parameter to
 * travel through. `position.byteOffset` is the byte offset of the Pixel Data
 * element's own header, counted by this parser, in the frame that element was
 * read in.
 *
 * @example
 * ```ts
 * const w = pixelDataFragmentsNotDelimited({ byteOffset: 312 });
 * ```
 *
 * @internal
 */
export function pixelDataFragmentsNotDelimited(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED, position);
}

/**
 * Build a `DICOM_DUPLICATE_TAG_IN_DATA_SET` warning. Emitted by
 * {@link defineElement} when an element is read whose tag the Data Set being
 * built already holds, at the moment the second one replaces the first.
 *
 * ## What it discloses, and why a warning is the whole remedy
 *
 * A parsed Data Set is a `Map<Tag, Element>`. `Map.set` on a key the map
 * already has overwrites in place, so the first element's value leaves the
 * object and nothing in the model records that it was ever there: the survivor
 * looks exactly like an element the sender wrote once. That is a loss a reader
 * cannot detect and a round trip cannot reveal, which is why the disclosure is
 * the fix. **This code decides nothing.** The reading is unchanged, the last
 * element read still wins, and no value is invented for the one that lost.
 *
 * ## Citations, traced rather than stated
 *
 * PS3.5 2026c section 7.1 "Data Elements": "The Data Elements in a Data Set
 * shall be ordered by increasing Data Element Tag Number and shall occur at most
 * once in a Data Set." Section 7.5.1 "Item Encoding Rules" repeats it one level
 * down: within an Item the Data Elements "shall be ordered by increasing Data
 * Element Tag value and appear only once". Both are read from the SHA-pinned
 * `vendor/nema/part05/`, and each sentence occurs exactly once in that document.
 * So this code cannot fire on a conformant file, which is what makes it safe to
 * add under the `{ strict: true }` escalation every Tier-2 code takes.
 *
 * ## Slots, and what is input
 *
 * **🛑 THE TAG IS BOUND OUT OF THIS SIGNATURE AND MUST NOT COME BACK.** The
 * ordinary way a Data Set comes to hold one tag twice is not a sender typing it
 * twice: it is a length field that lies, so bytes inside somebody's value are
 * read as a Data Element header. The four tag bytes are then document content,
 * and `renderTag` was a shape check when this bound was taken, so it could not
 * refuse one. Identical remedy and reasoning to {@link nonzeroReservedBytes} and
 * {@link itemCrossesSequenceEnd}: the bound is the signature, so no future call
 * site can put it back without changing it.
 *
 * The survivor's tag is still reachable, and from the model rather than from a
 * message: `position.byteOffset` is the byte offset the parser counted for the
 * replacing element's header, which is the `Element.byteOffset` the Data Set now
 * carries under that tag. The element that was replaced is gone, and its tag is
 * the survivor's.
 *
 * **🛑 THAT LOOKUP IS ROOT-ONLY, AND SAYING IT UNQUALIFIED IS A DEFECT A GATE
 * ALREADY CAUGHT.** `position.byteOffset` is frame-dependent exactly as
 * `Element.byteOffset` is: file-absolute at the root, relative to the item's own
 * slice inside a defined-length item, with no frame-of-reference contract
 * documented either way. **So it is not a unique key over the object.** A
 * collision inside an item reports an offset a *root* element may also occupy -
 * measured: a `(0010,0020)` collision inside item 0 of `(0040,A730)` reports
 * offset 172, where the root's untouched `(0008,0008)` also sits, so a
 * root-only search names the wrong attribute. `position.contextPath` would
 * disambiguate it and **no parser warning populates it**; giving them one is a
 * package-wide change, not a rider on this code. Both frames are measured and
 * pinned in `test/integration/tag-collision.test.ts` rather than described.
 *
 * ## What it does not do
 *
 * **"Names no tag" holds on the strict channel too.** `{ strict: true }`
 * escalates every Tier-2 code through `makeEmitter`, and the `DicomParseError`
 * it throws carries the same message and no byte of the input (its deprecated
 * `snippet` is always empty). Pinned in `test/integration/tag-collision`.
 *
 * **It is not bounded.** A file may encode as many collisions as it can fit, and
 * `ds.warnings` is uncapped: that is this package's pre-existing, package-wide
 * posture for parser warnings, not something new here.
 *
 * **It does not reach the File Meta group, and the reason that was ever worth
 * saying was WRONG.** `parseFileMeta` accumulates into an array, so nothing is
 * overwritten there - but a repeated `(0002,xxxx)` tag the group models is
 * *projected* by a first-match search and *filtered out* of `extraElements`, so
 * the second copy left the object anyway, with no warning and no residue. That
 * is {@link duplicateFileMetaElement}'s code, not this one, and until it existed
 * this sentence read as an all-clear over the one group that decides how every
 * following byte is read.
 *
 * @example
 * ```ts
 * const w = duplicateTagInDataSet({ byteOffset: 274 });
 * ```
 *
 * @internal
 */
export function duplicateTagInDataSet(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DUPLICATE_TAG_IN_DATA_SET, position);
}

/**
 * Build a `DICOM_DUPLICATE_FILE_META_ELEMENT` warning for a second
 * `(0002,xxxx)` element whose tag `parseFileMeta` projects into a typed
 * {@link FileMeta} field, emitted at the moment the projection is about to drop
 * it.
 *
 * @remarks
 * ## Why the File Meta group needs its own code
 *
 * The File Meta group is not a `Map<Tag, Element>`, so nothing is overwritten
 * there and {@link duplicateTagInDataSet} never fires on it. It is still lossy,
 * by a different route and in the opposite direction. `parseFileMeta` collects
 * every `(0002,xxxx)` element into an array and then projects the eight tags in
 * `MODELED_FM_TAGS` into typed fields with a **first-match** search, while
 * `extraElements` - the verbatim residue that gives the group its byte-exact
 * round trip - is built by **excluding** exactly those eight tags. A second copy
 * of a modeled tag is therefore in neither: not projected, because the first
 * copy already answered, and not preserved, because its tag is modeled. It left
 * the object with no warning and no residue.
 *
 * So the two codes disagree about which copy survives, deliberately, because the
 * two readings do: **the FIRST copy wins in the File Meta group, the LAST read
 * wins in a Data Set**, and neither reading moves. As with its sibling code, nothing is
 * guessed for the copy that lost and no bound is chosen - the remedy is the
 * disclosure and nothing else.
 *
 * `(0002,0010)` Transfer Syntax UID makes this the more dangerous of the two
 * shapes: it is the element that decides how every byte after the group is read,
 * and a second copy carrying a *different* UID selected a different parse of the
 * rest of the file for whoever wrote it. This library reads the first and says
 * so; it does not attempt to decide which the sender meant, because the bytes do
 * not carry that.
 *
 * ## The tag is not in the message, and that is the fifth code to need the bound
 *
 * Identical remedy and reasoning to {@link duplicateTagInDataSet},
 * {@link nonzeroReservedBytes}, {@link itemCrossesSequenceEnd} and
 * `DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE`: the trigger is "a header appeared
 * where the group did not expect one", and a header that should not be there may
 * be composed of somebody's value bytes, so the four tag bytes are input.
 * `renderTag` was a shape check when this bound was taken and could not refuse
 * one; it is a membership test now and would, and the bound stays where it is
 * anyway. The bound is the **factory signature** - position only - so no future
 * call site can put it back without changing it.
 *
 * ## `position.byteOffset` here IS file-absolute, and that is structural
 *
 * The frame-of-reference caveat that {@link duplicateTagInDataSet} carries does
 * not apply. The File Meta group is never nested: `parseFileMeta` is called
 * exactly once per parse, from `parseDicom`, with the whole buffer and the
 * post-`DICM` offset, and there is no item slice anywhere on that path. The
 * offset is the dropped element's own header start, counted from byte 0 of the
 * file. It is **not** the surviving element's offset - the survivor is the
 * earlier copy, so its offset is lower.
 *
 * ## What it does not do
 *
 * It does not fire for a repeated `(0002,xxxx)` tag that is **not** modeled:
 * every copy of those is kept verbatim in `FileMeta.extraElements`, so nothing
 * is dropped and there is nothing to disclose. **What that does NOT mean, and a
 * graded pass refuted the draft that said it did: `encodeFileMeta` re-emits both
 * copies, so this package writes a `(0002,xxxx)` tag twice on such a file.**
 * That is `PRE-EXISTING` and unchanged here, it is not what "the serializer is
 * conservative" covers, and it is tracked separately rather than as a rider on
 * this code - the round-trip promise and the spec-clean promise disagree on exactly
 * this input, and choosing between them is a decision, not a fix.
 *
 * **It does not reach a copy that sits past an honest `(0002,0000)`.** The group
 * loop stops at the declared length when the declaration is consistent, so a
 * second `(0002,0010)` an intermediary appended without updating the group
 * length is never a File Meta element to this parser at all: it is relocated
 * into the main Data Set, silently, on this tree and on every earlier one. Also
 * `PRE-EXISTING`, also tracked separately, and the reason this code is described as
 * covering the group **as the parser delimits it** rather than the group.
 *
 * It does not change which copy is read and it adds no residue, and the
 * `DicomParseError` a `{ strict: true }` escalation throws in its place carries
 * no byte of the input.
 *
 * @example
 * ```ts
 * const w = duplicateFileMetaElement({ byteOffset: 152, fileMeta: true });
 * ```
 *
 * @internal
 */
export function duplicateFileMetaElement(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DUPLICATE_FILE_META_ELEMENT, position);
}

/**
 * Build a `DICOM_PIXEL_DATA_LENGTH_MISMATCH` warning for a defined-length
 * `(7FE0,0010)` element whose declared length does not match
 * `rows × columns × samplesPerPixel × bitsAllocated/8 × numberOfFrames`.
 *
 * @remarks
 * Declared but **not emitted** by this build: no call site exists in `src/`.
 * Kept so the code and its shape stay stable for whatever activates it.
 *
 * **The declared length is bound out of the signature anyway, and "it is not
 * emitted" is the reason to do it now rather than a reason to skip it.** It is a
 * raw 32-bit read off an element header, the same class as
 * {@link oddLengthValuePadded}'s, so a caller that switched this code on
 * would ship the leak already closed one code over - with no call site
 * today, the change costs nothing and no measurement can catch it later.
 * `{n2}` stays: it is `rows x columns x samplesPerPixel x bitsAllocated/8 x
 * numberOfFrames`, a product this parser computes, not a number it reads.
 *
 * @example
 * ```ts
 * const w = pixelDataLengthMismatch({ byteOffset: 1024 }, 524300);
 * ```
 *
 * @internal
 */
export function pixelDataLengthMismatch(
  position: DicomPosition,
  computed: number,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_PIXEL_DATA_LENGTH_MISMATCH, position, {
    n2: computed,
  });
}

/**
 * Build a `DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR` warning. Emitted
 * under Implicit VR LE for a private tag whose creator is registered but
 * whose VR cannot be resolved (an unprofiled parse falls back to UN; an
 * active profile can supply a VR override).
 *
 * **The tag is bound out of this signature for the reason
 * {@link privateTagNoCreator} states, and leaving it here would have made that
 * bound decorative.** Both codes are emitted from the same branch of
 * `resolveImplicitVr` on the same element, so the identical fixture that
 * measured `"IN S"` into `DICOM_PRIVATE_TAG_NO_CREATOR` measured it into this
 * message too, on the same parse. Closing one carrier of a pair is not closing
 * the leak.
 *
 * @example
 * ```ts
 * const w = implicitVrForPrivateTagWithoutVr({ byteOffset: 900 });
 * ```
 *
 * @internal
 */
export function implicitVrForPrivateTagWithoutVr(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR, position);
}

/**
 * Build a `DICOM_PRIVATE_CREATOR_UNKNOWN` warning. Emitted
 * under Implicit VR LE when a parse-time {@link DicomProfile} is active and a
 * private data element carries a registered Private Creator that the profile's
 * private-dictionary overlay does not recognize - the element degrades to the
 * generic `UN` fallback rather than risking a wrong decode.
 *
 * The creator string is **not** a parameter. It reads as a vendor schema
 * identifier and usually is one, but it is an `LO` a sender authored, and this
 * warning fires precisely when no closed set vouches for it. `position` says
 * where to look; the bytes stay on the `(gggg,00EE)` element.
 *
 * **The tag is bound out of this signature too, and it is the one of the three
 * private-tag codes that is bound by ARGUMENT rather than by MEASUREMENT.** It
 * needs an active {@link DicomProfile} and a reserved block to fire at all, so the
 * desynchronized-read sweep in
 * `test/integration/phi-diagnostic-surface.test.ts` does not reach it and no
 * fixture here renders a fabricated tag through it. It is bound because
 * {@link privateTagNoCreator}'s reason is about the tag's *class* and not about
 * the trigger: this code also fires only on an odd group, so no closed table
 * this library holds can vouch for its tag either. Leaving the slot in one of
 * three sibling codes because only two were caught is how a bound becomes a
 * coincidence.
 *
 * @example
 * ```ts
 * const w = privateCreatorUnknown({ byteOffset: 900 });
 * ```
 *
 * @internal
 */
export function privateCreatorUnknown(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_PRIVATE_CREATOR_UNKNOWN, position);
}

/**
 * Build a `DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED` warning. Emitted by
 * `deidentify` when a dataset carries Pixel Data `(7FE0,0010)` and either
 * `(0028,0301)` Burned In Annotation is absent or its value is not `"NO"` - the
 * metadata-only de-identifier cannot inspect or clean pixels (that is deferred to
 * `@cosyte/dicom-pixel`), so it warns rather than silently implying the image is
 * clean (PS3.15 §E.3.1 / §E.3.2 are out of scope here).
 *
 * @example
 * ```ts
 * const w = burnedInAnnotationNotRemoved({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function burnedInAnnotationNotRemoved(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_BURNED_IN_ANNOTATION_NOT_REMOVED, position);
}

/**
 * Build a `DICOM_DEIDENT_FILE_META_REPLACED` warning. Emitted by `deidentify()`
 * when the run dropped at least one non-modeled `(0002,xxxx)` element while
 * rebuilding the File Meta group to describe this de-identifying application
 * (PS3.15 2026c §E.1.1).
 *
 * @remarks
 * **Once per run, and that is the bound.** Every other de-identify diagnostic in
 * this package that names an element is raised per element and is therefore
 * capped, because the element count is chosen by the input. This one is raised
 * from `deidentify()` itself after the group has been rebuilt, so an input
 * carrying ten thousand exotic File Meta elements produces exactly one of these.
 * The per-element record lives on `report.fileMetaElementsDropped`, which IS
 * capped, beside a total that is not.
 *
 * **It fires on a conformant file, and the message is written for that.** A
 * `(0002,0017)` Sending AE Title is a legal File Meta element; so is a
 * `(0002,0102)` Private Information pair. So the message may not lean on "the
 * source was malformed" for its safety, and it names no tag at all. It is also
 * why this code is safe to add: `deidentify()` warnings reach
 * `report.warnings` and are never subject to the parser's `{ strict: true }`
 * escalation, so no conformant file starts throwing because it exists.
 *
 * `position.byteOffset` is `0` and `fileMeta` is `true`: the statement is about
 * the group as a whole, not about an element inside it.
 *
 * @example
 * ```ts
 * const w = fileMetaReplaced({ byteOffset: 0, fileMeta: true });
 * ```
 *
 * @internal
 */
export function fileMetaReplaced(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_FILE_META_REPLACED, position);
}

/**
 * Build a `DICOM_DEIDENT_GROUP_0004_REMOVED` warning. Emitted by `deidentify()`
 * when at least one Data Element whose Group Number is `0004` was removed, which
 * PS3.15 2026c §E.1.1 requires "from any SOP Instance or DICOM File other than a
 * DICOMDIR File".
 *
 * @remarks
 * **Once per run**, for the reason {@link fileMetaReplaced} states: a per-element
 * warning is multiplied by an element count the input picks. The elements are on
 * `report.group0004Removals` (capped) and their true number is on
 * `report.group0004RemovalCount` (not).
 *
 * No tag and no context path. A `(0004,xxxx)` tag is composed from four bytes of
 * the source and a `contextPath` segment from four more, so both belong on the
 * report - whose own docstring lists the fields that are not value-free - rather
 * than in a message a caller is likely to log wholesale.
 *
 * @example
 * ```ts
 * const w = group0004Removed({ byteOffset: 0, fileMeta: false });
 * ```
 *
 * @internal
 */
export function group0004Removed(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_GROUP_0004_REMOVED, position);
}

/**
 * Build a `DICOM_DEIDENT_DICOMDIR_FILE_SET_NOT_DISCHARGED` warning. Emitted by
 * `deidentify()` when the source File Meta declares Media Storage SOP Class UID
 * `1.2.840.10008.1.3.10`, so the group-0004 removal of PS3.15 2026c §E.1.1 does
 * not apply to it.
 *
 * @remarks
 * **The carve-out is one clause of a bullet with three, and this code exists so
 * the run says which two it did not discharge: the two about the File-set.**
 * §E.1.1 continues: a required DICOMDIR "shall either be created from the
 * de-identified DICOM Files it references, or an existing DICOMDIR File shall be
 * de-identifed according to this Profile", and "any existing non-de-identified
 * DICOMDIR File shall be removed from the File-set". This run de-identifies the
 * existing DICOMDIR's records like any other Data Set, and `serializeDicom`
 * rewrites their offsets to where they land; it creates no DICOMDIR from the
 * de-identified files and removes nothing from a File-set, because it has no view
 * of one. The message names exactly those two clauses. Retaining `(0004,xxxx)`
 * while staying silent would let a caller read a File-set-conformant DICOMDIR
 * out of a report that only means "the removal rule was skipped" - the
 * emptied-audit failure this package keeps opening items for.
 *
 * Once per run, no tag, no count. The SOP Class UID in the message is a constant
 * of the code: it is the only value that reaches this branch.
 *
 * @example
 * ```ts
 * const w = dicomdirFileSetNotDischarged({ byteOffset: 0, fileMeta: true });
 * ```
 *
 * @internal
 */
export function dicomdirFileSetNotDischarged(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_DICOMDIR_FILE_SET_NOT_DISCHARGED, position);
}

/**
 * Build a `DICOM_DIRECTORY_OFFSET_UNRESOLVED` warning. Emitted by `parseDicom`
 * for each DICOMDIR offset attribute (`(0004,1200)`, `(0004,1202)`,
 * `(0004,1400)`, `(0004,1420)`) whose non-zero value is not the file offset of
 * an Item of the Directory Record Sequence: inside a record's Data Set, on an
 * Item of a Sequence nested in a record, on the Sequence's own header, or past
 * the end of the file. PS3.3 2026d Table F.3-3 defines each as the offset "of
 * the first byte (of the Item Data Element)" of a Directory Record, so a
 * conformant file never raises it.
 *
 * @remarks
 * No slot: the offset is a raw 32-bit wire read. `position.byteOffset` is the
 * root attribute's element header, or the carrying record's Item tag, in the
 * `"input"` frame; `position.contextPath` is `["00041220", index, tag]` for a
 * record's attribute.
 *
 * @example
 * ```ts
 * const w = directoryOffsetUnresolved({ byteOffset: 480, contextPath: ["00041220", "2", "00041400"] });
 * ```
 *
 * @internal
 */
export function directoryOffsetUnresolved(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DIRECTORY_OFFSET_UNRESOLVED, position);
}

/**
 * Build a `DICOM_DIRECTORY_OFFSET_MALFORMED` warning. Emitted by `parseDicom`
 * for each DICOMDIR offset attribute whose Value Length is not 4: PS3.3 2026d
 * Table F.3-3 makes each one `UL`, VM 1, so an empty value, two bytes or two
 * values name no record.
 *
 * @remarks
 * No slot: the value and its length are both wire reads. Positions as
 * {@link directoryOffsetUnresolved}.
 *
 * @example
 * ```ts
 * const w = directoryOffsetMalformed({ byteOffset: 480, contextPath: ["00041220", "2", "00041400"] });
 * ```
 *
 * @internal
 */
export function directoryOffsetMalformed(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DIRECTORY_OFFSET_MALFORMED, position);
}

/**
 * Build a `DICOM_DIRECTORY_RECORD_REVISITED` warning. Emitted by `parseDicom`
 * when following a `(0004,1400)` or `(0004,1420)` (or `(0004,1200)`) would reach
 * a Directory Record the walk already reached: a record that names itself as its
 * successor, a lower-level offset naming an ancestor, or two offsets naming one
 * record. The record stays in the tree once, the offset is not followed, and the
 * parse finishes.
 *
 * @remarks
 * No slot. Positions as {@link directoryOffsetUnresolved}, naming the attribute
 * whose offset was not followed.
 *
 * @example
 * ```ts
 * const w = directoryRecordRevisited({ byteOffset: 480, contextPath: ["00041220", "2", "00041400"] });
 * ```
 *
 * @internal
 */
export function directoryRecordRevisited(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DIRECTORY_RECORD_REVISITED, position);
}

/**
 * Build a `DICOM_DIRECTORY_OFFSET_DEFLATED` warning. Emitted by `parseDicom`
 * once per DICOMDIR encoded in Deflated Explicit VR Little Endian that carries a
 * non-zero offset: a position inside a deflated stream is not a byte a reader
 * can seek to, so no offset resolves. PS3.10 2026d section 8.6 says "The
 * DICOMDIR File shall use the Explicit VR Little Endian Transfer Syntax", so a
 * conformant DICOMDIR never raises it.
 *
 * @remarks
 * No slot. `position.byteOffset` is where the deflated stream begins in the
 * input, since no byte inside it has a position there.
 *
 * @example
 * ```ts
 * const w = directoryOffsetDeflated({ byteOffset: 190 });
 * ```
 *
 * @internal
 */
export function directoryOffsetDeflated(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DIRECTORY_OFFSET_DEFLATED, position);
}

/**
 * Build a `DICOM_DEIDENT_DATES_NOT_TRANSFORMED` warning. Emitted by
 * `deidentify()` once per run whose `retain` names
 * `RetainLongitudinalTemporalModifiedDates`, on `report.warnings`.
 *
 * @remarks
 * **The declaration this run wrote is half of what PS3.15 2026c §E.3.6 asks
 * for, and this code is the other half said out loud.** §E.3.6 requires that
 * "any dates and times present in the Attributes listed in Table E.1-1 shall be
 * modified" and that "the manner of date modification shall be described in the
 * Conformance Statement". This library resolves the modified-dates column and
 * writes `(0028,0303) = MODIFIED`; it transforms no date and states no
 * Conformance Statement, because PS3.2 Annex N scopes one to a named product
 * and version and a library is neither. So the caller performs the
 * transformation, and an object stamped `MODIFIED` by a caller who shifted
 * nothing is a defect this package cannot detect. Silence there would be the
 * emptied-audit failure: a declaration a recipient acts on and never re-derives.
 *
 * 🛑 **IT BELONGS TO THE DE-IDENTIFY REPORT AND NOT TO `Dataset.warnings`.**
 * The trigger is an option the caller passed, not a deviation in the file, and
 * a Tier-2 code raised for a conformant file would throw for a `{ strict: true }`
 * caller on exactly that file. Nothing here reads the Data Set, so a
 * `{ strict: true }` parse of the same input is byte-for-byte unaffected.
 *
 * Once per run, no tag, no count, no context path: every token in the message is
 * a clause reference or a published option name.
 *
 * @example
 * ```ts
 * const w = datesNotTransformed({ byteOffset: 0, fileMeta: false });
 * ```
 *
 * @internal
 */
export function datesNotTransformed(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_DATES_NOT_TRANSFORMED, position);
}

/**
 * Build a `DICOM_DEIDENT_METHOD_NOT_ADDED` warning for a `(0012,0063)` whose
 * prior value `deidentify()` had to **replace** rather than add to, because the
 * join would not fit the largest Value Length an `LO` can encode.
 *
 * @remarks
 * PS3.15 2026c E.1.1 obliges a de-identifier to insert its method text in, or
 * add it to, `(0012,0063)`. `deidentify()` adds; this code is raised when the
 * value it would have to write is longer than that VR can encode. **The fallback
 * is not a new loss** - it is what every released version did on every file -
 * but it is still a loss, and an audit that reads as a complete provenance chain
 * it did not preserve is the worse half of every leak in this package.
 *
 * **🛑 IT IS NOT "the one shape where `deidentify` cannot add", AND A GRADED PASS
 * REFUTED THAT SENTENCE.** There is a second - a `(0012,0063)` a file encoded
 * under a VR other than `LO` - and it is no longer silent: it raises
 * {@link deidentMethodNotLo}. Read this code as "the length ceiling was
 * reached", never as "every fallback is disclosed"; the two shapes replace for
 * unrelated reasons and a consumer that has to tell them apart can.
 *
 * Truncating the chain instead was refused deliberately: choosing which of the
 * sender's earlier de-identification records to drop is a policy the standard
 * does not state. This package reports rather than invents.
 *
 * **No value, no length, no VR.** The prior text is the file's own, and the
 * length that failed to fit is a count over it. The tag in the message is a
 * constant of this code, like `(7FE0,0010)` in
 * `DICOM_PIXEL_DATA_LENGTH_MISMATCH`, never composed from input.
 *
 * Emitted by `deidentify()` only, so it reaches `report.warnings` and is not
 * subject to the parser's `{ strict: true }` escalation.
 *
 * @example
 * ```ts
 * const w = deidentMethodNotAdded({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function deidentMethodNotAdded(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_NOT_ADDED, position);
}

/**
 * Build a `DICOM_DEIDENT_METHOD_NOT_LO` warning for a `(0012,0063)` the source
 * file encoded under a VR other than `LO`, which `deidentify()` therefore
 * **replaced** rather than added to.
 *
 * @remarks
 * PS3.15 2026c E.1.1 obliges a de-identifier to insert its method text in, or
 * add it to, `(0012,0063)`. `deidentify()` adds - by concatenating `LO` values
 * with the `5CH` delimiter, which is a text operation and only defined for the
 * VR the Data Dictionary gives that tag. Bytes under any other VR are not values
 * this can join into: an `OB` or `UN` value is arbitrary octets, and appending
 * text to it would emit something no receiver can read as either.
 *
 * **So the fallback is deliberate, and it is the DISCLOSURE that is new.** Every
 * released version replaced these bytes with `report.warnings` empty, which is
 * the shape this package keeps opening items for: an audit stamped
 * `(0012,0062) = YES` over a record it silently destroyed. Guessing an encoding
 * for the prior text instead was refused for the reason every other guess in
 * this package is - it reports rather than invents.
 *
 * **A prior value that is empty or padding only is not disclosed**, because
 * nothing was lost: that matches the `LO` path, which raises no
 * `DICOM_DEIDENT_METHOD_PRIOR_RETAINED` for an empty prior either.
 *
 * **No value, no length and NO VR.** The VR is two bytes read out of the file
 * and a fabricated header makes them document content - the shape that rendered
 * four letters of a surname through `DICOM_NONZERO_RESERVED_BYTES`. The tag in
 * the message is a constant of this code. `position.byteOffset` locates the
 * element.
 *
 * Emitted by `deidentify()` only, so it reaches `report.warnings` and is not
 * subject to the parser's `{ strict: true }` escalation.
 *
 * @example
 * ```ts
 * const w = deidentMethodNotLo({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function deidentMethodNotLo(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_NOT_LO, position);
}

/**
 * Build a `DICOM_DEIDENT_METHOD_PRIOR_RETAINED` warning for a `(0012,0063)`
 * whose prior value `deidentify()` **kept** beside the method it recorded.
 *
 * @remarks
 * PS3.15 2026c E.1.1 obliges a de-identifier to insert its method text in, or
 * add it to, `(0012,0063)`, so keeping the sender's earlier record is the
 * conformant act and this code is not a defect report. It is a **disclosure**:
 * `(0012,0063)` is not in Table E.1-1, so no action fired on it, nothing
 * inspected those bytes, and a sender who wrote a name there has that name in
 * output stamped `(0012,0062) Patient Identity Removed = YES`. Before this code
 * existed that happened with `report.warnings` empty and `report.retained` `[]` -
 * **a stamp that outran the redaction**, which is the shape of failure this
 * package has opened items for twice.
 *
 * **Read it as "bytes from the input file are in `(0012,0063)`", never as "the
 * sender wrote something identifying".** De-identifying an object this library
 * already de-identified raises it too: the prior value is then this library's own
 * earlier record, and nothing on the wire distinguishes that from a third party's.
 *
 * **It is not on `report.retained`, deliberately.** That field is the list of
 * Annex E option sets active for the run, typed `DeidentifyOption[]`; a retained
 * `(0012,0063)` is not an option set, and widening the type to carry it would
 * break every consumer that switches over the published option names.
 *
 * **No value, no length, no VR** - the retained text is the file's own, and the
 * tag in the message is a constant of this code rather than composed from input,
 * exactly as in `DICOM_DEIDENT_METHOD_NOT_ADDED`. `position.byteOffset` locates
 * the element.
 *
 * Emitted by `deidentify()` only, so it reaches `report.warnings` and is not
 * subject to the parser's `{ strict: true }` escalation - which is why adding it
 * cannot refuse a conformant file.
 *
 * @example
 * ```ts
 * const w = deidentMethodPriorRetained({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function deidentMethodPriorRetained(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_PRIOR_RETAINED, position);
}

/**
 * Build a `DICOM_DEIDENT_METHOD_VALUE_OVER_LENGTH` warning for a `(0012,0063)`
 * `deidentify()` wrote carrying a Value longer than an `LO` Value may be.
 *
 * @remarks
 * PS3.5 2026c Table 6.2-1's `LO` row is "64 chars maximum", and that row
 * describes a **Value**: `(0012,0063)` is `1-n`, so the bound falls on each
 * value and never on the Value Field. The text this library composes for itself
 * is inside it on all 512 option subsets. Two Values it does **not** compose can
 * be over, and both are written through as given, because splitting or
 * truncating either would invent a de-identification record nobody made:
 *
 *  - a caller's `deidentificationMethod`, whose bytes are the caller's; and
 *  - a value the **source file** already carried, kept because PS3.15 2026c
 *    E.1.1 says a method is "added to" that attribute.
 *
 * **🩺 THE LIKELIEST WRITER OF THE SECOND ONE IS THIS LIBRARY.** Every object
 * any published release de-identified without a caller-supplied method carries a
 * 76-character Value, and re-de-identifying one keeps it. Its **retention** has
 * been disclosed since `DICOM_DEIDENT_METHOD_PRIOR_RETAINED`; its **length** was
 * not disclosed by anything, which is the hole this code closes. The act is
 * unchanged: nothing is shortened, split or truncated, and the two residual
 * tests that pinned the pass-through now pin the disclosure instead.
 *
 * **The measurement is over BYTES and that is a deliberate over-approximation.**
 * No repertoire encodes a character in fewer than one byte, so a Value of 64
 * bytes or fewer can never hold more than 64 characters and this code cannot
 * miss a Value that is genuinely over. **The converse fails whenever a Value's
 * bytes outnumber its counted characters.** PS3.5 2026c §6.2 specifies these
 * lengths "in characters rather than bytes" and excludes Code Extension escape
 * sequences from the count, so a conformant Value of 64 characters can exceed 64
 * bytes and this code fires on it. Read the code as **"a Value in this attribute
 * is over 64 bytes"**, which is what is measured, never as "the attribute is
 * non-conformant".
 *
 * **No value, no length, no count, no origin.** 64 is a constant of the VR; the
 * offending Value's own length is a measurement over input, which is the number
 * the diagnostic PHI-residuals fix bound out of six other messages, and so is a
 * count of how many Values are over. Which Value came from the caller and which
 * from the file is not decidable when the two are equal.
 *
 * **`position.byteOffset` locates the prior element, and is `0` when there was
 * none.** This is the first method code that can be raised on a Data Set with no
 * `(0012,0063)` at all - the other three cannot fire without a prior element -
 * so on the caller route the offset is a sentinel rather than a location, and
 * saying otherwise would be a claim the field cannot support. There is nothing
 * to point at: the over-long bytes are the caller's argument, not the file's.
 *
 * Emitted by `deidentify()` only, so it reaches `report.warnings` and is not
 * subject to the parser's `{ strict: true }` escalation - which is why adding it
 * cannot refuse a conformant file.
 *
 * @example
 * ```ts
 * const w = deidentMethodValueOverLength({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function deidentMethodValueOverLength(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_VALUE_OVER_LENGTH, position);
}

/**
 * Build a `DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED` warning for a
 * `(0012,0064)` De-identification Method Code Sequence whose prior Items
 * `deidentify()` **kept** ahead of the codes it added.
 *
 * @remarks
 * PS3.15 2026c §E.1.1 says the CID 7050 codes for the Profile and Options used
 * "shall be added to" `(0012,0064)`, so keeping a prior de-identifier's Items is
 * the conformant act and this code is a **disclosure**, not a defect report.
 * Neither `(0012,0064)` nor the code attributes inside its Items has a Table
 * E.1-1 row, so the Code Value, Coding Scheme Designator and Code Meaning bytes
 * the sender wrote reach output stamped `(0012,0062) = YES` as written, and no
 * prior code is checked against CID 7050 or any terminology. Silence there would
 * be an audit that reads as a scrub it did not perform.
 *
 * Raised once per run, only when at least one prior Item was kept; a prior
 * `(0012,0064)` with zero Items raises nothing. **Read it as "Items from the
 * input file are in `(0012,0064)`"**: de-identifying an object this library
 * already de-identified raises it too, because nothing on the wire says who
 * wrote an Item.
 *
 * **Not `DICOM_DEIDENT_METHOD_PRIOR_RETAINED` widened.** That code's published
 * meaning names `(0012,0063)`, and a published code never changes meaning.
 *
 * **No value, no count, no VR.** The kept Items are the file's own bytes and
 * their number is a count over input. The tags in the message are constants of
 * this code. `position.byteOffset` locates the source element.
 *
 * Emitted by `deidentify()` only, so it reaches `report.warnings` and is not
 * subject to the parser's `{ strict: true }` escalation.
 *
 * @example
 * ```ts
 * const w = deidentMethodCodesPriorRetained({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function deidentMethodCodesPriorRetained(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_CODES_PRIOR_RETAINED, position);
}

/**
 * Build a `DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED` warning for a
 * `(0012,0064)` the source file carried that was **not a Sequence of Items the
 * parse produced** - encoded under a VR other than `SQ`, or an `SQ` whose items
 * are undefined - and that `deidentify()` therefore replaced with this run's
 * codes alone.
 *
 * @remarks
 * Appending needs Items to append after; bytes that are not Items cannot be
 * added to, and inventing Items out of them would be worse than saying so. The
 * same posture as `DICOM_DEIDENT_METHOD_NOT_LO` for `(0012,0063)`, and a separate
 * code because the attribute and the published meaning differ.
 *
 * **A prior value that is empty or padding only raises nothing**, because nothing
 * was lost.
 *
 * **No value, no length and NO VR.** The VR is two bytes read out of the file and
 * a fabricated header makes them document content. The message names both
 * unreadable shapes, so its wording does not say which one fired.
 * `position.byteOffset` locates the source element.
 *
 * Emitted by `deidentify()` only, so it reaches `report.warnings` and is not
 * subject to the parser's `{ strict: true }` escalation.
 *
 * @example
 * ```ts
 * const w = deidentMethodCodesPriorReplaced({ byteOffset: 4096, fileMeta: false });
 * ```
 *
 * @internal
 */
export function deidentMethodCodesPriorReplaced(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_METHOD_CODES_PRIOR_REPLACED, position);
}

/**
 * Build a `DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED` warning. Emitted by
 * `deidentify()` - never by the parser - when a value the action table resolved
 * to *keep* ends with a complete run of Data Elements that the run would have
 * acted on had they been parsed as attributes (PS3.15 §E.1, §E.3.5).
 *
 * The carrier's tag and VR are this parser's own composed structural fields, and
 * `n` is a count; the hidden tags travel on the report, not through a message.
 *
 * @example
 * ```ts
 * const w = embeddedAttributeRemoved({ byteOffset: 320 }, "00080008", "CS", 1);
 * ```
 *
 * @internal
 */
export function embeddedAttributeRemoved(
  position: DicomPosition,
  tag: Tag,
  vr: VR,
  count: number,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_EMBEDDED_ATTRIBUTE_REMOVED, position, {
    tag,
    vr,
    n: count,
  });
}

/**
 * Build a `DICOM_DEIDENT_PRIVATE_CARRIER_NOT_AUDITABLE` warning. Emitted by
 * `deidentify()` - never by the parser - when a private data element a
 * {@link DicomProfile} vouched for under `RetainSafePrivate` is **removed** because
 * nothing in the run enumerated what its value encodes.
 *
 * ## 🛑 THE CODE IS UNCHANGED AND ITS MEANING IS NOT: "shipped unexamined"
 * BECAME "removed unexamined"
 *
 * Through `0.0.19` this reported a value the run **kept** verbatim, on a file
 * that may be entirely conformant, under `(0012,0062) Patient Identity Removed =
 * YES`. That was a disclosure rather than a remedy and it is not what the run
 * does any more: the instance is removed, named in `report.removedPrivateTags`,
 * and recorded with its reason in `report.unenumerablePrivateRemovals`. The code
 * NAME is deliberately kept, so a consumer narrowing on it keeps compiling and
 * the package's published warning-code set does not move; the message states the
 * outcome outright so that re-reading it is enough.
 *
 * ## Why not one of the two codes below
 *
 * Its siblings report a value this run **emptied** - an element with that tag is
 * still in the output carrying nothing. This one reports an attribute that is
 * **gone**, which is a different fact for a caller diffing an object or
 * reconciling an audit, and the report channels differ with it: those two share
 * {@link UnauditableSequenceFinding}, this one has
 * {@link UnenumerablePrivateRemoval}, which is uncapped where the findings are
 * capped.
 *
 * ## What raises it, and why the predicate has no content test in it
 *
 * PS3.15 2026c section E.3.10 licenses retention for "Private Attributes that
 * are known by the de-identifier to be safe from identity leakage". That is
 * knowledge about **one private attribute**, never about a Data Set nested
 * inside its value - PS3.5 2026c section 7.5.1 says an Item Value "shall contain
 * a DICOM Data Set composed of Data Elements", and PS3.15 section E.1.1 obliges
 * the de-identifier over the Attributes in Table E.1-1 "whether contained in the
 * top level Data Set or embedded in an Item of a Sequence of Items". A value
 * nothing enumerated is therefore not known to be safe, and E.3.10's other
 * branch - "all other Private Attributes shall be removed **or processed in the
 * element-specific manner recommended by Deidentification Action (0008,0307)**"
 * - is the one available here, since `(0008,0307)` is not implemented.
 *
 * **The embedded-attribute scanner's silence is NOT a clearance and this code
 * does not treat it as one.** That scan answers a much narrower question - does
 * this value's tail tile as a Data Element run, **in this file's own transfer
 * syntax**, holding an actionable tag and a byte outside the carrier VR's
 * repertoire - so a nested Data Set written in another transfer syntax, or
 * holding no Table E.1-1 row, passes it untouched on a string carrier as
 * readily as on a binary one. A predicate keyed on "the scanner could not read
 * it" would therefore have left cells silent that leaked, which is measured in
 * `test/integration/deident-private-reservation.test.ts`. The predicate is
 * "this run did not enumerate the value", which is a fact about what the run did
 * rather than an inference from the bytes - so there is no scan, no cost that
 * grows with an attacker-chosen value length, and nothing to be wrong about.
 *
 * **It therefore fires on ordinary, harmless vendor values too, and that is the
 * size of the trade rather than a defect.** A caller who passes
 * `retain: ["RetainSafePrivate"]` and a `DicomProfile` is asking this package to keep
 * values it has no table for, and it keeps only the three it can account for: a
 * value it walked as Data Elements, a Private Creator its dictionary matched,
 * and a zero-length value. Everything else is over-redacted deliberately. It
 * costs nothing on a run without that option, because then no private value is
 * retained at all.
 *
 * **🩺 NO BYTE COUNT, AND THE SHAPE IS COPIED FROM ITS SIBLINGS DELIBERATELY.**
 * `Element.rawBytes.length` equals the Value Length off the element header, and
 * an under-declared length upstream can compose that header out of somebody's
 * value - the measurement that took `{n}` out of {@link sequenceNotAuditable}
 * and {@link undefinedVrNotAuditable}. There is no `renderLength` and
 * there must not be one. `tag` is `renderTag`'s membership test against PS3.6's
 * element registry, which for the private tag every element raising this code
 * carries renders `<withheld>` - so this message names no element number at all,
 * and the byte offset locates it.
 *
 * @example
 * ```ts
 * const w = privateCarrierNotAuditable({ byteOffset: 320 }, "00091001");
 * ```
 *
 * @internal
 */
export function privateCarrierNotAuditable(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_PRIVATE_CARRIER_NOT_AUDITABLE, position, { tag });
}

/**
 * Build a `DICOM_DEIDENT_PRIVATE_DECLARATION_NOT_RESOLVED` warning. Emitted by
 * `deidentify()` - never by the parser - once per Item of Private Data Element
 * Characteristics Sequence (0008,0300) that does not resolve to a block of
 * Private Data Elements reserved in the Data Set being de-identified.
 *
 * @remarks
 * PS3.15 2026c E.3.10 makes the file's own declaration a way an Attribute may be
 * "known by the de-identifier to be safe from identity leakage". An Item that
 * does not resolve establishes no such knowledge, so nothing is retained on its
 * account and the run says so rather than leaving the caller to infer it from an
 * attribute that quietly went missing. The Item may be unresolvable because a
 * Type 1 Value is absent or empty, because Block Identifying Information Status
 * (0008,0303) carries a Value outside the set PS3.3 2026c C.12.1 enumerates,
 * because Private Group Reference (0008,0301) is not the odd group a private
 * block can be reserved in, because a `MIXED` Item carries no usable
 * Nonidentifying Private Elements (0008,0304) list, or because Private Creator
 * Reference (0008,0302) names a creator no block in that Data Set reserves.
 * **The run does not say which**, for the reason below.
 *
 * 🩺 **NO TOKEN OF THE ITEM REACHES THIS MESSAGE, AND THAT IS STRUCTURAL RATHER
 * THAN CAUTIOUS.** Every field that would distinguish the cases is a value the
 * sender wrote: the creator string is an `LO`, the group is a number off the
 * wire, and a status that reaches this code is by construction outside the
 * closed set, so `renderVr`-style membership cannot stand behind it. There is no
 * string parameter for one to travel through, which is the single property that
 * separates the `@cosyte/*` parsers that leak from the ones that do not. The two
 * tags named in the text are constants of this code.
 *
 * **Capped per run** on `DeidentifyContext`, like every other
 * consumer-controlled diagnostic here: an attacker chooses the Item count. The
 * cap bounds what is said and never what is retained, which is nothing either
 * way.
 *
 * @example
 * ```ts
 * const w = privateDeclarationNotResolved({ byteOffset: 220, fileMeta: false });
 * ```
 *
 * @internal
 */
export function privateDeclarationNotResolved(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_PRIVATE_DECLARATION_NOT_RESOLVED, position);
}

/**
 * Build a `DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE` warning. Emitted by
 * `deidentify()` - never by the parser - when an element the run was about to
 * **keep** carries a Sequence of Items it has no materialized `items` for, so
 * there is an item stream the de-identifier cannot walk.
 *
 * **Two producers, and only the first is an `SQ` on the parse tree.**
 *
 * 1. An `SQ` element with no `items`. The parser announces that one first: a
 *    defined-length Implicit VR LE value whose dictionary-resolved `SQ` was not
 *    a valid item stream (`DICOM_SQ_NOT_DESCENDED`).
 * 2. A private element retained under `RetainSafePrivate` whose `DicomProfile` entry
 *    declares it `SQ` while the parse tree says otherwise - `UN` under Implicit
 *    VR LE when the profile did not reach `parseDicom`, or whatever VR the
 *    sender wrote under Explicit VR, where the wire wins.
 *    **That file may be entirely conformant and
 *    raise nothing on `Dataset.warnings` at all**, so do not describe this code
 *    as always following a parse warning.
 *
 * PS3.5 section 7.5.1 says an Item Value is "a DICOM Data Set composed of Data
 * Elements" and PS3.15 section E.1.1 obliges the de-identifier to protect the
 * listed Attributes "whether contained in the top level Data Set or embedded in
 * an Item of a Sequence of Items". Unable to enumerate them, it empties the
 * carrier.
 *
 * **The message names no VR**, because producer 2's whole premise is that the
 * parse tree and the profile disagree about which one it is.
 *
 * **The CP-246 `UN` shape is covered only where producer 2 reaches it**, i.e.
 * only when a profile declared that private attribute a Sequence. It is not
 * covered in general and cannot be: an undefined-length `UN` whose descent was
 * refused keeps `vr === "UN"`, every ordinary `UN` element also has
 * `items === undefined`, and the same test applied to all of them would empty
 * every unknown-VR element in every file. Distinguishing a refused descent from
 * a plain `UN` needs a mark the parser does not currently set. Measured, still
 * leaking outside that route, and disclosed rather than guessed at.
 *
 * **🩺 THE BYTE SPAN IS BOUND OUT OF THIS SIGNATURE, AND IT IS THE SEVENTH
 * INSTANCE OF "A DIAGNOSTIC ABOUT A PHI LEAK IS ITSELF A PHI SURFACE".** Through
 * `0.0.14` this factory took a `byteLength` and rendered it as `{n}`. That
 * number is `Element.rawBytes.length`, which is not a count this parser
 * invented: it EQUALS the Value Length read off the element header, and
 * producer 2's whole premise is that the header may have been composed out of
 * somebody's value by an under-declared length upstream. Measured on a
 * fabricated header whose length field is `"SO\0\0"` - two letters of a planted
 * surname followed by the zero high bytes any reachable length must have - the
 * message printed `20307`, reversible with one `readUInt32LE`. A raw length has
 * neither a shape nor a membership for a renderer to test, so the bound is the
 * absence of the parameter; there is no `renderLength` and there must not be one.
 *
 * `tag` stays and is `renderTag`'s membership test against PS3.6's element
 * registry, which is what keeps the audit useful on a well-formed file.
 * `report.unauditableSequences[].byteLength` still carries the number, on a type
 * whose docs say it is not a value-free surface.
 *
 * @example
 * ```ts
 * const w = sequenceNotAuditable({ byteOffset: 320 }, "00081115");
 * ```
 *
 * @internal
 */
export function sequenceNotAuditable(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE, position, { tag });
}

/**
 * Build a `DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE` warning. Emitted by
 * `deidentify()` - never by the parser - when an element the run was about to
 * **keep** carries an on-wire VR that is not one of the 34 PS3.5 section 6.2
 * defines.
 *
 * PS3.5 2026c section 6.2 requires that "All new VRs defined in future versions
 * of DICOM shall be of the same Data Element Structure as defined in [section
 * 7.1.2] with reserved bytes after the VR and a 32-bit unsigned integer VL". An
 * unrecognized VR is therefore, by the standard's own rule, long-form - while
 * this parser reads it short-form, because it trusts the two on-wire bytes
 * (Postel's Law) and only `LONG_FORM_VRS` takes the long layout. So the bytes
 * this element carries are not a Value Field this library decoded under any VR,
 * and PS3.15 section E.1.1's obligation over what is inside them cannot be
 * discharged attribute by attribute. Emptying is the fail-safe answer.
 *
 * **Neither the tag nor the VR nor the byte count is passed in, and that is the
 * point.** Every other factory in this file names the element by tag because the
 * tag came from a real Data Element header. The condition that raises *this*
 * code is that the header did not: an under-declared Value Length upstream
 * leaves the reader mid-value, so the four tag bytes, the two VR bytes **and the
 * four length bytes** are content out of some element's Value Field. Measured on
 * a synthetic `ST` carrier holding `"MR BRAIN SMITHSON"`, the fabricated tag
 * renders as `48544F53` - four bytes of the surname. `renderTag` was a shape
 * check when that bound was taken and so could not refuse one, unlike
 * `renderVr`, which means this factory is one of the places the "structural by
 * construction" property of {@link WarningTokens} has to be kept by not passing
 * the field at all. It is a membership test now; the signature bound is kept
 * because it does not depend on a table.
 *
 * **🩺 THE LENGTH WAS THE SEVENTH INSTANCE, AND THIS FACTORY IS THE SHARPEST
 * CASE OF IT.** Through `0.0.14` a `byteLength` was passed and rendered as
 * `{n}` - on the one code whose stated reason for withholding tag and VR is that
 * the header may be fabricated. It withheld the two fields a renderer could
 * check and printed the one it could not. `Element.rawBytes.length` EQUALS the
 * declared Value Length, so a fabricated header whose length field reads
 * `"SO\0\0"` published `20307`: two letters of a surname and the zero high bytes
 * every reachable fabricated length carries, reversible with one `readUInt32LE`.
 * `report.undefinedVrElements[].byteLength` still carries the number, on a type
 * documented as not value-free.
 *
 * **That leak was invisible to this package's own PHI detector for its whole
 * life**, because the `length` arm in
 * `test/integration/fatal-diagnostic-surface.test.ts` skipped any rendering
 * under seven digits, and a length a parse can actually reach is short by
 * construction: the buffer has to hold that many bytes, so its high-order bytes
 * are zero. The floor is gone.
 *
 * `byteOffset` locates the element in its place: a count this parser kept, not
 * anything the document said.
 *
 * @example
 * ```ts
 * const w = undefinedVrNotAuditable({ byteOffset: 320 });
 * ```
 *
 * @internal
 */
export function undefinedVrNotAuditable(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE, position, {
    n2: position.byteOffset,
  });
}

/**
 * Build a `DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED` warning. Emitted by
 * `deidentify()` - never by the parser - once per run, when at least one
 * non-private Data Element was removed because this build's PS3.6 2026d
 * registry does not carry its tag and PS3.15 2026d Table E.1-1 does not list
 * it.
 *
 * @remarks
 * **Position only, and the signature is the bound.** The condition that raises
 * this code is "no registry row carries this tag", and four bytes an
 * under-declared length upstream made the reader take as a header satisfy it by
 * construction: measured on the fixture in
 * `test/integration/deident-undefined-vr.test.ts`, the tag `(4854,4F53)` is
 * `"THSO"`, four letters of a surname, and it has no row. So there is no tag, no
 * VR and no context path to pass, the same bound
 * {@link undefinedVrNotAuditable} carries, and no count either, because the
 * total is on the report beside the records. `renderTag` would withhold such a
 * tag as well, but a slot that relies on a table is a slot a future call site
 * can still be handed.
 *
 * **Once per run**, for the reason {@link fileMetaReplaced} states: a
 * per-element warning is multiplied by an element count the input picks. The
 * elements are on `report.unregisteredElementRemovals` (capped, byte offsets
 * only) and their true number is on `report.unregisteredElementRemovalCount`
 * (not capped).
 *
 * It fires on a **conformant** object from a later edition, whose new Standard
 * Attributes this build has no row for, and that is not a defect: the notes to
 * PS3.15 2026d Table E.1-1 name "new Standard Attributes" among the places
 * identifying information may be, so the fail-safe is to remove them and say so.
 * `deidentify()` emits it on `report.warnings` only, never on `Dataset.warnings`,
 * so no `{ strict: true }` parse is affected.
 *
 * @example
 * ```ts
 * const w = unregisteredElementRemoved({ byteOffset: 0, fileMeta: false });
 * ```
 *
 * @internal
 */
export function unregisteredElementRemoved(position: DicomPosition): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED, position);
}

// ---------------------------------------------------------------------------
// VR-decode-time factories.
// ---------------------------------------------------------------------------

/**
 * Build a `DICOM_BOM_IN_TEXT_VR` warning. Emitted when a charset-decoded
 * text value begins with a UTF-8 byte-order mark (`EF BB BF`) - tolerated
 * (the BOM is stripped on decode) but non-conformant per PS3.5 §6.1.2.3.
 *
 * @example
 * ```ts
 * const w = bomInTextVr({ byteOffset: 320 }, "00081030", "LO");
 * ```
 *
 * @internal
 */
export function bomInTextVr(position: DicomPosition, tag: Tag, vr: VR): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_BOM_IN_TEXT_VR, position, { tag, vr });
}

/**
 * Build a `DICOM_TRAILING_NULL_IN_TEXT_VR` warning. Emitted when a text VR
 * that should pad with SPACE (`0x20`) instead carries a trailing NULL
 * (`0x00`) - tolerated (trimmed on decode) per PS3.5 §6.2.
 *
 * @example
 * ```ts
 * const w = trailingNullInTextVr({ byteOffset: 320 }, "00080060", "CS");
 * ```
 *
 * @internal
 */
export function trailingNullInTextVr(position: DicomPosition, tag: Tag, vr: VR): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_TRAILING_NULL_IN_TEXT_VR, position, { tag, vr });
}

/**
 * Build a `DICOM_UI_TRAILING_SPACE` warning. Emitted when a `UI` value is
 * padded with SPACE (`0x20`) instead of the spec-mandated NULL (`0x00`)
 * per PS3.5 §6.2; tolerated (trimmed on decode).
 *
 * @example
 * ```ts
 * const w = uiTrailingSpace({ byteOffset: 132 }, "00080016");
 * ```
 *
 * @internal
 */
export function uiTrailingSpace(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_UI_TRAILING_SPACE, position, { tag });
}

/**
 * Build a `DICOM_NON_ASCII_IN_ASCII_VR` warning. Emitted when a VR defined
 * as the Default Character Repertoire (ASCII) - e.g. `AE CS DA DT TM UI UR
 * DS IS AS` - contains a byte ≥ `0x80`; tolerated (decoded as Latin-1
 * best-effort) per Postel's Law.
 *
 * @example
 * ```ts
 * const w = nonAsciiInAsciiVr({ byteOffset: 200 }, "00080060", "CS");
 * ```
 *
 * @internal
 */
export function nonAsciiInAsciiVr(position: DicomPosition, tag: Tag, vr: VR): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_NON_ASCII_IN_ASCII_VR, position, { tag, vr });
}

/**
 * Build a `DICOM_IS_NONINTEGER_VALUE` warning. Emitted when an `IS`
 * (Integer String) value does not parse to a base-10 integer - the value
 * is surfaced as `null` (never `NaN`-coerced-to-0) with the raw bytes
 * preserved on the Element.
 *
 * @example
 * ```ts
 * const w = isNonintegerValue({ byteOffset: 240 }, "00200013");
 * ```
 *
 * @internal
 */
export function isNonintegerValue(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_IS_NONINTEGER_VALUE, position, { tag });
}

/**
 * Build a `DICOM_DA_LEGACY_FORMAT` warning. Emitted when a `DA` value uses
 * a tolerated non-`YYYYMMDD` form (retired dotted `YYYY.MM.DD`, or a
 * partial/empty date) - decoded best-effort, raw preserved, never thrown.
 *
 * @example
 * ```ts
 * const w = daLegacyFormat({ byteOffset: 260 }, "00080020");
 * ```
 *
 * @internal
 */
export function daLegacyFormat(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DA_LEGACY_FORMAT, position, { tag });
}

/**
 * Build a `DICOM_DT_NONSTANDARD_OFFSET` warning. Emitted when a `DT` value
 * carries a malformed or out-of-range UTC offset suffix - decoded
 * best-effort, raw preserved, never thrown.
 *
 * @example
 * ```ts
 * const w = dtNonstandardOffset({ byteOffset: 280 }, "0040A120");
 * ```
 *
 * @internal
 */
export function dtNonstandardOffset(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_DT_NONSTANDARD_OFFSET, position, { tag });
}

/**
 * Build a `DICOM_UNSUPPORTED_CHARSET` warning. Emitted when `(0008,0005)`
 * Specific Character Set names a defined term this build cannot map to a
 * decoder - text is decoded best-effort as UTF-8 and raw bytes preserved.
 *
 * The term is **not** a parameter, and this is the site that leaked: a
 * `(0008,0005)` value is multi-valued on the backslash, every component is a
 * string a sender authored, and the warning fires precisely when PS3.3's closed
 * table does not recognize one - so there is no spelling left to vouch for it.
 * The **1-based value index** says which component instead, which is enough to
 * find it and carries nothing.
 *
 * @example
 * ```ts
 * const w = unsupportedCharset({ byteOffset: 180, fileMeta: false }, 2);
 * ```
 *
 * @internal
 */
export function unsupportedCharset(position: DicomPosition, valueIndex: number): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_UNSUPPORTED_CHARSET, position, { n: valueIndex });
}

/**
 * Build a `DICOM_CHARSET_ASSUMED` warning. Emitted once, by a parse given
 * `DicomParseOptions.fallbackCharacterSet`, at the first `SH`, `LO`, `UC`, `ST`, `LT`, `UT` or `PN`
 * element it reads under that set because its Data Set declares no `(0008,0005)` of its own (or,
 * with `fallbackCharacterSetForUnknown`, declares one this build does not decode).
 *
 * @remarks
 * This is the parse doing what it was asked, so like `DICOM_PARSE_STOPPED_BEFORE_TAG` it is never
 * escalated: `{ strict: true }` and a profile's `escalations` both leave it a warning. A profile
 * may still mark it expected.
 *
 * Takes a position and the tag only: the `{tag}` slot goes through `renderTag`, and no byte of the
 * value, and not the set the caller named, can reach the message.
 *
 * @example
 * ```ts
 * const w = charsetAssumed({ byteOffset: 320 }, "00100010");
 * ```
 *
 * @internal
 */
export function charsetAssumed(position: DicomPosition, tag: Tag): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_CHARSET_ASSUMED, position, { tag });
}

/**
 * Build a `DICOM_CHARSET_ESCAPE_UNDECLARED` warning. Attached at most once to a
 * decoded text value, under a multi-valued `(0008,0005)`, whose bytes carry a
 * PS3.3 Table C.12-3 or C.12-4 escape sequence for a set no Value of
 * `(0008,0005)` declares. The bytes that sequence governs are decoded in the set
 * it names, because the escape sequence names that set unambiguously; the
 * warning marks the value so a caller can tell it from a conformant one.
 *
 * Takes a position, the tag and the VR only. The escape sequence, the set it
 * names and every character of the value are value bytes, and there is no
 * parameter for one to travel through.
 *
 * @example
 * ```ts
 * const w = charsetEscapeUndeclared({ byteOffset: 320 }, "00100010", "PN");
 * ```
 *
 * @internal
 */
export function charsetEscapeUndeclared(
  position: DicomPosition,
  tag: Tag,
  vr: VR,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_CHARSET_ESCAPE_UNDECLARED, position, { tag, vr });
}

/**
 * Build a `DICOM_CHARSET_BYTES_UNDECODABLE` warning. Attached at most once to a
 * decoded text value, under a multi-valued `(0008,0005)`, where some bytes read
 * as U+FFFD: an ESC that starts no PS3.3 Table C.12-3 or C.12-4 sequence (and the
 * bytes after it up to the next recognized sequence, CR, LF, FF or the end of
 * the value), a GR byte while G1 holds no set, a byte or pair the designated set
 * does not define, or bytes in a set this build has no decoder for. Those bytes
 * are never read under another set; `Element.rawBytes` keeps them unchanged.
 *
 * Takes a position, the tag and the VR only, so no byte of the value can reach
 * the message.
 *
 * @example
 * ```ts
 * const w = charsetBytesUndecodable({ byteOffset: 320 }, "00100010", "PN");
 * ```
 *
 * @internal
 */
export function charsetBytesUndecodable(
  position: DicomPosition,
  tag: Tag,
  vr: VR,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_CHARSET_BYTES_UNDECODABLE, position, { tag, vr });
}

/**
 * Build a `DICOM_CHARSET_EXTENSION_NOT_RESET` warning. Attached at most once to
 * a decoded text value, under a multi-valued `(0008,0005)`, where a line, a
 * value or a `PN` name component ends while G0 still holds a set other than
 * Value 1's (PS3.5 6.1.2.5.3 requires the Value 1 set to be active there). The
 * characters decoded up to that point are kept, and what follows decodes from
 * the Value 1 designations.
 *
 * Takes a position, the tag and the VR only, so no byte of the value can reach
 * the message.
 *
 * @example
 * ```ts
 * const w = charsetExtensionNotReset({ byteOffset: 320 }, "00100010", "PN");
 * ```
 *
 * @internal
 */
export function charsetExtensionNotReset(
  position: DicomPosition,
  tag: Tag,
  vr: VR,
): DicomParseWarning {
  return build(DICOM_WARNING_CODES.DICOM_CHARSET_EXTENSION_NOT_RESET, position, { tag, vr });
}
