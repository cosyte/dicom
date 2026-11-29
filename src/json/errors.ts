/**
 * Error taxonomy for the DICOM JSON Model converters, `toDicomJson` and `fromDicomJson`.
 *
 * The converters refuse rather than guess. Every case the JSON Model (PS3.18 Annex F) cannot carry
 * without changing the value, and every case whose JSON form we could not confirm against the
 * standard, throws one of these codes:
 *
 *   - `DICOM_JSON_UNSUPPORTED_VR` - the element's VR is `SV` or `UV` with a `Value`, or one PS3.5 does not
 *     define. A JSON number holds an integer exactly only up to 2^53, and the 64-bit integer VRs
 *     hold integers up to 2^63 and 2^64: we do not write their values as JSON until we have read
 *     the form PS3.18 Annex F gives them in a copy of PS3.18 pinned in this repository.
 *     `fromDicomJson` takes them as bytes by `BulkDataURI`.
 *   - `DICOM_JSON_UNSUPPORTED_ELEMENT` - an element whose value the model cannot hold as metadata: an
 *     encapsulated (undefined-length) Pixel Data fragment stream the `bulkDataUri` option gave no
 *     URI for (PS3.18 Annex F has no inline form for one), an undefined-length `UN` value the
 *     reader could not read as a Sequence, or a Sequence the reader did not descend.
 *   - `DICOM_JSON_UNSUPPORTED_BYTE_ORDER` - a binary value whose bytes would need swapping between Explicit
 *     VR Big Endian and the base64 of an `InlineBinary` (`OW`, `OF`, `OD`, `OL`, `OV`). PS3.18
 *     F.2.7 defers the `InlineBinary` form to PS3.19, which names no byte order, so we refuse them
 *     under Big Endian. `toDicomJson` refuses them there by URI too; `fromDicomJson` swaps bulk
 *     data fetched by URI, which PS3.18 section 8.7.3.3.1 serves in Little Endian.
 *   - `DICOM_JSON_UNREPRESENTABLE_NUMBER` - a number one side cannot carry exactly: NaN, an infinity or
 *     negative zero in `FL` or `FD` (JSON writes `-0` as `0`), a `DS` or `IS` value that is not a
 *     number, an `IS` whose decimal value a JSON number does not hold (past 2^53, or more digits
 *     than a double keeps; a `DS` there is written as a JSON string, unless its text is longer
 *     than the 16 bytes PS3.5 allows), an `IS` string, given or
 *     fetched, past the range of its VR, a number whose `DS` or `IS` text would be too long for
 *     its VR, or an `FL` number float32 does not hold, past its range or below its smallest
 *     normal value.
 *   - `DICOM_JSON_MALFORMED_VALUE` - a value not well formed for its VR: a binary value, or bulk data fetched
 *     for a VR of numbers or, under Explicit VR Big Endian, for `OW`, `OF`, `OD`, `OL` or `OV`,
 *     whose length is not a whole number of values, a `DS` or `IS` JSON string or text fetched by
 *     `BulkDataURI` that is not one or is longer than its VR allows, a Person Name with more than
 *     three component groups, text bytes its Specific Character Set does not decode, or text for
 *     `fromDicomJson`, given or fetched, holding a control character its VR does not allow
 *     (PS3.5 section 6.2: none but TAB, LF, FF and CR in `LT`, `ST` and `UT`, none at all
 *     elsewhere, and so never ESC).
 *   - `DICOM_JSON_INVALID_JSON` - the input to `fromDicomJson` is not a DICOM JSON Model object we read: a key
 *     that is not eight hex digits, a File Meta `(0002,xxxx)` or item delimitation `(FFFE,xxxx)`
 *     tag, a tag in group `0001`, `0003`, `0005` or `0007`, which PS3.5 section 7.8.1 says
 *     shall not be used, an attribute with no `vr`, a value of the wrong JSON type for its VR, an attribute with
 *     more than one of `Value`, `InlineBinary` and `BulkDataURI`, an `InlineBinary` on a VR that is
 *     not binary, a `BulkDataURI` on a VR PS3.18 F.2.2 does not name, or a delimiter inside one value
 *     (a backslash in a multi-valued string or a Person Name, an `=` in a Person Name group).
 *   - `DICOM_JSON_BULK_DATA_UNRESOLVED` - a `BulkDataURI` that no `resolveBulkData` option resolved.
 *   - `DICOM_JSON_BULK_DATA_URI_REQUIRED` - `toDicomJson` met a bulk value (Pixel Data, Float and Double
 *     Float Pixel Data, Overlay Data, Waveform Data, Spectroscopy Data, Encapsulated Document) that
 *     the `bulkDataUri` option gave no URI for, and the `inlineBulkData` option was not set.
 *   - `DICOM_JSON_VR_MISMATCH` - the Data Set `fromDicomJson` wrote reads back with another VR than the JSON
 *     gives: under Implicit VR Little Endian the VR is not written, and the reader takes the one
 *     PS3.5 and the dictionary give the tag, or `UN` for a private one.
 *   - `DICOM_JSON_UNSUPPORTED_CHARACTER_SET` - a Data Set, at any depth, whose Specific Character Set has
 *     more than one value or names a set other than the default repertoire, a single-byte
 *     `ISO_IR` set or `ISO_IR 192` (so no ISO 2022 code extensions, and no `GB18030` or `GBK`);
 *     or text `fromDicomJson` does not encode: a character outside 7-bit ASCII under a set other
 *     than the default repertoire, `ISO_IR 100` and `ISO_IR 192`, one that set cannot hold, or
 *     text that does not read back as itself. `fromDicomJson` reads every text value it writes
 *     back through the reader's decoder, which reads a byte its set does not define as U+FFFD:
 *     so under the default repertoire (ISO-IR 6) any character past U+007F is refused, under
 *     `ISO_IR 100` the C1 code points U+0080 to U+009F are, and under `ISO_IR 192` a lone
 *     surrogate is.
 *   - `DICOM_JSON_UNSUPPORTED_TRANSFER_SYNTAX` - `fromDicomJson` was asked for a Transfer Syntax other than
 *     Implicit VR Little Endian, Explicit VR Little Endian, Explicit VR Big Endian or Deflated
 *     Explicit VR Little Endian.
 *   - `DICOM_JSON_VALUE_TOO_LONG` - a value too long for the Value Length Field its VR is written with.
 *   - `DICOM_JSON_NESTING_TOO_DEEP` - `fromDicomJson` was given Sequences nested more than 64 deep, past
 *     what `parseDicom` reads back.
 *   - `DICOM_JSON_INVALID_OPTION` - `toDicomJson` was given a `fallbackCharacterSet` that is not a term of
 *     `FALLBACK_CHARACTER_SETS`, or a `fallbackCharacterSetForUnknown` that is not a boolean or
 *     comes without a `fallbackCharacterSet`. The value is not echoed, and the tag is withheld.
 *   - `DICOM_JSON_CONVERSION_FAILED` - any other error inside a converter, a callback's own included: no
 *     error but a `DicomJsonError` leaves either one, and the error it replaces is not kept,
 *     since its message could hold a value.
 *
 * The message is built only from the code and fixed text, plus a tag rendered through
 * `renderTag`, which names only a tag PS3.6 registers one at a time. No value, no private tag and
 * no byte of the input reaches it, so it is safe to log.
 *
 * @module
 */

