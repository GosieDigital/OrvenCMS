/**
 * Hard limits of the content engine. They keep documents bounded (no
 * uncontrolled nesting, no unbounded arrays) so validation, storage and
 * delivery stay predictable. Changing them is a compatibility decision.
 */
export const CONTENT_LIMITS = {
  /** Maximum serialized size of an entry's data (UTF-8 bytes). */
  maxEntryBytes: 512 * 1024,
  /** Maximum nesting of groups, arrays, components and blocks inside an entry. */
  maxDepth: 6,
  /** Maximum nesting of components inside components at definition time. */
  maxComponentDepth: 4,
  /** Default and absolute maximum number of blocks in one dynamic zone. */
  defaultMaxBlocks: 50,
  maxBlocks: 200,
  /** Maximum items in any array or repeatable component. */
  maxArrayItems: 200,
  /** Maximum fields per content type, component or block. */
  maxFields: 100,
  /** Maximum size of a JSON field value (UTF-8 bytes) and its nesting depth. */
  maxJsonFieldBytes: 32 * 1024,
  maxJsonFieldDepth: 10,
} as const;
