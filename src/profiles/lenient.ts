/**
 * Built-in **lenient** tolerance preset - a posture profile (no private
 * dictionary) that marks as *expected* the cosmetic, high-volume Tier-2 warnings a
 * conformance-loose source (older modalities, archive CDs, anonymizer output)
 * routinely emits. The decode is byte-for-byte identical to the unprofiled
 * default. Every warning is still recorded; lenient flags the known noise
 * `expected: true` so a caller can filter it and a real anomaly is not buried
 * under dozens of benign padding and preamble warnings.
 *
 * It expects only deviations that cannot change the meaning of the data: a
 * missing preamble, odd-length padding, retired in-dataset group lengths, a
 * SPACE-padded UI, a trailing NULL in a text VR, a missing File Meta group
 * length (recovered by forward scan). Integrity-relevant codes (VR mismatch,
 * pixel-data length mismatch, …) are left intact - lenient quiets cosmetics, it
 * does not blind you to corruption.
 *
 * A preset never *loosens* the parse past the lenient default it inherits:
 * marking a warning expected changes no read and never makes a fatal non-fatal.
 *
 * @module
 */

import { defineDicomProfile } from "./define.js";
import { DICOM_WARNING_CODES } from "../parser/warnings.js";
import { type DicomProfile } from "../parser/types.js";

/**
 * The lenient preset. Marks cosmetic, high-volume Tier-2 codes as expected.
 *
 * @example
 * ```ts
 * import { parseDicom, profiles } from "@cosyte/dicom";
 * const ds = parseDicom(buf, { profile: profiles.lenient });
 * // Padding and preamble noise is still on ds.warnings, flagged expected.
 * const novel = ds.warnings.filter((w) => w.expected !== true);
 * ```
 *
 * @internal
 */
export const lenient: DicomProfile = defineDicomProfile({
  name: "lenient",
  description: "Quiet preset: marks cosmetic, high-volume Tier-2 warnings as expected.",
  expect: [
    DICOM_WARNING_CODES.DICOM_MISSING_PREAMBLE,
    DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED,
    DICOM_WARNING_CODES.DICOM_GROUP_LENGTH_IN_DATASET,
    DICOM_WARNING_CODES.DICOM_UI_TRAILING_SPACE,
    DICOM_WARNING_CODES.DICOM_TRAILING_NULL_IN_TEXT_VR,
    DICOM_WARNING_CODES.DICOM_FILE_META_GROUP_LENGTH_MISSING,
  ],
});
