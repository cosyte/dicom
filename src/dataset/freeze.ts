/**
 * Deep freezing for the returned model.
 *
 * A returned model is frozen so it can cross a pipeline without a copy and
 * nothing downstream can change it. `Dataset`, `Item`, `Element` and `Sequence`
 * freeze themselves in their constructors; this helper freezes the plain data
 * they hand out (decoded values, domain views, File Meta, warnings).
 *
 * Two kinds of object are left as they are. A typed array (`Uint8Array`,
 * `Buffer`) cannot be frozen in JavaScript while it holds bytes:
 * `Object.freeze` throws on one. And an instance of a class is not walked: the
 * model classes freeze themselves, and a `Map` or `Set` cannot be frozen
 * through `Object.freeze` at all.
 *
 * @module
 */

/**
 * Freeze `value` and every plain object and array reachable from it, and
 * return it. Typed arrays, `ArrayBuffer`s and class instances are left as they
 * are (see the module note). A cycle is walked once.
 *
 * @example
 * ```ts
 * const view = deepFreeze({ name: { familyName: "DOE" }, ids: ["A1"] });
 * Object.isFrozen(view.name); // => true
 * ```
 *
 * @internal
 */
export function deepFreeze<T>(value: T): T {
  freezeInto(value, new Set<object>());
  return value;
}

/**
 * {@link deepFreeze} for data that holds no cycle, such as a decoded value, without the set that
 * guards a cycle: a value is read once per element, so the walk is kept to the freezing itself.
 *
 * @example
 * ```ts
 * const value = freezeTree({ kind: "strings", values: ["CT"] });
 * Object.isFrozen(value.values); // => true
 * ```
 *
 * @internal
 */
export function freezeTree<T>(value: T): T {
  freezeAcyclic(value);
  return value;
}

function freezeAcyclic(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto === Array.prototype) {
    Object.freeze(value);
    const list = value as readonly unknown[];
    for (let i = 0; i < list.length; i++) freezeAcyclic(list[i]);
    return;
  }
  if (proto !== Object.prototype && proto !== null) return;
  Object.freeze(value);
  const record = value as Record<string, unknown>;
  for (const key in record) freezeAcyclic(record[key]);
}

function freezeInto(value: unknown, seen: Set<object>): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== Array.prototype && proto !== null) return;
  seen.add(value);
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    freezeInto((value as Record<string, unknown>)[key], seen);
  }
}
