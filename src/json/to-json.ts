/**
 * `toDicomJson`: a parsed {@link Dataset} as the DICOM JSON Model of PS3.18 Annex F.
 *
 * @module
 */

import { Buffer } from "node:buffer";

import { type Dataset } from "../dataset/dataset.js";
import { type Element } from "../dataset/element.js";
import {
  decodeText,
  fallbackApplies,
  fallbackOf,
  parseSpecificCharacterSet,
  singleByteSetIn,
  type Fallback,
} from "../dataset/vr/charset.js";
import { decodeSingleByte } from "../dataset/vr/single-byte.js";
import { WITHHELD, renderTag } from "../parser/tokens.js";
import {
  codedError,
  DICOM_JSON_ERROR_CODES,
  DicomJsonError,
  type DicomJsonErrorCode,
} from "./errors.js";
import {
  type DicomJsonAttribute,
  type DicomJsonDataset,
  type DicomJsonPersonName,
  type DicomJsonValue,
  type ToDicomJsonOptions,
} from "./types.js";
import {
  carriesCharset,
  decimalKey,
  isBinaryVr,
  isBulkTag,
  isCharsetVr,
  isDecimalString,
  isIntegerString,
  isMultiStringVr,
  isSingleStringVr,
  isSwappedBinaryVr,
  numberWidth,
} from "./vr.js";
import { bufferOf } from "../dataset/bytes.js";

/** `0xFFFFFFFF` - the undefined-length sentinel (PS3.5 section 7.1.1). */
const UNDEFINED_LENGTH = 0xffffffff;
/** U+FEFF, the byte order mark. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
/** The most bytes a `DS` value holds (PS3.5 section 6.2), and so the most `fromDicomJson` reads. */
const DS_MAX_LENGTH = 16;

function refuse(code: DicomJsonErrorCode, el: Element): never {
  throw new DicomJsonError(code, renderTag(el.tag));
}

/** `text` without the trailing SPACE and NUL padding a value may carry. */
function trimEnd(text: string): string {
  let end = text.length;
  // Stryker disable next-line EqualityOperator: equivalent, at 0 charCodeAt(-1) is NaN, which is no pad
  while (end > 0) {
    const c = text.charCodeAt(end - 1);
    if (c !== 0x20 && c !== 0x00) break;
    end--;
  }
  return text.slice(0, end);
}

/**
 * The element's text: Latin-1 for a Default Repertoire VR, and for a charset VR the text the
 * reader's own decoders give under `(0008,0005)` (a single-byte set's table, with `0x5C` read as
 * its VR reads it, or `decodeText` for `ISO_IR 192`), so the two never disagree.
 * Only Specific Character Sets without code extensions are carried. Bytes the set does not
 * decode are refused, never read as U+FFFD, and a leading byte order mark is kept.
 * `fromDicomJson` reads back each text value it writes through this, so the two directions read
 * text the same way, and refuses bytes a single-byte set does not define with its own code,
 * `undecodable`, since there the text is what the set cannot encode.
 * Under a `fallback` (the `fallbackCharacterSet` option), an element whose Data Set declares no
 * set, or one this build does not decode where the fallback says so, reads under the fallback's.
 *
 * @internal
 * @example
 * ```ts
 * textOf(parseDicom(buf).get("00100020") as Element); // "SYNTHETIC^ID "
 * ```
 */
export function textOf(
  el: Element,
  undecodable: DicomJsonErrorCode = DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE,
  fallback?: Fallback,
): string {
  const bytes = bufferOf(el.rawBytes);
  if (!isCharsetVr(el.vr)) return bytes.toString("latin1");
  const declared = el.specificCharacterSet;
  const terms =
    fallback !== undefined && fallbackApplies(declared, fallback)
      ? fallback.terms
      : (declared ?? []);
  if (!carriesCharset(terms))
    refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_CHARACTER_SET, el);
  const set = singleByteSetIn(terms);
  if (set !== undefined) {
    // A single-byte set reads each byte as one character, or as U+FFFD where it has none. Under
    // JIS X 0201 a 0x5C is YEN SIGN in ST, LT and UT and the Value delimiter elsewhere, as the
    // reader has it.
    const decoded = decodeSingleByte(bytes, set, !isSingleStringVr(el.vr));
    if (decoded.bytesUndecodable) refuse(undecodable, el);
    return decoded.text;
  }
  // UTF-8 drops a leading byte order mark, which the reader sets aside first, so this does too.
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = bom ? bytes.subarray(3) : bytes;
  const text = decodeText(body, terms);
  // Valid UTF-8, and only that, encodes back (as UTF-8, the default) to the same bytes: a real
  // U+FFFD is kept.
  if (!Buffer.from(text).equals(body))
    refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE, el);
  return bom ? `${BYTE_ORDER_MARK}${text}` : text;
}

