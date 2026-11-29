/**
 * `serializeDicom` - the Part 10 writer (the conservative half of
 * Postel's Law).
 *
 * Takes a {@link Dataset} (from `parseDicom`, or hand-built) and emits a
 * DICOM Part 10 byte stream, writing the Data Set as it was read unless asked
 * to normalize it:
 *
 *   1. 128-byte zero preamble + `DICM` magic (PS3.10 §7.1).
 *   2. File Meta group `0002`, always Explicit VR LE, with a correct
 *      `(0002,0000)` group length - see {@link encodeFileMeta}.
 *   3. The dataset body, in the dataset's own transfer syntax (**no
 *      transcode**): Implicit VR LE; Explicit VR LE/BE; for the Deflated
 *      syntax, an Explicit VR LE body run through RFC 1951 raw deflate
 *      (`zlib.deflateRawSync`), symmetric to the parser's `inflateRawSync`; and
 *      for every Transfer Syntax PS3.5 2026c section A.4 names (the generated
 *      list the parser dispatches), an Explicit VR LE body whose top-level
 *      Pixel Data is an encapsulated fragment stream (see `./encapsulated.ts`).
 *
 * Written as read by default: the Data Sets keep the order they were read in,
 * an odd-length value keeps its length, and a retired `(gggg,0000)` group
 * length is kept while it still states its group's length. With `normalize`:
 * scalar values are padded to even length on write (PS3.5 §6.2); retired
 * `(gggg,0000)` group-length elements are omitted from the dataset (PS3.5 §7.2);
 * the Data Elements of the root Data Set, and of every Sequence Item the writer
 * can walk, are emitted in ascending tag order (PS3.5 2026c §7.1 / §7.5.1, see
 * `./order.ts`), with Items kept in their order and no value byte changed. In
 * both: short/long-form headers are chosen by VR (PS3.5 §7.1.2);
 * encapsulated-pixel-data fragments pass through byte-for-byte (§A.4), and
 * under a section A.4 syntax a top-level Pixel Data that is not a fragment
 * stream section A.4 allows is refused, never repaired. A DICOMDIR's Directory
 * Record offsets are recomputed against the bytes written, and one that cannot
 * be tied to a record is refused (see `./directory.ts`).
 *
 * The normalized ordering has limits, stated with it. A tag repeated inside an Item is
 * kept (both copies, in source order), so such output still breaks PS3.5 2026c
 * PS3.5 §7.1's "at most once". A Sequence that cannot be walked, one nested past
 * `NESTING_DEPTH_LIMIT`, one whose parsed `items` do not match its bytes, and
 * any `UN`-carried Sequence (under Implicit VR LE that includes a private
 * Sequence inside an Item, even one a `DicomProfile` resolved to `SQ`, since a
 * default read resolves its tag to `UN`) are emitted as read, unordered. An
 * element whose own bytes do not show where a reader ends it (an
 * undefined-length `UN` the parser could not read as a Sequence, a value
 * missing its Sequence Delimitation Item) is written after the ascending rest of
 * its Data Set, since a reader would take whatever followed it into its value.
 * So is a Sequence nested past the bound, other than a defined-length one under
 * Implicit VR LE, since seeing where a reader ends it would take the walk past
 * the bound. An element the parser relocated because a length lied is ordered
 * where it was placed.
 *
 * @module
 */

import { Buffer } from "node:buffer";

import { zlibModule } from "../builtins.js";
import { type Dataset } from "../dataset/dataset.js";
import { DIRECTORY_TAGS, isDicomdir } from "../dataset/directory.js";
import { type Element, elementWasRead } from "../dataset/element.js";
import { ENCAPSULATED_TRANSFER_SYNTAX_UIDS } from "../dictionary/generated/encapsulated-transfer-syntaxes.js";
import { type Tag } from "../dictionary/types.js";
import { PLACED_TAGS, rewriteDirectoryOffsets, type PlacedElement } from "./directory.js";
import { type BodyEncoding, tagParts, writeDatasetElement } from "./element.js";
import { encapsulatedPixelData, PIXEL_DATA } from "./encapsulated.js";
import { DicomSerializeError, SERIALIZE_ERROR_CODES } from "./errors.js";
import { encodeFileMeta } from "./file-meta.js";
import { type ElementEmission, emissionOf, tagNumber } from "./order.js";
import { bufferOf } from "../dataset/bytes.js";

