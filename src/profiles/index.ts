/**
 * Public barrel for the profile system.
 *
 * A {@link DicomProfile} is a source/vendor tolerance preset that only ever
 * *tightens or annotates* a parse: it bundles warning `escalations` /
 * `expectations` and a private-dictionary overlay, and never makes the lenient
 * default throw outside the four Tier-3 fatals. Build your own with
 * {@link defineDicomProfile}, or reach for one of the frozen built-ins under the
 * {@link profiles} namespace.
 *
 * @module
 */

import { ge } from "./ge.js";
import { siemens } from "./siemens.js";
import { philips } from "./philips.js";
import { strict } from "./strict.js";
import { lenient } from "./lenient.js";

export { defineDicomProfile } from "./define.js";
export type { DefineDicomProfileOptions, ProfilePrivateTags } from "./define.js";
export {
  DICOM_PROFILE_ERROR_CODES,
  type DicomProfileErrorCode,
  DicomProfileDefinitionError,
} from "./errors.js";
export type { DicomProfile, PrivateTagDefinition } from "../parser/types.js";

export { ge } from "./ge.js";
export { siemens } from "./siemens.js";
export { philips } from "./philips.js";
export { strict } from "./strict.js";
export { lenient } from "./lenient.js";

/**
 * Frozen namespace of every built-in profile: three vendor private-dictionary
 * overlays (`ge`, `siemens`, `philips`) and two posture presets (`strict`,
 * `lenient`). Pass one straight to `parseDicom`.
 *
 * @example
 * ```ts
 * import { parseDicom, profiles } from "@cosyte/dicom";
 * const ds = parseDicom(buf, { profile: profiles.siemens });
 * console.log(profiles.siemens.describe?.());
 * ```
 */
export const profiles = Object.freeze({ ge, siemens, philips, strict, lenient });
