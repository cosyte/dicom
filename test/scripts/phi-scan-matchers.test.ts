/**
 * The forward scanners in `scripts/phi-scan.ts` against the patterns they replaced.
 *
 * The DICOM detector runs no `RegExp` over a file's bytes, because a matched subject stays
 * readable from `RegExp.input` and `RegExp.lastMatch`, which are process globals. Each matcher is
 * a different representation of one pattern, never a wider or narrower predicate, and this file
 * holds them to it: the patterns themselves are the oracle, run over the same text, so the pin
 * says what it is about rather than freezing a list of offsets.
 *
 * Every value is assembled at runtime: this file is under `test/`, so the scan reads it, and a
 * spelled-out name or date run here would be a hit.
 */

import { describe, expect, it } from "vitest";

import {
  base64Runs,
  compactDateRuns,
  isoDateRuns,
  pnRuns,
  trimTrailingPad,
} from "../../scripts/phi-scan.js";

const CARET = String.fromCharCode(0x5e);
const DASH = String.fromCharCode(0x2d);

// The patterns, verbatim, built fresh per use: a shared global regex carries `lastIndex`.
const iso = (): RegExp => /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const compact = (): RegExp => /\b(\d{4})(\d{2})(\d{2})\b/g;
const pn = (): RegExp => /\b[A-Z][A-Za-z\-']+\^[A-Z][A-Za-z\-']+\b/g;
const b64 = (): RegExp => /[A-Za-z0-9+/]{16,}={0,2}/g;

const starts = (re: RegExp, text: string): number[] => [...text.matchAll(re)].map((m) => m.index);

function expectAgreement(text: string): void {
  expect([...isoDateRuns(text)]).toEqual(starts(iso(), text));
  expect([...compactDateRuns(text)]).toEqual(starts(compact(), text));
  expect([...pnRuns(text)]).toEqual(
    [...text.matchAll(pn())].map((m) => [m.index, m.index + m[0].length]),
  );
  expect([...base64Runs(text)]).toEqual([...text.matchAll(b64())].map((m) => m[0]));
}

/** Shapes where a hand-written scanner and a backtracking engine part company. */
const ADVERSARIAL = [
  `ABC${CARET}DEF${DASH}`,
  `ABC${CARET}DEF'`,
  `ABC${CARET}DEF${DASH}${DASH}${DASH}`,
  `ABC${CARET}D${DASH}`,
  `ABC${CARET}D'`,
  `A${DASH}BC${CARET}DE${DASH}FG`,
  `ABC${CARET}DEF9`,
  `ABC${CARET}DEF_`,
  `_ABC${CARET}DEF`,
  `9ABC${CARET}DEF`,
  `ABC9${CARET}DEF`,
  `ABC${CARET}${CARET}DEF`,
  `ABC${CARET}def`,
  `abc${CARET}DEF`,
  `ABC${CARET}DEFGH${CARET}IJK`,
  `ABC${CARET}DEF ABC${CARET}DEF`,
  `ABC${CARET}DEF${String.fromCharCode(0xa0)}`,
  `ABC${CARET}DEF${String.fromCharCode(0xfeff)}`,
  "123456789",
  "12345678",
  "_12345678",
  "12345678_",
  ["2024", "13", "45"].join(""),
  ["2024", "06", "15"].join(""),
  ["2024", "06", "15"].join(DASH),
  `${["2024", "06", "15"].join(DASH)}x`,
  `x${["2024", "06", "15"].join(DASH)}`,
  `${["2024", "06", "15"].join(DASH)} ${["2024", "06", "15"].join("")}`,
  "QUJDREVGR0hJSktMTU5P",
  "QUJDREVGR0hJSktMTU5PUA==",
  "QUJDREVGR0hJSktMTU5PUA===",
  "QUJDREVGR0hJSktMTU5",
  "QUJD+/REVGR0hJSktM=x",
  "",
];

describe("the detector's matchers agree with the patterns they replaced", () => {
  it("on the shapes where backtracking decides the answer", () => {
    const text = `${ADVERSARIAL.join("\n")}\n`;
    // Non-vacuity: a corpus the patterns find nothing in would pass against any scanner.
    expect([...text.matchAll(pn())].length).toBeGreaterThan(8);
    expect([...text.matchAll(compact())].length).toBeGreaterThan(2);
    expectAgreement(text);
  });

  it("does not match a name whose second component would be left empty", () => {
    const text = `ABC${CARET}D${DASH}\n`;
    expect([...text.matchAll(pn())]).toEqual([]);
    expect([...pnRuns(text)]).toEqual([]);
  });

  it("over a seeded fuzz dense in near misses", () => {
    let s = 0x5eed1234;
    const rand = (): number => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const LOWER = "abcdefghijklmnopqrstuvwxyz";
    const DIGIT = "0123456789";
    const pick = (xs: string): string => xs[Math.floor(rand() * xs.length)] as string;
    const run = (xs: string, max: number): string => {
      let acc = "";
      const n = 1 + Math.floor(rand() * max);
      for (let i = 0; i < n; i += 1) acc += pick(xs);
      return acc;
    };
    const token = (): string => {
      switch (Math.floor(rand() * 9)) {
        case 0:
          return `${pick(UPPER)}${run(UPPER + LOWER, 5)}${CARET}${pick(UPPER)}${run(UPPER + LOWER, 5)}${pick(`${DASH}' `)}`;
        case 1:
          return `${pick(UPPER)}${run(UPPER + LOWER, 4)}${CARET}${pick(UPPER)}${pick(`${DASH}'`)}`;
        case 2:
          return [run(DIGIT, 4), run(DIGIT, 2), run(DIGIT, 2)].join(DASH);
        case 3:
          return run(DIGIT, 4) + run(DIGIT, 2) + run(DIGIT, 2);
        case 4:
          return `${pick("12")}${pick(DIGIT)}${pick(DIGIT)}${pick(DIGIT)}${pick("01")}${pick(DIGIT)}${pick("0123")}${pick(DIGIT)}`;
        case 5:
          return run(`${UPPER}${LOWER}${DIGIT}_${DASH}'${CARET}`, 8);
        case 6:
          return pick(` \t${String.fromCharCode(0xa0)}山.:`);
        case 7:
          return `${run(`${UPPER}${LOWER}${DIGIT}+/`, 24)}${run("=", 3)}`;
        default:
          return run(DIGIT, 11);
      }
    };
    const lines: string[] = [];
    for (let i = 0; i < 800; i += 1) {
      let line = "";
      const n = 1 + Math.floor(rand() * 6);
      for (let k = 0; k < n; k += 1) line += token();
      lines.push(line);
    }
    const text = `${lines.join("\n")}\n`;
    // A fuzz that produced nothing to compare would pass against any scanner at all.
    expect([...text.matchAll(pn())].length).toBeGreaterThan(100);
    expect([...text.matchAll(iso())].length).toBeGreaterThan(3);
    expect([...text.matchAll(b64())].length).toBeGreaterThan(20);
    expectAgreement(text);
  });
});

describe("the detector trims a value's trailing pad the way the pattern did", () => {
  it("over every code unit a value can end with", () => {
    for (let code = 0; code <= 0xffff; code += 1) {
      const c = String.fromCharCode(code);
      for (const value of [`AB${c}`, `AB${c}${c}`, `${c}`, `A${c}B`]) {
        expect(trimTrailingPad(value)).toBe(value.replace(/[\0\s]+$/, ""));
      }
    }
  });
});