/** Directory Record Sequence `(0004,1220)`. */
const RECORD_SEQUENCE: Tag = DIRECTORY_TAGS.RECORD_SEQUENCE;

const TS_IMPLICIT_LE = "1.2.840.10008.1.2";
const TS_EXPLICIT_LE = "1.2.840.10008.1.2.1";
const TS_EXPLICIT_BE = "1.2.840.10008.1.2.2";
const TS_DEFLATED_LE = "1.2.840.10008.1.2.1.99";

/** Map a native transfer syntax UID to the body element encoding it uses. */
const BODY_ENCODING: Readonly<Record<string, BodyEncoding>> = {
  [TS_IMPLICIT_LE]: "implicit",
  [TS_EXPLICIT_LE]: "explicitLE",
  [TS_EXPLICIT_BE]: "explicitBE",
  // Deflated TS body is Explicit VR LE before compression (PS3.5 Annex A.5).
  [TS_DEFLATED_LE]: "explicitLE",
};

/**
 * Every Transfer Syntax UID PS3.5 2026c section A.4 names: the generated list
 * `parseDicom` dispatches to its Explicit VR LE reader, so the writer accepts
 * exactly the set the reader reads. Section A.4 makes the whole Data Set
 * Explicit VR Little Endian.
 */
const ENCAPSULATED_SYNTAXES: ReadonlySet<string> = new Set(ENCAPSULATED_TRANSFER_SYNTAX_UIDS);

/** The 128-byte File Preamble plus the `DICM` prefix (PS3.10 §7.1). */
const PREAMBLE_LENGTH = 132;

/** Write the 128-byte zero preamble and the `DICM` magic (PS3.10 §7.1) at the start of `out`. */
function writePreamble(out: Buffer): void {
  out.fill(0x00, 0, 128);
  out.write("DICM", 128, "ascii");
}

/** One root Data Element as the body writes it. */
interface Planned {
  readonly tag: number;
  readonly el: Element;
  /** The bytes that stand in for `el.rawBytes`, in the same representation; unset for `pixelData`. */
  readonly rawBytes: Buffer | undefined;
  /** The whole on-wire top-level Pixel Data a section A.4 syntax writes, in place of the element. */
  readonly pixelData: readonly Buffer[] | undefined;
  /** How many bytes the element is written as. */
  readonly length: number;
  /** `true` when an odd-length value is padded to even length on write. */
  readonly pad: boolean;
  readonly placements?: ElementEmission["placements"];
}

/** A Data Set body as the elements to write in order, and their total length. */
interface BodyPlan {
  readonly elements: readonly Planned[];
  readonly length: number;
}

/** `true` when `planned` is in non-descending Tag order, so a stable sort would leave it as it is. */
function ascending(planned: readonly Planned[]): boolean {
  for (let i = 1; i < planned.length; i++) {
    if ((planned[i] as Planned).tag < (planned[i - 1] as Planned).tag) return false;
  }
  return true;
}

/**
 * Plan the dataset body (every element except retired group lengths) under
 * `encoding`, in ascending tag order (PS3.5 2026c §7.1), whatever order the
 * `Dataset` holds them in. Each `SQ` has the Data Sets of the Items it can walk
 * ordered the same way (see {@link emissionOf}). An element whose own bytes do
 * not show where a reader ends it follows the ascending rest, in the
 * `Dataset`'s order. The input `Dataset` is read, never changed.
 *
 * The plan is measured, not written: {@link writeBody} writes it into the one
 * output buffer, so a value is copied once, from the `Dataset`'s own bytes into
 * the output. Everything that refuses an element throws here, before any
 * output exists.
 *
 * `pixelData`, when given, is the whole on-wire top-level Pixel Data element a
 * section A.4 syntax writes (see {@link encapsulatedPixelData}); it ends on its
 * own Sequence Delimitation Item, so it is placed by its tag like any other.
 */
