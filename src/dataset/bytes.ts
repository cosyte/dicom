/**
 * The one bridge between the public byte type and the reader's own.
 *
 * Every public signature takes and returns `Uint8Array`, so no Node-only type is
 * in the API. Inside, the reader works on Node's `Buffer` (a `Uint8Array`
 * subclass) for its integer reads and its encodings, and every `Uint8Array` the
 * package returns is one at run time. This turns either into a `Buffer` view
 * over the same bytes, without a copy.
 *
 * @module
 */

import { Buffer } from "node:buffer";

/**
 * A `Buffer` over the same bytes as `bytes`: `bytes` itself when it is one,
 * otherwise a view of its memory. Nothing is copied.
 *
 * @example
 * ```ts
 * const view = bufferOf(new Uint8Array([0x44, 0x49, 0x43, 0x4d]));
 * view.toString("latin1"); // => "DICM"
 * ```
 *
 * @internal
 */
export function bufferOf(bytes: Uint8Array): Buffer;
/** @internal */
export function bufferOf(bytes: Uint8Array | undefined): Buffer | undefined;
/** @internal Implementation signature. */
export function bufferOf(bytes: Uint8Array | undefined): Buffer | undefined {
  if (bytes === undefined || Buffer.isBuffer(bytes)) return bytes;
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
