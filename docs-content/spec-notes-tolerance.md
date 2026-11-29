---
id: spec-notes-tolerance
title: Tolerance and the warning model
sidebar_label: Tolerance and warnings
description: The two warning tiers, the small fatal set, what a diagnostic carries and leaves out, and how to make a parse stricter.
---

# Tolerance and the warning model

Real scanners and archives emit objects that deviate from the letter of the standard in documented,
recoverable ways: odd-length values with no padding, a missing preamble, an off-spec VR, a
group-length that disagrees with reality. `@cosyte/dicom` follows **Postel's Law**: the parser is
liberal (it recovers and records a stable-coded warning), and the serializer is conservative. A
recoverable quirk is **never** a silent change and never a throw.

## Two tiers plus a small fatal set

- **Recoverable deviations → a warning.** The parser recovers, keeps the data, and appends a
  `DicomParseWarning` to `ds.warnings` carrying a **stable code** and the **byte offset** where it
  occurred (e.g. `DICOM_ODD_LENGTH_VALUE_PADDED`, `DICOM_MISSING_PREAMBLE`, `DICOM_VR_MISMATCH`,
  `DICOM_FILE_META_GROUP_LENGTH_MISMATCH`). **No count is written here.** One was, it read 25 while
  the registry held more, and the README's copy of the same numeral was corrected twice before being
  deleted. `DICOM_WARNING_CODES` is the list, and the locked inline snapshot in
  `test/property/warning-codes.snapshot.test.ts` measures it on every run.
- **Unrecoverable structural corruption → a throw.** A Tier-3 condition throws a typed
  `DicomParseError`, and the whole set is `DICOM_NOT_PART_10`, `DICOM_INVALID_FILE_META`,
  `DICOM_UNSUPPORTED_TRANSFER_SYNTAX`, and `DICOM_EMPTY_INPUT`. **No count is written here either**, for the same
  reason as above: `DICOM_FATAL_CODES` is the registry and enumerating it is the honest form. Everything
  short of "these bytes are not a readable Part 10 object" is a warning.

```ts runnable
import { parseDicom, DICOM_WARNING_CODES } from "@cosyte/dicom";

// Synthetic object with the 128-byte preamble omitted: a recoverable quirk.
const buf = Buffer.from(
  "AgAAAFVMBAAcAAAAAgAQAFVJFAAxLjIuODQwLjEwMDA4LjEuMi4xAAgAYABDUwIAQ1QQACAATE8GAE1STi00Mg==",
  "base64",
);

const ds = parseDicom(buf);

// It parsed. The data is intact...
ds.series.modality; // => "CT"
ds.patient.id; // => "MRN-42" /* synthetic */

// ...and the deviation is recorded, not hidden.
ds.warnings.map((w) => w.code); // => ["DICOM_MISSING_PREAMBLE"]
ds.warnings[0]?.code === DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE; // => true
typeof ds.warnings[0]?.position?.byteOffset; // => "number"
```

## Fatal input throws a typed error

An unreadable object throws `DicomParseError`, whose `.code` is a member of `DICOM_FATAL_CODES`. Narrow
on it with `err instanceof DicomParseError`:

```ts runnable
import { parseDicom, DicomParseError, DICOM_FATAL_CODES } from "@cosyte/dicom";

let code: string | undefined;
try {
  parseDicom(Buffer.alloc(0)); // no bytes at all
} catch (err) {
  if (err instanceof DicomParseError) code = err.code;
}

code; // => "DICOM_EMPTY_INPUT"
code === DICOM_FATAL_CODES.DICOM_EMPTY_INPUT; // => true
```

## What a diagnostic carries, and what it does not

A Tier-2 warning's `message` is looked up in a frozen registry keyed by the warning code, and the
only substitutions are structural. No factory takes a string read out of the file, so a value cannot
be interpolated even by a future call site that tries. A token that fails its check renders as
`<withheld>` rather than being echoed. `w.code` and `w.position` carry nothing from the document.

**The three substitutions are bounded three different ways, and they are not interchangeable.**

