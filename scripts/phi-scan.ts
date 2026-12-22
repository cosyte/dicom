#!/usr/bin/env tsx
/**
 * `pnpm phi-scan`: the PHI commit gate for `@cosyte/dicom`, run on every commit (`--staged`, from
 * the hook `pnpm install` sets up) and over the whole corpus in CI.
 *
 * The scan is the shared engine in `@cosyte/script-utils/phi-scan`. It enumerates the files, reads
 * the bytes git carries beside the working tree, refuses what it cannot read or account for (a
 * symbolic link on any path it reads included), holds the cross-cutting floor (dashed SSNs and
 * email addresses), and prints each finding as a place and a rule, never the text that matched.
 * This file adds what is DICOM's: the field detector below (`dicomDetector`) and the scope.
 *
 * SCOPE:
 *
 * - `all` mode reads `test/`, `README.md` and `docs-content/`, Markdown included: the docs carry
 *   DICOM objects as base64-encoded Part 10 buffers inline, so a doc page is fixture data here.
 *   Every fixture this package owns is built in a `.ts` file under `test/`. No file under the
 *   three roots is left out.
 * - `--staged` reads every staged file under the same three roots.
 * - Paths named on the command line are scanned as given (`pnpm phi-scan:examples` names the
 *   example files this way).
 *
 * The rest of the tree is outside the scope on purpose: `src/dictionary/generated/` is a table of
 * tags, which the compact-date pass reads as dates, and `vendor/` holds the pinned standards, which
 * carry their own publication dates and worked examples.
 *
 * `scripts/phi-allow-list.txt` declares the synthetic values a fixture uses: a line holding `^` is
 * a person name (a prefix when it ends in `^`, matched case-sensitively) and `DATE:<YYYYMMDD>` is a
 * date. `--allow-fixture <path>` withdraws one file and must be logged in `phi-scan-overrides.md`;
 * the engine then refuses the run, since a scan that did not open a file has no verdict about it.
 *
 * Exit codes: 0 clean, 1 hits found, 2 the scan was refused or could not run.
 */

import { realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runPhiScan } from "@cosyte/script-utils/phi-scan";
import type { AllowList, PhiDetector, PhiFinding, PhiRule } from "@cosyte/script-utils/phi-scan";

// ---------------------------------------------------------------------------
// The DICOM field detector
// ---------------------------------------------------------------------------

/*
 * WHAT IT FINDS. Three sweeps run over every file the scan reads, whatever its name, because a
 * file's extension does not decide what its bytes are:
 *
 * 1. THE TAG WALK, on any file that starts as a Part 10 object (128-byte preamble and `DICM`, or a
 *    File Meta group at byte 0 for a preamble-less stream). It reads the File Meta group and the
 *    Data Set in Explicit VR Little Endian, Implicit VR Little Endian or Explicit VR Big Endian,
 *    and descends into every sequence, defined or undefined in length, to any depth up to
 *    `MAX_DEPTH`, stepping over the fragments of encapsulated Pixel Data. It checks every value of
 *    a multi-valued element, and every component group of a name, and reports a name under one of
 *    the tags in `PN_TAGS`, or under any element whose VR is PN (a private one included), that the
 *    allow-list does not declare, a `DA` or `DT` value under `DA_TAGS` or `DT_TAGS` dated within
 *    the last 120 years and not declared `DATE:`, a numeric patient ID (six digits or more, with
 *    only spaces and dashes beside them) under `ID_TAGS` not declared `ID`, a patient address
 *    whose street starts with a house number (one letter may follow it) and is not declared
 *    `ADDRESS`, and a patient phone value of seven digits or more that is not wholly in 555-0100
 *    to 555-0199 (more than eleven digits, or a run of seven or more outside the block). It
 *    stops at the first value it cannot step over (a length past the end, a VR that is not two
 *    letters, a sequence with no Item), and that is reported on stderr as PARTIAL, never as a
 *    clean read.
 * 2. THE TEXT SWEEP, on the bytes decoded as UTF-8, always, beside the tag walk: a `Family^Given`
 *    token not declared in the allow-list, and an ISO `YYYY-MM-DD` or standalone `YYYYMMDD` date
 *    within the last 120 years not declared `DATE:`. It is what still sees a name past a value the
 *    tag walk stopped at. It also reads three views of the file, each naming the file's own line:
 *    the text with the boundary between two string literals joined by `+` removed, so
 *    `"Family^" + "Given"` reads as one token; the text with JSON's `\uXXXX` and `\/` escapes
 *    decoded; and the bytes decoded as UTF-16, little and big endian, when they carry a byte order
 *    mark or a caret in UTF-16. A finding a view repeats (the same value, rule and line) is
 *    reported once; two different values are always two findings.
 * 3. THE EMBEDDED SWEEP: every base64 run of 16 or more characters that decodes to a Part 10
 *    object gets the tag walk and the text sweep over the decoded bytes. A doc fixture is such a
 *    run, and to the text sweep it is one long token. The runs are read from the file's text, from
 *    the text with string literals joined by `+` or as array elements, and from the text with JSON
 *    escapes decoded. One level only; the decoded bytes are not searched for base64 again.
 *
 * WHAT IT DOES NOT FIND: a patient ID with a letter in it, an accession number, an institution
 * name, an ID, address or phone number outside the tag walk or under another tag, a
 * single-component name outside the tag walk, a name a program assembles from parts other than
 * two literals joined by `+` (`["Family", "Given"].join("^")`), a name under a private tag in
 * Implicit VR or under `UN` (neither says the value is a name), or anything in a Deflated Data
 * Set. The engine's floor adds dashed SSNs and email addresses. A clean run says nothing about the
 * other shapes.
 *
 * A finding is a declared place and a rule. The place is the tag (`(0010,0010)`), `(vr-PN)` for a
 * name under an element whose VR is PN and whose tag is not listed, `text`, or the same with
 * `embedded` in front for a decoded object, and its offset (into the decoded object, for
 * an embedded one) or line locates it. The engine accepts no other field, so no finding can carry
 * the value it found.
 *
 * NO `RegExp` RUNS OVER A FILE'S BYTES IN THIS DETECTOR. The matchers below are forward scanners
 * written for the patterns they replaced (named on each), because a matched subject stays readable
 * from `RegExp.input` and `RegExp.lastMatch`, which are process globals. The engine's own floor
 * still uses patterns, so the process as a whole does not hold that property; the detector does
 * not add to it. `test/scripts/phi-scan-matchers.test.ts` holds each scanner to its pattern, and
 * `test/scripts/phi-scan-no-regexp.test.ts` fails on any `RegExp` this file builds or names.
 */

/** A date this many years old or newer is treated as possibly a real one. */
const CUTOFF_YEAR = new Date().getFullYear() - 120;

