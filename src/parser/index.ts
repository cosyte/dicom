/**
 * Public parser entry: `parseDicom`.
 *
 * Pipeline:
 *   1. Dual DICOM_EMPTY_INPUT check (raw input + post-normalize).
 *   2. {@link normalizeInput} converts a `Uint8Array` (or the deprecated `ArrayBuffer`)
 *      to a zero-copy `Buffer` view.
 *   3. {@link parsePart10Header} resolves preamble + DICM framing.
 *   4. {@link parseFileMeta} parses the (always Explicit VR LE) File Meta
 *      group.
 *   5. {@link TRANSFER_SYNTAX_PARSERS} dispatches on TS UID;
 *      unsupported UIDs throw `DICOM_UNSUPPORTED_TRANSFER_SYNTAX`, whose message
 *      names the syntax by `Dictionary.uid(uid)?.name` where PS3.6 has one.
 *   6. The chosen strategy returns a `ReadonlyMap<Tag, Element>`.
 *   7. For a DICOMDIR, every Directory Record offset is resolved against the
 *      Items' file offsets and each one that names no record is warned.
 *   8. The result is assembled into a structural {@link Dataset}.
 *
 * A source/vendor `DicomProfile` is wired in through `DicomParseOptions.profile`:
 * its `escalations` / `expectations` reshape Tier-2 emission at the
 * {@link makeEmitter} chokepoint, and its private-dictionary overlay resolves
 * the Implicit VR of vendor private data elements.
 *
 * @module
 */

import { Buffer } from "node:buffer";

import { CompactTable } from "../dataset/compact.js";
import { Dataset, datasetOverTable, setDatasetWarnings } from "../dataset/dataset.js";
import { type Element } from "../dataset/element.js";
import { bufferOf } from "../dataset/bytes.js";
import { type Tag } from "../dictionary/types.js";
import { copyValueBytes } from "./byte-cursor.js";
import { emitDirectoryFindings } from "./directory.js";
import { makeEmitter } from "./emit.js";
import { OFFSET_FRAMES } from "./errors.js";
import { callerMistake, emptyInput, unsupportedTransferSyntax } from "./fatals.js";
import { parseFileMeta } from "./file-meta.js";
import { parsePart10Header } from "./part10-header.js";
import { TRANSFER_SYNTAX_PARSERS } from "./transfer-syntax.js";
import { fallbackStateOf } from "./fallback.js";
import { stopTagNumber } from "./stop.js";
import {
  type FallbackState,
  type OnWarningCallback,
  type ParseContext,
  type DicomParseOptions,
  type StopState,
} from "./types.js";
import { type DicomParseWarning } from "./warnings.js";

/** File Preamble (128 bytes) plus the `DICM` prefix (4 bytes), PS3.10 section 7.1. */
const PREAMBLE_AND_PREFIX_LENGTH = 132;

