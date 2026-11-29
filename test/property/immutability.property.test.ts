/**
 * Immutability property tests for the parsed `Dataset` model.
 *
 * `Dataset` has no mutation API: a changed object is a new one. The
 * immutability guarantees the model makes are:
 *
 *   0. The model is deep-frozen: the Dataset, its File Meta, each warning and
 *      its position, every Element, every decoded value, every Item and the
 *      domain views. `mutate` below attempts a write at each of those levels.
 *      Bytes are the one exception: a `Uint8Array` cannot be frozen.
 *   1. `Dataset.warnings` is frozen at the constructor boundary - a mutation
 *      attempt (e.g. `Array.prototype.push`) throws and leaves it unchanged.
 *      This is wired to the shared `immutabilityProperty` runner: `mutate`
 *      attempts the push (the runner tolerates the throw as a valid frozen
 *      response) and `getSnapshot` captures the warning codes by value.
 *   2. Copy-on-read detachment: with `{ copyValues: true }`, each
 *      `Element.rawBytes` is `Buffer.from(slice)` - independent of the source
 *      buffer - so mutating the source post-parse never perturbs a parsed
 *      Element (the byte-parser analog of "the original stays byte-identical").
 *      This is the closest standing invariant to the prompt's copy-on-write
 *      requirement. A mutation API, if one is ever added, should adopt
 *      `immutabilityProperty` directly.
 *
 * Depth and seed come from `COSYTE_PROPERTY_RUNS` and `COSYTE_PROPERTY_SEED`
 * (`test/_helpers/property.ts`): 100 cases on a pull request, 10,000 nightly,
 * each property's seed printed before it runs.
 *
 * @module
 */

import { Buffer } from "node:buffer";

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { immutabilityProperty } from "@cosyte/test-utils";

import { parseDicom, type Dataset, type DicomParseWarning, type Element } from "../../src/index.js";
import { type Tag } from "../../src/dictionary/types.js";

import { checkProperty, propertyRun } from "../_helpers/property.js";

import { encodeModel, recoverableInput, TS_DEFLATED_LE, wellFormedModel } from "./_arbitraries.js";
import { bufferOf } from "../../src/dataset/bytes.js";

/** Test-only structural accessor for the protected `Dataset._elements` map. */
interface DatasetWithElements {
  readonly _elements: ReadonlyMap<Tag, Element>;
}
function elementsOf(ds: Dataset): ReadonlyMap<Tag, Element> {
  return (ds as unknown as DatasetWithElements)._elements;
}

/** Attempt `write`, tolerating the `TypeError` a frozen object raises. */
function attempt(write: () => void): void {
  try {
    write();
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
  }
}

/** Every level of the model a caller can reach, as one value snapshot. */
function snapshotOf(ds: Dataset): unknown {
  const elements = ds.elements().map((el) => ({
    tag: el.tag,
    vr: el.vr,
    value: JSON.stringify(el.value, (_, v: unknown) =>
      v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v,
    ),
    items: el.items?.map((item) => ({
      index: item.index,
      tags: item.elements().map((e) => e.tag),
    })),
  }));
  return {
    fileMeta: JSON.stringify(ds.fileMeta),
    warnings: JSON.stringify(ds.warnings),
    elements,
    patient: JSON.stringify(ds.patient),
    study: JSON.stringify(ds.study),
  };
}

type Writable = Record<string, unknown>;

/** Write at every level of the model; a deep-frozen model refuses each one. */
function mutateEveryLevel(ds: Dataset): void {
  attempt(() => {
    (ds as unknown as Writable)["fileMeta"] = undefined;
  });
  attempt(() => {
    (ds.fileMeta as unknown as Writable)["transferSyntaxUID"] = "1.2.3";
  });
  const warning = ds.warnings[0];
  if (warning !== undefined) {
    attempt(() => {
      (warning as unknown as Writable)["code"] = "DICOM_MISSING_PREAMBLE";
    });
    attempt(() => {
      (warning.position as unknown as Writable)["byteOffset"] = -1;
    });
  }
  for (const el of ds.elements()) {
    attempt(() => {
      (el as unknown as Writable)["vr"] = "UN";
    });
    const value = el.value as unknown as Writable;
    attempt(() => {
      value["kind"] = "empty";
    });
    const values = value["values"];
    if (Array.isArray(values)) {
      attempt(() => {
        values.push("injected");
      });
      const first: unknown = values[0];
      if (typeof first === "object" && first !== null && !(first instanceof Uint8Array)) {
        attempt(() => {
          (first as Writable)["injected"] = true;
        });
      }
    }
    for (const item of el.items ?? []) {
      attempt(() => {
        (item as unknown as Writable)["index"] = -1;
      });
      attempt(() => {
        (el.items as unknown as unknown[]).push(item);
      });
    }
  }
  attempt(() => {
    (ds.patient as unknown as Writable)["id"] = "injected";
  });
  attempt(() => {
    (ds.study as unknown as Writable)["instanceUid"] = "injected";
  });
}