/**
 * The shortest base64 run worth decoding: enough characters to encode one Explicit VR LE
 * short-form Data Element header, the least `fileMetaStart` can recognize. The decode does the
 * filtering, so a doc fixture's size is not assumed: the preamble-less fixture
 * `docs-content/cookbook.md` ships is 88 characters.
 */
const MIN_BASE64_RUN = 16;

// Hardcoded PN/DA/DT tags, as 8-char uppercase hex. The detector does not read the generated
// dictionary, which can be regenerated within the same CI build.
const PN_TAGS = new Set<string>([
  "00100010", // PatientName
  "00080090", // ReferringPhysicianName
  "00081048", // PhysiciansOfRecord
  "00081050", // PerformingPhysicianName
  "00081060", // NameOfPhysiciansReadingStudy
  "00081070", // OperatorsName
  "00101001", // OtherPatientNames
  "00101005", // PatientBirthName
  "00101060", // PatientMotherBirthName
  "0040A123", // PersonName (in content sequences)
]);
const DA_TAGS = new Set<string>([
  "00080020", // StudyDate
  "00080021", // SeriesDate
  "00080022", // AcquisitionDate
  "00080023", // ContentDate
  "00100030", // PatientBirthDate
  "0040A030", // VerificationDateTime (DA half)
]);
const DT_TAGS = new Set<string>([
  "0008002A", // AcquisitionDateTime
  "0040A12C", // (Referenced) DateTime
  "0040A13A", // ReferencedDateTime
]);

/** Patient ID and Other Patient IDs: a numeric value is read as a record number. */
const ID_TAGS = new Set<string>([
  "00100020", // PatientID
  "00101000", // OtherPatientIDs
]);
/** Patient's Address: a value that starts with a house number is read as a street. */
const ADDRESS_TAGS = new Set<string>([
  "00101040", // PatientAddress
]);
/** Patient's Telephone Numbers. */
const PHONE_TAGS = new Set<string>([
  "00102154", // PatientTelephoneNumbers
]);

/** The tag whose date is a date of birth, reported under `birth-date` rather than `date`. */
const BIRTH_DATE_TAG = "00100030";

// VRs that use the long form length encoding in Explicit VR LE: 2 reserved bytes + 4-byte length.
const LONG_FORM_VRS = new Set<string>([
  "OB",
  "OD",
  "OF",
  "OL",
  "OV",
  "OW",
  "SQ",
  "SV",
  "UC",
  "UN",
  "UR",
  "UT",
  "UV",
]);

/** The place a text-sweep finding names, on the file's own bytes and on a decoded object. */
const TEXT_PLACE = "text";
/** The place of a name under an element whose VR is PN and whose tag `PN_TAGS` does not list. */
const PN_VR_PLACE = "(vr-PN)";
const EMBEDDED_PREFIX = "embedded";

function tagKey(group: number, element: number): string {
  return (
    group.toString(16).padStart(4, "0").toUpperCase() +
    element.toString(16).padStart(4, "0").toUpperCase()
  );
}

/** `(gggg,eeee)`, from an 8-char tag key. */
function tagDisplay(key: string): string {
  return `(${key.slice(0, 4).toLowerCase()},${key.slice(4).toLowerCase()})`;
}

/** Every place a finding may name, declared before any file is read. */
const PLACES: readonly string[] = (() => {
  const tags = [...PN_TAGS, ...DA_TAGS, ...DT_TAGS, ...ID_TAGS, ...ADDRESS_TAGS, ...PHONE_TAGS].map(
    tagDisplay,
  );
  const own = [...tags, PN_VR_PLACE, TEXT_PLACE];
  return [...own, ...own.map((p) => `${EMBEDDED_PREFIX}${p === TEXT_PLACE ? "-" : ""}${p}`)];
})();

// ---------------------------------------------------------------------------
// Matching without a RegExp
// ---------------------------------------------------------------------------

function isDigitCode(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isUpperCode(code: number): boolean {
  return code >= 0x41 && code <= 0x5a;
}

/** `\w`: the character class a `\b` boundary is defined against. */
function isWordCode(code: number): boolean {
  return (
    isDigitCode(code) ||
    isUpperCode(code) ||
    (code >= 0x61 && code <= 0x7a) || // a-z
    code === 0x5f // _
  );
}

/** The `[A-Za-z\-']` body class of the PN pattern. It does not admit the caret. */
function isPnBodyCode(code: number): boolean {
  return (
    isUpperCode(code) ||
    (code >= 0x61 && code <= 0x7a) || // a-z
    code === 0x2d || // -
    code === 0x27 // '
  );
}

/** `\s`, the whole of it: ES2023 `WhiteSpace` and `LineTerminator`. */
function isSpaceCode(code: number): boolean {
  return (
    code === 0x20 ||
    (code >= 0x09 && code <= 0x0d) ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** `\b` at `index`: exactly one side is a word character; either end counts as a non-word side. */
function isWordBoundary(text: string, index: number): boolean {
  const before = index > 0 && isWordCode(text.charCodeAt(index - 1));
  const after = index < text.length && isWordCode(text.charCodeAt(index));
  return before !== after;
}

/** `text.replace(/[\0\s]+$/, "")`: drop a trailing run of NUL and whitespace. */
export function trimTrailingPad(text: string): string {
  let end = text.length;
  while (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code !== 0 && !isSpaceCode(code)) break;
    end -= 1;
  }
  return end === text.length ? text : text.slice(0, end);
}

/** `text.replace(/\0+$/, "")`: drop a trailing run of NUL only. */
function trimTrailingNuls(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0) end -= 1;
  return end === text.length ? text : text.slice(0, end);
}

/** `/^\d{8}$/.test(text)`. */
function isEightDigits(text: string): boolean {
  if (text.length !== 8) return false;
  for (let i = 0; i < 8; i += 1) if (!isDigitCode(text.charCodeAt(i))) return false;
  return true;
}

/** `/^[A-Z]{2}$/.test(text)`. */
function isTwoUpperLetters(text: string): boolean {
  return text.length === 2 && isUpperCode(text.charCodeAt(0)) && isUpperCode(text.charCodeAt(1));
}

/** The base64 alphabet, as a character test. `=` is padding and is handled by the caller. */
function isBase64Char(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x2b || // +
    code === 0x2f // /
  );
}

/**
 * `/[A-Za-z0-9+/]{16,}={0,2}/g`, as the matched runs: every maximal base64 run of at least
 * `MIN_BASE64_RUN` characters with up to two `=` of padding. One forward pass, because a
 * backtracking engine overflows its stack on one long run (8 MiB measured) and the scan would
 * then refuse.
 */
export function* base64Runs(text: string): Generator<string> {
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (!isBase64Char(text.charCodeAt(i))) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < n && isBase64Char(text.charCodeAt(end))) end += 1;
    if (end - i < MIN_BASE64_RUN) {
      i = end;
      continue;
    }
    let padded = end;
    while (padded < n && padded - end < 2 && text.charCodeAt(padded) === 0x3d) padded += 1;
    yield text.slice(i, padded);
    i = padded;
  }
}

