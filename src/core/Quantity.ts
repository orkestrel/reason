import type { DimensionVector, QuantityInterface } from './types.js'
import { DIMENSIONLESS_VECTOR } from './constants.js'
import { buildQuantityValue, resolveExactInteger } from './helpers.js'

/**
 * Represents an exact canonical `bigint` rational scalar paired with a 7-exponent SI dimension
 * vector and optional opaque domain tag.
 *
 * @example
 * ```ts
 * import { addQuantities, createQuantity } from '@orkestrel/reason'
 *
 * const total = addQuantities(createQuantity(1, 3), createQuantity(1, 6))
 * total.numerator // 1n
 * total.denominator // 2n
 * ```
 */
export class Quantity implements QuantityInterface {
	readonly numerator: bigint
	readonly denominator: bigint
	readonly dimensions: DimensionVector
	readonly tag?: string
	readonly value: number

	constructor(
		numerator: bigint | number,
		denominator: bigint | number = 1n,
		dimensions: DimensionVector = DIMENSIONLESS_VECTOR,
		tag?: string,
	) {
		const rawNum = resolveExactInteger(numerator, 'numerator')
		const rawDen = resolveExactInteger(denominator, 'denominator')
		const normalized = buildQuantityValue(rawNum, rawDen, dimensions, tag)
		this.numerator = normalized.numerator
		this.denominator = normalized.denominator
		this.dimensions = normalized.dimensions
		if (normalized.tag !== undefined) this.tag = normalized.tag
		this.value = normalized.value
		Object.freeze(this)
	}
}
