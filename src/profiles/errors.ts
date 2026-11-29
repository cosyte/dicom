/**
 * `DicomProfileDefinitionError` - the single typed failure surface for
 * `defineDicomProfile()`. Thrown (never returned) when profile-author input is
 * malformed: a bad name, an unknown option key, an unknown warning code, an
 * invalid VR, or a private-tag key that does not match the canonical
 * `GGGGxxEE` notation.
 *
 * This is distinct from the parse-time taxonomy (`DicomParseError` /
 * `DicomValueError` / `DicomSerializeError`) - a profile is built once, at
 * author time, long before any byte is parsed, so its errors never carry a
 * byte offset.
 *
 * @module
 */

/**
 * Stable codes for {@link DicomProfileDefinitionError}: one today,
 * `DICOM_PROFILE_INVALID_DEFINITION`, for every way a profile definition can be
 * malformed. The message says which. Treat the set as open.
 *
 * @example
 * ```ts
 * import { DICOM_PROFILE_ERROR_CODES } from "@cosyte/dicom";
 * DICOM_PROFILE_ERROR_CODES.DICOM_PROFILE_INVALID_DEFINITION; // "DICOM_PROFILE_INVALID_DEFINITION"
 * ```
 */
export const DICOM_PROFILE_ERROR_CODES = Object.freeze({
  DICOM_PROFILE_INVALID_DEFINITION: "DICOM_PROFILE_INVALID_DEFINITION",
} as const);

/**
 * One of the {@link DICOM_PROFILE_ERROR_CODES} values.
 *
 * @example
 * ```ts
 * import type { DicomProfileErrorCode } from "@cosyte/dicom";
 * const code: DicomProfileErrorCode = "DICOM_PROFILE_INVALID_DEFINITION";
 * ```
 */
export type DicomProfileErrorCode =
  (typeof DICOM_PROFILE_ERROR_CODES)[keyof typeof DICOM_PROFILE_ERROR_CODES];

/**
 * Thrown by `defineDicomProfile()` when the supplied options are invalid.
 *
 * @example
 * ```ts
 * import { defineDicomProfile, DicomProfileDefinitionError } from "@cosyte/dicom";
 * try {
 *   defineDicomProfile({ name: "" });
 * } catch (err) {
 *   if (err instanceof DicomProfileDefinitionError) {
 *     console.error(err.code); // "DICOM_PROFILE_INVALID_DEFINITION"
 *     console.error(err.message); // "Profile name must be a non-empty string."
 *   }
 * }
 * ```
 */
export class DicomProfileDefinitionError extends Error {
  /** Always `DICOM_PROFILE_INVALID_DEFINITION` today; the message says what was malformed. */
  readonly code: DicomProfileErrorCode = DICOM_PROFILE_ERROR_CODES.DICOM_PROFILE_INVALID_DEFINITION;
  /**
   * The offending profile's `name` when known (`undefined` when the failure
   * is the name itself). Lets callers attribute a composed-lineage failure to
   * the specific profile that introduced it.
   */
  readonly profileName?: string;

  /**
   * @param message - Actionable description of what made the options invalid.
   * @param profileName - The offending profile's `name`, when known.
   */
  constructor(message: string, profileName?: string) {
    super(message);
    this.name = "DicomProfileDefinitionError";
    if (profileName !== undefined) this.profileName = profileName;
    // Restore the prototype chain (transpilation-to-ES2023-class safety).
    Object.setPrototypeOf(this, DicomProfileDefinitionError.prototype);
  }
}
