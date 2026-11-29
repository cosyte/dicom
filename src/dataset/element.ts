/**
 * The structural `Element` - leaf wrapper over an on-wire DICOM
 * Data Element.
 *
 * `rawBytes` is a `Buffer.subarray()` view over the source buffer by default
 * (zero-copy), pinning the source ArrayBuffer until every Element is GC'd.
 * The `parseDicom` `{ copyValues: true }` option flips production to
 * `Buffer.from(slice)` so the source can be released; every producer in the
 * parser honors it.
 *
 * @module
 */

import { Buffer } from "node:buffer";

import { bufferOf } from "./bytes.js";

import { type Tag, type VR } from "../dictionary/types.js";
import { type Item } from "./item.js";
import { freezeTree } from "./freeze.js";
import { decodeElementValue } from "./vr/decode.js";
import { type DicomValue } from "./vr/types.js";

/**
 * Initializer shape accepted by the `Element` constructor.
 *
 * `privateCreator` is omitted (not `undefined`) for standard tags;
 * present only when the parser resolved a `(gggg,EEFF)` private element
 * to its registered Private Creator string.
 *
 * @internal
 */
export interface ElementInit {
  readonly tag: Tag;
  readonly vr: VR;
  readonly vm: number;
  readonly length: number;
  readonly rawBytes: Uint8Array;
  readonly byteOffset: number;
  readonly privateCreator?: string;
  /**
   * Hint set by the parser when an `Element` was promoted from
   * `VR=UN` with undefined length to `VR=SQ` via the CP-246 fallback.
   * The lazy value decoder reads this to choose the inner SQ decoder
   * (Implicit VR LE) on first access. Never set on standard SQ elements.
   *
   * @internal
   */
  readonly cp246Promoted?: boolean;
  /**
   * Byte order of the value bytes, set by the parser per transfer syntax
   * (`true` for Implicit/Explicit VR LE + Deflated; `false` for Explicit VR
   * BE). The numeric decoders read this - signedness comes from the VR,
   * endianness from here.
   */
  readonly littleEndian: boolean;
  /**
   * The dataset's resolved `(0008,0005)` Specific Character Set terms in
   * effect for this element (parent dataset's, or the item's own override).
   * Omitted when the Default Repertoire (ISO_IR 6) applies. The
   * charset-dependent text decoders (`LO SH UC LT ST UT PN`) read this.
   */
  readonly specificCharacterSet?: readonly string[];
  /**
   * For `SQ` elements: the parsed sequence items, threaded on by the parser
   * so `Element.value` can expose them without re-parsing. Omitted for
   * non-SQ elements.
   */
  readonly items?: readonly Item[];
}

/**
 * Hands the parser and the value decoders a way into an Element's private value
 * range, set once by the class's static block. Not exported from the package.
 */
let setRange: (el: Element, source: Buffer, start: number, end: number) => void;
let markRead: (el: Element) => void;
let isRead: (el: Element) => boolean;
let rangeSource: (el: Element) => Buffer;
let rangeStart: (el: Element) => number;
let rangeEnd: (el: Element) => number;

/**
 * One DICOM Data Element as parsed.
 *
 * Structural surface: `tag`, `vr`, `vm`, `length`, `rawBytes`,
 * `byteOffset`, `privateCreator`. On top of it sits a lazy, memoized
 * `.value` getter backed by the VR-aware decoders under `src/dataset/vr/`.
 *
 * `rawBytes` retention behavior: zero-copy `Buffer.subarray` view by
 * default (pins source ArrayBuffer); pass `{ copyValues: true }` to
 * `parseDicom` for `Buffer.from(slice)` per element when the source
 * needs to be released.
 *
 * @example
 * ```ts
 * import { Buffer } from "node:buffer";
 * import { Element } from "@cosyte/dicom";
 * const el = new Element({
 *   tag: "00100010",
 *   vr: "PN",
 *   vm: 1,
 *   length: 8,
 *   rawBytes: Buffer.from("DOE^JANE"),
 *   byteOffset: 200,
 *   littleEndian: true,
 * });
 * // el.tag === "00100010"; el.rawBytes is a Uint8Array of 8 bytes.
 * // el.value.kind === "personName".
 * ```
 */