import { WITHHELD } from "../parser/tokens.js";

/**
 * Stable string codes `toDicomJson` and `fromDicomJson` may throw. Narrow on
 * {@link DicomJsonError.code} to react to a specific refusal.
 *
 * @example
 * ```ts
 * import { DICOM_JSON_ERROR_CODES } from "@cosyte/dicom";
 * DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_VR; // "DICOM_JSON_UNSUPPORTED_VR"
 * ```
 */
export const DICOM_JSON_ERROR_CODES = Object.freeze({
  DICOM_JSON_UNSUPPORTED_VR: "DICOM_JSON_UNSUPPORTED_VR",
  DICOM_JSON_UNSUPPORTED_ELEMENT: "DICOM_JSON_UNSUPPORTED_ELEMENT",
  DICOM_JSON_UNSUPPORTED_BYTE_ORDER: "DICOM_JSON_UNSUPPORTED_BYTE_ORDER",
  DICOM_JSON_UNREPRESENTABLE_NUMBER: "DICOM_JSON_UNREPRESENTABLE_NUMBER",
  DICOM_JSON_MALFORMED_VALUE: "DICOM_JSON_MALFORMED_VALUE",
  DICOM_JSON_INVALID_JSON: "DICOM_JSON_INVALID_JSON",
  DICOM_JSON_BULK_DATA_UNRESOLVED: "DICOM_JSON_BULK_DATA_UNRESOLVED",
  DICOM_JSON_BULK_DATA_URI_REQUIRED: "DICOM_JSON_BULK_DATA_URI_REQUIRED",
  DICOM_JSON_UNSUPPORTED_CHARACTER_SET: "DICOM_JSON_UNSUPPORTED_CHARACTER_SET",
  DICOM_JSON_UNSUPPORTED_TRANSFER_SYNTAX: "DICOM_JSON_UNSUPPORTED_TRANSFER_SYNTAX",
  DICOM_JSON_VALUE_TOO_LONG: "DICOM_JSON_VALUE_TOO_LONG",
  DICOM_JSON_VR_MISMATCH: "DICOM_JSON_VR_MISMATCH",
  DICOM_JSON_NESTING_TOO_DEEP: "DICOM_JSON_NESTING_TOO_DEEP",
  DICOM_JSON_INVALID_OPTION: "DICOM_JSON_INVALID_OPTION",
  DICOM_JSON_CONVERSION_FAILED: "DICOM_JSON_CONVERSION_FAILED",
} as const);