- **`{tag}` is a MEMBERSHIP test.** `renderTag` renders a tag only when PS3.6's element registry
  carries a **literal row** for it. A repeating-group family row is not membership: `(50xx,xxxx)`
  Curve Data leaves the whole 16-bit element number free, so a family test admits 16 x 65,536 tags
  whose free bits are raw document bytes: `"\fPAR"` composes `500C5241` and returns all four
  payload bytes with one typed read.
- **`{vr}` is a membership test** against the 34 VRs PS3.5 2026c §6.2 defines.
- **A raw number a header carries has neither a shape nor a membership to test, so where it is
  bound at all the bound is the absence of the slot.** There is no `renderLength` and there must not
  be one. `DICOM_ODD_LENGTH_VALUE_PADDED`, `DICOM_NONZERO_RESERVED_BYTES`, and
  `DICOM_PIXEL_DATA_LENGTH_MISMATCH` cannot be handed one. **And a raw number SHIFTED by a constant the
  reader can compute is that raw number**, because an addition puts it back, so a bound on a
  rendering's magnitude bounds nothing about its content: `DICOM_ITEM_CROSSES_SEQUENCE_END` printed
  the bytes that remained inside the sequence, which is the sequence's own declared Value Length less
  the bytes of that sequence already consumed. It cannot be handed either number now.

**The exceptions are named in ONE place that is not a record of a past change, and are deliberately
not restated here**: the `WARNING_MESSAGES` docblock in `src/parser/warnings.ts`. No count of the copies is quoted, here or
there: this package deletes a count it has corrected twice rather than incrementing it.

**What the membership rule closed.** In an earlier release `renderTag` validated a tag's _shape_, and a
shape test admits all 2^32 tags. Measured: a `(0008,4000)` `ST` carrying `"MR BRAIN SMITHSON "` whose
Value Length under-declares by 12 desynchronizes the **Explicit VR LE** reader onto a fabricated
header whose declared length is odd, and `DICOM_ODD_LENGTH_VALUE_PADDED` rendered four bytes of the
payload as its tag (`4E495320`, `"IN S"` in wire order) **and four more as its decimal length**,
eight consecutive payload bytes in one message. On six other under-declare deltas
`DICOM_NONZERO_RESERVED_BYTES` printed two more bytes of the same name as two decimals.

**What it costs, stated rather than minimized.** A tag PS3.6 does not name one at a time stops
appearing in every message: **private** tags, **Group Length** `(gggg,0000)` tags, and
**repeating-group members** such as `(6000,3000)` Overlay Data. The element is still in the Data Set
under that tag, and `position.byteOffset` locates the header.

**Which channel carries a message is part of the answer.** The fixtures that produce a desynchronized
read mostly die before a `Dataset` exists, so their messages reach a consumer through `onWarning` or
through the `{ strict: true }` `DicomParseError` rather than a surviving `ds.warnings`. That no
measured fixture put one on a surviving `ds.warnings` is a fact about those fixtures and not a
promise about the parser.

**Two carriers this page named until recently are now bound, by a signature and not by a branch.**
`DICOM_PRIVATE_TAG_NO_CREATOR`, `DICOM_IMPLICIT_VR_FOR_PRIVATE_TAG_WITHOUT_VR`, and
`DICOM_PRIVATE_CREATOR_UNKNOWN` take no tag parameter at all: all three fire only on an **odd** group,
and an odd group is the one class of tag no closed table this library holds can vouch for: PS3.6's
registry is even-group and a `DicomProfile`'s private dictionary is keyed by a creator string. The element
stays in the object under its tag and `position.byteOffset` locates the header.
`report.embeddedAttributes[].hidden` is bound too, by membership rather than by signature: an entry is
a tag the run's own resolved Annex E action fired on that has a **literal row** in PS3.15 Table
E.1-1: 653 of them. **A repeating-group mask hit is excluded, and that is the load-bearing half**:
`(50xx,xxxx)` Curve Data leaves the whole 16-bit element number free, so a mask match proves a rule
exists without making the membership finite: a draft that stopped at "an even group" was measured
admitting `500C5241`, four payload bytes recoverable with one typed read. `hidden` can be empty on a
real finding, and it is still uncapped.