/**
 * `/\b(\d{4})-(\d{2})-(\d{2})\b/g`, as start offsets. Fixed width: a start either satisfies every
 * position or it does not, and a match moves the cursor past it as a global `exec` loop does.
 */
export function* isoDateRuns(text: string): Generator<number> {
  const n = text.length;
  let i = 0;
  while (i + 10 <= n) {
    if (
      isDigitCode(text.charCodeAt(i)) &&
      isDigitCode(text.charCodeAt(i + 1)) &&
      isDigitCode(text.charCodeAt(i + 2)) &&
      isDigitCode(text.charCodeAt(i + 3)) &&
      text.charCodeAt(i + 4) === 0x2d &&
      isDigitCode(text.charCodeAt(i + 5)) &&
      isDigitCode(text.charCodeAt(i + 6)) &&
      text.charCodeAt(i + 7) === 0x2d &&
      isDigitCode(text.charCodeAt(i + 8)) &&
      isDigitCode(text.charCodeAt(i + 9)) &&
      isWordBoundary(text, i) &&
      isWordBoundary(text, i + 10)
    ) {
      yield i;
      i += 10;
      continue;
    }
    i += 1;
  }
}

/** `/\b(\d{4})(\d{2})(\d{2})\b/g`, as start offsets. Fixed width, as above. */
export function* compactDateRuns(text: string): Generator<number> {
  const n = text.length;
  let i = 0;
  outer: while (i + 8 <= n) {
    for (let k = 0; k < 8; k += 1) {
      if (!isDigitCode(text.charCodeAt(i + k))) {
        i += 1;
        continue outer;
      }
    }
    if (isWordBoundary(text, i) && isWordBoundary(text, i + 8)) {
      yield i;
      i += 8;
      continue;
    }
    i += 1;
  }
}

/**
 * `/\b[A-Z][A-Za-z\-']+\^[A-Z][A-Za-z\-']+\b/g`, as `[start, end)` offsets.
 *
 * The first `[A-Za-z\-']+` cannot backtrack productively: the caret is not in its class, so the
 * caret has to sit where the greedy run stopped. The second can, because `-` and `'` are body
 * characters but not word characters, so a run ending in one fails the trailing `\b` and gives
 * them back one at a time while the `+` keeps at least one character.
 */
export function* pnRuns(text: string): Generator<[number, number]> {
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (!isUpperCode(text.charCodeAt(i)) || !isWordBoundary(text, i)) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < n && isPnBodyCode(text.charCodeAt(j))) j += 1;
    if (j === i + 1 || j >= n || text.charCodeAt(j) !== 0x5e) {
      i += 1;
      continue;
    }
    const second = j + 1;
    if (second >= n || !isUpperCode(text.charCodeAt(second))) {
      i += 1;
      continue;
    }
    let k = second + 1;
    while (k < n && isPnBodyCode(text.charCodeAt(k))) k += 1;
    if (k === second + 1) {
      i += 1;
      continue;
    }
    // `second + 2`: `second` is the `[A-Z]`, so the `+` starts at `second + 1` and must keep one.
    let end = k;
    while (end > second + 2 && !isWordBoundary(text, end)) end -= 1;
    if (!isWordBoundary(text, end)) {
      i += 1;
      continue;
    }
    yield [i, end];
    i = end;
  }
}

// ---------------------------------------------------------------------------
// The tag walk
// ---------------------------------------------------------------------------

interface ElementHeader {
  group: number;
  element: number;
  /** The VR the header carries, or `UN` in Implicit VR, where no header carries one. */
  vr: string;
  valueOffset: number;
  /** `0xFFFFFFFF` for an undefined length. */
  valueLength: number;
  /** Where the next element starts, or `null` for an undefined length. */
  nextOffset: number | null;
}

/** How a run of elements is encoded. The File Meta group is always Explicit VR Little Endian. */
interface Syntax {
  readonly implicit: boolean;
  readonly bigEndian: boolean;
}

const EXPLICIT_LE_SYNTAX: Syntax = { implicit: false, bigEndian: false };
const IMPLICIT_LE_SYNTAX: Syntax = { implicit: true, bigEndian: false };
const EXPLICIT_BE_SYNTAX: Syntax = { implicit: false, bigEndian: true };

const UNDEFINED_LENGTH = 0xffffffff;
/** The group of the Item and delimitation tags. */
const ITEM_GROUP = 0xfffe;
const ITEM = 0xe000;
const ITEM_DELIMITER = 0xe00d;
const SEQUENCE_DELIMITER = 0xe0dd;
/** Pixel Data `(7FE0,0010)`: undefined in length, it holds fragments, not a Data Set. */
const PIXEL_DATA_KEY = "7FE00010";
/** How deep the walk follows nested sequences before it stops and says so. */
const MAX_DEPTH = 64;

/**
 * Why the tag walk stopped short of an object's end. Each is a literal: the bytes at a halt are
 * the bytes that did not read as a header, so nothing read off them is named.
 */
const HALT_REASONS = {
  truncatedHeader: "a header the remaining bytes cannot hold",
  vrNotTwoLetters: "a header whose VR field is not two uppercase letters",
  valuePastEnd: "a value length that runs past the end of the object",
  unexpectedItem: "an Item or delimitation tag where a Data Element belongs",
  notAnItem: "a sequence value that holds something other than an Item",
  unclosed: "an undefined-length value with no delimitation item before its end",
  undefinedNotSequence: "an undefined-length value that is neither a sequence nor Pixel Data",
  tooDeep: "sequences nested deeper than the walk follows",
  tailTooShort: "a tail too short to hold an element header",
} as const;

type HaltReason = (typeof HALT_REASONS)[keyof typeof HALT_REASONS];

type ElementRead = { ok: true; header: ElementHeader } | { ok: false; reason: HaltReason };

function readU16(buf: Buffer, offset: number, bigEndian: boolean): number {
  return bigEndian ? buf.readUInt16BE(offset) : buf.readUInt16LE(offset);
}

function readU32(buf: Buffer, offset: number, bigEndian: boolean): number {
  return bigEndian ? buf.readUInt32BE(offset) : buf.readUInt32LE(offset);
}

/** Where a value of `length` bytes at `valueOffset` ends, or `null` for an undefined length. */
function valueEnd(valueOffset: number, length: number): number | null {
  return length === UNDEFINED_LENGTH ? null : valueOffset + length;
}

