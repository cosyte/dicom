/**
 * Value-layer error taxonomy for the domain helpers.
 *
 * This is **separate** from the parser's `DICOM_FATAL_CODES` /
 * `DicomParseError` (locked to unrecoverable Part 10 structural corruption
 * - see `../../parser/errors.ts`). The domain helpers are otherwise fail-safe:
 * a missing *value* is typed-absent (`undefined`), never an exception. The
 * helper layer throws only for a **structural contract violation** the
 * caller asked it to resolve and that cannot be answered safely:
 *
 *   - `DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE` - `image.frame(i)` called with an index
 *     outside `[0, numberOfFrames)`. Returning a guessed frame would be a
 *     silent wrong-image, so we refuse.
 *   - `DICOM_VALUE_MISSING_REQUIRED_FUNCTIONAL_GROUP` - an Enhanced multi-frame object
 *     lacks a required geometry macro (Pixel Measures / Plane Position /
 *     Plane Orientation) in *both* the Per-Frame and Shared groups, so the
 *     frame cannot be spatially placed.
 *
 * @module
 */

/**
 * Stable string codes the domain helpers may throw. Narrow on
 * {@link DicomValueError.code} to react to a specific contract violation.
 *
 * @example
 * ```ts
 * import { VALUE_ERROR_CODES } from "@cosyte/dicom";
 * VALUE_ERROR_CODES.DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE; // "DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE"
 * ```
 */
export const VALUE_ERROR_CODES = {
  DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE: "DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE",
  DICOM_VALUE_MISSING_REQUIRED_FUNCTIONAL_GROUP: "DICOM_VALUE_MISSING_REQUIRED_FUNCTIONAL_GROUP",
} as const;

/**
 * Discriminant for {@link DicomValueError.code}.
 *
 * **Treat the union as open.** A release can add a code, which widens this
 * union, so a `switch` that lists every current member stops compiling, or
 * misses the new code, on an upgrade. Handle the codes you care about by name
 * and give the `switch` a `default` branch for the rest.
 *
 * @example
 * ```ts
 * import type { ValueErrorCode } from "@cosyte/dicom";
 * function describe(code: ValueErrorCode): string {
 *   switch (code) {
 *     case "DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE":
 *       return "frame index outside [0, numberOfFrames)";
 *     default:
 *       return `value error: ${code}`;
 *   }
 * }
 * ```
 */
export type ValueErrorCode = (typeof VALUE_ERROR_CODES)[keyof typeof VALUE_ERROR_CODES];

/**
 * Thrown by the domain helpers for a structural contract violation that
 * cannot be answered safely (see module doc). Never carries a decoded
 * value, so it is safe to log without leaking PHI: the `message` is built
 * only from the code and structural facts (indices, tag/macro names).
 *
 * @example
 * ```ts
 * import { parseDicom, DicomValueError } from "@cosyte/dicom";
 * const img = parseDicom(buf).image;
 * try {
 *   img.frame(9999);
 * } catch (err) {
 *   if (err instanceof DicomValueError && err.code === "DICOM_VALUE_FRAME_INDEX_OUT_OF_RANGE") {
 *     // handle the out-of-range request
 *   }
 * }
 * ```
 */
export class DicomValueError extends Error {
  public readonly code: ValueErrorCode;

  /**
   * Construct a new `DicomValueError`. The `message` MUST be built only
   * from structural facts (never a decoded attribute value) so the error
   * is always safe to log.
   *
   * @internal
   */
  public constructor(code: ValueErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "DicomValueError";
    this.code = code;
  }
}