function planBody(
  ds: Dataset,
  encoding: BodyEncoding,
  normalize: boolean,
  pixelData?: readonly Buffer[],
  placed?: Map<Tag, PlacedElement>,
): BodyPlan {
  // PS3.5 §7.2: under `normalize`, omit retired (gggg,0000) group-length
  // elements on write. Written as read, one is kept while it still states the
  // length of its group (see `groupLengthsThatHold`). (File Meta group lengths
  // are handled separately and never appear in the dataset element map.)
  const all = ds.elements();
  const kept = normalize
    ? all.filter((el) => tagParts(el.tag).element !== 0x0000)
    : groupLengthsThatHold(all, encoding);
  const closed: Planned[] = [];
  let open: Planned[] | undefined;
  for (let i = 0; i < kept.length; i++) {
    const el = kept[i] as Element;
    if (pixelData !== undefined && el.tag === PIXEL_DATA) {
      const length = pixelData.reduce((n, part) => n + part.length, 0);
      closed.push({
        tag: tagNumber(el.tag),
        el,
        rawBytes: undefined,
        pixelData,
        length,
        pad: true,
      });
      continue;
    }
    // Only a DICOMDIR's Directory Record Sequence is asked where its Items land.
    const emission = emissionOf(
      el,
      encoding,
      placed !== undefined && el.tag === RECORD_SEQUENCE,
      normalize,
    );
    const rawBytes = emission.rawBytes ?? bufferOf(el.rawBytes);
    const pad = padsOnWrite(el, normalize);
    const length = writeDatasetElement(el, encoding, rawBytes, undefined, 0, pad);
    const entry: Planned = {
      tag: tagNumber(el.tag),
      el,
      rawBytes,
      pixelData: undefined,
      length,
      pad,
      placements: emission.placements,
    };
    if (emission.closed) closed.push(entry);
    else (open ??= []).push(entry);
  }
  // Stable, so two model elements with one tag keep their relative order; an
  // already ascending run is left as it is, which is what the sort would do.
  // Written as read, nothing moves, so no element can be placed where a reader
  // would take what follows it into its value.
  let elements: Planned[];
  if (normalize) {
    if (!ascending(closed)) closed.sort((a, b) => a.tag - b.tag);
    elements = open === undefined ? closed : [...closed, ...open];
  } else {
    elements = asRead(kept, closed, open);
  }
  let start = 0;
  for (let i = 0; i < elements.length; i++) {
    const entry = elements[i] as Planned;
    if (placed !== undefined && PLACED_TAGS.has(entry.el.tag)) {
      placed.set(entry.el.tag, {
        el: entry.el,
        start,
        length: entry.length,
        placements: entry.placements,
      });
    }
    start += entry.length;
  }
  return { elements, length: start };
}

/**
 * `true` when `el`'s value is padded to even length as it is written: always
 * under `normalize`, and otherwise for every value built in code (a value
 * `deidentify` replaced, a hand-built `Element`), so only a value the parser
 * read at an odd length is written at that length.
 */
function padsOnWrite(el: Element, normalize: boolean): boolean {
  return normalize || !elementWasRead(el);
}

/** The planned entries of `kept` back in `kept`'s order, from the two runs they were split into. */
function asRead(
  kept: readonly Element[],
  closed: readonly Planned[],
  open: readonly Planned[] | undefined,
): Planned[] {
  if (open === undefined) return [...closed];
  const byElement = new Map<Element, Planned>();
  for (const entry of closed) byElement.set(entry.el, entry);
  for (const entry of open) byElement.set(entry.el, entry);
  return kept.map((el) => byElement.get(el) as Planned);
}

/**
 * `elements` with every retired group length `(gggg,0000)` left out that no
 * longer states the length of its group as written: the sum of the encoded
 * lengths of the group's other elements. One read from a file and not changed
 * since still does, and is kept; one whose group a change such as `deidentify`
 * made shorter or longer would be a false statement in the output, so it is
 * dropped. A value that is not one 32-bit unsigned integer is dropped too.
 */
function groupLengthsThatHold(elements: readonly Element[], encoding: BodyEncoding): Element[] {
  const lengths = new Map<number, number>();
  let any = false;
  for (const el of elements) {
    const { group, element } = tagParts(el.tag);
    if (element === 0x0000) {
      any = true;
      continue;
    }
    const length = writeDatasetElement(
      el,
      encoding,
      bufferOf(el.rawBytes),
      undefined,
      0,
      padsOnWrite(el, false),
    );
    lengths.set(group, (lengths.get(group) ?? 0) + length);
  }
  if (!any) return [...elements];
  return elements.filter((el) => {
    const { group, element } = tagParts(el.tag);
    if (element !== 0x0000) return true;
    const raw = bufferOf(el.rawBytes);
    if (raw.length !== 4) return false;
    const stated = encoding === "explicitBE" ? raw.readUInt32BE(0) : raw.readUInt32LE(0);
    return stated === (lengths.get(group) ?? 0);
  });
}

