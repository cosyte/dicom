/**
 * The carrier leaf leaks, mechanism (2) - an element whose **on-wire VR is
 * not one of the 34 PS3.5 §6.2 defines** carried a source Patient ID into
 * de-identified output.
 *
 * ## The shape, and why it is not the over-declare defect
 *
 * `dicom#53` closed the **over**-declare: a Value Length longer than the value that
 * was encoded, which swallows the following element into this one's value. This
 * is the **under**-declare, and it is not a swallow at all. The reader finishes
 * the short value early, and the leftover bytes of the value that was actually
 * written are read as the next Data Element header - so its tag, its VR and its
 * length are all fragments of somebody's value, and the element that genuinely
 * followed is consumed as this fabricated element's "value".
 *
 * ## ▶ RE-CUT BY the unrecognized VR short-form fix, AND THE RE-CUT IS THE POINT
 *
 * These fixtures used to under-declare a 14-byte `"CARRIER-VALUE "` by 6, whose
 * leftover `"VALUE "` read as tag `(4156,554C)` with the VR bytes `"E "`. That
 * file **no longer parses at all**: PS3.5 2026c §6.2 makes an unrecognized VR
 * long-form, so those six leftover bytes are no longer a whole header and the
 * parser refuses the file rather than manufacturing an element from the middle
 * of a value. The de-identify rule under test here did not change - its
 * *cheapest* producer did.
 *
 * So the fixtures now write a carrier whose leftover bytes are a **complete
 * PS3.5 §6.2-conformant header**: four tag bytes, an unrecognized VR, two zero
 * reserved bytes and a 32-bit VL of 18 - exactly the `(0010,0020)` header and
 * value that follow. The tag `(4854,4F53)` and the VR `"ZZ"` are therefore still
 * **derived from the fixture**, not chosen: change the carrier's value and they
 * change with it. And the rule is still load-bearing, because this shape reaches
 * `deidentify()` with `warnings: []`, no `(0010,0020)` in the object, and the
 * identifier sitting inside the fabricated element's value.
 *
 * ## Why the string controls are here and not in a binary-only file
 *
 * Mechanism (1), the residual `dicom#53` disclosed, is bounded to **binary** carriers
 * because its detection turns on the carrier VR's repertoire. This one is not:
 * the carrier's own VR never enters the decision, so `LO` and `ST` carriers
 * reach it exactly as `OB` does. That is measured, not assumed - on the grid at
 * `35adc2d`, 6 of the 8 leaking `delta=-6` cells were Explicit VR LE and two of
 * those were the `LO` and `ST` controls.
 *
 * ## What must NOT move
 *
 * `UN` is one of the 34. Every control below that asserts an ordinary `UN` or an
 * Implicit VR LE fallback survives is pinning the line the sibling
 * `SQ`-with-no-items rule could not draw: "unknown to the dictionary" is a much
 * larger set than "not a VR", and a rule keyed on the former would empty every
 * `UN` element in every file.
 *
 * Every behavioral expectation was run red against `35adc2d`.
 *
 * ## ▶ RE-POINTED BY the unregistered element removal, AND WHY THE UNDEFINED-VR RULE KEEPS A POPULATION
 *
 * The fabricated `(4854,4F53)` has no PS3.6 2026d row and no Table E.1-1 row, so
 * the unregistered-element rule now answers it first: it is **removed**, not
 * emptied, and recorded on `report.unregisteredElementRemovals` only. The
 * cases that asserted the emptying and the undefined-VR record on that fixture
 * assert now. The undefined-VR rule is unchanged and still answers a
 * **registered** tag Table E.1-1 does not list that carries a VR outside the 34
 *, which is the population the cap test below and the control run
 * on.
 */

import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";

