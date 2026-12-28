import {
	compareTemporalIntervals,
	createAtom,
	createConstant,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createEquation,
	createFactorGroup,
	createFact,
	createLogicalDefinition,
	createLogicalReasoner,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createRule,
	createStaticFactor,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createVariable,
	parseDefinition,
	parseEquation,
	parseFormula,
	parseReasonResult,
	parseTemporalInterval,
} from '@src/core'
import { requireValue } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { formatSymbolicFormula } from '../../setup.js'

// `parseDefinition` — the JSON boundary of the definition family. It is
// `parseJSONAs` composed with the exact-record `isDefinition` guard, so it must
// restore what `JSON.stringify` wrote for every reasoning, and fail SAFE to
// `undefined` on malformed text, on a well-formed object that is not a
// definition, and on a definition carrying an extra key the exact records
// refuse. It never throws.

describe('parseDefinition — the definition JSON round trip', () => {
	it('restores a stringified definition of each reasoning, byte-for-byte equal', () => {
		const definitions = [
			createQuantitativeDefinition('risk', 'Risk', [
				createFactorGroup('drivers', 'sum', [createStaticFactor('floor', 10)]),
			]),
			createLogicalDefinition('elig', 'Eligibility', [
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			]),
			createDeductiveDefinition(
				'mortality',
				'Mortality',
				[createFact('f1', 'human', ['socrates'])],
				[
					createDeduction(
						'mortal',
						[createFact('p1', 'human', ['?x'])],
						createFact('c1', 'mortal', ['?x']),
					),
				],
			),
		]

		for (const definition of definitions) {
			expect(parseDefinition(JSON.stringify(definition))).toEqual(definition)
		}
	})

	it('is deterministic — the same text parses to the same value twice', () => {
		const text = JSON.stringify(createLogicalDefinition('e', 'E', []))
		expect(parseDefinition(text)).toEqual(parseDefinition(text))
	})

	it('fails safe on an empty object, which is well-formed JSON but no definition', () => {
		expect(parseDefinition('{}')).toBeUndefined()
	})

	it('fails safe on malformed JSON text rather than throwing', () => {
		for (const text of ['', '{', 'not json', '[1,', '{"reasoning":', 'undefined']) {
			expect(parseDefinition(text)).toBeUndefined()
		}
	})

	it('fails safe on well-formed JSON of the wrong shape', () => {
		for (const text of ['null', '42', '"a string"', 'true', '[]', '[{"reasoning":"logical"}]']) {
			expect(parseDefinition(text)).toBeUndefined()
		}
	})

	it('refuses a definition carrying an extra key — the records are EXACT', () => {
		const definition = createLogicalDefinition('e', 'E', [])
		const extended = { ...definition, note: 'not part of the contract' }
		expect(parseDefinition(JSON.stringify(definition))).toEqual(definition)
		expect(parseDefinition(JSON.stringify(extended))).toBeUndefined()
	})

	it('refuses an extra key nested inside a collection element', () => {
		const definition = createLogicalDefinition('e', 'E', [
			createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
		])
		const poisoned = {
			...definition,
			rules: definition.rules.map((rule) => ({ ...rule, note: 'extra' })),
		}
		expect(parseDefinition(JSON.stringify(poisoned))).toBeUndefined()
	})

	it('refuses a definition whose reasoning names no known strategy', () => {
		const definition = createLogicalDefinition('e', 'E', [])
		const renamed = { ...definition, reasoning: 'telepathic' }
		expect(parseDefinition(JSON.stringify(renamed))).toBeUndefined()
	})

	it('refuses a prototype-poisoning payload without throwing', () => {
		expect(parseDefinition('{"__proto__": {"polluted": true}}')).toBeUndefined()
		expect(Reflect.get(Object.prototype, 'polluted')).toBeUndefined()
	})
})