function personName(el: Element, text: string): DicomJsonPersonName | null {
  const groups = text.split("=");
  // PS3.5 section 6.2: "There shall be no more than two component group delimiters". A fourth
  // group is refused, never dropped.
  if (groups.length > 3) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE, el);
  // `split` returns at least one string, so the first group needs no default.
  const [alphabetic, ideographic = "", phonetic = ""] = groups as [string, ...string[]];
  const out: { Alphabetic?: string; Ideographic?: string; Phonetic?: string } = {};
  if (alphabetic !== "") out.Alphabetic = alphabetic;
  if (ideographic !== "") out.Ideographic = ideographic;
  if (phonetic !== "") out.Phonetic = phonetic;
  return Object.keys(out).length === 0 ? null : out;
}

/**
 * A `DS` or `IS` value as the JSON number of the same decimal value. Only the text's form may
 * change: `"1.0"` is written as `1`. A double that does not hold the text's value exactly (past
 * 2^53, more digits than a double keeps, or past its range) is never written in its place: a `DS`
 * of at most 16 bytes, leading and trailing padding removed, is written as a JSON string of that
 * text, which PS3.18 F.2.3 allows and `fromDicomJson` reads back as the same text; a longer `DS`,
 * and an `IS`, are refused: a double holds every `IS` of the 12 bytes PS3.5 allows it, so only a
 * longer one gets here.
 */
function numberString(
  el: Element,
  text: string,
  valid: (text: string) => boolean,
): number | string | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (!valid(trimmed)) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNREPRESENTABLE_NUMBER, el);
  const n = Number(trimmed);
  if (!Number.isFinite(n) || decimalKey(String(n)) !== decimalKey(trimmed)) {
    // The string is written only where `fromDicomJson` reads it back as this text: a DS of at most
    // the 16 bytes PS3.5 section 6.2 allows it.
    if (el.vr === "DS" && trimmed.length <= DS_MAX_LENGTH) return trimmed;
    refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNREPRESENTABLE_NUMBER, el);
  }
  // `-0` is zero, and JSON writes it as `0`.
  return n === 0 ? 0 : n;
}

function binaryNumbers(el: Element, bytes: Buffer, width: 2 | 4 | 8): number[] {
  if (bytes.length % width !== 0) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE, el);
  const le = el.littleEndian;
  const vr: string = el.vr;
  const out: number[] = [];
  for (let at = 0; at < bytes.length; at += width) {
    let n: number;
    switch (vr) {
      case "US":
        n = le ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at);
        break;
      case "SS":
        n = le ? bytes.readInt16LE(at) : bytes.readInt16BE(at);
        break;
      case "UL":
        n = le ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at);
        break;
      case "SL":
        n = le ? bytes.readInt32LE(at) : bytes.readInt32BE(at);
        break;
      case "FL":
        n = le ? bytes.readFloatLE(at) : bytes.readFloatBE(at);
        break;
      default:
        n = le ? bytes.readDoubleLE(at) : bytes.readDoubleBE(at);
    }
    // JSON writes -0 as 0, which is another FL or FD value: refused, like NaN and the infinities.
    if (!Number.isFinite(n) || Object.is(n, -0)) {
      refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNREPRESENTABLE_NUMBER, el);
    }
    out.push(n);
  }
  return out;
}

function attributeTags(el: Element, bytes: Buffer): string[] {
  if (bytes.length % 4 !== 0) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE, el);
  const le = el.littleEndian;
  const out: string[] = [];
  for (let at = 0; at < bytes.length; at += 4) {
    const group = le ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at);
    const element = le ? bytes.readUInt16LE(at + 2) : bytes.readUInt16BE(at + 2);
    out.push((group * 0x10000 + element).toString(16).toUpperCase().padStart(8, "0"));
  }
  return out;
}

/**
 * `true` for a VR this module writes as `Value`: every string VR, the binary numbers and `AT`.
 * `SV` and `UV` are not among them: a JSON number holds an integer exactly only up to 2^53, and
 * we have not read the form PS3.18 gives them in a pinned copy of it.
 *
 * @internal
 * @example
 * ```ts
 * hasValueForm("PN"); // true
 * hasValueForm("UV"); // false
 * ```
 */
export function hasValueForm(vr: string): boolean {
  return (
    isMultiStringVr(vr) ||
    isSingleStringVr(vr) ||
    numberWidth(vr) !== undefined ||
    vr === "AT" ||
    vr === "PN" ||
    vr === "DS" ||
    vr === "IS"
  );
}

