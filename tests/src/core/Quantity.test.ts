import {
	addQuantities,
	compareQuantities,
	convertQuantity,
	createQuantity,
	divideQuantities,
	multiplyQuantities,
	ReasonError,
	subtractQuantities,
	type DimensionVector,
	type RationalUnit,
} from '@src/core'
import { describe, expect, it } from 'vitest'

const LENGTH: DimensionVector = [1, 0, 0, 0, 0, 0, 0]
const TIME: DimensionVector = [0, 0, 1, 0, 0, 0, 0]
const VELOCITY: DimensionVector = [1, 0, -1, 0, 0, 0, 0]
const ZERO_DIM: DimensionVector = [0, 0, 0, 0, 0, 0, 0]

const METER: RationalUnit = { symbol: 'm', dimensions: LENGTH, numerator: 1n, denominator: 1n }
const KILOMETER: RationalUnit = {
	symbol: 'km',
	dimensions: LENGTH,
	numerator: 1000n,
	denominator: 1n,
}
const INCH: RationalUnit = {
	symbol: 'in',
	dimensions: LENGTH,
	numerator: 254n,
	denominator: 10000n,
}
const SECOND: RationalUnit = { symbol: 's', dimensions: TIME, numerator: 1n, denominator: 1n }

describe('Quantity', () => {
	it('preserves exact canonical bigint rationals, SI vectors, and unit conversions', () => {
		const sum = addQuantities(createQuantity(1, 3), createQuantity(1, 6))
		expect(sum.numerator).toBe(1n)
		expect(sum.denominator).toBe(2n)
		expect(sum.value).toBe(0.5)

		const diff = subtractQuantities(createQuantity(5, 6), createQuantity(1, 3))
		expect(diff.numerator).toBe(1n)
		expect(diff.denominator).toBe(2n)

		const distance = createQuantity(10, 1, LENGTH)
		const duration = createQuantity(2, 1, TIME)
		const speed = divideQuantities(distance, duration)
		expect(speed.numerator).toBe(5n)
		expect(speed.denominator).toBe(1n)
		expect(speed.dimensions).toEqual(VELOCITY)

		const product = multiplyQuantities(speed, duration)
		expect(product.numerator).toBe(10n)
		expect(product.denominator).toBe(1n)
		expect(product.dimensions).toEqual(LENGTH)

		const meters = convertQuantity(createQuantity(1, 1, LENGTH), KILOMETER, METER)
		expect(meters.numerator).toBe(1000n)
		expect(meters.denominator).toBe(1n)
		expect(compareQuantities(meters, createQuantity(1000, 1, LENGTH))).toBe(0)

		const inchMeters = convertQuantity(createQuantity(12, 1, LENGTH), INCH, METER)
		expect(inchMeters.numerator).toBe(381n)
		expect(inchMeters.denominator).toBe(1250n)

		const neg = createQuantity(2, -4)
		expect(neg.numerator).toBe(-1n)
		expect(neg.denominator).toBe(2n)
		const zero = createQuantity(0, -5)
		expect(zero.numerator).toBe(0n)
		expect(zero.denominator).toBe(1n)

		const usdRatio = divideQuantities(
			createQuantity(10, 1, ZERO_DIM, 'USD'),
			createQuantity(2, 1, ZERO_DIM, 'USD'),
		)
		expect(usdRatio.numerator).toBe(5n)
		expect(usdRatio.denominator).toBe(1n)
		expect(usdRatio.tag).toBeUndefined()

		const burnRate = divideQuantities(
			createQuantity(10, 1, ZERO_DIM, 'USD'),
			createQuantity(2, 1, TIME),
		)
		expect(burnRate.tag).toBe('USD')
		expect(burnRate.dimensions).toEqual([0, 0, -1, 0, 0, 0, 0])
	})

	it('refuses incompatible dimensions, conflicting opaque tags, zero denominators, and floats', () => {
		const fiveMeters = createQuantity(5, 1, LENGTH)
		const threeSeconds = createQuantity(3, 1, TIME)
		const tenUsd = createQuantity(10, 1, ZERO_DIM, 'USD')
		const fiveEur = createQuantity(5, 1, ZERO_DIM, 'EUR')

		expect(() => addQuantities(fiveMeters, threeSeconds)).toThrow(ReasonError)
		expect(() => subtractQuantities(fiveMeters, threeSeconds)).toThrow(ReasonError)
		expect(() => compareQuantities(fiveMeters, threeSeconds)).toThrow(ReasonError)
		expect(() => addQuantities(tenUsd, fiveEur)).toThrow(ReasonError)
		expect(() => subtractQuantities(tenUsd, fiveEur)).toThrow(ReasonError)
		expect(() => compareQuantities(tenUsd, fiveEur)).toThrow(ReasonError)
		expect(() => multiplyQuantities(tenUsd, fiveEur)).toThrow(ReasonError)
		expect(() => divideQuantities(tenUsd, fiveEur)).toThrow(ReasonError)
		expect(() => divideQuantities(createQuantity(1), tenUsd)).toThrow(ReasonError)
		expect(() => convertQuantity(fiveMeters, METER, SECOND)).toThrow(ReasonError)
		expect(() => createQuantity(1, 0)).toThrow(ReasonError)
		expect(() => createQuantity(1.5, 1)).toThrow(ReasonError)
		expect(() => createQuantity(1, 1, ZERO_DIM, '')).toThrow(ReasonError)
		expect(() => divideQuantities(fiveMeters, createQuantity(0, 1, TIME))).toThrow(ReasonError)
	})
})