/**
 * Parse a DICOM Part 10 buffer into a structural {@link Dataset}.
 *
 * Lenient by default: recoverable deviations (missing preamble, File Meta
 * group-length mismatch, odd-length value, etc.) are pushed into
 * `ds.warnings` with stable codes from `DICOM_WARNING_CODES`. Four unrecoverable
 * structural failures throw `DicomParseError`:
 *
 *   - `DICOM_EMPTY_INPUT`: an empty `Uint8Array` (a Node `Buffer` is one).
 *   - `DICOM_NOT_PART_10`: input lacks both `DICM` magic at offset 128 and
 *     a recognizable `(0002,0000)` File Meta Group Length at offset 0.
 *   - `DICOM_INVALID_FILE_META`: File Meta is truncated or `(0002,0010)`
 *     Transfer Syntax UID is missing.
 *   - `DICOM_UNSUPPORTED_TRANSFER_SYNTAX`: Transfer Syntax UID is none of the
 *     supported ones: the four native syntaxes (`1.2.840.10008.1.2`,
 *     `…1.2.1`, `…1.2.2`, `…1.2.1.99`), every encapsulated Pixel Data
 *     syntax PS3.5 2026c section A.4 names (JPEG, JPEG-LS, JPEG 2000, HTJ2K,
 *     RLE, MPEG, HEVC, JPEG XL, Deflated Image Frame, Encapsulated
 *     Uncompressed), and the four JPIP Referenced syntaxes of sections A.6,
 *     A.7, A.11 and A.12. The SMPTE ST 2110 syntaxes and every retired UID
 *     stay refused.
 *
 * An object under a section A.4 syntax is read under Explicit VR Little Endian
 * rules, as A.4 requires: its metadata is fully readable, and its Pixel Data
 * fragments are handed back as opaque, undecoded bytes by
 * {@link readPixelDataFragments}. **No pixel is ever decoded.**
 *
 * An object under a JPIP Referenced syntax is read the same way for metadata:
 * sections A.6 and A.11 make the Data Set Explicit VR Little Endian, and
 * sections A.7 and A.12 deflate that Data Set per RFC 1951, so it is inflated
 * first under the Deflated reader's decompression cap. Its Pixel Data Provider
 * URL (0028,7FE0) is returned as the `UR` element the file carries and is
 * **never fetched, resolved or validated**. The object is read-only here:
 * `serializeDicom` refuses to write the four JPIP syntaxes, and `deidentify`
 * refuses to de-identify an object under one of them.
 *
 * Pass `{ strict: true }` to escalate every Tier-2 warning to a thrown
 * `DicomParseError` carrying the warning code.
 *
 * Pass `{ stopBeforeTag: "7FE00010" }` to stop before Pixel Data and read only
 * the header; `readDicomHeader` does that from a file or a stream without
 * reading the rest of the file at all.
 *
 * @example
 * ```ts
 * import { parseDicom, DICOM_WARNING_CODES, DicomParseError } from "@cosyte/dicom";
 * import { readFileSync } from "node:fs";
 *
 * // Any Uint8Array, a Node Buffer included.
 * const bytes = readFileSync("study.dcm");
 * const ds1 = parseDicom(bytes);
 * const ds2 = parseDicom(new Uint8Array(bytes));
 *
 * // Inspect File Meta + warnings.
 * console.log(ds1.fileMeta?.transferSyntaxUID);
 * for (const w of ds1.warnings) {
 *   if (w.code === DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE) {
 *     console.warn("bare File Meta input at offset", w.position.byteOffset);
 *   }
 * }
 *
 * // Strict mode + onWarning callback.
 * try {
 *   parseDicom(bytes, {
 *     strict: true,
 *     onWarning: (w) => console.error(w.code, "at offset", w.position.byteOffset),
 *   });
 * } catch (err) {
 *   if (err instanceof DicomParseError) {
 *     console.error(err.code, err.byteOffset, err.offsetFrame);
 *   }
 * }
 * ```
 */
export function parseDicom(input: Uint8Array, options?: DicomParseOptions): Dataset;
/**
 * Parse a DICOM Part 10 file held in an `ArrayBuffer`.
 *
 * @deprecated Pass a `Uint8Array` instead: `parseDicom(new Uint8Array(arrayBuffer))`. An
 * `ArrayBuffer` is accepted for one more minor release.
 *
 * @example
 * ```ts
 * import { parseDicom } from "@cosyte/dicom";
 * const ds = parseDicom(new Uint8Array(arrayBuffer));
 * ```
 */
export function parseDicom(input: ArrayBuffer, options?: DicomParseOptions): Dataset;
/** @internal Implementation signature. Public JSDoc lives on the overloads above. */
export function parseDicom(
  input: Uint8Array | ArrayBuffer,
  options: DicomParseOptions = {},
): Dataset {
  return parseDicomStopping(input, options).ds;
}

/**
 * {@link parseDicom}, and whether the parse stopped at `options.stopBeforeTag`. `readDicomHeader`
 * reads this to know a prefix of a file held everything before the stop.
 *
 * @internal
 */