/** Read the element header at `offset`, within a run of elements that ends at `end`. */
function readElement(buf: Buffer, offset: number, end: number, syntax: Syntax): ElementRead {
  if (offset + 8 > end) return { ok: false, reason: HALT_REASONS.truncatedHeader };
  const group = readU16(buf, offset, syntax.bigEndian);
  const element = readU16(buf, offset + 2, syntax.bigEndian);
  let vr = "UN";
  let valueOffset = offset + 8;
  let valueLength: number;
  if (syntax.implicit) {
    valueLength = readU32(buf, offset + 4, syntax.bigEndian);
  } else {
    vr = buf.toString("ascii", offset + 4, offset + 6);
    if (!isTwoUpperLetters(vr)) return { ok: false, reason: HALT_REASONS.vrNotTwoLetters };
    if (LONG_FORM_VRS.has(vr)) {
      if (offset + 12 > end) return { ok: false, reason: HALT_REASONS.truncatedHeader };
      valueLength = readU32(buf, offset + 8, syntax.bigEndian);
      valueOffset = offset + 12;
    } else {
      valueLength = readU16(buf, offset + 6, syntax.bigEndian);
    }
  }
  const nextOffset = valueEnd(valueOffset, valueLength);
  if (nextOffset !== null && nextOffset > end) {
    return { ok: false, reason: HALT_REASONS.valuePastEnd };
  }
  return { ok: true, header: { group, element, vr, valueOffset, valueLength, nextOffset } };
}

function decodeLatin1(buf: Buffer, offset: number, length: number): string {
  if (length <= 0) return "";
  const end = Math.min(buf.length, offset + length);
  return buf.toString("latin1", offset, end);
}

/** A person name the allow-list declares: an exact name, or one starting with a declared prefix. */
function isPnAllowed(value: string, allow: AllowList): boolean {
  if (allow.personNames.has(value)) return true;
  for (const prefix of allow.personNamePrefixes) {
    if (value.startsWith(prefix)) return true;
  }
  return false;
}

/** Whether a strict `YYYYMMDD` is recent enough to be real and is not declared `DATE:`. */
function isUndeclaredRecentDate(value: string, allow: AllowList): boolean {
  if (!isEightDigits(value)) return false;
  if (allow.dates.has(value)) return false;
  return Number(value.slice(0, 4)) >= CUTOFF_YEAR;
}

/**
 * Where the File Meta group starts: 132 after the preamble and `DICM`, 0 for a preamble-less
 * stream (group `0002` with two ASCII letters where the VR belongs), or `null` when the bytes are
 * not a DICOM stream at all.
 */
function fileMetaStart(buf: Buffer): number | null {
  if (buf.length >= 132 && buf.toString("ascii", 128, 132) === "DICM") return 132;
  if (
    buf.length >= 8 &&
    buf.readUInt16LE(0) === 0x0002 &&
    isTwoUpperLetters(buf.toString("latin1", 4, 6))
  ) {
    return 0;
  }
  return null;
}

/**
 * A finding, with the value it was raised on. The value stays inside this file: it tells apart two
 * findings at one place, so a view's repeat of a finding is dropped and two values never are. The
 * detector returns only `finding`.
 */
interface Found {
  readonly finding: PhiFinding;
  readonly value: string;
}

/** What one detector call collects. */
interface Sweep {
  readonly allow: AllowList;
  readonly found: Found[];
  /** The reasons the tag walk stopped early, each with the lowest offset it was raised at. */
  readonly halts: Map<HaltReason, number>;
}

/** Record that the tag walk stopped early at `at`. */
function halt(sweep: Sweep, reason: HaltReason, at: number): void {
  const before = sweep.halts.get(reason);
  if (before === undefined || at < before) sweep.halts.set(reason, at);
}

/**
 * The `[start, end)` offsets of each value in a multi-valued string, split on the `\` delimiter
 * and, for a person name, on the `=` between its component groups, with each piece's trailing
 * padding dropped. Empty pieces are left out.
 */
function* valuePieces(text: string, splitGroups: boolean): Generator<[number, number]> {
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    const code = i < text.length ? text.charCodeAt(i) : -1;
    if (code !== -1 && code !== 0x5c && !(splitGroups && code === 0x3d)) continue;
    const piece = trimTrailingPad(text.slice(start, i));
    let lead = 0;
    while (lead < piece.length && piece.charCodeAt(lead) === 0x20) lead += 1;
    if (lead < piece.length) yield [start + lead, start + piece.length];
    start = i + 1;
  }
}

/** Whether `piece` holds only digits, spaces and dashes, and at least six digits. */
function isNumericId(piece: string): boolean {
  let digits = 0;
  for (let i = 0; i < piece.length; i += 1) {
    const code = piece.charCodeAt(i);
    if (isDigitCode(code)) digits += 1;
    else if (code !== 0x20 && code !== 0x2d) return false;
  }
  return digits >= 6;
}

/** Whether `code` is a letter: ASCII, or any character past ASCII. */
function isLetterCode(code: number): boolean {
  return isUpperCode(code) || (code >= 0x61 && code <= 0x7a) || code > 0x7f;
}

/**
 * Whether `text` starts with a house number, then layout, then a letter or a digit: `12 Main St`,
 * `12B Elm St`, `1234 5th Ave`. The house number may end in one letter.
 */
function startsWithHouseNumber(text: string): boolean {
  let i = 0;
  while (i < text.length && isDigitCode(text.charCodeAt(i))) i += 1;
  if (i === 0) return false;
  if (i < text.length && isLetterCode(text.charCodeAt(i))) i += 1;
  const numberEnd = i;
  while (i < text.length && isSpaceCode(text.charCodeAt(i))) i += 1;
  if (i === numberEnd || i >= text.length) return false;
  const code = text.charCodeAt(i);
  return isLetterCode(code) || isDigitCode(code);
}

/** The maximal runs of consecutive digits in `piece`. */
function digitRuns(piece: string): string[] {
  const runs: string[] = [];
  let run = "";
  for (let i = 0; i <= piece.length; i += 1) {
    const code = i < piece.length ? piece.charCodeAt(i) : -1;
    if (code !== -1 && isDigitCode(code)) {
      run += piece[i] ?? "";
      continue;
    }
    if (run.length > 0) runs.push(run);
    run = "";
  }
  return runs;
}

/** Whether seven digits are 555-0100 to 555-0199. */
function isFictionalSeven(seven: string): boolean {
  return seven.length === 7 && seven.startsWith("55501");
}

/**
 * Whether a phone value is one the fictional block covers: at most eleven digits in all (a country
 * code of one digit, an area code and the number), the last seven in 555-0100 to 555-0199, and
 * every run of seven or more consecutive digits ending in that block too.
 */
function isFictionalPhone(piece: string): boolean {
  const digits = digitsOf(piece);
  if (digits.length > 11 || !isFictionalSeven(digits.slice(-7))) return false;
  return digitRuns(piece).every((run) => run.length < 7 || isFictionalSeven(run.slice(-7)));
}

/** The street line of an address value: the text before the first `^` or `,`, trimmed. */
function streetOf(piece: string): string {
  let end = 0;
  while (end < piece.length) {
    const code = piece.charCodeAt(end);
    if (code === 0x5e || code === 0x2c) break;
    end += 1;
  }
  return piece.slice(0, end).trim();
}