/**
 * Discriminant for {@link DicomJsonError.code}.
 *
 * @example
 * ```ts
 * import type { DicomJsonErrorCode } from "@cosyte/dicom";
 * const code: DicomJsonErrorCode = "DICOM_JSON_BULK_DATA_UNRESOLVED";
 * ```
 */
export type DicomJsonErrorCode =
  (typeof DICOM_JSON_ERROR_CODES)[keyof typeof DICOM_JSON_ERROR_CODES];

/** The fixed text of each code. Nothing read from the input is ever added to it but a rendered tag. */
function messageOf(code: DicomJsonErrorCode): string {
  switch (code) {
    case "DICOM_JSON_UNSUPPORTED_VR":
      return "The element's VR has no DICOM JSON form we write: SV and UV values are refused until we read their form in a pinned copy of PS3.18, since a JSON number holds an integer exactly only up to 2^53, and a VR PS3.5 does not define has none.";
    case "DICOM_JSON_UNSUPPORTED_ELEMENT":
      return "The element's value cannot be held as DICOM JSON metadata: an encapsulated fragment stream with no BulkDataURI, an undefined-length value that is not a Sequence, or a Sequence that was not read.";
    case "DICOM_JSON_UNSUPPORTED_BYTE_ORDER":
      return "An OW, OF, OD, OL or OV value under Explicit VR Big Endian is refused: PS3.18 Annex F leaves the byte order of its InlineBinary open.";
    case "DICOM_JSON_UNREPRESENTABLE_NUMBER":
      return "A number cannot be carried exactly: NaN, an infinity or an FL or FD negative zero, a DS or IS value that is not a number, an IS value a JSON number does not hold exactly, one too long for its VR, or an FL value outside float32's normal range.";
    case "DICOM_JSON_MALFORMED_VALUE":
      return "A value is not well formed for its VR: a binary length that is not a whole number of values, a DS or IS string, given or fetched, that is not one or is too long, a Person Name with more than three component groups, text its Specific Character Set does not decode, or a control character the VR does not allow.";
    case "DICOM_JSON_INVALID_JSON":
      return "The input is not a DICOM JSON Model object of the shape PS3.18 Annex F gives, or one value holds a delimiter its VR splits on.";
    case "DICOM_JSON_BULK_DATA_UNRESOLVED":
      return "A BulkDataURI was not resolved to bytes by the resolveBulkData option.";
    case "DICOM_JSON_BULK_DATA_URI_REQUIRED":
      return "A bulk value such as Pixel Data is not written inline unless the inlineBulkData option is set: give it a URI through the bulkDataUri option.";
    case "DICOM_JSON_UNSUPPORTED_CHARACTER_SET":
      return "The Specific Character Set is not one we carry: only one value, the default repertoire, a single-byte ISO_IR set or ISO_IR 192, with no code extensions; and text outside 7-bit ASCII is written only under the default repertoire, ISO_IR 100 and ISO_IR 192, and only where it reads back as the same text.";
    case "DICOM_JSON_UNSUPPORTED_TRANSFER_SYNTAX":
      return "fromDicomJson writes only Implicit VR Little Endian, Explicit VR Little Endian, Explicit VR Big Endian and Deflated Explicit VR Little Endian.";
    case "DICOM_JSON_VALUE_TOO_LONG":
      return "A value is too long for the Value Length Field of its VR.";
    case "DICOM_JSON_VR_MISMATCH":
      return "The written Data Set reads back with another VR than the JSON gives: under Implicit VR Little Endian the reader takes the VR PS3.5 and the dictionary give the tag, and UN for a private one.";
    case "DICOM_JSON_NESTING_TOO_DEEP":
      return "Sequences are nested more than 64 deep, past what parseDicom reads.";
    case "DICOM_JSON_INVALID_OPTION":
      return "An option is not a value the converter takes: fallbackCharacterSet must be a term of FALLBACK_CHARACTER_SETS, and fallbackCharacterSetForUnknown a boolean given with it.";
    case "DICOM_JSON_CONVERSION_FAILED":
      return "The conversion failed with an error no other code names, such as one a callback threw; that error is not kept, since its message could hold a value.";
  }
}

