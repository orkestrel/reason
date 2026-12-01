import { createCalculator, createTransform, Calculator } from '@src/core'
import { describe, expect, it } from 'vitest'
import { invokeUnchecked } from '@orkestrel/test'
import { EXTREME_NUMBERS, repeatValue } from '../../../setup.js'

// `Calculator` behavior — the quantitative per-factor math stage: every
// operation with its default operand (identity-preserving 1 for multiply /
// divide / power, 0 for the other binaries; the unaries ignore the operand),
// divide-by-zero → NaN (deliberately not JS's Infinity), `Math.round`'s
// half-toward-+∞ rounding, NaN / Infinity propagation, the unknown-operation
// no-op, and `chain` as a strict left fold, over the whole operation catalog.
// The constructor takes one options object.
// No mocks — the real stateless instance throughout.

const calculator = createCalculator()

describe('Calculator — identity', () => {
	it('defaults its id to "calculator"', () => {
		expect(calculator.id).toBe('calculator')
		expect(new Calculator().id).toBe('calculator')
	})

	it('takes a custom id through the options object', () => {
		expect(new Calculator({ id: 'custom' }).id).toBe('custom')
	})
})

describe('Calculator — apply (binary operations)', () => {
	it('adds values with default operand 0 as identity', () => {
		expect(calculator.apply(10, createTransform('add', 5))).toBe(15)
		expect(calculator.apply(10, createTransform('add'))).toBe(10)
	})

	it('subtracts values into negatives with default operand 0 as identity', () => {
		expect(calculator.apply(10, createTransform('subtract', 3))).toBe(7)
		expect(calculator.apply(3, createTransform('subtract', 10))).toBe(-7)
		expect(calculator.apply(10, createTransform('subtract'))).toBe(10)
	})

	it('multiplies values with default operand 1 as identity', () => {
		expect(calculator.apply(10, createTransform('multiply', 3))).toBe(30)
		expect(calculator.apply(10, createTransform('multiply'))).toBe(10)
		expect(calculator.apply(10, createTransform('multiply', 0))).toBe(0)
		expect(calculator.apply(10, createTransform('multiply', -3))).toBe(-30)
		expect(calculator.apply(10, createTransform('multiply', Number.POSITIVE_INFINITY))).toBe(
			Number.POSITIVE_INFINITY,
		)
	})

	it('divides values with default operand 1 as identity', () => {
		expect(calculator.apply(10, createTransform('divide', 4))).toBe(2.5)
		expect(calculator.apply(10, createTransform('divide'))).toBe(10)
		expect(calculator.apply(10, createTransform('divide', -2))).toBe(-5)
		expect(calculator.apply(10, createTransform('divide', Number.POSITIVE_INFINITY))).toBe(0)
	})

	it('returns NaN on divide by zero including 0 / 0 rather than Infinity', () => {
		expect(calculator.apply(10, createTransform('divide', 0))).toBeNaN()
		expect(calculator.apply(0, createTransform('divide', 0))).toBeNaN()
	})

	it('propagates NaN on power with a negative base and fractional exponent', () => {
		expect(calculator.apply(-8, createTransform('power', 0.5))).toBeNaN()
	})

	it('computes percentage of operand with default operand 0 zeroing', () => {
		expect(calculator.apply(200, createTransform('percentage', 15))).toBe(30)
		expect(calculator.apply(200, createTransform('percentage', 0))).toBe(0)
		expect(calculator.apply(200, createTransform('percentage'))).toBe(0)
		expect(calculator.apply(200, createTransform('percentage', 100))).toBe(200)
		expect(calculator.apply(200, createTransform('percentage', -50))).toBe(-100)
	})

	it('clamps minimum to the smaller of value and operand with default 0', () => {
		expect(calculator.apply(10, createTransform('minimum', 5))).toBe(5)
		expect(calculator.apply(3, createTransform('minimum', 5))).toBe(3)
		expect(calculator.apply(10, createTransform('minimum'))).toBe(0)
		expect(calculator.apply(-5, createTransform('minimum'))).toBe(-5)
		expect(calculator.apply(10, createTransform('minimum', Number.NaN))).toBeNaN()
		expect(calculator.apply(10, createTransform('minimum', Number.POSITIVE_INFINITY))).toBe(10)
	})

	it('clamps maximum to the larger of value and operand with default 0', () => {
		expect(calculator.apply(10, createTransform('maximum', 5))).toBe(10)
		expect(calculator.apply(3, createTransform('maximum', 5))).toBe(5)
		expect(calculator.apply(-5, createTransform('maximum'))).toBe(0)
		expect(calculator.apply(10, createTransform('maximum', Number.NEGATIVE_INFINITY))).toBe(10)
	})

	it('averages value with operand and halves on default operand 0', () => {
		expect(calculator.apply(10, createTransform('average', 20))).toBe(15)
		expect(calculator.apply(10, createTransform('average'))).toBe(5)
		expect(calculator.apply(10, createTransform('average', 10))).toBe(10)
	})

	it('raises to the operand with default 1 as identity', () => {
		expect(calculator.apply(2, createTransform('power', 3))).toBe(8)
		expect(calculator.apply(2, createTransform('power'))).toBe(2)
		expect(calculator.apply(2, createTransform('power', 0))).toBe(1)
		expect(calculator.apply(2, createTransform('power', -1))).toBe(0.5)
		expect(calculator.apply(9, createTransform('power', 0.5))).toBe(3)
		expect(calculator.apply(2, createTransform('power', Number.NaN))).toBeNaN()
	})
})

