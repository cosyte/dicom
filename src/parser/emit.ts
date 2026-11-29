/**
 * Single chokepoint for Tier-2 warning emission.
 *
 * Three rules govern it:
 *   - Push order: a warning is appended to `ctx.warnings` BEFORE the
 *     `onWarning` callback fires. The callback observes the warning
 *     already present in `ctx.warnings.length`.
 *   - Every Tier-2 emission flows through this one function. No
 *     per-call-site `if (ctx.strict) throw` checks anywhere else in the
 *     parser tree.
 *   - Escalation: when `ctx.strict === true`, or the active profile
 *     escalates the code, the closure throws `DicomParseError` carrying the
 *     warning's own code, which `DicomParseError.code` admits by type
 *     (`DicomFatalCode | DicomWarningCode`). An escalated warning bypasses
 *     `ctx.warnings` entirely: no residue. Two codes are never escalated:
 *     `DICOM_PARSE_STOPPED_BEFORE_TAG` and `DICOM_CHARSET_ASSUMED`, which
 *     report a stop and a character set the caller asked for rather than a
 *     deviation in the file.
 *
 * The `offsetFrame` an escalation publishes comes from
 * {@link ParseContext.frame}, which is why that field is mutable and follows
 * the frame rather than naming the file. See its JSDoc: an offset and the name
 * of its coordinate system have to agree, or a consumer reads a correct offset
 * in the wrong frame. An escalation carries no byte of the input.
 *
 * Threat model: a consumer-supplied `onWarning` that throws
 * MUST NOT corrupt parser state: wrapped in try/catch with silent swallow.
 *
 * @module
 */

import { type ParseContext } from "./types.js";
import { DICOM_WARNING_CODES, type DicomParseWarning } from "./warnings.js";
import { deepFreeze } from "../dataset/freeze.js";
import { DicomParseError } from "./errors.js";

/**
 * Build the per-context Tier-2 emission chokepoint.
 *
 * Lenient (`ctx.strict === false`): push warning into `ctx.warnings`
 * FIRST, then invoke `ctx.onWarning` (if defined) inside
 * its own try/catch. Throwing handlers are silently swallowed.
 *
 * Strict (`ctx.strict === true`), or a code the profile escalates: throw
 * `DicomParseError` carrying the warning code. `DicomParseError.code` is
 * typed `DicomFatalCode | DicomWarningCode`, so consumers narrow on `err.code` after
 * catch with a `default` branch for the escalated warnings.
 *
 * @internal
 */
export function makeEmitter(ctx: ParseContext): (w: DicomParseWarning) => void {
  const escalate = (w: DicomParseWarning): never => {
    throw new DicomParseError(
      w.code,
      w.message,
      w.position.byteOffset,
      // `DicomParseWarning.position` itself carries no frame: that is stated
      // on `DicomPosition`, not closed here.
      ctx.frame.name,
      w.position.contextPath,
    );
  };
  return (w) => {
    // `DICOM_PARSE_STOPPED_BEFORE_TAG` and `DICOM_CHARSET_ASSUMED` are the
    // parse doing what the caller asked, not a deviation in the file, so
    // neither strict mode nor a profile escalates them. A profile may still
    // mark them expected.
    const escalable =
      w.code !== DICOM_WARNING_CODES.DICOM_PARSE_STOPPED_BEFORE_TAG &&
      w.code !== DICOM_WARNING_CODES.DICOM_CHARSET_ASSUMED;
    // Global strict mode escalates every other Tier-2 code, overriding any
    // profile posture.
    if (ctx.strict && escalable) escalate(w);
    // Profile posture: expect marks a tolerated warning, which is still
    // recorded; escalate promotes it to a thrown error. A profile never removes
    // a warning. `defineDicomProfile` guarantees a code is never in both sets, so the
    // order between them is immaterial.
    let recorded = w;
    if (ctx.profile !== undefined) {
      if (escalable && ctx.profile.escalations.has(w.code)) escalate(w);
      if (ctx.profile.expectations.has(w.code)) {
        recorded = { ...w, expected: true, profile: ctx.profile.name };
      }
    }
    // Frozen before anyone sees it, the `onWarning` handler included.
    deepFreeze(recorded);
    ctx.warnings.push(recorded);
    if (ctx.onWarning !== undefined) {
      try {
        ctx.onWarning(recorded);
      } catch {
        // Silent swallow: a noisy handler must not corrupt parser
        // state. Mirrors @cosyte/hl7 sibling.
      }
    }
  };
}
