/**
 * `scripts/phi-scan.ts`: the DICOM field detector it hands the shared engine, and the command's
 * scope, exit codes and report.
 *
 * The engine (`@cosyte/script-utils/phi-scan`) owns enumeration, the bytes git carries, the
 * refusals, the cross-cutting floor and the report, and its own suite tests them. What is tested
 * here is what this repository owns: every sweep of the detector, the allow-list clearing each
 * one, the places a finding may name, and the scope the command passes the engine.
 *
 * Every violating value is invented and assembled at runtime (`test/_helpers/phi-scan-violators.ts`
 * says why): this file is under `test/`, so the scan reads it. Every throwaway repository is made
 * under the resolved temporary directory, which on macOS is reached through a symbolic link the
 * scan refuses.
 *
 * SECURITY: every subprocess call uses array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { AllowList, PhiFinding } from "@cosyte/script-utils/phi-scan";
import { afterAll, describe, expect, it } from "vitest";

import { dicomDetector, dicomHalts } from "../../scripts/phi-scan.js";
import { buildDicom, type BuildDicomElement } from "../_helpers/build-dicom.js";
import { UNDER_DENO, runRepoScript } from "../_helpers/run-script.js";
import type { VR } from "../../src/dictionary/types.js";
import {
  ALLOWED_DA,
  CARET_PN,
  COMPACT_VIOLATOR_DATE,
  RECENT_DA,
  TEXT_VIOLATOR_DATE,
  VIOLATOR_PN,
} from "../_helpers/phi-scan-violators.js";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
const EXPLICIT_LE = "1.2.840.10008.1.2.1";
const IMPLICIT_LE = "1.2.840.10008.1.2";
const EXPLICIT_BE = "1.2.840.10008.1.2.2";
const CARET = String.fromCharCode(0x5e);
const DASH = String.fromCharCode(0x2d);
/** A single-component name: no caret, so only the tag walk can see it. */
const MONO_PN = VIOLATOR_PN.split(CARET)[0] ?? "";
/** A recent DT value: a recent date, then a time. */
const RECENT_DT = `${RECENT_DA}101500`;

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function element(tag: string, vr: VR, value: string): BuildDicomElement {
  const bytes = Buffer.from(value, "latin1");
  const even = bytes.length % 2 === 0 ? bytes : Buffer.concat([bytes, Buffer.from(" ")]);
  return { tag, vr, value: even };
}

function object(
  elements: Parameters<typeof buildDicom>[0]["elements"],
  options: { implicit?: boolean; bigEndian?: boolean; skipPreamble?: boolean } = {},
): Buffer {
  let transferSyntax = EXPLICIT_LE;
  if (options.implicit === true) transferSyntax = IMPLICIT_LE;
  if (options.bigEndian === true) transferSyntax = EXPLICIT_BE;
  return buildDicom({
    transferSyntax,
    elements,
    ...(options.skipPreamble === true ? { skipPreamble: true } : {}),
  });
}

/** An undefined-length sequence, then the given name. */
function nameBehindSequence(name: string, options: { implicit?: boolean } = {}): Buffer {
  return object(
    [
      {
        tag: "00081110",
        undefinedLength: true,
        items: [{ elements: [element("00081150", "UI", "1.2.3")] }],
      },
      element("00100010", "PN", name),
    ],
    options,
  );
}

/**
 * An object whose last header declares a value longer than the bytes left, which the tag walk
 * stops at, with the given name in the bytes it cannot step over.
 */
function nameAfterHalt(name: string): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0011, 0);
  header.writeUInt16LE(0x0010, 2);
  header.write("LO", 4, "latin1");
  header.writeUInt16LE(0xfff0, 6);
  return Buffer.concat([
    object([element("00080060", "CS", "OT")]),
    header,
    Buffer.from(` ${name} `, "latin1"),
  ]);
}

function allowList(
  over: {
    names?: string[];
    prefixes?: string[];
    dates?: string[];
    ids?: string[];
    addresses?: string[];
    phones?: string[];
  } = {},
): AllowList {
  return {
    names: new Set(),
    dobs: new Set(),
    ids: new Set(over.ids ?? []),
    emailDomains: new Set(),
    addresses: new Set(over.addresses ?? []),
    cities: new Set(),
    zips: new Set(),
    phones: new Set(over.phones ?? []),
    emails: new Set(),
    fileEmails: new Map(),
    personNames: new Set(over.names ?? []),
    personNamePrefixes: new Set(over.prefixes ?? []),
    dates: new Set(over.dates ?? []),
  };
}

/** Run the detector over one view of a file, as the engine does. */
function detect(path: string, content: Buffer | string, allow = allowList()): PhiFinding[] {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  return [...dicomDetector.detect({ path, text: bytes.toString("utf8"), bytes, allow })];
}

const places = (findings: readonly PhiFinding[]): string[] => findings.map((f) => f.place);

// ---------------------------------------------------------------------------
// The detector, in process
// ---------------------------------------------------------------------------

const PN_TAGS = [
  "00100010",
  "00080090",
  "00081048",
  "00081050",
  "00081060",
  "00081070",
  "00101001",
  "00101005",
  "00101060",
  "0040A123",
];
const DA_TAGS = ["00080020", "00080021", "00080022", "00080023", "00100030", "0040A030"];
const DT_TAGS = ["0008002A", "0040A12C", "0040A13A"];
const display = (tag: string): string =>
  `(${tag.slice(0, 4).toLowerCase()},${tag.slice(4).toLowerCase()})`;