**A Tier-3 fatal's `message` is bounded the same way, and it was not always.** Every message
`parseDicom` throws now comes from a second frozen registry, keyed by the structural reason for the
refusal rather than by the fatal code (`DICOM_FATAL_CODES` is locked, and several of its members are raised
for more than one reason). Those keys are internal: `err.code` carries the fatal code, the message
text says which reason, and the key itself appears nowhere on the error. Until this release several
of those messages were assembled at the throw site out of template literals and printed the element's tag, its declared length, or both. That reads as
harmless and is not. **The reason is NOT that such a fatal fires only when a length field is lying.**
It fires on an honestly truncated file too, where every declared length is correct and the transport
simply lost bytes: a spec-clean object cut short by two bytes throws `DICOM_INVALID_FILE_META` for an
element whose Value Length reaches past the end of the input, and a file cut short inside its File
Meta group throws `DICOM_INVALID_FILE_META` for a `(0002,0000)` group length that does, both with nothing
fabricated anywhere. Both readings are covered by the same bound because the withheld numbers are four bytes a sender wrote in either of them. What
makes the desynchronized reading the sharp one is that those four bytes are then somebody's name:
measured on a synthetic `"MR BRAIN SMITHSON "`, one such message printed
`Element 41524E49 declared length=1330858068`, which is `"RAIN"` followed by `"THSO"`: eight
consecutive bytes of the payload in two fields, each recoverable with a single typed read.

The bound is the same one the Tier-2 registry uses, and it is structural rather than a discipline:
**the factory signatures take no tag and no wire-length parameter at all**, so there is no slot for
one to travel through. `position.byteOffset` identifies the element instead. What a fatal message can
still carry is named one entry at a time: a VR checked against the closed 34-VR set, a library
constant, or the caller's own cap, PS3.6's registry name for an unsupported Transfer Syntax UID, and a
zlib error code checked against zlib's own nine-name table.

**And a count of the bytes left in the buffer is not on that list any more, which is a change to two
message texts in this release.** In an earlier release those same two `DICOM_INVALID_FILE_META` messages,
for an element and for a `(0002,0000)` group length reaching past the end, each printed
`buffer.length - cursor.position`, defended as bounded by bytes actually present. That bounds the number's magnitude. The parser reads a defined-length
Sequence Item from a **slice**, so inside one the buffer is that Item and the subtraction publishes
the Item's own 32-bit declared length, less an offset the same message prints. That is a raw wire
field a sender wrote, which is the class this registry refuses everywhere else. Measured with a
declared Item Length of `21320`: the message read `21312`, `21288`, or `21272` depending on where
inside the Item the offending element sat. **A raw number
shifted by an amount the reader can compute is that raw number, and here the amount is variable**, so
the slot is gone from both signatures rather than filtered. The cost is stated where it falls:
the `(0002,0000)` group-length message is raised at the root, where that count was the caller's own
input size and leaked nothing, and it loses the number anyway, because a bound that holds only where a
function happens to be called from is not a bound.

**A `DicomParseError` carries no byte of the input either.** It carries a code, a registry message,
`byteOffset`, `offsetFrame` and, for an escalated warning, `contextPath`. Its `snippet` field once
held up to 16 bytes of the source rendered as hex; it is deprecated, always the empty string, and
removed in the next minor release. To look at the bytes an error names, index your own buffer by
`byteOffset` where `offsetFrame` is `"input"`.

**The offset says which frame it is counted in.**
`err.byteOffset` was left as the sole locator on the two messages that lost their remaining-bytes
count, and a number alone does not say where its zero is: the same defect in the same file reports
`0`, `24`, or `40` depending on where inside the Sequence Item the offending element sits.
`err.offsetFrame` names the coordinate system, from a closed three-entry set the parser chooses
(`"input"`, `"inflated-dataset"`, `"value-slice"`), and the `Error.message` suffix carries it too, so
it now reads `(offset=N frame=F)`. **Only `"input"` means the number indexes the buffer you passed
in.** A consumer that cuts its own copy of the file at an offset raised inside an Item reads an
unrelated element.