/** The value fields of one scalar element. */
function scalarAttribute(
  el: Element,
  options: ToDicomJsonOptions,
  fallback: Fallback | undefined,
): DicomJsonAttribute {
  const vr = el.vr;
  const bytes = bufferOf(el.rawBytes);
  // An empty value has no form in question, whatever its VR: an empty SV or UV is written too.
  if (bytes.length === 0) return { vr };
  if (isBinaryVr(vr)) {
    if (!el.littleEndian && isSwappedBinaryVr(vr)) {
      refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_BYTE_ORDER, el);
    }
    const uri = options.bulkDataUri?.(el);
    if (uri !== undefined) return { vr, BulkDataURI: uri };
    // Pixel Data and the other bulk values go inline only when the caller asks for it.
    if (isBulkTag(el.tag) && options.inlineBulkData !== true) {
      refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_BULK_DATA_URI_REQUIRED, el);
    }
    return { vr, InlineBinary: bytes.toString("base64") };
  }
  if (!hasValueForm(vr)) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_VR, el);
  const width = numberWidth(vr);
  if (width !== undefined) return { vr, Value: binaryNumbers(el, bytes, width) };
  if (vr === "AT") return { vr, Value: attributeTags(el, bytes) };
  if (isSingleStringVr(vr)) {
    const text = trimEnd(textOf(el, DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE, fallback));
    return text === "" ? { vr } : { vr, Value: [text] };
  }
  const values = textOf(el, DICOM_JSON_ERROR_CODES.DICOM_JSON_MALFORMED_VALUE, fallback)
    .split("\\")
    .map(trimEnd);
  let out: DicomJsonValue[];
  if (vr === "PN") out = values.map((v) => personName(el, v));
  else if (vr === "DS") out = values.map((v) => numberString(el, v, isDecimalString));
  else if (vr === "IS") out = values.map((v) => numberString(el, v, isIntegerString));
  else out = values.map((v) => (v === "" ? null : v));
  // A value of padding alone, or one Person Name with no group, is an empty value.
  if (out.length === 1 && out[0] === null) return { vr };
  return { vr, Value: out };
}

function attributeOf(
  el: Element,
  options: ToDicomJsonOptions,
  fallback: Fallback | undefined,
): DicomJsonAttribute {
  if (el.vr === "SQ") {
    const items = el.items;
    if (items === undefined) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_ELEMENT, el);
    if (items.length === 0) return { vr: "SQ" };
    return { vr: "SQ", Value: items.map((item) => datasetOf(item, options, fallback)) };
  }
  if (el.length === UNDEFINED_LENGTH) {
    // Encapsulated Pixel Data has no inline form in PS3.18 Annex F: it goes out by URI, or not at
    // all. The URI's resource carries the whole fragment stream, as the caller serves it.
    const uri = el.tag === "7FE00010" ? options.bulkDataUri?.(el) : undefined;
    if (uri === undefined) refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_ELEMENT, el);
    return { vr: el.vr, BulkDataURI: uri };
  }
  return scalarAttribute(el, options, fallback);
}

function datasetOf(
  ds: Dataset,
  options: ToDicomJsonOptions,
  fallback: Fallback | undefined,
): DicomJsonDataset {
  const out: Record<string, DicomJsonAttribute> = {};
  // PS3.18 F.2.2 orders the attributes by tag, ascending; the tags are added in that order, and
  // `stringifyDicomJson` writes them so even where JavaScript lists an all-digit tag first.
  // Stryker disable next-line EqualityOperator: equivalent, a Data Set holds each tag once, so no two compare equal
  const elements = [...ds.elements()].sort((a, b) => (a.tag < b.tag ? -1 : 1));
  for (const el of elements) {
    // Group Length (gggg,0000) is left out, as serializeDicom leaves it out (PS3.5 section 7.2).
    if (el.tag.endsWith("0000")) continue;
    // A Specific Character Set we do not carry is refused, whether or not any text follows it,
    // unless the caller's fallback takes its place.
    if (el.tag === "00080005") {
      const declared = parseSpecificCharacterSet(el.rawBytes);
      const replaced = fallback !== undefined && fallbackApplies(declared, fallback);
      if (!replaced && !carriesCharset(declared)) {
        refuse(DICOM_JSON_ERROR_CODES.DICOM_JSON_UNSUPPORTED_CHARACTER_SET, el);
      }
    }
    out[el.tag] = attributeOf(el, options, fallback);
  }
  return out;
}