describe("the tag walk", () => {
  for (const tag of PN_TAGS) {
    it(`reports an undeclared name under ${display(tag)}, single-component included`, () => {
      const findings = detect("test/x.dcm", object([element(tag, "PN", MONO_PN)]));
      expect(findings).toEqual([
        { place: display(tag), rule: "name", offset: expect.any(Number) as number },
      ]);
    });
  }

  for (const tag of DA_TAGS) {
    it(`reports a recent undeclared date under ${display(tag)}`, () => {
      const findings = detect("test/x.dcm", object([element(tag, "DA", RECENT_DA)]));
      const rule = tag === "00100030" ? "birth-date" : "date";
      expect(findings.filter((f) => f.place === display(tag))).toEqual([
        { place: display(tag), rule, offset: expect.any(Number) as number },
      ]);
    });
  }

  for (const tag of DT_TAGS) {
    it(`reports a recent undeclared date-time under ${display(tag)}`, () => {
      const findings = detect("test/x.dcm", object([element(tag, "DT", RECENT_DT)]));
      expect(places(findings)).toEqual([display(tag)]);
    });
  }

  it("names the value's offset in the object, so the place is findable without the value", () => {
    const buf = object([element("00100010", "PN", MONO_PN)]);
    const [finding] = detect("test/x.dcm", buf);
    const at = finding?.offset ?? -1;
    expect(buf.toString("latin1", at, at + MONO_PN.length)).toBe(MONO_PN);
  });

  it("clears an exact name, a declared prefix, a declared date, and a date past the cutoff", () => {
    const buf = object([
      element("00100010", "PN", VIOLATOR_PN),
      element("00080090", "PN", `${MONO_PN}${CARET}ANYONE`),
      element("00080020", "DA", RECENT_DA),
      element("00100030", "DA", ["1890", "01", "01"].join("")),
    ]);
    const allow = allowList({
      names: [VIOLATOR_PN],
      prefixes: [`${MONO_PN}${CARET}`],
      dates: [RECENT_DA],
    });
    expect(detect("test/x.dcm", buf, allow)).toEqual([]);
    // The control: the same object with nothing declared.
    expect(places(detect("test/x.dcm", buf))).toEqual(
      expect.arrayContaining(["(0010,0010)", "(0008,0090)", "(0008,0020)", "text"]),
    );
  });

  it("does not clear a name by a declaration in another case", () => {
    const buf = object([element("00100010", "PN", MONO_PN)]);
    const allow = allowList({ names: [MONO_PN.toLowerCase()] });
    expect(places(detect("test/x.dcm", buf, allow))).toEqual(["(0010,0010)"]);
  });

  it("reads a preamble-less object and an Implicit VR Little Endian one", () => {
    const pre = object([element("00100010", "PN", MONO_PN)], { skipPreamble: true });
    const implicit = object([element("00100010", "PN", MONO_PN)], { implicit: true });
    expect(places(detect("test/a.dcm", pre))).toEqual(["(0010,0010)"]);
    expect(places(detect("test/b.dcm", implicit))).toEqual(["(0010,0010)"]);
  });

  it("dispatches on content, so an object named .md, .txt or .json is walked too", () => {
    const buf = object([element("00100010", "PN", MONO_PN)]);
    for (const ext of ["md", "txt", "json", "bin"]) {
      expect(places(detect(`test/x.${ext}`, buf))).toEqual(["(0010,0010)"]);
    }
  });

  it("stops where a value runs past the end, and the text sweep still sees a caret name", () => {
    expect(places(detect("test/x.dcm", nameAfterHalt(VIOLATOR_PN)))).toEqual(["text"]);
    // The stated limit: a single-component name past the halt is seen by neither sweep.
    expect(detect("test/x.dcm", nameAfterHalt(MONO_PN))).toEqual([]);
  });

  it("reads a single-component name in Explicit VR Big Endian", () => {
    const buf = object([element("00100010", "PN", MONO_PN)], { bigEndian: true });
    expect(places(detect("test/x.dcm", buf))).toEqual(["(0010,0010)"]);
  });

  it("reads past an undefined-length sequence, in Explicit and Implicit VR", () => {
    expect(places(detect("test/x.dcm", nameBehindSequence(MONO_PN)))).toEqual(["(0010,0010)"]);
    const implicit = nameBehindSequence(MONO_PN, { implicit: true });
    expect(places(detect("test/x.dcm", implicit))).toEqual(["(0010,0010)"]);
  });

  it("reads a name inside a sequence item, at every length form and nesting depth", () => {
    const inner = element("0040A123", "PN", MONO_PN);
    const nested = {
      tag: "0040A730",
      items: [
        { elements: [{ tag: "0040A730", undefinedLength: true, items: [{ elements: [inner] }] }] },
      ],
    };
    for (const implicit of [false, true]) {
      for (const undefinedLength of [false, true]) {
        const seq = {
          tag: "0040A730",
          ...(undefinedLength ? { undefinedLength: true } : {}),
          items: [{ elements: [inner], ...(undefinedLength ? { undefinedLength: true } : {}) }],
        };
        const label = `${implicit ? "implicit" : "explicit"}, ${undefinedLength ? "undefined" : "defined"}`;
        expect(places(detect("test/x.dcm", object([seq], { implicit }))), label).toEqual([
          "(0040,a123)",
        ]);
      }
      expect(places(detect("test/x.dcm", object([nested], { implicit })))).toEqual(["(0040,a123)"]);
    }
  });

  it("reads a name in a sequence in Explicit VR Big Endian", () => {
    const seq = {
      tag: "00081110",
      undefinedLength: true,
      items: [{ elements: [element("00100010", "PN", MONO_PN)], undefinedLength: true }],
    };
    expect(places(detect("test/x.dcm", object([seq], { bigEndian: true })))).toEqual([
      "(0010,0010)",
    ]);
  });

  it("reads a name after encapsulated Pixel Data", () => {
    const buf = object([
      element("00080060", "CS", "OT"),
      {
        tag: "7FE00010",
        undefinedLength: true,
        items: [],
        encapsulatedPixelData: true,
        encapsulatedFragments: [Buffer.alloc(0), Buffer.from([1, 2, 3, 4])],
      },
      element("7FE11010", "PN", MONO_PN),
    ]);
    // The fragments are skipped, not read as elements, so the walk reaches the name after them.
    expect(places(detect("test/x.dcm", buf))).toEqual(["(vr-PN)"]);
  });

  it("reports a single-component name under any element whose VR is PN, a private one included", () => {
    const buf = object([
      element("00090010", "LO", "ACME PRIVATE"),
      element("00091010", "PN", MONO_PN),
      element("00321032", "PN", MONO_PN),
    ]);
    expect(detect("test/x.dcm", buf)).toEqual([
      { place: "(vr-PN)", rule: "name", offset: expect.any(Number) as number },
      { place: "(vr-PN)", rule: "name", offset: expect.any(Number) as number },
    ]);
    const caret = object([element("00091010", "PN", VIOLATOR_PN)]);
    expect(places(detect("test/x.dcm", caret))).toEqual(["(vr-PN)", "text"]);
  });

  it("checks every value and every component group of a name, not only the first", () => {
    const allowed = ["DOE", "JANE"].join(CARET);
    const allow = allowList({ prefixes: [`DOE${CARET}`], names: [allowed] });
    for (const value of [
      `${allowed}\\${MONO_PN}`,
      `${allowed}=${MONO_PN}`,
      `${MONO_PN}\\${allowed}`,
      `${allowed}\\${allowed}=${MONO_PN}=`,
    ]) {
      const buf = object([element("00100010", "PN", value)]);
      expect(places(detect("test/x.dcm", buf, allow)), value).toEqual(["(0010,0010)"]);
    }
    // The control: every value and group declared.
    const clean = object([element("00100010", "PN", `${allowed}\\${allowed}=${allowed}=`)]);
    expect(detect("test/x.dcm", clean, allow)).toEqual([]);
  });

  it("reports an undeclared numeric patient ID, and clears a declared one", () => {
    const id = ["4821", "93017"].join("");
    for (const tag of ["00100020", "00101000"]) {
      const buf = object([element(tag, "LO", `MRN${DASH}TEST\\${id}`)]);
      expect(detect("test/x.dcm", buf)).toEqual([
        { place: display(tag), rule: "identifier", offset: expect.any(Number) as number },
      ]);
      expect(detect("test/x.dcm", buf, allowList({ ids: [id] }))).toEqual([]);
    }
    // In a sequence item too, where Other Patient IDs Sequence carries one.
    const seq = { tag: "00101002", items: [{ elements: [element("00100020", "LO", id)] }] };
    expect(places(detect("test/x.dcm", object([seq])))).toEqual(["(0010,0020)"]);
  });

  it("reports an undeclared street address, and clears a declared one", () => {
    const street = ["742", "Elmwood", "Ave"].join(" ");
    const buf = object([element("00101040", "LO", `${street}, Springfield, ZZ`)]);
    expect(detect("test/x.dcm", buf)).toEqual([
      { place: "(0010,1040)", rule: "address", offset: expect.any(Number) as number },
    ]);
    expect(detect("test/x.dcm", buf, allowList({ addresses: [street.toLowerCase()] }))).toEqual([]);
    // A value that does not start with a house number is not read as a street.
    expect(detect("test/x.dcm", object([element("00101040", "LO", "UNKNOWN")]))).toEqual([]);
  });

  it("reports a phone number outside 555-0100 to 555-0199", () => {
    const real = ["617", "555", "1212"].join(DASH);
    for (const value of [real, `555${DASH}0142\\${real}`, ["555", "1234"].join(DASH)]) {
      const buf = object([element("00102154", "SH", value)]);
      expect(detect("test/x.dcm", buf), value).toEqual([
        { place: "(0010,2154)", rule: "phone", offset: expect.any(Number) as number },
      ]);
    }
    for (const value of [`555${DASH}0100`, `(617) 555${DASH}0199`, `+1 555 555 0142`]) {
      expect(detect("test/x.dcm", object([element("00102154", "SH", value)])), value).toEqual([]);
    }
  });

  it("reports a name split across two values", () => {
    const [family, given] = VIOLATOR_PN.split(CARET);
    const buf = object([element("00100010", "PN", `${family ?? ""}\\${given ?? ""}`)]);
    expect(places(detect("test/x.dcm", buf))).toEqual(["(0010,0010)"]);
  });
});