/**
 * Thrown by `toDicomJson` and `fromDicomJson` when a value cannot cross between the Part 10 model
 * and the DICOM JSON Model without being changed or guessed at. Never carries a value, so it is
 * safe to log: `tag` is the element's tag only when PS3.6 registers it one at a time, and
 * `"<withheld>"` otherwise.
 *
 * @example
 * ```ts
 * import { parseDicom, toDicomJson, DicomJsonError } from "@cosyte/dicom";
 * try {
 *   toDicomJson(parseDicom(buf));
 * } catch (err) {
 *   if (err instanceof DicomJsonError && err.code === "DICOM_JSON_UNSUPPORTED_ELEMENT") {
 *     // an encapsulated Pixel Data stream: hand it out as a BulkDataURI instead
 *   }
 * }
 * ```
 */
export class DicomJsonError extends Error {
  public readonly code: DicomJsonErrorCode;
  /** The element's tag when PS3.6 registers it one at a time, otherwise `"<withheld>"`. */
  public readonly tag: string;

  /**
   * Construct a new `DicomJsonError`. `renderedTag` must already have gone through `renderTag`.
   *
   * @internal
   */
  public constructor(code: DicomJsonErrorCode, renderedTag: string) {
    super(`[${code}] ${messageOf(code)} Tag: ${renderedTag}.`);
    this.name = "DicomJsonError";
    this.code = code;
    this.tag = renderedTag;
  }
}

/**
 * `err` when it is a {@link DicomJsonError}, otherwise a `DICOM_JSON_CONVERSION_FAILED` one in its place, so
 * that nothing else leaves a converter. The error replaced is dropped: its message could hold a
 * value.
 *
 * @internal
 */
export function codedError(err: unknown): DicomJsonError {
  if (err instanceof DicomJsonError) return err;
  return new DicomJsonError(DICOM_JSON_ERROR_CODES.DICOM_JSON_CONVERSION_FAILED, WITHHELD);
}
