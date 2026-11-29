/**
 * The names this release renamed stay importable, as the same value, for one minor release.
 *
 * @module
 */

import { describe, expect, it } from "vitest";

import * as dicom from "../src/index.js";

describe("the renamed names", () => {
  it("keep each old value name as the same value", () => {
    expect(dicom.defineProfile).toBe(dicom.defineDicomProfile);
    expect(dicom.ProfileDefinitionError).toBe(dicom.DicomProfileDefinitionError);
    expect(dicom.DeidentifyError).toBe(dicom.DicomDeidentifyError);
    expect(dicom.FATAL_CODES).toBe(dicom.DICOM_FATAL_CODES);
    expect(dicom.WARNING_CODES).toBe(dicom.DICOM_WARNING_CODES);
  });

  it("match a thrown error under the old class name", () => {
    let thrown: unknown;
    try {
      dicom.defineDicomProfile({ name: "" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(dicom.ProfileDefinitionError);
    expect((thrown as Error).name).toBe("DicomProfileDefinitionError");
  });

  it("type the old names as the new ones", () => {
    const options: dicom.ParseOptions = { strict: true } satisfies dicom.DicomParseOptions;
    const profile: dicom.Profile = dicom.profiles.lenient satisfies dicom.DicomProfile;
    const code: dicom.WarningCode = "DICOM_MISSING_PREAMBLE" satisfies dicom.DicomWarningCode;
    const fatal: dicom.FatalCode = "DICOM_EMPTY_INPUT" satisfies dicom.DicomFatalCode;
    const define: dicom.DefineProfileOptions = {
      name: "x",
    } satisfies dicom.DefineDicomProfileOptions;
    expect([options.strict, profile.name, code, fatal, define.name]).toStrictEqual([
      true,
      "lenient",
      "DICOM_MISSING_PREAMBLE",
      "DICOM_EMPTY_INPUT",
      "x",
    ]);
  });
});