**The frame's NAME is published and its ORIGIN is not, deliberately.** Where a slice begins is the sum
of declared lengths that reached it, so publishing it would hand back by subtraction the wire field
these same messages withhold. **Two residuals stay open and neither is closed here**:
`DicomParseWarning.position` carries no frame beyond its `deflated` flag, and `Element.byteOffset`
carries none at all: it reads `0` inside a defined-length Item and file-absolute inside an
undefined-length one, and has since the parser was written.

### The model fields that are bounded, and the ones that are values

A downstream package that reads this model and builds its own diagnostics from it needs to know which
strings are identifiers this parser composed and which are bytes the sender wrote. These are
identifiers, with the bound each one actually has. Some rows are a length rather than a membership
test, and they say so. **And `contextPath` has no bound at all**: it was listed here as
structural until it was measured, and it now has its own row saying what it really is. It is not the
only entry read off the wire (`removedPrivateTags` and `UnauditableSequenceFinding.tag` are too, and
are disclosed as such in [Troubleshooting](./troubleshooting.md)); it is the one that was described as
though it were not:

| Field                                                                                          | Bound                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Element.tag`                                                                                  | Composed here: eight uppercase hex digits from the header's four bytes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Element.vr`                                                                                   | Two bytes, taken from the wire as-is. **Checked against the closed 34-VR set only where a message renders it**, so a non-conformant sender's two bytes do reach this field (Postel's Law: the on-wire VR is trusted). Two bytes is a hard length bound, not a membership one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `Element.privateCreator`                                                                       | The active `DicomProfile`'s private dictionary must name it, or it reads `<withheld>`. With no profile, nothing is recognized. It is populated only from a block reservation made in the element's **own** Data Set, so it is `undefined` on a private element in a Sequence Item that claimed no block.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Element.specificCharacterSet`                                                                 | PS3.3's closed defined-term table must name it, or it reads `<withheld>`. The exported `parseSpecificCharacterSet` bounds its results the same way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `FileMeta.transferSyntaxUID`                                                                   | A member of a closed set: the four native syntaxes, the PS3.5 2026c section A.4 encapsulation syntaxes, and the four JPIP Referenced syntaxes of sections A.6, A.7, A.11 and A.12. Any other value is a fatal, so no parsed dataset carries one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `FileMetaRawElement.tag` / `.vr`                                                               | As above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `DeidentifiedAttribute.tag` / `.keyword` / `.action` / `.applied` / `.repeatingGroup`          | Composed from the Part 6 and Annex E tables. `tag` is bound to a tag those tables carry a row for, which is membership in a closed table; an attribute Annex E has no row for is not audited here at all.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `DeidentifyReport.removedPrivateTags` / `.retained`                                            | Tags, and the option names you passed in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `contextPath`, on `DeidentifiedAttribute` and on all three findings that carry one             | **Unbounded, and this row is the correction.** A segment is `TAG[index]`; the tag half is whatever tag the descent walked, read off the wire, with neither a shape test nor a closed table behind it. On a file whose under-declared Value Length desynchronized the reader onto four bytes inside somebody's value, those four bytes are published here. Measured: a `LO` carrier holding `MRS BRAIN SMITHSON` yielded `contextPath: ["53484E4F[0]"]`, which is `HSON` in wire order, with no warning and every finding array empty; that tag has no PS3.6 row, so `deidentify()` now removes that fabricated Sequence whole, and the field is unchanged on every Sequence a run does descend. Treat it as PHI when the source is untrusted.                                                                                                                                                              |
| `EmbeddedAttributeFinding.tag` / `.vr` / `.hidden`                                             | Composed. `hidden` holds tags this parser built from four bytes each, and the bytes were sitting inside a value, so they are re-composed as `Tag` here, never echoed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `UnauditableSequenceFinding.tag` / `.applied` / `.byteLength`, `UndefinedVrFinding.byteLength` | Composed, plus an input-derived number, and **the number is the part this row exists to correct**. `byteLength` is `Element.rawBytes.length`, which EQUALS the declared Value Length read off the element header, so where that header was fabricated by an under-declared length upstream it is four document bytes wearing a decimal: `"SO\0\0"` publishes `20307`, two letters of a surname, put back with one `readUInt32LE`. The bytes are never echoed; the number they decode to is. `DICOM_DEIDENT_SEQUENCE_NOT_AUDITABLE` and `DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE` rendered the same number in an earlier release and do not any more, which leaves these fields its only publisher. **`applied` is one of two literals this package writes (`"emptied"` / `"kept"`), so it is composed; read it before the other two, because it is what says whether the value is still in your output.** |

Everything else on the model is a **value**, and carries whatever the file carried:
`Element.rawBytes`, `Element.value`, `FileMeta.mediaStorageSOPClassUID`,
`.mediaStorageSOPInstanceUID`, `.implementationClassUID`, `.implementationVersionName`,
`.sourceApplicationEntityTitle`, `.fileMetaInformationVersion`, `FileMetaRawElement.value`, and the
**keys** of `DeidentifyReport.uidMap` (the source UIDs, kept so replacement stays consistent across a
study). Treat those as PHI. They are what the parser is for.

See [Troubleshooting](./troubleshooting.md) for the full symptom table and the logging posture.

## Escalate when you want strictness

The tolerance posture is not fixed. A [source profile](./spec-notes-profiles.md) can **escalate** chosen
warning codes to a thrown error (a stricter gate for a trusted sender) or mark benign,
high-volume codes **expected** for a known-quirky source, without ever loosening a correct decode
or removing a warning. The built-in
`profiles.strict` and `profiles.lenient` are the two ends of that dial.

`DicomParseOptions` is the per-call form of the same dial, and every field is optional:

| Field           | What it does                                                                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `strict`        | Escalates **every** Tier-2 warning to a thrown `DicomParseError` whose `code` is the warning's code and whose message is the warning's registry message.                          |
| `onWarning`     | An `OnWarningCallback`, invoked once per Tier-2 warning as it is emitted. It fires after the warning is recorded, and a throw from it is swallowed rather than failing the parse. |
| `stripPreamble` | How to treat an object that arrives without the 128-byte preamble and `DICM`.                                                                                                     |
| `copyValues`    | Whether element values are copied out of the input buffer or held as views into it.                                                                                               |
| `profile`       | The `DicomProfile` to parse under.                                                                                                                                                |

## The exported diagnostic types

| Export                | What it is                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DICOM_WARNING_CODES` | The frozen Tier-2 registry. **It is the list**, and the locked inline snapshot in `test/property/warning-codes.snapshot.test.ts` measures it on every run. Read it rather than a numeral written anywhere.    |
| `DicomWarningCode`    | The discriminant type over that registry. It widens with each new code, so treat it as open: [Compatibility](./compatibility.md#exports-that-grow-between-releases).                                          |
| `DicomParseWarning`   | One recorded deviation: its `code`, its `position`, and a `message` looked up in the frozen registry.                                                                                                         |
| `DICOM_FATAL_CODES`   | The frozen Tier-3 registry. Same rule: enumerate it, never count it.                                                                                                                                          |
| `DicomFatalCode`      | The discriminant type over that registry. `DicomParseError.code` is a `DicomFatalCode` or, for an [escalated warning](./error-handling.md#when-a-warning-becomes-a-throw), that warning's `DicomWarningCode`. |
| `DicomParseError`     | The thrown class, for a fatal and for an escalated warning. Carries `code`, `byteOffset`, `offsetFrame` and `message`, and no byte of the input (`snippet` is deprecated and empty).                          |
| `DicomPosition`       | Where a diagnostic happened: `byteOffset`, plus `fileMeta` / `deflated` flags and a `contextPath` for a nested Sequence Item. Read the frame note below before indexing anything with it.                     |
| `OFFSET_FRAMES`       | The frozen set of frames a `byteOffset` may be counted in: the caller's own input, the inflated Data Set of a Deflated object, or a slice this parser cut from inside a Value Field.                          |
| `OffsetFrame`         | The discriminant type over that set. **Only the input frame's offsets index the buffer you passed in**, and `DicomParseError.offsetFrame` is what says which frame you have.                                  |