describe('Calculator — apply (unary operations)', () => {
	it('rounds halves toward +Infinity using Math.round semantics', () => {
		expect(calculator.apply(3.7, createTransform('round'))).toBe(4)
		expect(calculator.apply(3.2, createTransform('round'))).toBe(3)
		expect(calculator.apply(2.5, createTransform('round'))).toBe(3)
		expect(calculator.apply(-3.4, createTransform('round'))).toBe(-3)
		expect(calculator.apply(-3.6, createTransform('round'))).toBe(-4)
		expect(calculator.apply(-2.5, createTransform('round'))).toBe(-2)
		expect(calculator.apply(4, createTransform('round'))).toBe(4)
	})

	it('rounds up with ceil', () => {
		expect(calculator.apply(3.1, createTransform('ceil'))).toBe(4)
		expect(calculator.apply(-3.1, createTransform('ceil'))).toBe(-3)
		expect(calculator.apply(4, createTransform('ceil'))).toBe(4)
		expect(calculator.apply(0.0001, createTransform('ceil'))).toBe(1)
	})

	it('rounds down with floor', () => {
		expect(calculator.apply(3.9, createTransform('floor'))).toBe(3)
		expect(calculator.apply(-3.1, createTransform('floor'))).toBe(-4)
		expect(calculator.apply(4, createTransform('floor'))).toBe(4)
		expect(calculator.apply(-0.0001, createTransform('floor'))).toBe(-1)
	})

	it('abs strips the sign; abs(-0) is +0; NaN stays NaN', () => {
		expect(calculator.apply(-5, createTransform('abs'))).toBe(5)
		expect(calculator.apply(5, createTransform('abs'))).toBe(5)
		expect(calculator.apply(0, createTransform('abs'))).toBe(0)
		expect(calculator.apply(Number.NEGATIVE_INFINITY, createTransform('abs'))).toBe(
			Number.POSITIVE_INFINITY,
		)
		expect(calculator.apply(Number.NaN, createTransform('abs'))).toBeNaN()
		expect(Object.is(calculator.apply(-0, createTransform('abs')), 0)).toBe(true)
	})
})

describe('Calculator — apply (propagation & unknown operation)', () => {
	it('propagates NaN and Infinity inputs', () => {
		expect(calculator.apply(Number.NaN, createTransform('add', 5))).toBeNaN()
		expect(calculator.apply(Number.POSITIVE_INFINITY, createTransform('add', 5))).toBe(
			Number.POSITIVE_INFINITY,
		)
	})

	it('returns NaN for an unknown operation without throwing', () => {
		expect(
			invokeUnchecked<number>(calculator, calculator.apply, [
				42,
				{ operation: 'unknown', operand: 7 },
			]),
		).toBeNaN()
	})
})