import { MAX_UNDEFINED_VR_FINDINGS, deidentify } from "../../src/deident/deidentify.js";
import { annexE } from "../../src/dictionary/annex-e.js";
import { registryKeys } from "../../src/dictionary/registry.js";
import { isRegisteredTag } from "../../src/dictionary/registered.js";
import { type Tag, type VR } from "../../src/dictionary/types.js";
import { defineDicomProfile } from "../../src/index.js";
import { parseDicom } from "../../src/parser/index.js";
import { DICOM_WARNING_CODES } from "../../src/parser/warnings.js";
import { serializeDicom } from "../../src/serialize/serialize.js";
import { buildDicom } from "../_helpers/build-dicom.js";
import { bufferOf } from "../../src/dataset/bytes.js";

const TS_EXPLICIT_LE = "1.2.840.10008.1.2.1";
const TS_IMPLICIT_LE = "1.2.840.10008.1.2";

/** Synthetic throughout. No real identifier appears in this file. */
const PATIENT_ID = "MRN-11111";
const ROOT_NAME = "ROOT^PATIENT";

/** `(0010,0020)` Patient ID: `Z` in Table E.1-1. */
const PATIENT_ID_TAG: Tag = "00100020";
/** `(2000,0050)` Film Session Label: `LO`, absent from Table E.1-1, so it is kept. */
const LO_CARRIER: Tag = "20000050";
/** `(2010,0010)` Image Display Format: `ST`, absent from Table E.1-1. */
const ST_CARRIER: Tag = "20100010";
/** `(4010,1006)` Threat Sequence: `OB`, absent from Table E.1-1. */
const OB_CARRIER: Tag = "40101006";
/** `(3002,0003)` RT Image Label: an `LO` tag the fixtures write a real `UN` over. */
const UN_TAG: Tag = "30020003";

/**
 * The element the under-declare fabricates: tag `(4854,4F53)`, VR bytes `"ZZ"`.
 * Both fall out of {@link CARRIER_PREFIX}'s tail read as an Explicit VR LE
 * header - see the module note. Asserting the exact tag is deliberate: it proves
 * the fixture produced the shape under test rather than merely producing *a*
 * failure.
 *
 * The four bytes are `"THSO"` in wire order - **four letters of the surname in
 * {@link CARRIER_PREFIX}**, which is why no diagnostic here may name the tag.
 */
const FABRICATED_TAG: Tag = "48544F53";

/** The surname the fabricated tag is cut out of. */
const SURNAME = "SMITHSON";

/**
 * The carrier payload's head: **a patient's name**, whose last four bytes become
 * {@link FABRICATED_TAG}. A benign payload cannot express that - a diagnostic
 * that echoed the tag would still look clean - and a fixture that cannot show
 * the leak measures nothing. That is the vacuity class this repo has now been
 * caught by twice, and the reason the first version of this file shipped a PHI
 * echo straight past its own `not.toContain` assertion.
 */
const CARRIER_PREFIX = "MR BRAIN SMITHSO";

/** The last four bytes of {@link CARRIER_PREFIX}, which become the tag. */
const TAG_BYTES = 4;

/** A payload with nothing in it worth republishing, for the no-op control. */
const BENIGN_CARRIER_VALUE = "CARRIER-VALUE";

/** `(0010,0020)`'s on-wire size in every syntax these fixtures use: 8 + 10. */
const TRAILING_ELEMENT_BYTES = 18;

function ascii(text: string): Buffer {
  const buf = Buffer.from(text, "latin1");
  return buf.length % 2 === 0 ? buf : Buffer.concat([buf, Buffer.from([0x20])]);
}

/**
 * The 8 bytes that complete {@link FABRICATED_TAG}'s header once the carrier's
 * declared length stops short of them: an unrecognized VR, the two zero reserved
 * bytes PS3.5 §7.1.2 requires, and a 32-bit VL covering the `(0010,0020)` that
 * follows.
 *
 * It is written little-endian, and every fixture in this file is Explicit VR LE
 * for that reason: under Explicit VR BE a reader takes the VL from the same four
 * bytes in the other order, so these exact bytes do not fabricate this exact
 * element. **There is no Explicit VR BE coverage of the fabricated shape here,
 * on either tree, and there never was** - `underDeclare`'s `transferSyntax`
 * parameter has never been passed at any call site. Said plainly rather than
 * implied, because a claim that a case is covered is worse than the gap.
 */