/** The digits of `piece`, in order. */
function digitsOf(piece: string): string {
  let digits = "";
  for (let i = 0; i < piece.length; i += 1) {
    if (isDigitCode(piece.charCodeAt(i))) digits += piece[i] ?? "";
  }
  return digits;
}

/** The rule one value of an element breaks, or `null` when it breaks none. */
function ruleFor(kind: FieldKind, key: string, piece: string, allow: AllowList): PhiRule | null {
  switch (kind) {
    case "name":
      return isPnAllowed(piece, allow) ? null : "name";
    case "date":
    case "datetime":
      if (!isUndeclaredRecentDate(kind === "date" ? piece : piece.slice(0, 8), allow)) return null;
      return key === BIRTH_DATE_TAG ? "birth-date" : "date";
    case "id":
      return isNumericId(piece) && !allow.ids.has(piece.toUpperCase()) ? "identifier" : null;
    case "address": {
      const street = streetOf(piece);
      if (!startsWithHouseNumber(street)) return null;
      const declared =
        allow.addresses.has(street.toLowerCase()) || allow.addresses.has(piece.toLowerCase());
      return declared ? null : "address";
    }
    case "phone": {
      // A value of seven digits or more that the fictional block does not cover.
      const digits = digitsOf(piece);
      if (digits.length < 7 || allow.phones.has(digits)) return null;
      return isFictionalPhone(piece) ? null : "phone";
    }
  }
}

/** What an element's value is read as. */
type FieldKind = "name" | "date" | "datetime" | "id" | "address" | "phone";

/** The kind of value an element carries, from its tag and its VR, or `null` for none. */
function fieldKindOf(key: string, vr: string): FieldKind | null {
  if (PN_TAGS.has(key) || vr === "PN") return "name";
  if (DA_TAGS.has(key)) return "date";
  if (DT_TAGS.has(key)) return "datetime";
  if (ID_TAGS.has(key)) return "id";
  if (ADDRESS_TAGS.has(key)) return "address";
  if (PHONE_TAGS.has(key)) return "phone";
  return null;
}

function inspectElement(sweep: Sweep, buf: Buffer, header: ElementHeader, embedded: boolean): void {
  const { group, element, vr, valueOffset, valueLength } = header;
  if (valueLength === UNDEFINED_LENGTH) return;
  const key = tagKey(group, element);
  const kind = fieldKindOf(key, vr);
  if (kind === null) return;
  const value = decodeLatin1(buf, valueOffset, valueLength);
  const tagPlace = kind === "name" && !PN_TAGS.has(key) ? PN_VR_PLACE : tagDisplay(key);
  const place = `${embedded ? EMBEDDED_PREFIX : ""}${tagPlace}`;
  for (const [start, end] of valuePieces(value, kind === "name")) {
    const piece = value.slice(start, end);
    const rule = ruleFor(kind, key, piece, sweep.allow);
    if (rule === null) continue;
    // One finding an element: its place and its first offending value are enough to find it.
    sweep.found.push({ finding: { place, rule, offset: valueOffset + start }, value: piece });
    return;
  }
}

/** Whether the value at `offset` starts with an Item tag, as a sequence encoded in `syntax` does. */
function startsWithItem(buf: Buffer, offset: number, end: number, syntax: Syntax): boolean {
  return (
    offset + 8 <= end &&
    readU16(buf, offset, syntax.bigEndian) === ITEM_GROUP &&
    readU16(buf, offset + 2, syntax.bigEndian) === ITEM
  );
}

/** Where a walk over a run of elements ended. */
type WalkEnd =
  /** It reached the end of its run. */
  | { kind: "end" }
  /** It met an Item Delimitation Item; the walk resumes after it. */
  | { kind: "closed"; next: number }
  /** It stopped early, and the reason is recorded. */
  | { kind: "halted" };

/**
 * Walk the Data Elements in `[start, end)` and inspect each, descending into every sequence.
 * Inside an undefined-length Item (`inItem`) an Item Delimitation Item ends the run.
 */
function walkElements(
  sweep: Sweep,
  buf: Buffer,
  start: number,
  end: number,
  syntax: Syntax,
  embedded: boolean,
  depth: number,
  inItem: boolean,
): WalkEnd {
  let offset = start;
  while (offset + 8 <= end) {
    if (readU16(buf, offset, syntax.bigEndian) === ITEM_GROUP) {
      if (inItem && readU16(buf, offset + 2, syntax.bigEndian) === ITEM_DELIMITER) {
        return { kind: "closed", next: offset + 8 };
      }
      halt(sweep, HALT_REASONS.unexpectedItem, offset);
      return { kind: "halted" };
    }
    const result = readElement(buf, offset, end, syntax);
    if (!result.ok) {
      halt(sweep, result.reason, offset);
      return { kind: "halted" };
    }
    const { header } = result;
    inspectElement(sweep, buf, header, embedded);
    const next = descend(sweep, buf, header, end, syntax, embedded, depth);
    if (next === null) return { kind: "halted" };
    offset = next;
  }
  if (offset < end) {
    halt(sweep, HALT_REASONS.tailTooShort, offset);
    return { kind: "halted" };
  }
  return { kind: "end" };
}

/**
 * Step over one element's value, walking it first when it is a sequence. Returns where the next
 * element starts, or `null` when the walk cannot go on past it.
 *
 * A value is a sequence when its VR is `SQ`, when it is undefined in length (Implicit VR names no
 * VR, and a `UN` value of undefined length is a sequence encoded in Implicit VR Little Endian),
 * and when a defined-length value in Implicit VR or under `UN` starts with an Item tag.
 */
function descend(
  sweep: Sweep,
  buf: Buffer,
  header: ElementHeader,
  end: number,
  syntax: Syntax,
  embedded: boolean,
  depth: number,
): number | null {
  const { vr, valueOffset, nextOffset } = header;
  const inner = vr === "UN" && !syntax.implicit ? IMPLICIT_LE_SYNTAX : syntax;
  if (nextOffset === null) {
    if (tagKey(header.group, header.element) === PIXEL_DATA_KEY || vr === "OB" || vr === "OW") {
      return skipFragments(sweep, buf, valueOffset, end, syntax);
    }
    if (vr !== "SQ" && vr !== "UN") {
      halt(sweep, HALT_REASONS.undefinedNotSequence, valueOffset);
      return null;
    }
    return walkSequence(sweep, buf, valueOffset, end, true, inner, embedded, depth + 1);
  }
  const isSequence =
    vr === "SQ" ||
    ((syntax.implicit || vr === "UN") && startsWithItem(buf, valueOffset, nextOffset, inner));
  if (isSequence) {
    walkSequence(sweep, buf, valueOffset, nextOffset, false, inner, embedded, depth + 1);
  }
  return nextOffset;
}

/**
 * Walk the Items of a sequence in `[start, end)`. An undefined-length sequence ends at its
 * Sequence Delimitation Item, and the return is where the next element starts; a defined-length
 * one ends at `end`. Returns `null` when the walk cannot find the sequence's end.
 */