describe('Calculator — chain', () => {
	it('folds transforms left to right', () => {
		expect(
			calculator.chain(10, [
				createTransform('multiply', 2),
				createTransform('add', 5),
				createTransform('round'),
			]),
		).toBe(25)
	})

	it('returns the value unchanged for an empty transform chain', () => {
		expect(calculator.chain(10, [])).toBe(10)
	})

	it('applies a single transform in a chain', () => {
		expect(calculator.chain(10, [createTransform('add', 1)])).toBe(11)
	})

	it('preserves raw floating-point precision (no hidden rounding)', () => {
		expect(calculator.chain(0.1, [createTransform('add', 0.2)])).toBe(0.30000000000000004)
	})

	it('clamps mid-chain', () => {
		expect(
			calculator.chain(100, [createTransform('multiply', 10), createTransform('minimum', 500)]),
		).toBe(500)
	})

	it('folds a long six-operation chain', () => {
		expect(
			calculator.chain(1, [
				createTransform('add', 9),
				createTransform('multiply', 5),
				createTransform('subtract', 10),
				createTransform('divide', 4),
				createTransform('power', 2),
				createTransform('round'),
			]),
		).toBe(100)
	})

	it('propagates NaN produced mid-chain to the end', () => {
		expect(calculator.chain(0, [createTransform('divide', 0), createTransform('add', 5)])).toBeNaN()
		// Division by zero yields NaN (not Infinity), so × 0 stays NaN too.
		expect(
			calculator.chain(10, [createTransform('divide', 0), createTransform('multiply', 0)]),
		).toBeNaN()
	})

	it('folds an all-unary chain', () => {
		expect(
			calculator.chain(-3.7, [
				createTransform('abs'),
				createTransform('ceil'),
				createTransform('floor'),
				createTransform('round'),
			]),
		).toBe(4)
	})

	it('abs of a negative intermediate', () => {
		expect(
			calculator.chain(5, [
				createTransform('add', 3),
				createTransform('subtract', 20),
				createTransform('abs'),
			]),
		).toBe(12)
	})

	it('composes percentage with round and add', () => {
		expect(
			calculator.chain(33, [createTransform('percentage', 33), createTransform('round')]),
		).toBe(11)
		expect(
			calculator.chain(100, [createTransform('percentage', 10), createTransform('add', 5)]),
		).toBe(15)
	})
})

describe('Calculator — overflow to Infinity', () => {
	it('overflows to +Infinity when repeated multiply passes Number.MAX_VALUE', () => {
		// 1e300 × 1e300 = 1e600, beyond MAX_VALUE (~1.8e308) — IEEE overflows, not throws.
		expect(
			calculator.chain(1, [createTransform('multiply', 1e300), createTransform('multiply', 1e300)]),
		).toBe(Number.POSITIVE_INFINITY)
	})

	it('overflows a near-max magnitude on a single multiply', () => {
		expect(calculator.apply(1e308, createTransform('multiply', 10))).toBe(Number.POSITIVE_INFINITY)
		expect(calculator.apply(-1e308, createTransform('multiply', 10))).toBe(Number.NEGATIVE_INFINITY)
	})

	it('overflows to +Infinity on percentage over 100% of a near-max value', () => {
		expect(calculator.apply(1e308, createTransform('percentage', 200))).toBe(
			Number.POSITIVE_INFINITY,
		)
		// Exactly 100% is the value itself — no overflow.
		expect(calculator.apply(1e308, createTransform('percentage', 100))).toBe(1e308)
	})
})

describe('Calculator — signed zero', () => {
	it('washes -0 to +0 when adding default operand +0', () => {
		// IEEE: -0 + (+0) = +0, so the default-operand add loses the negative sign.
		expect(Object.is(calculator.apply(-0, createTransform('add')), 0)).toBe(true)
		expect(Object.is(calculator.apply(-0, createTransform('add', 0)), -0)).toBe(false)
	})

	it('preserves -0 on multiply by positive and flips it on negative', () => {
		expect(Object.is(calculator.apply(-0, createTransform('multiply')), -0)).toBe(true)
		expect(Object.is(calculator.apply(-0, createTransform('multiply', 5)), -0)).toBe(true)
		expect(Object.is(calculator.apply(-0, createTransform('multiply', -1)), 0)).toBe(true)
	})

	it('keeps -0 negative when subtracting default operand +0', () => {
		// IEEE: -0 - (+0) = -0 (unlike addition).
		expect(Object.is(calculator.apply(-0, createTransform('subtract')), -0)).toBe(true)
	})

	it('preserves every extreme value and sign on multiply by default operand 1', () => {
		for (const value of EXTREME_NUMBERS) {
			expect(Object.is(calculator.apply(value, createTransform('multiply')), value)).toBe(true)
		}
	})

	it('carries -0 through a chain of identity multiplies', () => {
		expect(
			Object.is(
				calculator.chain(-0, [createTransform('multiply', 1), createTransform('multiply', 1)]),
				-0,
			),
		).toBe(true)
	})
})

