/**
 * `defineDicomProfile()` - the public factory for building immutable {@link DicomProfile}
 * objects. Mirrors the `@cosyte/hl7` sibling's profile factory: a
 * validated options object in, a frozen `DicomProfile` with a `describe()` method
 * out. Invalid input throws {@link DicomProfileDefinitionError} with an actionable
 * message rather than producing a half-built profile.
 *
 * A profile composes via `extends` (single parent or an array). Merge rules:
 *   - `lineage` = parents' lineages then this name, de-duplicated in order.
 *   - `escalations` / `expectations` = set union of parents' and this
 *     profile's, with the contradiction guard (a code may not be both
 *     escalated and expected) applied to the *merged* result.
 *   - `privateDictionary` = parents merged left-to-right, then this profile's
 *     entries layered on top (child wins on a `(creator, key)` collision).
 *   - `description` = this profile's, else the first parent that declares one.
 *
 * Zero runtime deps; immutability is enforced at the return boundary via
 * `Object.freeze` (top-level) over already-frozen inner maps/sets.
 *
 * @module
 */

import { type PrivateTagDefinition, type DicomProfile } from "../parser/types.js";
import { type VR } from "../dictionary/types.js";
import { DICOM_WARNING_CODES, type DicomWarningCode } from "../parser/warnings.js";
import { DicomProfileDefinitionError } from "./errors.js";

/** Every valid VR string - the runtime mirror of the `VR` type union. */
const VALID_VRS: ReadonlySet<string> = new Set<VR>([
  "AE",
  "AS",
  "AT",
  "CS",
  "DA",
  "DS",
  "DT",
  "FL",
  "FD",
  "IS",
  "LO",
  "LT",
  "OB",
  "OD",
  "OF",
  "OL",
  "OV",
  "OW",
  "PN",
  "SH",
  "SL",
  "SQ",
  "SS",
  "ST",
  "SV",
  "TM",
  "UC",
  "UI",
  "UL",
  "UN",
  "UR",
  "US",
  "UT",
  "UV",
]);

/** Every valid warning code - the runtime mirror used for option validation. */
const VALID_WARNING_CODES: ReadonlySet<string> = new Set<string>(
  Object.values(DICOM_WARNING_CODES),
);

/** Recognized top-level option keys (drives the unknown-key typo guard). */
const KNOWN_OPTION_KEYS: ReadonlySet<string> = new Set([
  "name",
  "description",
  "escalate",
  "expect",
  "suppress",
  "privateTags",
  "extends",
]);

/** Canonical private-tag key shape: 4 hex (group) + `XX` placeholder + 2 hex (element byte). */
const PRIVATE_KEY_RE = /^[0-9A-F]{4}XX[0-9A-F]{2}$/;

/**
 * One vendor's private-dictionary overlay as authored: canonical
 * `"GGGGXXLL"` key → definition. Case-insensitive on input; normalized to
 * uppercase on store.
 *
 * @example
 * ```ts
 * import type { ProfilePrivateTags } from "@cosyte/dicom";
 * const csa: ProfilePrivateTags = {
 *   "0029XX10": { vr: "OB", keyword: "CSAImageHeaderInfo", name: "CSA Image Header Info" },
 * };
 * ```
 */
export type ProfilePrivateTags = Readonly<Record<string, PrivateTagDefinition>>;

/**
 * Options accepted by {@link defineDicomProfile}. Only `name` is required; every
 * other field defaults to empty. With `exactOptionalPropertyTypes`, omit an
 * unset key rather than passing `undefined`.
 *
 * @example
 * ```ts
 * import { defineDicomProfile, DICOM_WARNING_CODES } from "@cosyte/dicom";
 * const lenientCd = defineDicomProfile({
 *   name: "lenient-cd",
 *   description: "Tolerant of conformance-loose archive CDs",
 *   expect: [DICOM_WARNING_CODES.DICOM_ODD_LENGTH_VALUE_PADDED],
 * });
 * ```
 */
