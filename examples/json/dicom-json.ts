/**
 * Convert a DICOM Part 10 object to the DICOM JSON Model (PS3.18 Annex F) and back.
 *
 * `examples/data/ct-object.ts` holds a synthetic CT object (an invented patient, example-root
 * UIDs). `toDicomJson` writes its Data Set as one JSON object keyed by tag; `fromDicomJson` reads
 * that JSON back into a `Dataset` under the File Meta you give it, and `serializeDicom` with
 * `{ normalize: true }` writes the same Part 10 bytes for it as for the object as read. The JSON Model holds no File Meta, so the
 * trip passes the source's `fileMeta` back in.
 *
 * Run from the repository root after `pnpm build`:
 *
 *     pnpm tsx examples/json/dicom-json.ts
 */

import assert from "node:assert/strict";

import {
  fromDicomJson,
  parseDicom,
  serializeDicom,
  stringifyDicomJson,
  toDicomJson,
  type DicomJsonDataset,
} from "@cosyte/dicom";

import { SYNTHETIC_CT } from "../data/ct-object.js";

const ds = parseDicom(SYNTHETIC_CT);
// The object carries no Pixel Data. One that does needs a `bulkDataUri` option to hand it out by
// URI, or `inlineBulkData: true` to write it inline; without either the call is refused.
const json = toDicomJson(ds);
// stringifyDicomJson writes the attributes in ascending tag order, as PS3.18 Annex F orders them,
// which JSON.stringify does not for an all-digit tag such as 60000010.
const text = stringifyDicomJson(json);

// The JSON Model holds every value the object carries, the patient's name among them, so it is
// never printed whole: print its shape, and the attributes that identify nobody.
console.log(`Attributes: ${String(Object.keys(json).length)}`);
console.log("Patient's Name VR:", json["00100010"]?.vr);
console.log("Modality:", JSON.stringify(json["00080060"]));
console.log("Pixel Spacing:", JSON.stringify(json["00280030"]));
console.log(`JSON text: ${String(text.length)} characters`);

if (ds.fileMeta === undefined) throw new Error("the object has no File Meta");
// JSON.parse returns `any`: name the shape the text was written in.
const parsed = JSON.parse(text) as DicomJsonDataset;
const back = fromDicomJson(parsed, { fileMeta: ds.fileMeta });
// A Dataset built from JSON holds its elements in ascending order, so compare the normalized writes.
const bytes = Buffer.from(serializeDicom(back, { normalize: true }));
const written = serializeDicom(ds, { normalize: true });
console.log(
  `Part 10 again: ${String(bytes.length)} bytes, identical: ${String(bytes.equals(written))}`,
);

// The checks that make this file a test: `pnpm examples` fails if any of them does not hold.
// Asserted, never printed. The name is synthetic.
assert.deepEqual(json["00100010"], { vr: "PN", Value: [{ Alphabetic: "Doe^Jane" }] });
assert.deepEqual(json["00080060"], { vr: "CS", Value: ["CT"] });
assert.deepEqual(json["00280030"], { vr: "DS", Value: [0.5, 0.5] });
assert.deepEqual(json["00280010"], { vr: "US", Value: [512] });
assert.ok(bytes.equals(written));
assert.deepEqual(toDicomJson(back), json);
assert.equal(stringifyDicomJson(toDicomJson(back)), text);