export function parseDicomStopping(
  input: Uint8Array | ArrayBuffer,
  options: DicomParseOptions,
): { readonly ds: Dataset; readonly stopped: boolean } {
  // A malformed stop tag is the caller's mistake and is refused before any byte is read.
  const stop: StopState | undefined =
    options.stopBeforeTag === undefined
      ? undefined
      : { tag: stopTagNumber(options.stopBeforeTag), at: undefined };
  // So is a fallback character set the option does not take.
  const fallback = fallbackStateOf(options);

  // Only a Uint8Array (or the deprecated ArrayBuffer) is read, and its length is the length
  // normalized: a view the types exclude, such as a DataView, is refused as a source.
  if (rawInputIsEmpty(input)) {
    throw emptyInput();
  }

  const buffer = normalizeInput(input);

  // Build ParseContext. `copyValues` defaults to false. `onWarning` is
  // omitted (not set to undefined) per exactOptionalPropertyTypes.
  const warnings: DicomParseWarning[] = [];
  const ctx: ParseContext = buildContext(buffer, options, warnings, stop, fallback);
  const emit = makeEmitter(ctx);

  // Step 1: Detect Part 10 framing (preamble + DICM, with the stripPreamble tri-state).
  const { datasetStart, hadPreamble } = parsePart10Header(buffer, ctx, emit);
  // The root frame's file position. PS3.3 2026d Table F.3-3 counts a DICOMDIR's
  // offsets from the first byte of the File Preamble, so an input with no
  // preamble still counts the 132 bytes it lacks: its byte 0 is file offset 132.
  ctx.frame = { ...ctx.frame, origin: hadPreamble ? 0 : PREAMBLE_AND_PREFIX_LENGTH };

  // Step 2: Parse File Meta (always Explicit VR LE).
  const { fileMeta, fileMetaEnd } = parseFileMeta(buffer, datasetStart, ctx, emit);

  // Step 3: Dispatch on transfer syntax UID.
  const tsUid = fileMeta.transferSyntaxUID;
  const strategy = TRANSFER_SYNTAX_PARSERS[tsUid];
  if (strategy === undefined) {
    // The UID itself is NEVER interpolated, and since the fatal registry it is
    // not even reachable from here: `unsupportedTransferSyntax` takes the UID
    // and renders the PS3.6 registry's own name for it, so a refused syntax
    // such as `SMPTE ST 2110-20 Uncompressed Progressive Active Video` still
    // reads usefully and a UID PS3.6 does not publish reads as nothing at all. The closed-set lookup that used to live at this call
    // site now lives in the factory, where a future call site cannot skip it.
    throw unsupportedTransferSyntax(ctx.frame, fileMetaEnd, tsUid);
  }

  // Step 4: Parse the dataset with the chosen strategy, into the parse's compact table.
  const table = ctx.table as CompactTable;
  const root = table.addRoot(strategy(buffer, fileMetaEnd, ctx, emit));
  table.finish();
  // Under `{ copyValues: true }` no value may stay a view of the caller's buffer, so the table
  // reads from a copy of it instead; an inflated Data Set is the parse's own already.
  if (ctx.copyValues && table.source === buffer) table.source = copyValueBytes(buffer);
  const ds = new Dataset({
    fileMeta,
    warnings: NO_WARNINGS,
    elements: NO_ELEMENTS,
    freezeWithWarnings: true,
  });
  datasetOverTable(ds, table, root);

  // Step 5: a DICOMDIR's Directory Record offsets, resolved once here so every
  // one that names no record reaches `ds.warnings` and `onWarning`. A parse that
  // stopped at `stopBeforeTag` skips it: the records its offsets name may lie
  // past the stop, unread, and `ds.warnings` ends with the stop warning.
  if (stop?.at === undefined) {
    emitDirectoryFindings(
      ds,
      { origin: hadPreamble ? 0 : PREAMBLE_AND_PREFIX_LENGTH, fileMetaEnd },
      emit,
    );
  }

  setDatasetWarnings(ds, ctx.warnings);
  return { ds, stopped: stop?.at !== undefined };
}

/** The warnings and elements the root is built with, before the table and the warnings are set. */
const NO_WARNINGS: readonly DicomParseWarning[] = [];
const NO_ELEMENTS: ReadonlyMap<Tag, Element> = new Map();

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function rawInputIsEmpty(input: Uint8Array | ArrayBuffer): boolean {
  // Anything but bytes, a string included, is refused rather than encoded into bytes: a Part 10
  // file is binary, and any text encoding of it would be a guess.
  if (!(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
    throw callerMistake("INPUT_INVALID");
  }
  return input.byteLength === 0;
}

function normalizeInput(input: Uint8Array | ArrayBuffer): Buffer {
  if (input instanceof Uint8Array) return bufferOf(input);
  return Buffer.from(input);
}

function buildContext(
  buffer: Buffer,
  options: DicomParseOptions,
  warnings: DicomParseWarning[],
  stop: StopState | undefined,
  fallback: FallbackState | undefined,
): ParseContext {
  const fields: Omit<ParseContext, "onWarning" | "profile" | "stop"> = {
    // The root frame. Every nested frame is entered from here by a swap that
    // moves the bytes and the name together; see `ParseFrame`.
    frame: { buffer, name: OFFSET_FRAMES.INPUT },
    strict: options.strict === true,
    stripPreamble: options.stripPreamble ?? "tolerate",
    warnings,
    creators: new Map(),
    encodingContextStack: ["Root"],
    nestingDepth: 0,
    copyValues: options.copyValues === true,
    table: new CompactTable(options.copyValues === true),
  };
  // The stop is set only when asked for, so a full parse's loops see `undefined` and skip it.
  const stopped: Omit<ParseContext, "onWarning" | "profile"> =
    stop !== undefined ? { ...fields, stop } : fields;
  // A fallback character set is what the root reads under until a `(0008,0005)` says otherwise.
  const base: Omit<ParseContext, "onWarning" | "profile"> =
    fallback !== undefined ? { ...stopped, fallback, currentCharset: fallback.terms } : stopped;
  // Thread the source/vendor profile through when supplied; omit the key
  // entirely otherwise (exactOptionalPropertyTypes).
  const withProfile: Omit<ParseContext, "onWarning"> =
    options.profile !== undefined ? { ...base, profile: options.profile } : base;
  if (options.onWarning !== undefined) {
    const onWarning: OnWarningCallback = options.onWarning;
    return { ...withProfile, onWarning };
  }
  return withProfile;
}