function walkSequence(
  sweep: Sweep,
  buf: Buffer,
  start: number,
  end: number,
  undefinedLength: boolean,
  syntax: Syntax,
  embedded: boolean,
  depth: number,
): number | null {
  if (depth > MAX_DEPTH) {
    halt(sweep, HALT_REASONS.tooDeep, start);
    return null;
  }
  let offset = start;
  while (offset + 8 <= end) {
    const group = readU16(buf, offset, syntax.bigEndian);
    const element = readU16(buf, offset + 2, syntax.bigEndian);
    const length = readU32(buf, offset + 4, syntax.bigEndian);
    if (group === ITEM_GROUP && element === SEQUENCE_DELIMITER) {
      if (undefinedLength) return offset + 8;
      // A stray one in a defined-length sequence ends nothing: the length says where it ends.
      offset += 8;
      continue;
    }
    if (group !== ITEM_GROUP || element !== ITEM) {
      halt(sweep, HALT_REASONS.notAnItem, offset);
      return null;
    }
    const itemStart = offset + 8;
    const itemEnd = valueEnd(itemStart, length);
    if (itemEnd === null) {
      const walked = walkElements(sweep, buf, itemStart, end, syntax, embedded, depth, true);
      if (walked.kind !== "closed") {
        if (walked.kind === "end") halt(sweep, HALT_REASONS.unclosed, end);
        return null;
      }
      offset = walked.next;
      continue;
    }
    if (itemEnd > end) {
      halt(sweep, HALT_REASONS.valuePastEnd, offset);
      return null;
    }
    walkElements(sweep, buf, itemStart, itemEnd, syntax, embedded, depth, false);
    offset = itemEnd;
  }
  if (undefinedLength || offset < end) {
    halt(sweep, undefinedLength ? HALT_REASONS.unclosed : HALT_REASONS.tailTooShort, offset);
    return null;
  }
  return end;
}

/**
 * Step over the fragments of encapsulated Pixel Data, which are bytes, not elements, to its
 * Sequence Delimitation Item. Returns where the next element starts, or `null`.
 */
function skipFragments(
  sweep: Sweep,
  buf: Buffer,
  start: number,
  end: number,
  syntax: Syntax,
): number | null {
  let offset = start;
  while (offset + 8 <= end) {
    const group = readU16(buf, offset, syntax.bigEndian);
    const element = readU16(buf, offset + 2, syntax.bigEndian);
    const length = readU32(buf, offset + 4, syntax.bigEndian);
    if (group === ITEM_GROUP && element === SEQUENCE_DELIMITER) return offset + 8;
    if (group !== ITEM_GROUP || element !== ITEM) {
      halt(sweep, HALT_REASONS.notAnItem, offset);
      return null;
    }
    const next = valueEnd(offset + 8, length);
    if (next === null || next > end) {
      halt(sweep, HALT_REASONS.valuePastEnd, offset);
      return null;
    }
    offset = next;
  }
  halt(sweep, HALT_REASONS.unclosed, offset);
  return null;
}

/** The Data Set's encoding, from the Transfer Syntax UID in the File Meta group. */
function syntaxOf(transferSyntax: string): Syntax {
  if (transferSyntax === "1.2.840.10008.1.2") return IMPLICIT_LE_SYNTAX;
  if (transferSyntax === "1.2.840.10008.1.2.2") return EXPLICIT_BE_SYNTAX;
  return EXPLICIT_LE_SYNTAX;
}

/**
 * Walk one Part 10 object's File Meta group and Data Set, and record where the walk stopped short
 * of the end. Leaving the File Meta group for the Data Set is not a halt.
 */
function scanDicom(sweep: Sweep, buf: Buffer, embedded: boolean): void {
  const start = fileMetaStart(buf);
  if (start === null) return;
  let offset = start;
  let transferSyntax = "1.2.840.10008.1.2.1"; // Explicit VR LE until (0002,0010) says otherwise
  while (offset + 8 <= buf.length) {
    if (buf.readUInt16LE(offset) !== 0x0002) break;
    const result = readElement(buf, offset, buf.length, EXPLICIT_LE_SYNTAX);
    if (!result.ok) break;
    const { header } = result;
    if (header.nextOffset === null) break;
    const next = header.nextOffset;
    if (header.group === 0x0002 && header.element === 0x0010 && header.vr === "UI") {
      transferSyntax = trimTrailingNuls(
        decodeLatin1(buf, header.valueOffset, header.valueLength),
      ).trim();
    }
    inspectElement(sweep, buf, header, embedded);
    offset = next;
  }
  walkElements(sweep, buf, offset, buf.length, syntaxOf(transferSyntax), embedded, 0, false);
}

// ---------------------------------------------------------------------------
// The text and embedded sweeps
// ---------------------------------------------------------------------------