describe("the text sweep", () => {
  it("reports an ISO date, a compact date and a caret name, each with its line", () => {
    const text = `a ${TEXT_VIOLATOR_DATE}\nb ${COMPACT_VIOLATOR_DATE}\nc ${VIOLATOR_PN}\n`;
    expect(detect("test/x.txt", text)).toEqual([
      { place: "text", rule: "date", line: 1 },
      { place: "text", rule: "date", line: 2 },
      { place: "text", rule: "name", line: 3 },
    ]);
  });

  it("clears what the allow-list declares, and an eight-digit run that is not a date", () => {
    const iso = ALLOWED_DA.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const notADate = ["2024", "13", "45"].join("");
    const text = `${ALLOWED_DA} ${iso} ${notADate} ${VIOLATOR_PN}\n`;
    const allow = allowList({ dates: [ALLOWED_DA], names: [VIOLATOR_PN] });
    expect(detect("test/x.txt", text, allow)).toEqual([]);
  });

  it("reads a DICOM JSON person name", () => {
    const json = JSON.stringify({ "00100010": { vr: "PN", Value: [{ Alphabetic: VIOLATOR_PN }] } });
    expect(places(detect("test/x.json", json))).toEqual(["text"]);
  });

  it("reads a caret written as a JSON escape, on the line it is written on", () => {
    const escaped = VIOLATOR_PN.replace(CARET, "\\u005e");
    const json = `{\n  "00100010": {"vr": "PN", "Value": [{"Alphabetic": "${escaped}"}]}\n}\n`;
    expect(detect("test/x.json", json)).toEqual([{ place: "text", rule: "name", line: 2 }]);
    // A doubled backslash is a literal one, so what follows it is text, not an escape.
    expect(detect("test/x.json", json.replace("\\u005e", "\\\\u005e"))).toEqual([]);
  });

  it("reads a name split across string literals, on the line it starts on", () => {
    const [family = "", given = ""] = VIOLATOR_PN.split(CARET);
    for (const source of [
      `x;\nexport const n = "${family}${CARET}" + "${given}";\n`,
      `x;\nexport const n = '${family}' +\n  '${CARET}${given}';\n`,
      `x;\nexport const n = \`${family}${CARET}\`+\`${given}\`;\n`,
    ]) {
      expect(detect("test/x.ts", source), source).toEqual([
        { place: "text", rule: "name", line: 2 },
      ]);
    }
    // The control: the same literals, declared.
    const allow = allowList({ names: [VIOLATOR_PN] });
    expect(detect("test/x.ts", `const n = "${family}${CARET}" + "${given}";\n`, allow)).toEqual([]);
  });

  it("reads a name written in UTF-16, with or without a byte order mark", () => {
    const text = `a\nb ${VIOLATOR_PN}\n`;
    const le = Buffer.from(text, "utf16le");
    const be = Buffer.from(le).swap16();
    for (const [label, bytes] of [
      ["LE with a mark", Buffer.concat([Buffer.from([0xff, 0xfe]), le])],
      ["BE with a mark", Buffer.concat([Buffer.from([0xfe, 0xff]), be])],
      ["LE", le],
      ["BE", be],
    ] as const) {
      expect(detect("test/x.txt", bytes), label).toEqual([
        { place: "text", rule: "name", line: 2 },
      ]);
    }
  });
});