/** Write a planned body into `out` from `at`, in order. */
function writeBody(out: Buffer, plan: BodyPlan, encoding: BodyEncoding, at: number): void {
  let p = at;
  const elements = plan.elements;
  for (let i = 0; i < elements.length; i++) {
    const entry = elements[i] as Planned;
    if (entry.pixelData !== undefined) {
      for (const part of entry.pixelData) {
        part.copy(out, p);
        p += part.length;
      }
    } else {
      writeDatasetElement(entry.el, encoding, entry.rawBytes as Buffer, out, p, entry.pad);
      p += entry.length;
    }
  }
}

/**
 * Options for {@link serializeDicom}. Omit a key rather than passing `undefined`.
 *
 * @example
 * ```ts
 * import { parseDicom, serializeDicom, type SerializeDicomOptions } from "@cosyte/dicom";
 * const options: SerializeDicomOptions = { normalize: true };
 * const out = serializeDicom(parseDicom(buf), options);
 * ```
 */
export interface SerializeDicomOptions {
  /**
   * `true` to normalize the Data Set as it is written: every Data Set in
   * ascending tag order, odd-length values padded to even length, and retired
   * `(gggg,0000)` group lengths left out. Off by default: the writer then
   * writes the Data Set as it was read. See {@link serializeDicom}.
   */
  readonly normalize?: boolean;
}