describe('Calculator — power edge cases', () => {
	it('follows Math.pow limits on an infinite exponent', () => {
		expect(calculator.apply(2, createTransform('power', Number.POSITIVE_INFINITY))).toBe(
			Number.POSITIVE_INFINITY,
		)
		expect(calculator.apply(0.5, createTransform('power', Number.POSITIVE_INFINITY))).toBe(0)
		expect(calculator.apply(2, createTransform('power', Number.NEGATIVE_INFINITY))).toBe(0)
		// A base of exactly 1 with an infinite exponent is the classic NaN indeterminate.
		expect(calculator.apply(1, createTransform('power', Number.POSITIVE_INFINITY))).toBeNaN()
	})

	it('evaluates 0 to the 0 power as 1', () => {
		expect(calculator.apply(0, createTransform('power', 0))).toBe(1)
	})

	it('returns NaN for a negative base with a non-integer exponent', () => {
		expect(calculator.apply(-8, createTransform('power', 0.5))).toBeNaN()
		expect(calculator.apply(-2, createTransform('power', 1.5))).toBeNaN()
	})
})

describe('Calculator — NaN operands', () => {
	it('yields NaN across every binary operation with a NaN operand', () => {
		expect(calculator.apply(5, createTransform('add', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('subtract', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('multiply', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('divide', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('percentage', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('average', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('power', Number.NaN))).toBeNaN()
	})

	it('propagates NaN in minimum and maximum on a NaN operand', () => {
		expect(calculator.apply(5, createTransform('minimum', Number.NaN))).toBeNaN()
		expect(calculator.apply(5, createTransform('maximum', Number.NaN))).toBeNaN()
	})
})

describe('Calculator — precision & safe-integer crossing', () => {
	it('reaches 2^53 exactly on MAX_SAFE_INTEGER + 1 and loses precision at +2', () => {
		expect(calculator.apply(Number.MAX_SAFE_INTEGER, createTransform('add', 1))).toBe(
			9007199254740992,
		)
		// 2^53 + 1 is unrepresentable, so +2 rounds back to 2^53 — the real IEEE result.
		expect(calculator.apply(Number.MAX_SAFE_INTEGER, createTransform('add', 2))).toBe(
			9007199254740992,
		)
	})

	it('keeps subnormal add representable while subnormal multiply underflows to +0', () => {
		expect(calculator.apply(Number.MIN_VALUE, createTransform('add', Number.MIN_VALUE))).toBe(
			2 * Number.MIN_VALUE,
		)
		// Half of the smallest subnormal underflows to +0 (round-to-even), not to MIN_VALUE.
		expect(Object.is(calculator.apply(Number.MIN_VALUE, createTransform('multiply', 0.5)), 0)).toBe(
			true,
		)
	})

	it('follows IEEE semantics when averaging infinite operands', () => {
		expect(
			calculator.apply(
				Number.POSITIVE_INFINITY,
				createTransform('average', Number.POSITIVE_INFINITY),
			),
		).toBe(Number.POSITIVE_INFINITY)
		expect(
			calculator.apply(
				Number.POSITIVE_INFINITY,
				createTransform('average', Number.NEGATIVE_INFINITY),
			),
		).toBeNaN()
	})
})

describe('Calculator — long chains at scale', () => {
	it('folds 1000 add-1 transforms to an exact total', () => {
		expect(calculator.chain(0, repeatValue(1000, createTransform('add', 1)))).toBe(1000)
	})

	it('folds 1000 identity multiplies without drift', () => {
		expect(calculator.chain(7, repeatValue(1000, createTransform('multiply', 1)))).toBe(7)
	})

	it('propagates an early NaN through every subsequent chain step', () => {
		const transforms = [
			createTransform('divide', 0),
			...repeatValue(999, createTransform('add', 1)),
		]
		expect(calculator.chain(10, transforms)).toBeNaN()
	})

	it('nets a 1000-step alternating add/subtract chain to the expected value', () => {
		const transforms = repeatValue(500, [
			createTransform('add', 3),
			createTransform('subtract', 1),
		]).flat()
		// 500 × (+3 then −1) = 500 × (+2) = +1000, on top of the seed 5.
		expect(calculator.chain(5, transforms)).toBe(1005)
	})
})