describe("the embedded sweep", () => {
  const b64 = object([
    element("00100010", "PN", MONO_PN),
    element("00100030", "DA", RECENT_DA),
  ]).toString("base64");

  it("walks a base64 Part 10 object in a doc page and in a .ts source", () => {
    const want = ["embedded(0010,0010)", "embedded(0010,0030)", "embedded-text"];
    expect(places(detect("docs-content/p.md", `# Page\n\n${b64}\n`))).toEqual(want);
    expect(places(detect("test/x.ts", `export const b = "${b64}";\n`))).toEqual(want);
  });

  it("walks a preamble-less embedded object", () => {
    const pre = object([element("00100010", "PN", MONO_PN)], { skipPreamble: true });
    expect(places(detect("docs-content/p.md", pre.toString("base64")))).toEqual([
      "embedded(0010,0010)",
    ]);
  });

  it("gives an embedded object the text sweep, which sees past a value the walk stops at", () => {
    const page = `# Page\n\n${nameAfterHalt(VIOLATOR_PN).toString("base64")}\n`;
    expect(places(detect("docs-content/p.md", page))).toEqual(["embedded-text"]);
  });

  it("joins a base64 object split across string literals, by + or in an array", () => {
    const want = ["embedded(0010,0010)", "embedded(0010,0030)", "embedded-text"];
    const [head, tail] = [b64.slice(0, 100), b64.slice(100)];
    expect(places(detect("test/x.ts", `export const b = "${head}";\n`))).toEqual([]);
    expect(places(detect("test/x.ts", `export const b =\n  "${head}" +\n  "${tail}";\n`))).toEqual(
      want,
    );
    expect(
      places(detect("test/x.ts", `export const b = ["${head}",\n "${tail}"].join("");\n`)),
    ).toEqual(want);
  });

  it("reads a base64 object whose slashes are escaped as JSON writes them", () => {
    // The slashes come before the name, so no run cut at the first escape reaches it.
    const withSlashes = object([
      { tag: "00091010", vr: "OB", value: Buffer.alloc(12, 0xff) },
      element("00100010", "PN", MONO_PN),
    ]).toString("base64");
    const beforeSlash = withSlashes.slice(0, withSlashes.indexOf("/"));
    expect(Buffer.from(beforeSlash, "base64").toString("latin1")).not.toContain(MONO_PN);
    const json = `{"InlineBinary": "${withSlashes.split("/").join("\\/")}"}\n`;
    expect(places(detect("test/x.json", json))).toEqual(["embedded(0010,0010)"]);
  });

  it("drops a base64 run that is not a DICOM object", () => {
    const blob = Buffer.from("just some bytes that are not a Part 10 object").toString("base64");
    expect(detect("docs-content/p.md", blob)).toEqual([]);
  });

  it("sweeps a long run without refusing, and finds the object after it", () => {
    const filler = "A".repeat(6 * 1024 * 1024);
    expect(places(detect("docs-content/p.md", `${filler}\n${b64}\n`))).toEqual([
      "embedded(0010,0010)",
      "embedded(0010,0030)",
      "embedded-text",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Raw encoding, for shapes the fixture builder does not write
// ---------------------------------------------------------------------------

const LONG_VRS = new Set(["OB", "OW", "SQ", "UN", "UT"]);

function tagBytes(tag: string): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt16LE(Number.parseInt(tag.slice(0, 4), 16), 0);
  b.writeUInt16LE(Number.parseInt(tag.slice(4), 16), 2);
  return b;
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

/** An Explicit VR Little Endian element; `length` overrides the length field. */
function rawExplicit(tag: string, vr: string, value: Buffer, length = value.length): Buffer {
  if (LONG_VRS.has(vr)) {
    return Buffer.concat([
      tagBytes(tag),
      Buffer.from(vr, "latin1"),
      Buffer.alloc(2),
      u32(length),
      value,
    ]);
  }
  const len = Buffer.alloc(2);
  len.writeUInt16LE(length, 0);
  return Buffer.concat([tagBytes(tag), Buffer.from(vr, "latin1"), len, value]);
}

/** An Implicit VR Little Endian element. */
function rawImplicit(tag: string, value: Buffer): Buffer {
  return Buffer.concat([tagBytes(tag), u32(value.length), value]);
}

/** An Item, a Item Delimitation Item or a Sequence Delimitation Item header. */
function itemHeader(element: "E000" | "E00D" | "E0DD", length: number): Buffer {
  return Buffer.concat([tagBytes(`FFFE${element}`), u32(length)]);
}

const UNDEFINED = 0xffffffff;

/** A string value padded to even length. */
function text(value: string): Buffer {
  const b = Buffer.from(value, "latin1");
  return b.length % 2 === 0 ? b : Buffer.concat([b, Buffer.from(" ")]);
}

/** A clean object whose byte length is a multiple of 3, so its base64 is a prefix of a longer one's. */
function cleanObjectOfLengthMultipleOf3(): Buffer {
  for (let pad = 0; pad < 12; pad += 2) {
    const buf = object([
      element("00080060", "CS", "OT"),
      element("00081030", "LO", "X".repeat(pad + 2)),
    ]);
    if (buf.length % 3 === 0) return buf;
  }
  throw new Error("no length worked");
}

describe("the second review's cases", () => {
  it("walks a run that extends an object walked cleanly earlier in the page", () => {
    const a = cleanObjectOfLengthMultipleOf3();
    const b = Buffer.concat([a, rawExplicit("00100010", "PN", text(MONO_PN))]);
    expect(b.toString("base64").startsWith(a.toString("base64"))).toBe(true);
    const page = `# Page\n\n${a.toString("base64")}\n\n${b.toString("base64")}\n`;
    expect(places(detect("docs-content/p.md", page))).toContain("embedded(0010,0010)");
  });

  it("walks an object split as a complete clean object plus the rest", () => {
    const a = cleanObjectOfLengthMultipleOf3();
    const rest = rawExplicit("00100010", "PN", text(VIOLATOR_PN));
    const source = `export const b =\n  "${a.toString("base64")}" +\n  "${rest.toString("base64")}";\n`;
    expect(places(detect("test/x.ts", source))).toContain("embedded(0010,0010)");
  });

  it("keeps two different names on one line as two findings", () => {
    const source = `const a = "${VIOLATOR_PN}", b = "${CARET_PN}";\n`;
    expect(detect("test/x.ts", source)).toEqual([
      { place: "text", rule: "name", line: 1 },
      { place: "text", rule: "name", line: 1 },
    ]);
  });

  it("keeps a second name a view finds on a line where the raw text found another", () => {
    const escaped = CARET_PN.replace(CARET, "\\u005e");
    const source = `{"a": "${VIOLATOR_PN}", "b": "${escaped}"}\n`;
    expect(detect("test/x.json", source)).toEqual([
      { place: "text", rule: "name", line: 1 },
      { place: "text", rule: "name", line: 1 },
    ]);
  });

  it("reports a name once when a view finds the same name on the same line", () => {
    // The JSON view decodes the escape and reads the same name again.
    const source = `{"a": "\\u0041", "n": "${VIOLATOR_PN}"}\n`;
    expect(detect("test/x.json", source)).toEqual([{ place: "text", rule: "name", line: 1 }]);
  });

  it("keeps walking a defined-length sequence past a stray Sequence Delimitation Item", () => {
    const item1 = rawExplicit("00081150", "UI", text("1.2.3"));
    const item2 = rawExplicit("00100010", "PN", text(MONO_PN));
    const value = Buffer.concat([
      itemHeader("E000", item1.length),
      item1,
      itemHeader("E0DD", 0),
      itemHeader("E000", item2.length),
      item2,
    ]);
    const buf = Buffer.concat([
      object([element("00080060", "CS", "OT")]),
      rawExplicit("00081110", "SQ", value),
    ]);
    expect(places(detect("test/x.dcm", buf))).toEqual(["(0010,0010)"]);
  });

  it("reads a UN value of undefined length as Implicit VR Little Endian items", () => {
    const inner = rawImplicit("00100010", text(MONO_PN));
    const undefinedValue = Buffer.concat([
      itemHeader("E000", UNDEFINED),
      inner,
      itemHeader("E00D", 0),
      itemHeader("E0DD", 0),
    ]);
    const head = object([element("00080060", "CS", "OT")]);
    const undefinedUn = Buffer.concat([
      head,
      rawExplicit("00091010", "UN", undefinedValue, UNDEFINED),
    ]);
    expect(places(detect("test/x.dcm", undefinedUn))).toEqual(["(0010,0010)"]);
    const definedValue = Buffer.concat([itemHeader("E000", inner.length), inner]);
    const definedUn = Buffer.concat([head, rawExplicit("00091010", "UN", definedValue)]);
    expect(places(detect("test/x.dcm", definedUn))).toEqual(["(0010,0010)"]);
  });

  /** `depth` sequences nested inside each other, with a name in the innermost item. */
  function nestedTo(depth: number): Buffer {
    let inner = rawExplicit("00100010", "PN", text(MONO_PN));
    for (let i = 0; i < depth; i += 1) {
      const value = Buffer.concat([itemHeader("E000", inner.length), inner]);
      inner = rawExplicit("0040A730", "SQ", value);
    }
    return Buffer.concat([object([element("00080060", "CS", "OT")]), inner]);
  }

  it("follows sequences nested 10 deep, and stops past its depth limit and says so", () => {
    expect(places(detect("test/x.dcm", nestedTo(10)))).toEqual(["(0010,0010)"]);
    expect(places(detect("test/x.dcm", nestedTo(64)))).toEqual(["(0010,0010)"]);
    expect(dicomHalts(nestedTo(64))).toEqual([]);
    expect(dicomHalts(nestedTo(70))).toEqual(["sequences nested deeper than the walk follows"]);
  });

  it("says an undefined-length Item that never closes is unclosed", () => {
    const value = Buffer.concat([
      itemHeader("E000", UNDEFINED),
      rawExplicit("00081150", "UI", text("1.2.3")),
    ]);
    const buf = Buffer.concat([
      object([element("00080060", "CS", "OT")]),
      rawExplicit("00081110", "SQ", value, UNDEFINED),
    ]);
    expect(dicomHalts(buf)).toEqual([
      "an undefined-length value with no delimitation item before its end",
    ]);
  });

  it("reports a phone number with digits beyond the fictional seven, or just outside them", () => {
    for (const value of [
      ["212", "867", "5309", "5550100"].join(" "),
      ["555", "0042"].join(DASH),
      ["555", "0200"].join(DASH),
      // Eleven digits whose last seven are in the block, but a run of seven that is not.
      ["8675555", "0123"].join(" "),
    ]) {
      const buf = object([element("00102154", "SH", value)]);
      expect(places(detect("test/x.dcm", buf)), value).toEqual(["(0010,2154)"]);
    }
  });

  it("reports a street with a lettered house number or a numbered street", () => {
    for (const value of [["1234", "5th", "Ave"].join(" "), ["12B", "Elm", "St"].join(" ")]) {
      const buf = object([element("00101040", "LO", value)]);
      expect(places(detect("test/x.dcm", buf)), value).toEqual(["(0010,1040)"]);
    }
  });
});

describe("a finding is a declared place and a rule, and nothing else", () => {
  it("declares every place it reports, and carries no other key", () => {
    const corpus = [
      object(PN_TAGS.map((t) => element(t, "PN", MONO_PN))),
      object([
        ...DA_TAGS.map((t) => element(t, "DA", RECENT_DA)),
        ...DT_TAGS.map((t) => element(t, "DT", RECENT_DT)),
      ]),
      `${VIOLATOR_PN} ${TEXT_VIOLATOR_DATE}\n`,
      object([element("00100010", "PN", VIOLATOR_PN)]).toString("base64"),
    ];
    const findings = corpus.flatMap((c) => detect("test/x", c));
    expect(findings.length).toBeGreaterThan(20);
    for (const f of findings) {
      expect(dicomDetector.places).toContain(f.place);
      expect(Object.keys(f).every((k) => ["place", "rule", "line", "offset"].includes(k))).toBe(
        true,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// The command, in a throwaway repository
// ---------------------------------------------------------------------------

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): void {
  const r = spawnSync(
    "git",
    [
      "-c",
      "user.name=phi",
      "-c",
      "user.email=phi@example.com",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd: root, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

/** A committed repository with the three roots, this repository's allow-list, and `files`. */
function repo(files: Record<string, string | Buffer> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dicom-phi-scan-")));
  roots.push(root);
  const all: Record<string, string | Buffer> = {
    "README.md": "# throwaway\n",
    "docs-content/intro.md": "# throwaway doc\n",
    "test/clean.ts": "export const ok = 1;\n",
    ".gitignore": "node_modules\n",
    ...files,
  };
  for (const [path, body] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  mkdirSync(join(root, "scripts"), { recursive: true });
  copyFileSync(
    join(REPO_ROOT, "scripts", "phi-allow-list.txt"),
    join(root, "scripts", "phi-allow-list.txt"),
  );
  git(root, "init", "-q");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "corpus");
  return root;
}

function scan(root: string, args: string[] = []): { code: number; out: string } {
  const r = runRepoScript("phi-scan.ts", args, { cwd: root });
  return { code: r.code, out: `${r.stdout}${r.stderr}` };
}

const PN_FILE = `export const n = "${VIOLATOR_PN}";\n`;

// Under Deno the child is Deno, which does not resolve the engine package the same way; the
// command is the same on every Node in the `verify` jobs.
describe.skipIf(UNDER_DENO)("the command", () => {
  it("exits 0 over a clean repository", () => {
    const r = scan(repo());
    expect(r.code, r.out).toBe(0);
  });

  it("exits 1 on a name under test/, naming the place and the rule and never the value", () => {
    const r = scan(repo({ "test/fixture.ts": PN_FILE }));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("HIT: test/fixture.ts");
    expect(r.out).toContain("segment=text line 1");
    expect(r.out).toContain("detector dicom");
    expect(r.out).not.toContain(VIOLATOR_PN);
    expect(r.out).not.toContain(MONO_PN);
  });

  it("reads README.md and docs-content/, Markdown included", () => {
    const page = `# Page\n\n${object([element("00100010", "PN", MONO_PN)]).toString("base64")}\n`;
    for (const path of ["README.md", "docs-content/page.md"]) {
      const r = scan(repo({ [path]: page }));
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain(`HIT: ${path}`);
      expect(r.out).toContain("segment=embedded(0010,0010)");
    }
  });

  it("leaves the tree outside its three roots alone", () => {
    const r = scan(repo({ "src/outside.ts": PN_FILE, "vendor/x/spec.txt": TEXT_VIOLATOR_DATE }));
    expect(r.code, r.out).toBe(0);
  });

  it("scans a path named on the command line wherever it is", () => {
    const root = repo({ "examples/x.ts": PN_FILE });
    expect(scan(root, ["examples/x.ts"]).code).toBe(1);
  });

  it("blocks a staged name under a root, and passes a staged clean file", () => {
    const root = repo();
    writeFileSync(join(root, "test", "staged.ts"), PN_FILE);
    git(root, "add", "test/staged.ts");
    expect(scan(root, ["--staged"]).code).toBe(1);
    writeFileSync(join(root, "test", "staged.ts"), "export const ok = 2;\n");
    git(root, "add", "test/staged.ts");
    expect(scan(root, ["--staged"]).code).toBe(0);
  });

  it("reports a tag walk that stopped early on stderr, without moving the exit code", () => {
    const page = `${nameAfterHalt(MONO_PN).toString("base64")}\n`;
    const r = scan(repo({ "docs-content/halt.md": page }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("PARTIAL: docs-content/halt.md");
    expect(r.out).toContain("a value length that runs past the end of the object");
    expect(r.out).not.toContain(MONO_PN);
  });

  it("reports a halt in an object it could read only with its literals joined", () => {
    const b64 = nameAfterHalt(MONO_PN).toString("base64");
    const source = `export const b =\n  "${b64.slice(0, 100)}" +\n  "${b64.slice(100)}";\n`;
    const r = scan(repo({ "test/split.ts": source }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("PARTIAL: test/split.ts");
    expect(r.out).toContain("a value length that runs past the end of the object");
  });

  it("drops a joined view's halt only when fewer bytes than one element header follow", () => {
    const a = cleanObjectOfLengthMultipleOf3().toString("base64");
    // Seven bytes cannot hold an element header; eight hold one whose VR is not two letters.
    const seven = Buffer.from([0x09, 0x00, 0x10, 0x10, 0x7a, 0x7a, 0x04]);
    const eight = Buffer.concat([seven, Buffer.from([0x00])]);
    const joined = (rest: Buffer): string =>
      `export const b =\n  "${a}" +\n  "${rest.toString("base64")}";\n`;
    const short = scan(repo({ "test/split.ts": joined(seven) }));
    expect(short.code, short.out).toBe(0);
    expect(short.out).not.toContain("PARTIAL");
    const header = scan(repo({ "test/split.ts": joined(eight) }));
    expect(header.code, header.out).toBe(0);
    expect(header.out).toContain("PARTIAL: test/split.ts");
  });

  it("adds no PARTIAL line when a clean object's literal is followed by its encoding name", () => {
    const a = cleanObjectOfLengthMultipleOf3().toString("base64");
    const source = `export const buf = Buffer.from(\n  "${a}",\n  "base64",\n);\n`;
    const r = scan(repo({ "test/encoded.ts": source }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain("PARTIAL");
  });

  it("reports a halt in the rest of an object split after a clean object it starts with", () => {
    const a = cleanObjectOfLengthMultipleOf3();
    const badVr = Buffer.concat([
      tagBytes("00091010"),
      Buffer.from("zz", "latin1"),
      Buffer.from([4, 0]),
      Buffer.from("ABCD"),
      rawExplicit("00100010", "PN", text(MONO_PN)),
    ]);
    const pastEnd = nameAfterHalt(MONO_PN).subarray(
      object([element("00080060", "CS", "OT")]).length,
    );
    for (const [label, rest] of [
      ["a VR that is not two letters", badVr],
      ["a value past the end", pastEnd],
    ] as const) {
      const source = `export const b =\n  "${a.toString("base64")}" +\n  "${rest.toString("base64")}";\n`;
      const r = scan(repo({ "test/split.ts": source }));
      expect(r.code, `${label}\n${r.out}`).toBe(0);
      expect(r.out, label).toContain("PARTIAL: test/split.ts");
    }
  });

  it("refuses a logged --allow-fixture bypass rather than reporting clean", () => {
    const root = repo({ "test/fixture.ts": PN_FILE });
    writeFileSync(join(root, "phi-scan-overrides.md"), "# log\n\n### test/fixture.ts\n");
    const r = scan(root, ["--allow-fixture", "test/fixture.ts"]);
    expect(r.code, r.out).toBe(2);
  });

  // Windows creates no symbolic link without a privilege the runner does not hold.
  it.skipIf(process.platform === "win32")("refuses a link under a root on every route", () => {
    const root = repo({ "elsewhere/target.ts": PN_FILE });
    symlinkSync(join(root, "elsewhere", "target.ts"), join(root, "test", "link.ts"));
    symlinkSync(join(root, "elsewhere"), join(root, "test", "linkdir"));
    expect(scan(root).code).toBe(2);
    for (const spelling of [
      "test/link.ts",
      "./test/link.ts",
      join(root, "test", "link.ts"),
      "test/linkdir/target.ts",
      "test/linkdir/../linkdir/target.ts",
    ]) {
      const r = scan(root, [spelling]);
      expect(r.code, `${spelling}\n${r.out}`).toBe(2);
      expect(r.out).not.toContain(VIOLATOR_PN);
    }
    git(root, "add", "test/link.ts");
    expect(scan(root, ["--staged"]).code).toBe(2);
  });

  it("MUTATION CONTROL: with the detector removed, the same name exits 0", () => {
    const root = repo({ "test/fixture.ts": PN_FILE });
    const source = readFileSync(join(REPO_ROOT, "scripts", "phi-scan.ts"), "utf8");
    const mutated = source.replace("detectors: [dicomDetector],", "detectors: [],");
    expect(mutated).not.toBe(source);
    writeFileSync(join(root, "scripts", "phi-scan.ts"), mutated);
    // The copy resolves the engine from this repository's install, through a junction that is
    // outside every scan root and ignored, so the scan never reads it.
    symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "junction");
    const r = runRepoScript("phi-scan.ts", [], { root, cwd: root });
    expect(r.code, `${r.stdout}${r.stderr}`).toBe(0);
    expect(scan(root).code).toBe(1);
  });

  it("passes over this repository as committed", () => {
    const r = runRepoScript("phi-scan.ts", [], { cwd: REPO_ROOT });
    expect(r.code, `${r.stdout}${r.stderr}`).toBe(0);
  });
});

describe("phi-scan: a start that names no script file still scans", { timeout: 60_000 }, () => {
  // The script asks `process.argv[1]` whether it is the command. In each start below that names no
  // file, so the answer has to be yes: a no exits 0 with nothing scanned, which reads as clean.
  const startRoots: string[] = [];

  afterAll(() => {
    for (const root of startRoots) rmSync(root, { recursive: true, force: true });
  });

  /** Start tsx with `args` in a repository that holds this scanner, its engine and one violator. */
  function startOverViolator(
    args: readonly string[],
    input = "",
  ): { code: number | null; stdout: string; stderr: string } {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "phi-scan-start-"));
    startRoots.push(root);
    // A folder with the script's name, which `scripts/phi-scan` then names in place of the script.
    for (const folder of ["scripts/phi-scan", "src", "test/fixtures", "docs-content"]) {
      mkdirSync(join(root, folder), { recursive: true });
    }
    for (const name of ["package.json", "scripts/phi-scan.ts", "scripts/phi-allow-list.txt"]) {
      copyFileSync(join(process.cwd(), name), join(root, name));
    }
    symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "junction");
    const files = {
      ".gitignore": "node_modules\n",
      "README.md": "# Placeholder\n",
      "docs-content/page.md": "# Placeholder\n",
      "src/ordinary.ts": "export const answer = 42;\n",
      "test/fixtures/ordinary.txt": "placeholder\n",
      "test/importer.ts": 'import "../scripts/phi-scan.ts";\n',
      "test/violator.ts": `export const id = "${["123", "45", "6789"].join("-")}";\n`,
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    for (const step of [
      ["init", "-q"],
      ["add", "."],
      [...identity, "-c", "commit.gpgsign=false", "commit", "-qm", "base"],
    ]) {
      const done = spawnSync("git", step, { cwd: root, encoding: "utf8" });
      expect(done.status, done.stderr).toBe(0);
    }
    const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const run = spawnSync(process.execPath, [tsx, ...args], {
      cwd: root,
      encoding: "utf8",
      input,
      timeout: 30_000,
    });
    return { code: run.status, stdout: run.stdout, stderr: run.stderr };
  }

  function expectReport(run: { code: number | null; stdout: string; stderr: string }): void {
    expect(run.code, `${run.stdout}${run.stderr}`).toBe(1);
    expect(run.stderr).toContain("HIT: test/violator.ts");
  }

  // Skipped on Deno, which will not start a folder's name.
  it.skipIf("Deno" in globalThis)(
    "by its name without the extension, beside a folder of that name",
    () => {
      expectReport(startOverViolator(["scripts/phi-scan"]));
    },
  );

  // Skipped on Bun and Deno, where tsx given no argument never reads its standard input.
  it.skipIf("Deno" in globalThis || process.versions["bun"] !== undefined)(
    "from standard input, with no argument",
    () => {
      const source = readFileSync(join(process.cwd(), "scripts", "phi-scan.ts"), "utf8");
      expectReport(startOverViolator([], source));
    },
  );

  // Skipped on Deno, which does not load the module: it ignores `--import` beside `-e`, and it has no
  // `import()` in the inline script it runs for tsx.
  it.skipIf("Deno" in globalThis)("by --import, ahead of an inline script", () => {
    expectReport(startOverViolator(["--import", "./scripts/phi-scan.ts", "-e", "0"]));
  });

  it.skipIf("Deno" in globalThis)("by an import() in an inline script", () => {
    expectReport(startOverViolator(["-e", 'import("./scripts/phi-scan.ts")']));
  });

  it("but scans nothing when another script file imports it", () => {
    const run = startOverViolator(["test/importer.ts"]);
    expect(run.code, run.stderr).toBe(0);
    // Node may warn here about tsx itself, so only the scanner's own output is looked for.
    expect(run.stdout + run.stderr).not.toContain("[phi-scan]");
  });
});
