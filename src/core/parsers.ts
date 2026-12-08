import type { Definition, ReasonResult } from './types.js'
import { parseJSONAs } from '@orkestrel/contract'
import { isDefinition, isReasonResult } from './validators.js'

// Coercers for the definition and result families — the JSON boundary of the
// store-ability surface. Every parser here returns `T | undefined` and never throws.

/**
 * Parses a JSON string into a {@link Definition}, failing safe to `undefined`.
 *
 * @remarks
 * The safe inverse of the builders: `parseJSONAs` composed with the data guard
 * {@link isDefinition}. A built definition body is the durable JSON payload —
 * `JSON.stringify(definition)` round-trips through `parseDefinition`. The
 * authoring hazards: a required `Check.value: undefined` drops its key on
 * `JSON.stringify` (author `null` instead), and a `Fact.terms` element of
 * `undefined` serializes to `null` (terms must be JSON-safe scalars/strings).
 *
 * @param json - The JSON text to parse
 * @returns A {@link Definition} of any reasoning, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createLogicalDefinition, parseDefinition } from '@src/core'
 *
 * const text = JSON.stringify(createLogicalDefinition('e', 'E', []))
 * parseDefinition(text) // the definition, restored
 * parseDefinition('{}') // undefined — fails safe
 * ```
 */
export function parseDefinition(json: string): Definition | undefined {
	return parseJSONAs(json, isDefinition)
}

/**
 * Parses a JSON string into a {@link ReasonResult}, failing safe to `undefined`.
 *
 * @remarks
 * Composes `parseJSONAs` with {@link isReasonResult} across quantitative,
 * logical, symbolic, and deductive outcomes without throwing on malformed JSON
 * or off-contract payloads.
 *
 * @param json - The JSON text to parse
 * @returns A {@link ReasonResult} of any reasoning, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createAtom, createLogicalDefinition, createLogicalReasoner, createReason, createRule, parseReasonResult } from '@src/core'
 *
 * const engine = createReason({ reasoners: [createLogicalReasoner()] })
 * const def = createLogicalDefinition('e', 'E', [createRule('r', [createAtom('a', 'from', 1)], createAtom('b', 'equals', true))])
 * const text = JSON.stringify(engine.reason({ a: 2 }, def))
 * parseReasonResult(text) // the result, restored
 * parseReasonResult('{}') // undefined — fails safe
 * ```
 */
export function parseReasonResult(json: string): ReasonResult | undefined {
	return parseJSONAs(json, isReasonResult)
}
