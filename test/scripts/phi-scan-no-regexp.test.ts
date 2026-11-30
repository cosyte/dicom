/**
 * `scripts/phi-scan.ts` runs no `RegExp` of its own, so no subject it reads stays readable from
 * `RegExp.input` or `RegExp.lastMatch`, which are process globals.
 *
 * The file is parsed with the TypeScript compiler, and this test fails on any regular expression
 * literal, any reference to `RegExp`, and any call to a string method that builds a `RegExp` from a
 * string argument (`match`, `matchAll` and `search`). `replace`, `replaceAll` and `split` take a
 * string pattern as plain text, so they are allowed.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SOURCE = join(import.meta.dirname, "..", "..", "scripts", "phi-scan.ts");

/** The string methods that turn a string argument into a `RegExp`. */
const REGEXP_BUILDING_METHODS = new Set(["match", "matchAll", "search"]);

/** Every construct in `text` that builds or names a `RegExp`, as `line: kind`. */
function regexpUses(text: string): string[] {
  const file = ts.createSourceFile("phi-scan.ts", text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const at = (node: ts.Node): number =>
    file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      found.push(`${String(at(node))}: a regular expression literal`);
    } else if (ts.isIdentifier(node) && node.text === "RegExp") {
      found.push(`${String(at(node))}: a reference to RegExp`);
    } else if (
      ts.isPropertyAccessExpression(node) &&
      REGEXP_BUILDING_METHODS.has(node.name.text) &&
      ts.isCallExpression(node.parent) &&
      node.parent.expression === node
    ) {
      found.push(`${String(at(node))}: a call to .${node.name.text}()`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("the PHI scan holds no RegExp", () => {
  it("has no regular expression literal, RegExp reference or RegExp-building call", () => {
    expect(regexpUses(readFileSync(SOURCE, "utf8"))).toEqual([]);
  });

  it("MUTATION CONTROL: finds each construct when one is added", () => {
    const source = readFileSync(SOURCE, "utf8");
    const added = [
      "const a = /x/g;",
      'const b = new RegExp("x");',
      'const c = "x".match("x");',
      'const d = "x".search("x");',
      'const e = [..."x".matchAll("x")];',
    ];
    for (const line of added) {
      expect(regexpUses(`${source}\n${line}\n`), line).toHaveLength(1);
    }
    // A string pattern given to `replace` or `split` is plain text, and is allowed.
    expect(regexpUses(`${source}\nconst f = "x".replace("x", "y").split("y");\n`)).toEqual([]);
  });
});