/**
 * The DICOM JSON Model (PS3.18 Annex F) of a {@link Dataset}: one JSON object whose keys are the
 * tags, eight uppercase hex digits, added in ascending order at every depth as PS3.18 F.2.2 orders
 * them, each with its `vr` and its value as `Value`, `InlineBinary` or `BulkDataURI`. Metadata only: no File Meta Information,
 * which the model does not carry, and no retired Group Length.
 *
 * How each VR is written: text VRs as JSON strings with their padding removed, `null` for an empty
 * value among several; `PN` as an object of `Alphabetic`, `Ideographic` and `Phonetic` groups;
 * `DS`, `IS`, `US`, `SS`, `UL`, `SL`, `FL` and `FD` as JSON numbers, but a `DS` of at most 16
 * bytes whose value no JSON number holds exactly as a JSON string of its text, which PS3.18 F.2.3
 * allows; `AT` as eight hex digits;
 * `SQ` as an array of nested Data Sets; and `OB`, `OD`, `OF`, `OL`, `OV`, `OW` and `UN` as base64
 * `InlineBinary`, or as a `BulkDataURI` where the `bulkDataUri` option gives one. Pixel Data and
 * the other bulk values are written inline only with the `inlineBulkData` option. Encapsulated
 * Pixel Data, which the annex gives no inline form, is written only as the `BulkDataURI` the
 * option gives it. An attribute
 * with an empty value has no value field. Text is decoded through `(0008,0005)` Specific Character
 * Set, by the decoder `Element.value` uses, and `(0008,0005)` is kept as it is. Only one value of
 * the default repertoire, a single-byte `ISO_IR` set or `ISO_IR 192` is carried. With the
 * `fallbackCharacterSet` option, text whose Data Set declares no set (no `(0008,0005)`, or an empty
 * one) is read under the set it names instead of ISO-IR 6, and with
 * `fallbackCharacterSetForUnknown` so is text under a term this build does not decode; no
 * `(0008,0005)` is added to the result.
 *
 * The result is a plain object, and `fromDicomJson` reads it back. Write its text with
 * `stringifyDicomJson`: `JSON.stringify` puts an all-digit tag such as `60000010` before the
 * others, out of the order F.2.2 requires, since JavaScript lists integer keys first.
 *
 * @param ds - The Data Set, usually from `parseDicom`.
 * @param options - Where to hand binary values out as a `BulkDataURI`, and whether bulk values may
 *   go inline.
 * @returns The Data Set as a DICOM JSON object.
 * @throws {DicomJsonError} rather than change or guess a value: `DICOM_JSON_UNSUPPORTED_VR` for `SV`
 *   and `UV` values, whose form we have not read in a pinned copy of PS3.18, `DICOM_JSON_UNSUPPORTED_ELEMENT` for encapsulated Pixel Data the `bulkDataUri` option gives no
 *   URI, or another undefined-length value that is not a read Sequence, `DICOM_JSON_UNSUPPORTED_BYTE_ORDER` for an `OW`, `OF`, `OD`, `OL` or `OV`
 *   value under Explicit VR Big Endian, `DICOM_JSON_UNREPRESENTABLE_NUMBER` for NaN, an infinity, an `FL` or
 *   `FD` negative zero, a `DS` or `IS` value that is not a number, or an `IS` that no JSON number
 *   holds exactly, `DICOM_JSON_MALFORMED_VALUE` for a binary value whose length is not a whole number of values, a
 *   Person Name of more than three groups or text its Specific Character Set does not decode,
 *   `DICOM_JSON_UNSUPPORTED_CHARACTER_SET` for a Specific Character Set of more than one value or one we do
 *   not carry, at any depth, `DICOM_JSON_BULK_DATA_URI_REQUIRED` for a bulk value with no URI and no
 *   `inlineBulkData`, `DICOM_JSON_INVALID_OPTION` for a `fallbackCharacterSet` outside
 *   `FALLBACK_CHARACTER_SETS` or a `fallbackCharacterSetForUnknown` that is not a boolean given with
 *   one, and `DICOM_JSON_CONVERSION_FAILED` for any other error, one the `bulkDataUri` option
 *   threw included.
 * @example
 * ```ts
 * import { parseDicom, stringifyDicomJson, toDicomJson } from "@cosyte/dicom";
 * const json = toDicomJson(parseDicom(buf), {
 *   bulkDataUri: (el) => `https://example.com/bulk/${el.tag}`,
 * });
 * json["00100010"]; // { vr: "PN", Value: [{ Alphabetic: "DOE^JANE" }] }
 * stringifyDicomJson(json);
 * ```
 */
export function toDicomJson(ds: Dataset, options: ToDicomJsonOptions = {}): DicomJsonDataset {
  try {
    const fallback = fallbackOf(
      options.fallbackCharacterSet,
      options.fallbackCharacterSetForUnknown,
    );
    if (fallback === null)
      throw new DicomJsonError(DICOM_JSON_ERROR_CODES.DICOM_JSON_INVALID_OPTION, WITHHELD);
    return datasetOf(ds, options, fallback);
  } catch (err) {
    throw codedError(err);
  }
}