/**
 * Serialize a {@link Dataset} to DICOM Part 10 bytes, writing the Data
 * Set as it was read unless `options.normalize` asks for it to be normalized.
 *
 * The dataset's transfer syntax is preserved (no transcoding) and pixel-data
 * fragments are written back byte for byte. Pure function: the input `Dataset`
 * is never mutated.
 *
 * **As read, the default.** Every Data Set, the root and every Item's, is
 * written in the order it was read; a value the parser read at an odd length
 * is written at that length, while a value built in code (one `deidentify`
 * replaced, a hand-built `Element`) is padded to even length; and a retired group length `(gggg,0000)` is kept
 * while it still states the length of its group as written. One whose group a
 * change made shorter or longer (`deidentify` removing an element, say) would
 * be false in the output, and is left out. So `parseDicom(serializeDicom(ds))`
 * reads every element back where `ds` had it.
 *
 * **Normalized, with `{ normalize: true }`.** Every Data Set is written in
 * ascending tag order (PS3.5 2026c §7.1, §7.5.1): the root, and the Data Set of
 * every Item in every Sequence the writer can walk on the wire, at every depth
 * up to `NESTING_DEPTH_LIMIT`. Items stay in their order (PS3.5 2026c §7.5) and
 * no value changes; only whole element spans move, and only where the parsed
 * `items` match the bytes, so the output reads back as the source did. Odd-length
 * root values are padded to even length (PS3.5 §6.2) and retired group lengths
 * are left out (PS3.5 §7.2). Limits:
 * a tag repeated inside an Item is kept twice, in source order, so that output
 * still breaks PS3.5 2026c §7.1's "at most once"; a Sequence whose Item stream
 * cannot be walked to exactly its end, one nested past the bound, one whose
 * `items` do not match its bytes (a Sequence the parser did not descend, for
 * one), and any `UN`-carried Sequence (under Implicit VR LE that includes a
 * private Sequence inside an Item, even one a `DicomProfile` resolved to `SQ`, since
 * a default read resolves its tag to `UN`) are written as read, unordered; an
 * element whose own bytes do not show where a reader ends it (an
 * undefined-length `UN` the parser could not read as a Sequence, or a value
 * missing its Sequence Delimitation Item) is written after the ascending rest
 * of its Data Set, because a reader takes what follows it into its value, and
 * so is a Sequence nested past the bound (other than a defined-length one under
 * Implicit VR LE), whose end the writer would have to walk past the bound to
 * see; and an element the parser relocated because a length lied is ordered
 * where it was placed, since ordering cannot recover an order the source
 * destroyed.
 *
 * **In both modes** the 128-byte preamble is written as zeros (the model does
 * not keep the one read), the File Meta group is rebuilt in ascending tag order
 * with a correct `(0002,0000)` group length (see {@link encodeFileMeta}), and a
 * value past 65,534 bytes in a VR with a 16-bit Value Length Field is written
 * as `UN` (PS3.5 2026c section 6.2.2), padded.
 *
 * **Encapsulated objects.** Under every Transfer Syntax PS3.5 2026c section A.4
 * names (JPEG, JPEG-LS, JPEG 2000, HTJ2K, RLE and the rest: the list `parseDicom`
 * reads), the File Meta Transfer Syntax UID is kept, the Data Set is written as
 * Explicit VR Little Endian, and the top-level Pixel Data `(7FE0,0010)` is
 * written as `OB` of undefined length: the input's Basic Offset Table Item and
 * fragment Items byte for byte and in order, then a zero-length Sequence
 * Delimitation Item. Nothing is decoded, transcoded or re-framed, and no offset
 * table is interpreted or rebuilt. The limit sits with it: a top-level Data Set
 * that section A.4 does not allow is refused with
 * `DICOM_SERIALIZE_INVALID_ENCAPSULATED_PIXEL_DATA` rather than repaired, which includes a
 * fragment stream `parseDicom` read with `DICOM_PIXEL_DATA_FRAGMENTS_NOT_DELIMITED`,
 * an odd Item Length, an empty fragment, native or absent top-level Pixel Data,
 * and Float or Double Float Pixel Data. Pixel Data nested in a Sequence Item is
 * written as read.
 *
 * **DICOMDIR offsets.** For a `Dataset` whose File Meta Media Storage SOP Class
 * UID is `1.2.840.10008.1.3.10`, `(0004,1200)`, `(0004,1202)` and each Directory
 * Record's `(0004,1400)` and `(0004,1420)` are written as the byte offset, from
 * the first preamble byte of the output, of the Directory Record each named when
 * the file was read (PS3.3 2026d Table F.3-3), whatever moved it: the rebuilt
 * File Meta group, the ascending order above, or `deidentify()`. A record is the
 * Item of the Directory Record Sequence `(0004,1220)` whose `Item.fileOffset`
 * the offset equals; nothing is found by scanning for an Item tag. A zero offset
 * is written as zero. Limits: the retired MRDR offset `(0004,1504)` is written as
 * read, and nothing checks record keys or `(0004,1202)` against the root chain.
 *
 * **Input contract.** The writer is designed for a {@link Dataset} produced by
 * `parseDicom`: it relies on the parser's `Element.rawBytes` representation
 * (value-only for scalars and Implicit-LE defined-length `SQ`; full on-wire span
 * for Explicit `SQ`, undefined-length spans, encapsulated Pixel Data, and the
 * `UN`/CP-246 fallbacks). A hand-built `Dataset` must follow the same
 * convention for its bytes to be encoded correctly.
 *
 * **Round-trip scope.** `parseDicom(out)` re-reads to a dataset that is equal
 * over the *modeled* surface (every dataset element + the typed
 * {@link "../dataset/file-meta".FileMeta} fields plus any non-modeled File Meta
 * elements preserved on `extraElements`), not a byte-exact copy of the original
 * file: the preamble and the File Meta group are written as described above in
 * both modes, and under `normalize` the Data Sets are ordered, odd-length values
 * are padded even, and retired `(gggg,0000)` group lengths are dropped.
 *
 * @throws {DicomSerializeError} with code `DICOM_SERIALIZE_MISSING_TRANSFER_SYNTAX` when
 *   the dataset has no File Meta Transfer Syntax UID,
 *   `DICOM_SERIALIZE_UNSUPPORTED_TRANSFER_SYNTAX` when that UID is neither one of the four
 *   native syntaxes nor a section A.4 one, `DICOM_SERIALIZE_INVALID_ENCAPSULATED_PIXEL_DATA`
 *   when it is a section A.4 one and the top-level Pixel Data is not a fragment
 *   stream section A.4 allows, `DICOM_SERIALIZE_DIRECTORY_OFFSET_UNRESOLVED` when a DICOMDIR
 *   carries an offset that is not zero and names no Directory Record the
 *   `Dataset` holds, or is not one 32-bit unsigned integer (never written stale
 *   or as zero), or `DICOM_SERIALIZE_DIRECTORY_OFFSET_DEFLATED` when a DICOMDIR under Deflated
 *   Explicit VR LE carries a non-zero offset, or `DICOM_SERIALIZE_VALUE_TOO_LONG_FOR_VR` when a
 *   Private Creator Data Element under an Explicit VR syntax, or a File Meta
 *   Information element under any, has a value past 65,534 bytes in a VR with a
 *   16-bit Value Length Field (PS3.5 2026c section 6.2.2 forbids the `UN` such a
 *   value is otherwise written as). Nothing is returned on a throw.
 *
 * @example
 * ```ts
 * import { parseDicom, serializeDicom } from "@cosyte/dicom";
 * const ds = parseDicom(buf);
 * const out = serializeDicom(ds); // the Data Set as read, same transfer syntax
 * const tidy = serializeDicom(ds, { normalize: true }); // ascending, padded
 * // parseDicom(out) re-reads to a structurally-equal dataset.
 * ```
 */