export class Element {
  public readonly tag: Tag;
  public readonly vr: VR;
  public readonly vm: number;
  public readonly length: number;
  public readonly byteOffset: number;
  public readonly privateCreator: string | undefined;
  /**
   * Hint for the lazy SQ decoder. `true` when this Element was promoted
   * from `VR=UN` with undefined length to `VR=SQ` via the CP-246 fallback,
   * which is what selects the Implicit VR LE inner decoder. Always
   * `undefined` on standard SQ elements.
   *
   * @internal
   */
  public readonly cp246Promoted: boolean | undefined;
  /** Value byte order (per transfer syntax). See {@link ElementInit.littleEndian}. */
  public readonly littleEndian: boolean;
  /** In-effect `(0008,0005)` terms, or `undefined` for the Default Repertoire. */
  public readonly specificCharacterSet: readonly string[] | undefined;
  /** Parsed items for an `SQ` element; `undefined` otherwise. */
  public readonly items: readonly Item[] | undefined;

  /** Lazily-decoded, memoized {@link DicomValue}. */
  /** The decoded value, once read. A private field, so the frozen instance can still memoize. */
  #valueCache: DicomValue | undefined;

  /**
   * The value's bytes once made: given at construction, or the view of
   * `#source` made the first time `rawBytes` is read. ECMAScript private, so
   * the source buffer never shows in `Object.keys`, a spread or a JSON dump.
   */
  #rawBytes: Buffer | undefined;
  /** The buffer the value is a range of, until `rawBytes` makes its view. */
  #source: Buffer | undefined;
  #start = 0;
  #end = 0;
  /** `true` for an Element the parser read off the wire, rather than one built in code. */
  #read = false;

