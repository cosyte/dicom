/**
 * The names this release renamed, kept for one minor release so a caller can move at their own
 * pace. Each is the same value or type under its old name, and each is removed in the next minor
 * release. A code string cannot be kept this way: it changes for every caller at once.
 *
 * @module
 */

import { defineDicomProfile, type DefineDicomProfileOptions } from "./profiles/define.js";
import { DicomProfileDefinitionError } from "./profiles/errors.js";
import { DicomDeidentifyError } from "./deident/types.js";
import { DICOM_FATAL_CODES, type DicomFatalCode } from "./parser/errors.js";
import { DICOM_WARNING_CODES, type DicomWarningCode } from "./parser/warnings.js";
import { type DicomParseOptions, type DicomProfile } from "./parser/types.js";

/**
 * The old name of {@link defineDicomProfile}.
 *
 * @deprecated Use `defineDicomProfile`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { defineDicomProfile } from "@cosyte/dicom";
 * const acme = defineDicomProfile({ name: "acme" });
 * ```
 */
export const defineProfile: typeof defineDicomProfile = defineDicomProfile;

/**
 * The old name of {@link DefineDicomProfileOptions}.
 *
 * @deprecated Use `DefineDicomProfileOptions`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { type DefineDicomProfileOptions } from "@cosyte/dicom";
 * const options: DefineDicomProfileOptions = { name: "acme" };
 * ```
 */
export type DefineProfileOptions = DefineDicomProfileOptions;

/**
 * The old name of {@link DicomProfile}.
 *
 * @deprecated Use `DicomProfile`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { profiles, type DicomProfile } from "@cosyte/dicom";
 * const profile: DicomProfile = profiles.siemens;
 * ```
 */
export type Profile = DicomProfile;

/**
 * The old name of {@link DicomProfileDefinitionError}: the same class, so `instanceof` matches
 * under either name.
 *
 * @deprecated Use `DicomProfileDefinitionError`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { DicomProfileDefinitionError, defineDicomProfile } from "@cosyte/dicom";
 * try {
 *   defineDicomProfile({ name: "" });
 * } catch (err) {
 *   if (err instanceof DicomProfileDefinitionError) console.error(err.code);
 * }
 * ```
 */
export const ProfileDefinitionError: typeof DicomProfileDefinitionError =
  DicomProfileDefinitionError;
/**
 * The old name of the {@link DicomProfileDefinitionError} type.
 *
 * @deprecated Use `DicomProfileDefinitionError`. Removed in the next minor release.
 */
export type ProfileDefinitionError = DicomProfileDefinitionError;

/**
 * The old name of {@link DicomDeidentifyError}: the same class, so `instanceof` matches under
 * either name.
 *
 * @deprecated Use `DicomDeidentifyError`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { DicomDeidentifyError, deidentify } from "@cosyte/dicom";
 * try {
 *   deidentify(ds);
 * } catch (err) {
 *   if (err instanceof DicomDeidentifyError) console.error(err.code);
 * }
 * ```
 */
export const DeidentifyError: typeof DicomDeidentifyError = DicomDeidentifyError;
/**
 * The old name of the {@link DicomDeidentifyError} type.
 *
 * @deprecated Use `DicomDeidentifyError`. Removed in the next minor release.
 */
export type DeidentifyError = DicomDeidentifyError;

/**
 * The old name of {@link DICOM_FATAL_CODES}, holding the new, prefixed codes.
 *
 * @deprecated Use `DICOM_FATAL_CODES`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { DICOM_FATAL_CODES } from "@cosyte/dicom";
 * DICOM_FATAL_CODES.DICOM_EMPTY_INPUT; // "DICOM_EMPTY_INPUT"
 * ```
 */
export const FATAL_CODES: typeof DICOM_FATAL_CODES = DICOM_FATAL_CODES;

/**
 * The old name of {@link DicomFatalCode}.
 *
 * @deprecated Use `DicomFatalCode`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { type DicomFatalCode } from "@cosyte/dicom";
 * const code: DicomFatalCode = "DICOM_EMPTY_INPUT";
 * ```
 */
export type FatalCode = DicomFatalCode;

/**
 * The old name of {@link DICOM_WARNING_CODES}.
 *
 * @deprecated Use `DICOM_WARNING_CODES`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { DICOM_WARNING_CODES } from "@cosyte/dicom";
 * DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE; // "DICOM_MISSING_PREAMBLE"
 * ```
 */
export const WARNING_CODES: typeof DICOM_WARNING_CODES = DICOM_WARNING_CODES;

/**
 * The old name of {@link DicomWarningCode}.
 *
 * @deprecated Use `DicomWarningCode`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { type DicomWarningCode } from "@cosyte/dicom";
 * const code: DicomWarningCode = "DICOM_MISSING_PREAMBLE";
 * ```
 */
export type WarningCode = DicomWarningCode;

/**
 * The old name of {@link DicomParseOptions}.
 *
 * @deprecated Use `DicomParseOptions`. Removed in the next minor release.
 *
 * @example
 * ```ts
 * import { parseDicom, type DicomParseOptions } from "@cosyte/dicom";
 * const options: DicomParseOptions = { strict: true };
 * parseDicom(bytes, options);
 * ```
 */
export type ParseOptions = DicomParseOptions;