describe('parseReasonResult — the result JSON round trip', () => {
	it('restores stringified results for all four reasoning strategies', () => {
		const engine = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
		})
		const results = [
			engine.reason(
				{ floor: 10 },
				createQuantitativeDefinition('risk', 'Risk', [
					createFactorGroup('drivers', 'sum', [createStaticFactor('floor', 10)]),
				]),
			),
			engine.reason(
				{ age: 21 },
				createLogicalDefinition('elig', 'Eligibility', [
					createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
				]),
			),
			engine.reason(
				{},
				createSymbolicDefinition('calc', 'Calc', [
					createEquation('eq', createVariable('y'), createConstant(1), 'y'),
				]),
			),
			engine.reason(
				{},
				createDeductiveDefinition(
					'mortality',
					'Mortality',
					[createFact('f1', 'human', ['socrates'])],
					[
						createDeduction(
							'mortal',
							[createFact('p1', 'human', ['?x'])],
							createFact('c1', 'mortal', ['?x']),
						),
					],
				),
			),
		]

		for (const result of results) {
			expect(parseReasonResult(JSON.stringify(result))).toEqual(result)
		}
	})

	it('is deterministic — the same JSON text parses identically twice', () => {
		const engine = createReason({ reasoners: [createLogicalReasoner()] })
		const result = engine.reason(
			{ age: 21 },
			createLogicalDefinition('e', 'E', [
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			]),
		)
		const text = JSON.stringify(result)
		expect(parseReasonResult(text)).toEqual(parseReasonResult(text))
	})

	it('fails safe on malformed JSON, empty objects, and off-shape JSON', () => {
		for (const text of ['', '{', 'not json', '{}', 'null', '42', '[]', '{"reasoning":"unknown"}']) {
			expect(parseReasonResult(text)).toBeUndefined()
		}
	})

	it('refuses a prototype-poisoning payload without throwing', () => {
		expect(parseReasonResult('{"__proto__": {"pollutedResult": true}}')).toBeUndefined()
		expect(Reflect.get(Object.prototype, 'pollutedResult')).toBeUndefined()
	})
})

describe('parseTemporalInterval and compareTemporalIntervals', () => {
	it('parses ISO dates, ranges, leap days, named dates, and fiscal quarters into exact UTC epoch days', () => {
		const leap = parseTemporalInterval('2024-02-29')
		expect(leap).toBeDefined()
		expect(leap?.end).toBe((leap?.start ?? 0) + 1)
		expect(parseTemporalInterval('2026-02-29')).toBeUndefined()

		const q1 = requireValue(parseTemporalInterval('Q1 2026'), 'expected Q1 2026')
		const q2 = requireValue(parseTemporalInterval('2026 Q2'), 'expected 2026 Q2')
		const range = requireValue(parseTemporalInterval('2026-01-01/2026-03-31'), 'expected ISO range')
		const jan15 = requireValue(parseTemporalInterval('Jan 15, 2026'), 'expected Jan 15, 2026')
		const fy2025 = requireValue(parseTemporalInterval('FY2025', { fiscal: 4 }), 'expected FY2025')
		const fyQ1 = requireValue(
			parseTemporalInterval('Q1 FY2025', { fiscal: 4 }),
			'expected Q1 FY2025',
		)
		expect(fyQ1.start).toBe(fy2025.start)
		expect(compareTemporalIntervals(q1, range)).toBe('equals')
		expect(compareTemporalIntervals(q1, q2)).toBe('meets')
		expect(compareTemporalIntervals(jan15, q1)).toBe('inside')
		expect(compareTemporalIntervals(q1, jan15)).toBe('contains')
		expect(compareTemporalIntervals(q2, q1)).toBe('after')
	})

	it('refuses vague unanchored spans and reversed or invalid dates', () => {
		for (const vague of [
			'recently',
			'last week',
			'yesterday',
			'soon',
			'Q1',
			'2026-03-31/2026-01-01',
			'2026-13-01',
			'',
		]) {
			expect(parseTemporalInterval(vague)).toBeUndefined()
		}
		expect(parseTemporalInterval('Q1 2026', { fiscal: 13 })).toBeUndefined()
	})
})

describe('parseFormula and parseEquation', () => {
	it('parses precedence, right-associative power, functions, and round-trips formatted ASTs', () => {
		const expr = requireValue(
			parseFormula('(revenue - cogs) / revenue + 2 ^ 3 ^ 2'),
			'expected parsed formula',
		)
		const formatted = formatSymbolicFormula(expr)
		expect(parseFormula(formatted)).toEqual(expr)

		const fnExpr = requireValue(
			parseFormula('abs(-5) + min(a, max(b, 2)) + round(avg(x, y))'),
			'expected parsed function formula',
		)
		expect(parseFormula(formatSymbolicFormula(fnExpr))).toEqual(fnExpr)

		const eq = parseEquation('total = price * qty', 'eq-1', 'total', 'Total')
		expect(eq?.id).toBe('eq-1')
		expect(eq?.target).toBe('total')
		expect(eq?.name).toBe('Total')
	})

	it('refuses ambiguous -2^2, postfix %, implicit multiply, NaN, and malformed equations', () => {
		for (const bad of [
			'-2^2',
			'-x^2',
			'25%',
			'2x',
			'2(x)',
			'(a + b',
			'a +',
			'unknown(1)',
			'min(1)',
			'NaN',
			'Infinity',
			'',
		]) {
			expect(parseFormula(bad)).toBeUndefined()
		}
		expect(parseEquation('a == b', 'e', 'a')).toBeUndefined()
		expect(parseEquation('a = b = c', 'e', 'a')).toBeUndefined()
		expect(parseEquation('a <= b', 'e', 'a')).toBeUndefined()
	})
})
