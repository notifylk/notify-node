// Internal type helpers, shared by the resource types and the webhook event types. Not
// exported from the package.

/** Any other string. Keeps editor autocomplete for the known values of a widened enum. */
export type OtherString = string & Record<never, never>;

/**
 * The spec type with every string enum widened to accept other strings: the API may add
 * enum values within v2 (see the spec's "Compatibility" section), and an unknown value must
 * not break a build or a `switch`.
 */
export type Open<T> = T extends string
  ? string extends T
    ? T
    : T | OtherString
  : T extends readonly (infer Item)[]
    ? Open<Item>[]
    : T extends object
      ? { [K in keyof T]: Open<T[K]> }
      : T;