  static {
    markRead = (el): void => {
      el.#read = true;
    };
    isRead = (el) => el.#read;
    setRange = (el, source, start, end): void => {
      el.#rawBytes = undefined;
      el.#source = source;
      el.#start = start;
      el.#end = end;
    };
    rangeSource = (el) => el.#rawBytes ?? (el.#source as Buffer);
    rangeStart = (el) => (el.#rawBytes === undefined ? el.#start : 0);
    rangeEnd = (el) => (el.#rawBytes === undefined ? el.#end : el.#rawBytes.length);
  }

  /**
   * Construct a new structural `Element`. The parser builds these directly
   * from on-wire bytes; consumers receive them via `Dataset` after
   * `parseDicom`.
   *
   * @internal
   */
  public constructor(init: ElementInit) {
    this.tag = init.tag;
    this.vr = init.vr;
    this.vm = init.vm;
    this.length = init.length;
    this.#rawBytes = bufferOf(init.rawBytes);
    this.byteOffset = init.byteOffset;
    this.privateCreator = init.privateCreator;
    this.cp246Promoted = init.cp246Promoted;
    this.littleEndian = init.littleEndian;
    this.specificCharacterSet =
      init.specificCharacterSet === undefined
        ? undefined
        : Object.freeze(init.specificCharacterSet);
    this.items = init.items === undefined ? undefined : Object.freeze(init.items);
    Object.freeze(this);
  }

  /**
   * The element's bytes, as the parser read them: a zero-copy `Uint8Array`
   * view of the source buffer by default, made the first time it is read and
   * the same view every time after; a standalone copy under
   * `{ copyValues: true }`. See the class doc. At run time under Node it is a
   * `Buffer`, but the type is `Uint8Array`: wrap it with
   * `Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)` for
   * `Buffer` methods.
   */
  public get rawBytes(): Uint8Array {
    return this.#bytes();
  }

  /** `rawBytes`, as the `Buffer` it is at run time. */
  #bytes(): Buffer {
    let bytes = this.#rawBytes;
    if (bytes === undefined) {
      bytes = (this.#source as Buffer).subarray(this.#start, this.#end);
      this.#rawBytes = bytes;
      this.#source = undefined;
    }
    return bytes;
  }

  /**
   * The decoded value of this element, by VR. Decode is lazy (the structural
   * parse stays eager; field decode runs on first access) and memoized - the
   * documented ~30× win on large studies where most fields are never read.
   * Fail-safe: never throws; a malformed value surfaces as typed-absent with
   * the deviation on the returned value's `warnings`.
   *
   * @example
   * ```ts
   * import { parseDicom } from "@cosyte/dicom";
   * const ds = parseDicom(buf);
   * const v = ds.get("00100010")?.value; // Patient's Name (PN)
   * if (v?.kind === "personName") console.log(v.values[0]?.alphabetic.familyName);
   * ```
   */
  public get value(): DicomValue {
    return (this.#valueCache ??= freezeTree(decodeElementValue(this)));
  }
}

/**
 * Build an Element whose `rawBytes` is the range `start` to `end` of `source`,
 * made into a view only when it is first read. `init.rawBytes` is ignored, and
 * may be absent.
 * What a caller reads is exactly what an Element built with
 * `rawBytes: source.subarray(start, end)` gives.
 *
 * @internal
 */
export function elementOverRange(
  init: ElementInit,
  source: Buffer,
  start: number,
  end: number,
): Element {
  const el = new Element(init);
  setRange(el, source, start, end);
  return el;
}

/**
 * Record that the parser read `el` off the wire, so the writer may write its value exactly as it
 * was read (an odd length included) rather than as a value built in code.
 *
 * @internal
 */
export function markElementRead(el: Element): Element {
  markRead(el);
  return el;
}

/**
 * `true` for an Element the parser read off the wire; `false` for one built in code, such as a
 * value `deidentify` replaced.
 *
 * @internal
 */
export function elementWasRead(el: Element): boolean {
  return isRead(el);
}

/**
 * The buffer an Element's value bytes sit in: the source until `rawBytes` is
 * read, then `rawBytes` itself. Read the value from
 * {@link elementValueStart} to {@link elementValueEnd} of it.
 *
 * @internal
 */
export function elementValueSource(el: Element): Buffer {
  return rangeSource(el);
}

/** @internal */
export function elementValueStart(el: Element): number {
  return rangeStart(el);
}

/** @internal */
export function elementValueEnd(el: Element): number {
  return rangeEnd(el);
}

/**
 * Instances kept for the life of the process so V8 keeps this class's hidden classes.
 *
 * A hidden class past an object's first field is reachable only from the objects that use it, so
 * once a collection finds no live instance it drops the chain, and the next instance built pays to
 * make every one of them again: 1 to 2 KiB a field, measured, which after a collection
 * outweighs the parse of a small file. These instances hold the chain. They are built with the
 * field kinds a parse stores (a number or nothing, a string or nothing, an object or nothing), so
 * later instances share their hidden classes rather than branching from them.
 *
 * @internal
 */
export const ELEMENT_SHAPES: readonly Element[] = (() => {
  const empty = Buffer.alloc(0);
  const blank = {
    tag: "",
    vr: "UN",
    vm: undefined,
    length: undefined,
    rawBytes: undefined,
    byteOffset: undefined,
    privateCreator: undefined,
    cp246Promoted: undefined,
    littleEndian: true,
    specificCharacterSet: undefined,
    items: undefined,
  } as unknown as ElementInit;
  const set = { ...blank, vm: 0, length: 0, byteOffset: 0, privateCreator: "", items: [] };
  const a = elementOverRange(blank, empty, 0, 0);
  const b = elementOverRange(set, empty, 0, 0);
  const c = new Element({ ...set, rawBytes: empty, cp246Promoted: true, specificCharacterSet: [] });
  void a.rawBytes;
  return [a, b, c];
})();