describe("dicom conformance: parsed-model immutability", () => {
  it("the model is deep-frozen - a write at every level throws or no-ops, never edits in place", () => {
    const { seed } = propertyRun("immutability: deep freeze");
    immutabilityProperty<Dataset>({
      arbitrary: wellFormedModel().map((model) => bufferOf(encodeModel(model)).toString("latin1")),
      parse: (wire: string) => parseDicom(Buffer.from(wire, "latin1")),
      mutate: mutateEveryLevel,
      getSnapshot: snapshotOf,
      seed,
    });
  });

  it("every level a parse returns is frozen (runtime freeze probe)", () => {
    checkProperty(
      "immutability: deep freeze probe",
      fc.property(recoverableInput(), (buf) => {
        let ds: Dataset;
        try {
          ds = parseDicom(buf);
        } catch {
          return;
        }
        expect(Object.isFrozen(ds)).toBe(true);
        if (ds.fileMeta !== undefined) expect(Object.isFrozen(ds.fileMeta)).toBe(true);
        for (const w of ds.warnings) {
          expect(Object.isFrozen(w)).toBe(true);
          expect(Object.isFrozen(w.position)).toBe(true);
        }
        for (const el of ds.elements()) {
          expect(Object.isFrozen(el)).toBe(true);
          expect(Object.isFrozen(el.value)).toBe(true);
          for (const item of el.items ?? []) expect(Object.isFrozen(item)).toBe(true);
        }
        expect(Object.isFrozen(ds.patient)).toBe(true);
        expect(Object.isFrozen(ds.image)).toBe(true);
      }),
    );
  });

  it("Dataset.warnings is frozen - a mutation attempt throws or no-ops, never edits in place", () => {
    const { seed } = propertyRun("immutability: frozen warnings");
    immutabilityProperty<Dataset>({
      // Recoverable inputs maximize the chance the warnings array is non-empty,
      // but the invariant holds for empty arrays too. Inputs that throw a fatal
      // are filtered out so `parse` always yields a model for this runner.
      arbitrary: recoverableInput()
        .map((buf) => bufferOf(buf).toString("latin1"))
        .filter((wire) => parsesWithoutThrowing(wire)),
      parse: (wire: string) => parseDicom(Buffer.from(wire, "latin1")),
      // The frozen warnings array must reject a push (throws in strict-mode JS).
      mutate: (ds) => {
        const frozen: readonly DicomParseWarning[] = ds.warnings;
        Array.prototype.push.call(frozen, {
          code: "DICOM_MISSING_PREAMBLE",
          message: "injected",
          position: { byteOffset: 0 },
        });
      },
      getSnapshot: (ds) => ds.warnings.map((w) => w.code),
      seed,
    });
  });

  it("warnings array is frozen on every parsed Dataset (runtime freeze probe)", () => {
    checkProperty(
      "immutability: frozen warnings probe",
      fc.property(wellFormedModel(), (model) => {
        const ds = parseDicom(encodeModel(model));
        expect(Object.isFrozen(ds.warnings)).toBe(true);
        const frozen: readonly DicomParseWarning[] = ds.warnings;
        expect(() => {
          Array.prototype.push.call(frozen, {
            code: "DICOM_MISSING_PREAMBLE",
            message: "x",
            position: { byteOffset: 0 },
          });
        }).toThrow(TypeError);
      }),
    );
  });

  it("copyValues:true detaches rawBytes - mutating the source never perturbs a parsed Element", () => {
    checkProperty(
      "immutability: copyValues detaches",
      fc.property(wellFormedModel(), (model) => {
        const source = encodeModel(model);
        const ds = parseDicom(source, { copyValues: true });

        // Snapshot every element's bytes by value BEFORE mutating the source.
        const before = new Map<string, string>();
        for (const [tag, el] of elementsOf(ds))
          before.set(tag, bufferOf(el.rawBytes).toString("hex"));

        // Scribble over the entire source buffer.
        source.fill(0xff);

        // With copyValues:true the parsed Elements keep their own bytes.
        for (const [tag, el] of elementsOf(ds)) {
          expect(bufferOf(el.rawBytes).toString("hex")).toBe(before.get(tag));
        }
      }),
    );
  });

  it("copyValues:false (default) views the source - mutating the source DOES perturb the view", () => {
    // The behavioral complement of the copyValues:true test: a default-mode
    // parse yields rawBytes that ARE a live view of the source, so scribbling
    // the source is reflected in the parsed Element. (We assert behavior, not
    // ArrayBuffer identity - Node pools small Buffers into a shared backing
    // store, so `.buffer` identity is not a reliable copy-vs-view discriminator.)
    //
    // Scoped to NON-deflated syntaxes: under Deflated Explicit VR LE the view is
    // over the inflated dataset buffer, not the on-disk source, so
    // flipping the source bytes legitimately does not reach it. The
    // copyValues:true detachment test above covers Deflated correctly (copy
    // detaches from whatever buffer it views).
    checkProperty(
      "immutability: default values are views",
      fc.property(
        wellFormedModel()
          .filter((m) => Object.keys(m.elements).length > 0)
          .filter((m) => m.transferSyntax !== TS_DEFLATED_LE),
        (model) => {
          const source = encodeModel(model);
          const ds = parseDicom(source, { copyValues: false });
          const before = new Map<string, string>();
          for (const [tag, el] of elementsOf(ds))
            before.set(tag, bufferOf(el.rawBytes).toString("hex"));

          // Flip every byte of the source. A genuine view sees the change.
          for (let i = 0; i < source.length; i++) source[i] = (source[i] ?? 0) ^ 0xff;

          let sawAnyChange = false;
          for (const [tag, el] of elementsOf(ds)) {
            if (el.rawBytes.length === 0) continue; // empty values can't observe a flip
            const now = bufferOf(el.rawBytes).toString("hex");
            if (now !== before.get(tag)) sawAnyChange = true;
          }
          // At least one non-empty element must have observed the source flip,
          // proving default-mode rawBytes are views (not copies).
          expect(sawAnyChange).toBe(true);
        },
      ),
    );
  });
});

/** True when `parseDicom` returns (does not throw a Tier-3 fatal) for `wire`. */
function parsesWithoutThrowing(wire: string): boolean {
  try {
    parseDicom(Buffer.from(wire, "latin1"));
    return true;
  } catch {
    return false;
  }
}