export function serializeDicom(ds: Dataset, options: SerializeDicomOptions = {}): Uint8Array {
  const normalize = options.normalize === true;
  const tsUid = ds.fileMeta?.transferSyntaxUID;
  if (ds.fileMeta === undefined || tsUid === undefined || tsUid.length === 0) {
    throw new DicomSerializeError(
      SERIALIZE_ERROR_CODES.DICOM_SERIALIZE_MISSING_TRANSFER_SYNTAX,
      "Dataset has no File Meta Transfer Syntax UID to serialize under.",
    );
  }
  const encapsulated = ENCAPSULATED_SYNTAXES.has(tsUid);
  // PS3.5 2026c section A.4: the whole Data Set is Explicit VR Little Endian.
  const encoding = encapsulated ? "explicitLE" : BODY_ENCODING[tsUid];
  if (encoding === undefined) {
    // Not interpolated, for the same reason the reader does not interpolate it:
    // a caller can hand the writer any `Dataset`, so `transferSyntaxUID` is a
    // consumer-controlled string on this path and this message is an
    // `err.message`.
    throw new DicomSerializeError(
      SERIALIZE_ERROR_CODES.DICOM_SERIALIZE_UNSUPPORTED_TRANSFER_SYNTAX,
      `The Dataset's File Meta Transfer Syntax UID is not supported by the @cosyte/dicom writer (supported: ${Object.keys(BODY_ENCODING).join(", ")}, and every PS3.5 2026c section A.4 encapsulation syntax).`,
    );
  }
  // Checked before a byte is built, so a refusal returns nothing.
  const pixelData = encapsulated ? encapsulatedPixelData(ds) : undefined;

  const fileMeta = encodeFileMeta(ds.fileMeta);
  const deflated = tsUid === TS_DEFLATED_LE;
  // A DICOMDIR: every offset is rewritten to where its record lands in these
  // bytes, or the whole write is refused before anything is returned.
  const placed = isDicomdir(ds.fileMeta) ? new Map<Tag, PlacedElement>() : undefined;
  const body = planBody(ds, encoding, normalize, pixelData, placed);
  const bodyFileOffset = PREAMBLE_LENGTH + fileMeta.length;
  if (deflated) {
    const plain = Buffer.allocUnsafe(body.length);
    writeBody(plain, body, encoding, 0);
    if (placed !== undefined) {
      rewriteDirectoryOffsets(ds, plain, placed, encoding, bodyFileOffset, true);
    }
    const deflatedBody = zlibModule().deflateRawSync(plain);
    const out = Buffer.allocUnsafe(bodyFileOffset + deflatedBody.length);
    writePreamble(out);
    fileMeta.copy(out, PREAMBLE_LENGTH);
    deflatedBody.copy(out, bodyFileOffset);
    return out;
  }
  // One allocation and one copy of every byte, Pixel Data included: the values
  // are read from the Dataset's own bytes straight into the output.
  const out = Buffer.allocUnsafe(bodyFileOffset + body.length);
  writePreamble(out);
  fileMeta.copy(out, PREAMBLE_LENGTH);
  writeBody(out, body, encoding, bodyFileOffset);
  if (placed !== undefined) {
    rewriteDirectoryOffsets(
      ds,
      out.subarray(bodyFileOffset),
      placed,
      encoding,
      bodyFileOffset,
      false,
    );
  }
  return out;
}