/** The one-based line `offset` is on, from the sorted starts of each line. */
function lineAt(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((lineStarts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 0x0a) starts.push(i + 1);
  return starts;
}

/**
 * A view of a file's text that maps each of its characters back to the file's own text, so a
 * finding in the view names the line it is on in the file.
 */
interface MappedView {
  readonly text: string;
  /** For each character of `text`, its index in the file's text. */
  readonly origin: readonly number[];
}

/** Where a text sweep's findings go, and how their positions are told. */
interface TextTarget {
  readonly place: string;
  /** Collects the findings; the caller decides which to keep. */
  readonly out: Found[];
  /** The line a position in the swept text is on, or `null` to give the offset instead. */
  readonly lineOf: ((offset: number) => number) | null;
}

/** The text sweep over `content`. */
function scanText(allow: AllowList, content: string, target: TextTarget): void {
  const push = (rule: PhiRule, offset: number, value: string): void => {
    const finding: PhiFinding =
      target.lineOf === null
        ? { place: target.place, rule, offset }
        : { place: target.place, rule, line: target.lineOf(offset) };
    target.out.push({ finding, value });
  };
  for (const index of isoDateRuns(content)) {
    const full = content.slice(index, index + 10);
    const compact = `${full.slice(0, 4)}${full.slice(5, 7)}${full.slice(8, 10)}`;
    if (allow.dates.has(compact)) continue;
    if (Number(full.slice(0, 4)) >= CUTOFF_YEAR) push("date", index, full);
  }
  for (const index of compactDateRuns(content)) {
    const full = content.slice(index, index + 8);
    if (allow.dates.has(full)) continue;
    const month = Number(full.slice(4, 6));
    const day = Number(full.slice(6, 8));
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    if (Number(full.slice(0, 4)) >= CUTOFF_YEAR) push("date", index, full);
  }
  for (const [start, end] of pnRuns(content)) {
    const name = content.slice(start, end);
    if (!isPnAllowed(name, allow)) push("name", start, name);
  }
}

/** The text sweep over a decoded object: a finding carries its offset into that object. */
function scanEmbeddedText(sweep: Sweep, content: string): void {
  const place = `${EMBEDDED_PREFIX}-${TEXT_PLACE}`;
  scanText(sweep.allow, content, { place, out: sweep.found, lineOf: null });
}

function isQuoteCode(code: number): boolean {
  return code === 0x22 || code === 0x27 || code === 0x60; // " ' `
}

function isHexCode(code: number): boolean {
  return isDigitCode(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);
}

/** Spaces, tabs and line ends, which may sit between two string literals. */
function isLayoutCode(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * The text with each boundary between two string literals removed, so a value written as two
 * literals reads as one: `"A" + "B"` reads `"AB"`, and with `commas`, `["A", "B"]` reads `["AB"]`
 * too. A boundary is a quote, optional layout, a `+` (or a `,`), optional layout, and a quote. It
 * is a view, not a parser, so it also joins text that is not a literal; `null` when it joins none.
 */
export function joinLiterals(text: string, commas: boolean): MappedView | null {
  const n = text.length;
  let out = "";
  const origin: number[] = [];
  let joined = false;
  let copied = 0;
  for (let i = 0; i < n; i += 1) {
    if (!isQuoteCode(text.charCodeAt(i))) continue;
    let j = i + 1;
    while (j < n && isLayoutCode(text.charCodeAt(j))) j += 1;
    const joiner = j < n ? text.charCodeAt(j) : -1;
    if (joiner !== 0x2b && !(commas && joiner === 0x2c)) continue;
    j += 1;
    while (j < n && isLayoutCode(text.charCodeAt(j))) j += 1;
    if (j >= n || !isQuoteCode(text.charCodeAt(j))) continue;
    out += text.slice(copied, i);
    for (let k = copied; k < i; k += 1) origin.push(k);
    copied = j + 1;
    i = j;
    joined = true;
  }
  if (!joined) return null;
  out += text.slice(copied);
  for (let k = copied; k < n; k += 1) origin.push(k);
  return { text: out, origin };
}

/**
 * The text with JSON's `\uXXXX` and `\/` escapes decoded, so a caret or a slash a JSON writer
 * escaped reads as itself. A doubled backslash is one literal backslash and is kept as written,
 * so the text after it is never read as an escape. A line break an escape spells becomes a space,
 * so every line of the view is a line of the file. `null` when nothing was decoded.
 *
 * A JavaScript or TypeScript source also gets the engine's own decoded view of its literals.
 */
export function decodeJsonEscapes(text: string): MappedView | null {
  if (!text.includes("\\u") && !text.includes("\\/")) return null;
  const n = text.length;
  let out = "";
  const origin: number[] = [];
  let decoded = false;
  let i = 0;
  while (i < n) {
    if (text.charCodeAt(i) !== 0x5c || i + 1 >= n) {
      out += text[i] ?? "";
      origin.push(i);
      i += 1;
      continue;
    }
    const next = text.charCodeAt(i + 1);
    if (next === 0x2f) {
      out += "/";
      origin.push(i);
      decoded = true;
      i += 2;
      continue;
    }
    if (
      next === 0x75 &&
      i + 6 <= n &&
      isHexCode(text.charCodeAt(i + 2)) &&
      isHexCode(text.charCodeAt(i + 3)) &&
      isHexCode(text.charCodeAt(i + 4)) &&
      isHexCode(text.charCodeAt(i + 5))
    ) {
      const code = Number.parseInt(text.slice(i + 2, i + 6), 16);
      const lineBreak = code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
      out += lineBreak ? " " : String.fromCharCode(code);
      origin.push(i);
      decoded = true;
      i += 6;
      continue;
    }
    // Any other escape, a doubled backslash included, is kept as written, both characters.
    out += text.slice(i, i + 2);
    origin.push(i, i + 1);
    i += 2;
  }
  return decoded ? { text: out, origin } : null;
}

/** Whether `bytes` holds the byte pair `a`, `b` anywhere. */
function hasBytePair(bytes: Buffer, a: number, b: number): boolean {
  for (let i = bytes.indexOf(a); i !== -1 && i + 1 < bytes.length; i = bytes.indexOf(a, i + 1)) {
    if (bytes[i + 1] === b) return true;
  }
  return false;
}

/**
 * The bytes decoded as UTF-16, little and big endian, when they look like UTF-16 text: a byte
 * order mark, or a caret in one of the two byte orders. A view that would decode a byte order
 * mark drops it.
 */
export function utf16Views(bytes: Buffer): string[] {
  const even = bytes.subarray(0, bytes.length - (bytes.length % 2));
  const markLe = even.length >= 2 && even[0] === 0xff && even[1] === 0xfe;
  const markBe = even.length >= 2 && even[0] === 0xfe && even[1] === 0xff;
  const views: string[] = [];
  const decode = (le: Buffer): string => {
    const text = le.toString("utf16le");
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  };
  if (markLe || (!markBe && hasBytePair(even, 0x5e, 0x00))) views.push(decode(even));
  if (markBe || (!markLe && hasBytePair(even, 0x00, 0x5e))) {
    views.push(decode(Buffer.from(even).swap16()));
  }
  return views;
}

/** What tells two findings apart: place, rule, position and the value they were raised on. */
function keyOf(found: Found): string {
  const { place, rule, line, offset } = found.finding;
  return `${place}\0${rule}\0${String(line ?? offset)}\0${found.value}`;
}

/**
 * Add a view's findings to `out`, all of the first view's and, from each later view, only those no
 * earlier view gave with the same key. Two findings of one view are never merged.
 */
function addView(out: Found[], seen: Set<string>, view: readonly Found[]): void {
  const fresh = view.filter((f) => !seen.has(keyOf(f)));
  for (const f of fresh) {
    out.push(f);
    seen.add(keyOf(f));
  }
}

/**
 * The text sweep over the file's own text, then over each view of it that spells what the raw
 * text hides: literals joined, JSON escapes decoded, and UTF-16 decoded. A view's finding is kept
 * unless an earlier view gave the same value, under the same rule, on the same line.
 */
function scanFileText(sweep: Sweep, text: string, bytes: Buffer): void {
  const starts = lineStartsOf(text);
  const fileLine = (offset: number): number => lineAt(starts, offset);
  const seen = new Set<string>();
  const raw: Found[] = [];
  scanText(sweep.allow, text, { place: TEXT_PLACE, out: raw, lineOf: fileLine });
  addView(sweep.found, seen, raw);
  for (const view of [joinLiterals(text, false), decodeJsonEscapes(text)]) {
    if (view === null) continue;
    const lineOf = (offset: number): number => fileLine(view.origin[offset] ?? 0);
    const out: Found[] = [];
    scanText(sweep.allow, view.text, { place: TEXT_PLACE, out, lineOf });
    addView(sweep.found, seen, out);
  }
  for (const view of utf16Views(bytes)) {
    const viewStarts = lineStartsOf(view);
    const lineOf = (offset: number): number => lineAt(viewStarts, offset);
    const out: Found[] = [];
    scanText(sweep.allow, view, { place: TEXT_PLACE, out, lineOf });
    addView(sweep.found, seen, out);
  }
}

/** Walk one decoded object into a sweep of its own, so its findings and halts can be judged. */
function walkObject(allow: AllowList, decoded: Buffer): Sweep {
  const own: Sweep = { allow, found: [], halts: new Map() };
  scanDicom(own, decoded, true);
  scanEmbeddedText(own, decoded.toString("utf8"));
  return own;
}

/**
 * Decode every base64 run and give the ones that are Part 10 objects the tag walk and the text
 * sweep. A run that does not decode to a DICOM stream is dropped: an arbitrary blob carries no
 * evidence of what it is. A decoded object's halt is the page's, the file a developer edits.
 *
 * Every run of the file's own text is walked. Then the runs of the text with string literals
 * joined (by `+` or as array elements) and with JSON escapes decoded, except a run the file's own
 * text already holds, which was walked to its end. A view's findings are kept unless an earlier
 * run gave the same one. A view run's halt is dropped only when it lies past the end of an object
 * the file's own text holds as the run's prefix and walked cleanly, and fewer bytes than one
 * element header follow that end: joining a literal to the next one (`"<base64>", "base64"`) adds
 * a few bytes after it, and they can hold no element.
 */
function scanEmbeddedObjects(sweep: Sweep, text: string): void {
  const seen = new Set<string>();
  const rawRuns = new Set<string>();
  /** Runs of the file's own text that decoded to an object walked to its end with no halt. */
  const clean: string[] = [];
  const raw: Found[] = [];
  for (const run of base64Runs(text)) {
    rawRuns.add(run);
    const decoded = Buffer.from(run, "base64");
    if (fileMetaStart(decoded) === null) continue;
    const own = walkObject(sweep.allow, decoded);
    raw.push(...own.found);
    for (const [reason, at] of own.halts) halt(sweep, reason, at);
    if (own.halts.size === 0) clean.push(run);
  }
  addView(sweep.found, seen, raw);
  for (const view of [joinLiterals(text, true), decodeJsonEscapes(text)]) {
    if (view === null) continue;
    const out: Found[] = [];
    for (const run of base64Runs(view.text)) {
      if (rawRuns.has(run)) continue;
      const decoded = Buffer.from(run, "base64");
      if (fileMetaStart(decoded) === null) continue;
      const own = walkObject(sweep.allow, decoded);
      out.push(...own.found);
      // The bytes a clean prefix run decodes to whole: three for every four characters.
      let cleanEnd = 0;
      for (const prefix of clean) {
        if (run.startsWith(prefix))
          cleanEnd = Math.max(cleanEnd, Math.floor(prefix.length / 4) * 3);
      }
      for (const [reason, at] of own.halts) {
        // Dropped only when what follows the clean object is too short to hold one element
        // header, so it can hide no element at all.
        const tailOnly = cleanEnd > 0 && at >= cleanEnd && decoded.length - cleanEnd < 8;
        if (!tailOnly) halt(sweep, reason, at);
      }
    }
    addView(sweep.found, seen, out);
  }
}

/**
 * The reasons the tag walk stops early in one object's bytes, in the order first met. For tests:
 * the scan reports them on stderr.
 */
export function dicomHalts(bytes: Buffer): string[] {
  const allow: AllowList = {
    names: new Set(),
    dobs: new Set(),
    ids: new Set(),
    emailDomains: new Set(),
    addresses: new Set(),
    cities: new Set(),
    zips: new Set(),
    phones: new Set(),
    emails: new Set(),
    fileEmails: new Map(),
    personNames: new Set(),
    personNamePrefixes: new Set(),
    dates: new Set(),
  };
  const sweep: Sweep = { allow, found: [], halts: new Map() };
  scanDicom(sweep, bytes, false);
  return [...sweep.halts.keys()];
}

/** Files whose tag walk stopped early, keyed by repo-relative path, for the PARTIAL report. */
const partialFiles = new Map<string, Set<HaltReason>>();

/** The DICOM field detector, as a plug-in of the shared engine. */
export const dicomDetector: PhiDetector = {
  name: "dicom",
  places: PLACES,
  detect({ path, text, bytes, allow }) {
    const sweep: Sweep = { allow, found: [], halts: new Map() };
    scanDicom(sweep, bytes, false);
    scanFileText(sweep, text, bytes);
    scanEmbeddedObjects(sweep, text);
    if (sweep.halts.size > 0) {
      const seen = partialFiles.get(path) ?? new Set<HaltReason>();
      for (const h of sweep.halts.keys()) seen.add(h);
      partialFiles.set(path, seen);
    }
    return sweep.found.map((f) => f.finding);
  },
};

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

/** The three roots, repo-relative. `README.md` is a file root; the others are directories. */
const SCAN_ROOTS = ["test", "README.md", "docs-content"] as const;

function inScope(relPath: string): boolean {
  return SCAN_ROOTS.some((root) => relPath === root || relPath.startsWith(`${root}/`));
}

/** Print what the tag walk did not read. Not a hit, so it never moves the exit code. */
function reportPartial(): void {
  if (partialFiles.size === 0) return;
  for (const [path, reasons] of partialFiles) {
    process.stderr.write(
      `[phi-scan] PARTIAL: ${path}: the DICOM tag walk stopped before the end of an object: ` +
        `${[...reasons].join("; ")}\n`,
    );
  }
  process.stderr.write(
    `[phi-scan] the DICOM tag walk stopped early in ${String(partialFiles.size)} file(s). The ` +
      "text sweep still read their bytes, but a clean result over an object the walk did not " +
      "read to the end is not a clearance of that object.\n",
  );
}

/**
 * Whether this script is the command, rather than a module that a test or another script imports.
 * The answer is no only when `process.argv[1]` is a file other than this one, as it is in a test
 * runner's worker. A start that names no file, such as standard input or `node --import`, runs it:
 * a scan nobody asked for is seen, and one that did not run would exit 0, which reads as clean.
 */
function invokedAsCommand(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return true;
  try {
    if (!statSync(entry).isFile()) return true;
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
}

if (invokedAsCommand()) {
  // `process.exitCode`, never `process.exit()`: stderr is a pipe under CI and the test suite, and
  // exiting at once can drop the tail of the report. A late `EPIPE` from a reader that went away
  // would otherwise exit 1, the code that means hits were found, so it is discarded.
  const discardLateStdioError = (): void => {};
  process.stdout.on("error", discardLateStdioError);
  process.stderr.on("error", discardLateStdioError);
  const code = runPhiScan({
    exitCodes: { clean: 0, hits: 1, refuse: 2 },
    scanRoots: SCAN_ROOTS,
    isWalkReadable: inScope,
    isStagedReadable: inScope,
    detectors: [dicomDetector],
  });
  if (code !== 2) reportPartial();
  process.exitCode = code;
}