export interface DefineDicomProfileOptions {
  readonly name: string;
  readonly description?: string;
  /** Warning codes the profile throws as a `DicomParseError` instead of recording. */
  readonly escalate?: readonly DicomWarningCode[];
  /**
   * Warning codes the profile marks as expected. Such a warning is still recorded on
   * `ds.warnings` and passed to `onWarning`, with `expected: true` and the profile's name, so
   * a caller can filter known noise from novel deviations. A profile never removes a warning.
   */
  readonly expect?: readonly DicomWarningCode[];
  /**
   * The codes to mark as expected, under the name this option had before it stopped removing
   * warnings. It now does exactly what `expect` does, and the two lists are merged.
   *
   * @deprecated Use `expect`. Removed in the next minor release.
   */
  readonly suppress?: readonly DicomWarningCode[];
  readonly privateTags?: Readonly<Record<string, ProfilePrivateTags>>;
  readonly extends?: DicomProfile | readonly DicomProfile[];
}

/**
 * Build a frozen {@link DicomProfile} from a validated options object.
 *
 * @example
 * ```ts
 * import { defineDicomProfile, parseDicom } from "@cosyte/dicom";
 * const acme = defineDicomProfile({
 *   name: "acme",
 *   description: "ACME PACS quirks",
 *   privateTags: {
 *     "ACME_PRIV_01": {
 *       "0019XX10": { vr: "DS", keyword: "AcmeDose", name: "ACME Dose" },
 *     },
 *   },
 * });
 * const ds = parseDicom(buf, { profile: acme });
 * console.log(acme.describe?.());
 * ```
 */
