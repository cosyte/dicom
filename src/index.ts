/**
 * `@cosyte/dicom` - developer-focused DICOM Part 10 parser + utility library.
 *
 * The public surface, grouped by what it does:
 *  - `VERSION` - package version constant.
 *  - `Dictionary` namespace - Part 6 + UID + Annex E lookups.
 *  - the parser entry, the `Dataset` model, encapsulated Pixel Data fragments as
 *    raw bytes, and the warning / error registries.
 *  - VR value decoding, the safety-critical domain helpers, the Part 10
 *    serializer, the source/vendor profile system, and de-identification.
 */

/**
 * The version of `@cosyte/dicom`, the same as its `package.json` `version`. The `version` script
 * writes it with `cosyte-process sync-version` in the commit that bumps the package.
 *
 * @example
 * ```ts
 * import { VERSION } from "@cosyte/dicom";
 * typeof VERSION; // => "string"
 * ```
 */
export const VERSION: string = "0.1.17";

export * as Dictionary from "./dictionary/index.js";

// === Parser, dataset model, and the warning / error registries ===

export { parseDicom } from "./parser/index.js";
export {
  readDicomHeader,
  type DicomByteSource,
  type DicomFileHandle,
  type ReadDicomHeaderOptions,
} from "./parser/read-header.js";

export { Dataset } from "./dataset/dataset.js";
export { Element } from "./dataset/element.js";
export { Sequence } from "./dataset/sequence.js";
export { Item } from "./dataset/item.js";
export type { FileMeta, FileMetaRawElement } from "./dataset/file-meta.js";
// The DICOMDIR Directory Record tree, read by `Dataset.directory`.
export type { DicomDirectory, DirectoryRecord } from "./dataset/directory.js";

// Encapsulated Pixel Data as raw, undecoded bytes (PS3.5 section A.4).
export { readPixelDataFragments, type PixelDataFragments } from "./dataset/pixel-data.js";

export {
  DICOM_WARNING_CODES,
  type DicomWarningCode,
  type DicomParseWarning,
} from "./parser/warnings.js";

export {
  DICOM_FATAL_CODES,
  type DicomFatalCode,
  OFFSET_FRAMES,
  type OffsetFrame,
  DicomParseError,
} from "./parser/errors.js";

export type { DicomPosition, DicomParseOptions, OnWarningCallback } from "./parser/types.js";

// === VR value decode surface ===

export type {
  DicomValue,
  PersonName,
  PersonNameGroup,
  DicomDate,
  DicomTime,
  DicomDateTime,
} from "./dataset/vr/types.js";
export { decodeElementValue } from "./dataset/vr/decode.js";
export {
  parseSpecificCharacterSet,
  isKnownCharsetTerm,
  resolveDecoderLabel,
  decodeText,
  FALLBACK_CHARACTER_SETS,
  type FallbackCharacterSet,
} from "./dataset/vr/charset.js";
export { parsePersonName } from "./dataset/vr/person-name.js";
export { parseDate, parseTime, parseDateTime } from "./dataset/vr/datetime.js";
export { toObject, toISO, toDate } from "./dataset/vr/date-conversion.js";
export type { DateParts, ToDateOptions } from "./dataset/vr/date-conversion.js";

// === Safety-critical domain helper surface ===

export type {
  PatientView,
  OtherPatientId,
  ResponsiblePerson,
  PatientIssue,
  StudyView,
  SeriesView,
  ImageView,
  CodedConcept,
  RealWorldValueMap,
  FrameFunctionalGroups,
} from "./dataset/helpers/types.js";
export { readCode, codingSchemeOid, CODING_SCHEME_OIDS } from "./dataset/helpers/coded.js";
export { PATIENT_ISSUE_CODES, type PatientIssueCode } from "./dataset/helpers/patient-issues.js";
export {
  VALUE_ERROR_CODES,
  type ValueErrorCode,
  DicomValueError,
} from "./dataset/helpers/errors.js";

// === Serializer surface ===

export { serializeDicom, type SerializeDicomOptions } from "./serialize/serialize.js";
export {
  SERIALIZE_ERROR_CODES,
  type SerializeErrorCode,
  DicomSerializeError,
} from "./serialize/errors.js";

// === DICOM JSON Model surface (PS3.18 Annex F) ===

export { toDicomJson } from "./json/to-json.js";
export { fromDicomJson } from "./json/from-json.js";
export { stringifyDicomJson } from "./json/stringify.js";
export { DICOM_JSON_ERROR_CODES, type DicomJsonErrorCode, DicomJsonError } from "./json/errors.js";
export type {
  DicomJsonAttribute,
  DicomJsonDataset,
  DicomJsonPersonName,
  DicomJsonValue,
  FromDicomJsonOptions,
  ToDicomJsonOptions,
} from "./json/types.js";

// === Source/vendor profile surface ===

export {
  defineDicomProfile,
  profiles,
  DicomProfileDefinitionError,
  DICOM_PROFILE_ERROR_CODES,
  type DicomProfileErrorCode,
} from "./profiles/index.js";
export type {
  DicomProfile,
  PrivateTagDefinition,
  DefineDicomProfileOptions,
  ProfilePrivateTags,
} from "./profiles/index.js";

// === Metadata de-identification surface (PS3.15 Annex E) ===

export { deidentify, makeUidRemapper, DEFAULT_UID_ROOT } from "./deident/index.js";
export {
  DEIDENTIFY_OPTIONS,
  DEIDENTIFY_ERROR_CODES,
  DicomDeidentifyError,
} from "./deident/index.js";
export { DEIDENTIFICATION_METHOD_CODES } from "./deident/index.js";
export type {
  UidRemapper,
  AppliedAction,
  DeidentificationMethodCode,
  DeidentifiedAttribute,
  DeidentifyErrorCode,
  DeidentifyOption,
  DeidentifyOptions,
  DeidentifyReport,
  DeidentifyResult,
  EmbeddedAttributeFinding,
  FileMetaDroppedElement,
  Group0004Removal,
  UnauditableSequenceFinding,
  UndefinedVrFinding,
  UnenumerablePrivateRemoval,
  UnregisteredElementRemoval,
} from "./deident/index.js";

// === Names renamed in this release, kept for one minor release ===

export {
  defineProfile,
  type DefineProfileOptions,
  type Profile,
  ProfileDefinitionError,
  DeidentifyError,
  FATAL_CODES,
  type FatalCode,
  WARNING_CODES,
  type WarningCode,
  type ParseOptions,
} from "./deprecated.js";