const FABRICATED_HEADER_TAIL = (): Buffer => {
  const vl = Buffer.alloc(4);
  vl.writeUInt32LE(TRAILING_ELEMENT_BYTES, 0);
  return Buffer.concat([Buffer.from("ZZ", "ascii"), Buffer.from([0x00, 0x00]), vl]);
};

/**
 * A file whose carrier under-declares its own Value Length by exactly the 8
 * trailing bytes above, desynchronizing the reader so that the `(0010,0020)`
 * that follows is read as the value of a fabricated element instead of as
 * itself.
 */
function underDeclare(carrier: Tag, vr: VR, transferSyntax = TS_EXPLICIT_LE): Buffer {
  const tail = FABRICATED_HEADER_TAIL();
  return buildDicom({
    transferSyntax,
    mediaStorageSOPClassUID: "1.2.840.10008.5.1.4.1.1.2",
    mediaStorageSOPInstanceUID: "1.2.826.0.1.3680043.10.1338.1",
    elements: [
      { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
      {
        tag: carrier,
        vr,
        value: Buffer.concat([ascii(CARRIER_PREFIX), tail]),
        // Stop the declared value four bytes BEFORE the crafted header, so the
        // tag is cut out of the surname rather than out of the crafted bytes.
        declaredLengthDelta: -(tail.length + TAG_BYTES),
      },
      { tag: PATIENT_ID_TAG, vr: "LO" as VR, value: ascii(PATIENT_ID) },
    ],
  });
}

function deidBytes(raw: Buffer): string {
  return bufferOf(serializeDicom(deidentify(parseDicom(raw)).dataset)).toString("latin1");
}

describe("an on-wire VR that is not a VR", () => {
  // -------------------------------------------------------------------------
  // The defect, and the fixture's own preconditions.
  // -------------------------------------------------------------------------

  it("the parser really does fabricate (4854,4F53) with the VR bytes 'ZZ'", () => {
    // The precondition every expectation below rests on. Without it a green
    // result could mean the remedy works OR that the fixture never produced the
    // shape - the vacuity class `dicom#50` shipped once and this repo now checks for.
    const ds = parseDicom(underDeclare(LO_CARRIER, "LO"));
    const fabricated = ds.get(FABRICATED_TAG);
    expect(fabricated).toBeDefined();
    expect(fabricated?.vr).toBe("ZZ");
    expect(bufferOf(fabricated?.rawBytes)?.toString("latin1")).toContain(PATIENT_ID);
    // And the real Patient ID element does NOT exist, which is why Table E.1-1
    // has nothing to act on and the identifier used to survive.
    expect(ds.has(PATIENT_ID_TAG)).toBe(false);
    expect(ds.warnings).toEqual([]);
  });

  it("does not write the source Patient ID into de-identified output", () => {
    expect(deidBytes(underDeclare(LO_CARRIER, "LO"))).not.toContain(PATIENT_ID);
  });

  it("removes the fabricated element rather than emptying it, header and all", () => {
    // The unregistered element removal. `(4854,4F53)` is unregistered, so removal - the stronger
    // outcome - takes precedence over the emptying below, and leaves no
    // fabricated tag bytes in the output where emptying kept the header.
    expect(isRegisteredTag(FABRICATED_TAG)).toBe(false);
    expect(annexE(FABRICATED_TAG)).toBeUndefined();
    const { dataset } = deidentify(parseDicom(underDeclare(LO_CARRIER, "LO")));
    expect(dataset.has(FABRICATED_TAG)).toBe(false);
    const out = serializeDicom(dataset);
    expect(parseDicom(out).has(FABRICATED_TAG)).toBe(false);
    expect(bufferOf(out).includes(Buffer.from("THSO", "latin1"))).toBe(false);
  });

  it("records it on the unregistered-removal record only, by byte offset, and NOT as an undefined VR", () => {
    const ds = parseDicom(underDeclare(LO_CARRIER, "LO"));
    const offset = ds.get(FABRICATED_TAG)?.byteOffset;
    expect(offset).toBeGreaterThan(0);
    const { report } = deidentify(ds);
    expect(report.unregisteredElementRemovals).toEqual([{ byteOffset: offset }]);
    expect(report.unregisteredElementRemovalCount).toBe(1);
    expect(report.undefinedVrElements).toEqual([]);
    expect(report.warnings.map((w) => w.code)).not.toContain(
      DICOM_WARNING_CODES.DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE,
    );
  });

  // -------------------------------------------------------------------------
  // The diagnostic must not republish the bytes it was raised about.
  //
  // These run on NAME_CARRIER_VALUE, whose leftover bytes ARE the surname. On
  // the benign payload the same assertions pass against an implementation that
  // echoes the tag - which is exactly what the first version of this file did,
  // shipping a PHI echo straight past its own `not.toContain`. A fixture that
  // cannot express the leak measures nothing.
  // -------------------------------------------------------------------------

  it("the fabricated tag really is made of the patient's surname", () => {
    // The precondition. Without it the two tests below are decoration.
    const ds = parseDicom(underDeclare(ST_CARRIER, "ST"));
    expect(ds.get(FABRICATED_TAG)).toBeDefined();
    // The tag's two 16-bit halves are written little-endian, so the four bytes
    // on the wire are "THSO" - four letters out of the middle of the surname.
    const group = Buffer.from(FABRICATED_TAG.slice(0, 4), "hex").reverse().toString("latin1");
    const element = Buffer.from(FABRICATED_TAG.slice(4), "hex").reverse().toString("latin1");
    expect(SURNAME).toContain(group + element);
  });

  it("puts no part of the surname in report.unregisteredElementRemovals", () => {
    const { report } = deidentify(parseDicom(underDeclare(ST_CARRIER, "ST")));
    expect(report.unregisteredElementRemovals).toHaveLength(1);
    expect(report.undefinedVrElements).toEqual([]);
    // Whatever fields the finding grows, none may render as those bytes.
    const rendered = JSON.stringify(report.unregisteredElementRemovals);
    expect(rendered).not.toContain(FABRICATED_TAG);
    expect(rendered).not.toContain("THSO");
  });

  it("warns once, with a message that names no tag, no VR and no value", () => {
    const raw = underDeclare(ST_CARRIER, "ST");
    const { report } = deidentify(parseDicom(raw));
    const raised = report.warnings.filter(
      (x) => x.code === DICOM_WARNING_CODES.DICOM_DEIDENT_UNREGISTERED_ELEMENT_REMOVED,
    );
    expect(raised).toHaveLength(1);
    const w = raised[0];
    // The tag is four bytes of the surname and has no registry row, so nothing
    // may render it; the withholding is the factory's signature, not a table.
    expect(w?.message).not.toContain(FABRICATED_TAG);
    expect(w?.message).not.toContain("THSO");
    expect(w?.message).not.toContain(PATIENT_ID);
    // THIS fixture's fabricated VR bytes, read off the parse rather than
    // asserted from memory, and pinning the wrong pair proves nothing.
    const fabricatedVr = parseDicom(raw).get(FABRICATED_TAG)?.vr;
    expect(fabricatedVr).toBe("ZZ");
    expect(w?.message).not.toContain(fabricatedVr);
  });

  it("still empties a REGISTERED unlisted tag with a VR outside the 34, on the undefined-VR record", () => {
    // The control that keeps the undefined-VR rule a live population. `(2000,0050)`
    // Film Session Label has a PS3.6 row and no Table E.1-1 row, so the
    // unregistered-element rule does not take it and the pin's handling stands.
    expect(isRegisteredTag(LO_CARRIER)).toBe(true);
    expect(annexE(LO_CARRIER)).toBeUndefined();
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: LO_CARRIER, vr: "ZZ" as VR, value: ascii(PATIENT_ID) },
      ],
    });
    const parsed = parseDicom(raw);
    const offset = parsed.get(LO_CARRIER)?.byteOffset;
    const { dataset, report } = deidentify(parsed);
    expect(dataset.get(LO_CARRIER)?.rawBytes).toHaveLength(0);
    expect(report.undefinedVrElements).toEqual([{ byteOffset: offset, byteLength: 10 }]);
    expect(report.unregisteredElementRemovals).toEqual([]);
    expect(report.unregisteredElementRemovalCount).toBe(0);
    expect(bufferOf(serializeDicom(dataset)).toString("latin1")).not.toContain(PATIENT_ID);
  });

  // -------------------------------------------------------------------------
  // It is NOT bounded to binary carriers - the point that separates it from
  // mechanism (1).
  // -------------------------------------------------------------------------

  it.each([
    ["LO", LO_CARRIER, "LO"],
    ["ST", ST_CARRIER, "ST"],
    ["OB", OB_CARRIER, "OB"],
  ])("reaches a %s carrier: the carrier's own VR never decides it", (_label, tag, vr) => {
    expect(deidBytes(underDeclare(tag, vr as VR))).not.toContain(PATIENT_ID);
  });

  // -------------------------------------------------------------------------
  // The line: "not a VR" is not "unknown to the dictionary".
  // -------------------------------------------------------------------------

  it("keeps an ordinary UN element - UN is one of the 34", () => {
    // The CP-246 line. `UN` is a defined VR, so nothing here fires on it, and a
    // rule that DID fire on it would empty every unknown-VR element in every
    // file. That residual needs a parser-set mark and its own slice; this test
    // is what stops this rule from quietly growing into it.
    const keep = "KEEP-THIS-UN";
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: UN_TAG, vr: "UN" as VR, value: ascii(keep) },
      ],
    });
    const { report } = deidentify(parseDicom(raw));
    expect(report.undefinedVrElements).toEqual([]);
    expect(deidBytes(raw)).toContain(keep);
  });

  it("cannot fire under Implicit VR LE, because the VR comes from the dictionary", () => {
    // `(0009,1001)` has no dictionary entry, so Implicit VR LE resolves it to
    // `UN` - one of the 34. Implicit VR LE is this rule's control population:
    // there is no on-wire VR field for a sender to get wrong.
    const keep = "KEEP-THIS-IMPLICIT";
    const raw = buildDicom({
      transferSyntax: TS_IMPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: "00090010", vr: "LO" as VR, value: ascii("ACME PRIVATE 01") },
        { tag: "00091001", vr: "LO" as VR, value: ascii(keep) },
      ],
    });
    const profile = defineDicomProfile({
      name: "acme",
      privateTags: {
        "ACME PRIVATE 01": { "0009XX01": { vr: "LO", keyword: "AcmeThing", name: "Acme Thing" } },
      },
    });
    const { dataset, report } = deidentify(parseDicom(raw, { profile }), {
      retain: ["RetainSafePrivate"],
      profile,
    });
    // THE ASSERTION THIS TEST OWNS: the undefined-VR rule did not fire, on a
    // transfer syntax that cannot produce a VR outside the 34.
    expect(report.undefinedVrElements).toEqual([]);
    // 🩺 AND THE VALUE IS STILL GONE, BY A DIFFERENT RULE, WHICH IS WHY THE
    // ASSERTION ABOVE IS NOT "the value survives". The carrier is a vouched-for
    // private scalar nothing enumerated, so it is removed and recorded there
    // instead. Reading its absence as evidence for this rule would be reading
    // the wrong channel: this rule names a byte offset and no tag, and it named
    // none here.
    expect(bufferOf(serializeDicom(dataset)).toString("latin1")).not.toContain(keep);
    expect(report.unenumerablePrivateRemovals.map((r) => r.tag)).toEqual(["00091001"]);
  });

  // -------------------------------------------------------------------------
  // No carve-out. `keepOrEmpty` is the only path that keeps a value verbatim.
  // -------------------------------------------------------------------------

  it("empties it even under RetainSafePrivate with a profile that vouches for the tag", () => {
    // The sibling `SQ` rule has a real carve-out here: `keepsPrivate` decides
    // first and a vouched-for private `SQ` is kept verbatim, still leaking. This
    // rule does not, and the reason is structural rather than a promise - a
    // vouched-for private element still routes through `keepOrEmpty`, which is
    // where the test sits. The claim in `DeidentifyReport.undefinedVrElements`
    // says exactly this, so it is pinned rather than asserted in prose.
    //
    // `(0009,1001)` is private (odd group) and its on-wire VR is `"ZZ"`, which
    // is not one of the 34.
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: "00090010", vr: "LO" as VR, value: ascii("ACME PRIVATE 01") },
        { tag: "00091001", vr: "ZZ" as VR, value: ascii(PATIENT_ID) },
      ],
    });
    const profile = defineDicomProfile({
      name: "acme",
      privateTags: {
        "ACME PRIVATE 01": { "0009XX01": { vr: "LO", keyword: "AcmeThing", name: "Acme Thing" } },
      },
    });
    const parsed = parseDicom(raw, { profile });
    // Precondition: the element exists, is private, and carries the odd VR.
    expect(parsed.get("00091001")?.vr).toBe("ZZ");

    const { dataset, report } = deidentify(parsed, {
      retain: ["RetainSafePrivate"],
      profile,
    });
    expect(report.undefinedVrElements).toEqual([
      { byteOffset: parsed.get("00091001")?.byteOffset, byteLength: 10 },
    ]);
    expect(dataset.get("00091001")?.rawBytes).toHaveLength(0);
    expect(bufferOf(serializeDicom(dataset)).toString("latin1")).not.toContain(PATIENT_ID);
  });

  it("still audits an Annex E attribute that happens to carry an odd VR", () => {
    // A report that loses an attribute is its own defect class, independent of
    // the leak: the action table still resolves `(0010,0020)` to `Z` and still
    // says so. The undefined-VR test sits inside the KEEP path, so it cannot
    // displace an action the table resolved.
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: PATIENT_ID_TAG, vr: "ZZ" as VR, value: ascii(PATIENT_ID) },
      ],
    });
    const { dataset, report } = deidentify(parseDicom(raw));
    expect(report.attributes.map((a) => `${a.tag}:${a.action}`)).toContain("00100020:Z");
    expect(dataset.get(PATIENT_ID_TAG)?.rawBytes).toHaveLength(0);
    expect(bufferOf(serializeDicom(dataset)).toString("latin1")).not.toContain(PATIENT_ID);
  });

  it("leaves a well-formed file completely alone", () => {
    const raw = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: LO_CARRIER, vr: "LO" as VR, value: ascii(BENIGN_CARRIER_VALUE) },
        { tag: PATIENT_ID_TAG, vr: "LO" as VR, value: ascii(PATIENT_ID) },
      ],
    });
    const { dataset, report } = deidentify(parseDicom(raw));
    expect(report.undefinedVrElements).toEqual([]);
    expect(bufferOf(dataset.get(LO_CARRIER)?.rawBytes)?.toString("latin1")).toBe(
      BENIGN_CARRIER_VALUE + " ",
    );
  });

  // -------------------------------------------------------------------------
  // The bound: the record is capped on a run-scoped budget, the removal is not.
  // -------------------------------------------------------------------------

  /**
   * `n` elements whose on-wire VR is `"ZZ"`, each a header with a zero-length
   * value, plus one that carries the identifier.
   *
   * This is the cheapest amplification the format allows and it is worse than
   * the sibling rule's: an un-auditable `SQ` needs a value, but an undefined-VR
   * element needs nothing at all past its header. `dicom#54`'s first draft was
   * measured at 58,255 findings from a 1 MiB input for exactly this reason.
   *
   * The tags are REGISTERED and absent from Table E.1-1 ('s population),
   * read off the generated PS3.6 registry in ascending order. The group-`4000`
   * tags this used to synthesize are mostly unregistered, so since the unregistered element removal
   * they would be removed by the unregistered-element rule and never reach the
   * cap under test here.
   */
  function manyUndefinedVr(n: number): Buffer {
    const elements: { tag: Tag; vr: VR; value: Buffer }[] = [
      { tag: "00100010", vr: "PN", value: ascii(ROOT_NAME) },
    ];
    const registeredUnlisted = registryKeys()
      .filter((tag) => /^0018[0-9A-F]{4}$/u.test(tag) && !tag.endsWith("0000"))
      .filter((tag) => annexE(tag) === undefined)
      .sort();
    expect(registeredUnlisted.length).toBeGreaterThanOrEqual(n);
    for (const tag of registeredUnlisted.slice(0, n)) {
      elements.push({ tag, vr: "ZZ" as VR, value: Buffer.alloc(0) });
    }
    elements.push({ tag: PATIENT_ID_TAG, vr: "ZZ" as VR, value: ascii(PATIENT_ID) });
    return buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      mediaStorageSOPClassUID: "1.2.840.10008.5.1.4.1.1.2",
      mediaStorageSOPInstanceUID: "1.2.826.0.1.3680043.10.1338.1",
      elements,
    });
  }

  it("caps the RECORD across the run, and never the removal", () => {
    const many = MAX_UNDEFINED_VR_FINDINGS * 8;
    const ds = parseDicom(manyUndefinedVr(many));
    // Precondition: the fixture really did produce that many undefined-VR
    // elements. A cost test whose fixture cannot express the blow-up measures
    // nothing - the lesson `dicom#53`'s quadratic scan shipped on.
    expect(ds.elements().filter((el) => (el.vr as string) === "ZZ")).toHaveLength(many + 1);

    const { dataset, report } = deidentify(ds);
    // None of them is the unregistered-element rule's ('s population).
    expect(report.unregisteredElementRemovalCount).toBe(0);
    expect(report.undefinedVrElements).toHaveLength(MAX_UNDEFINED_VR_FINDINGS);
    expect(
      report.warnings.filter(
        (w) => w.code === DICOM_WARNING_CODES.DICOM_DEIDENT_UNDEFINED_VR_NOT_AUDITABLE,
      ),
    ).toHaveLength(MAX_UNDEFINED_VR_FINDINGS);

    // The ACTION is not capped: the identifier-bearing element is the LAST one,
    // thousands past the reporting cap, and it is still emptied.
    expect(bufferOf(serializeDicom(dataset)).toString("latin1")).not.toContain(PATIENT_ID);
    for (const el of dataset.elements()) {
      if ((el.vr as string) === "ZZ") expect(el.rawBytes).toHaveLength(0);
    }
  });

  it("the report does not grow with the value's length either", () => {
    // One undefined-VR element yields exactly one finding whether its value is
    // 10 bytes or far larger, and the finding is two structural fields.
    //
    // The size here is deliberately PAST 65,534, and that is what
    // The unrecognized VR short-form fix changed: an unrecognized VR used to be
    // read short-form, so its length field was 16 bits and 65,534 was the
    // largest value that could reach the de-identifier at all. PS3.5 §6.2 gives
    // it a 32-bit VL, so this test now exercises a length the old reader could
    // not express - and the report still holds exactly one finding.
    const max = 70_000;
    const big = buildDicom({
      transferSyntax: TS_EXPLICIT_LE,
      elements: [
        { tag: "00100010", vr: "PN" as VR, value: ascii(ROOT_NAME) },
        { tag: LO_CARRIER, vr: "ZZ" as VR, value: Buffer.alloc(max, 0x41) },
      ],
    });
    const { report } = deidentify(parseDicom(big));
    expect(report.undefinedVrElements).toHaveLength(1);
    expect(report.undefinedVrElements[0]?.byteLength).toBe(max);
  });
});