export function defineDicomProfile(opts: DefineDicomProfileOptions): DicomProfile {
  validateName(opts);
  validateOptionKeys(opts);

  const parents = normalizeParents(opts.extends);

  const selfEscalations = validateCodes(opts.escalate ?? [], "escalate", opts.name);
  const selfExpectations = unionCodes(
    [validateCodes(opts.expect ?? [], "expect", opts.name)],
    validateCodes(opts.suppress ?? [], "suppress", opts.name),
  );
  const selfDictionary = buildSelfDictionary(opts.privateTags ?? {}, opts.name);

  const lineage = mergeLineage(parents, opts.name);
  const escalations = unionCodes(
    parents.map((p) => p.escalations),
    selfEscalations,
  );
  const expectations = unionCodes(
    parents.map((p) => p.expectations),
    selfExpectations,
  );
  assertNoContradiction(escalations, expectations, opts.name);
  const privateDictionary = mergeDictionaries(parents, selfDictionary);
  const description = resolveDescription(parents, opts.description);

  type Mutable<T> = { -readonly [K in keyof T]?: T[K] };
  const profile: Mutable<DicomProfile> = {
    name: opts.name,
    lineage: Object.freeze(lineage),
    escalations,
    expectations,
    suppressions: expectations,
    privateDictionary,
  };
  if (description !== undefined) profile.description = description;

  const finalised = profile as DicomProfile;
  profile.describe = (): string => describeProfile(finalised);

  return Object.freeze(profile) as DicomProfile;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateName(opts: DefineDicomProfileOptions): void {
  if (typeof opts.name !== "string" || opts.name.trim().length === 0) {
    throw new DicomProfileDefinitionError("Profile name must be a non-empty string.");
  }
}

function validateOptionKeys(opts: DefineDicomProfileOptions): void {
  for (const key of Object.keys(opts)) {
    if (!KNOWN_OPTION_KEYS.has(key)) {
      throw new DicomProfileDefinitionError(
        `Unknown defineDicomProfile option "${key}". Valid keys: ${[...KNOWN_OPTION_KEYS].join(", ")}.`,
        opts.name,
      );
    }
  }
}

function validateCodes(
  codes: readonly DicomWarningCode[],
  field: "escalate" | "expect" | "suppress",
  name: string,
): ReadonlySet<DicomWarningCode> {
  const out = new Set<DicomWarningCode>();
  for (const code of codes) {
    if (!VALID_WARNING_CODES.has(code)) {
      throw new DicomProfileDefinitionError(
        `Profile "${name}" ${field} lists unknown warning code "${String(code)}".`,
        name,
      );
    }
    out.add(code);
  }
  return out;
}

function buildSelfDictionary(
  privateTags: Readonly<Record<string, ProfilePrivateTags>>,
  name: string,
): Map<string, Map<string, PrivateTagDefinition>> {
  const out = new Map<string, Map<string, PrivateTagDefinition>>();
  for (const [creator, table] of Object.entries(privateTags)) {
    if (creator.length === 0) {
      throw new DicomProfileDefinitionError(
        `Profile "${name}" has an empty private-creator key.`,
        name,
      );
    }
    const inner = new Map<string, PrivateTagDefinition>();
    for (const [rawKey, def] of Object.entries(table)) {
      const key = rawKey.toUpperCase();
      if (!PRIVATE_KEY_RE.test(key)) {
        throw new DicomProfileDefinitionError(
          `Profile "${name}" creator "${creator}" has invalid private-tag key "${rawKey}"; expected canonical "GGGGxxEE" (e.g. "0029xx10").`,
          name,
        );
      }
      if (!VALID_VRS.has(def.vr)) {
        throw new DicomProfileDefinitionError(
          `Profile "${name}" creator "${creator}" key "${rawKey}" has invalid VR "${String(def.vr)}".`,
          name,
        );
      }
      if (typeof def.keyword !== "string" || typeof def.name !== "string") {
        throw new DicomProfileDefinitionError(
          `Profile "${name}" creator "${creator}" key "${rawKey}" must supply string "keyword" and "name".`,
          name,
        );
      }
      inner.set(key, { vr: def.vr, keyword: def.keyword, name: def.name });
    }
    out.set(creator, inner);
  }
  return out;
}

function assertNoContradiction(
  escalations: ReadonlySet<DicomWarningCode>,
  expectations: ReadonlySet<DicomWarningCode>,
  name: string,
): void {
  for (const code of escalations) {
    if (expectations.has(code)) {
      throw new DicomProfileDefinitionError(
        `Profile "${name}" both escalates and expects "${code}"; a warning code can be one or the other, not both.`,
        name,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

function normalizeParents(ext: DefineDicomProfileOptions["extends"]): readonly DicomProfile[] {
  if (ext === undefined) return [];
  return isProfileArray(ext) ? ext : [ext];
}

/** Narrow `extends` to its array form (`Array.isArray` cannot refine `readonly` arrays). */
function isProfileArray(
  ext: DicomProfile | readonly DicomProfile[],
): ext is readonly DicomProfile[] {
  return Array.isArray(ext);
}

function mergeLineage(parents: readonly DicomProfile[], name: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parents) {
    for (const ancestor of p.lineage) {
      if (!seen.has(ancestor)) {
        seen.add(ancestor);
        out.push(ancestor);
      }
    }
  }
  if (!seen.has(name)) out.push(name);
  return out;
}

function unionCodes(
  parentSets: readonly ReadonlySet<DicomWarningCode>[],
  self: ReadonlySet<DicomWarningCode>,
): ReadonlySet<DicomWarningCode> {
  const out = new Set<DicomWarningCode>();
  for (const set of parentSets) for (const c of set) out.add(c);
  for (const c of self) out.add(c);
  return Object.freeze(out);
}

function mergeDictionaries(
  parents: readonly DicomProfile[],
  self: Map<string, Map<string, PrivateTagDefinition>>,
): ReadonlyMap<string, ReadonlyMap<string, PrivateTagDefinition>> {
  const merged = new Map<string, Map<string, PrivateTagDefinition>>();
  const layer = (src: ReadonlyMap<string, ReadonlyMap<string, PrivateTagDefinition>>): void => {
    for (const [creator, table] of src) {
      let inner = merged.get(creator);
      if (inner === undefined) {
        inner = new Map<string, PrivateTagDefinition>();
        merged.set(creator, inner);
      }
      for (const [key, def] of table) inner.set(key, def);
    }
  };
  for (const p of parents) layer(p.privateDictionary);
  layer(self);
  for (const inner of merged.values()) Object.freeze(inner);
  return Object.freeze(merged);
}

function resolveDescription(
  parents: readonly DicomProfile[],
  own: string | undefined,
): string | undefined {
  if (own !== undefined) return own;
  for (const p of parents) if (p.description !== undefined) return p.description;
  return undefined;
}

// ---------------------------------------------------------------------------
// describe()
// ---------------------------------------------------------------------------

function describeProfile(profile: DicomProfile): string {
  let creatorCount = 0;
  let entryCount = 0;
  for (const table of profile.privateDictionary.values()) {
    creatorCount++;
    entryCount += table.size;
  }
  const parts = [
    `profile "${profile.name}"`,
    `lineage [${profile.lineage.join(" → ")}]`,
    `escalations ${String(profile.escalations.size)}`,
    `expected ${String(profile.expectations.size)}`,
    `private ${String(entryCount)} tag(s) across ${String(creatorCount)} creator(s)`,
  ];
  return parts.join("; ");
}
