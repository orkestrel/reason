import {
	quantitativeReasoner as reasoner,
	createBatchEvaluator,
	createFieldDefinition,
	createHostileFactor,
	deepFreeze,
	ReadCounter,
	runUncheckedFactor,
	THROWING_AGGREGATOR,
	evaluateSparseRanges,
	evaluateLookupTable,
	evaluateScale,
	BASIC_SUBJECT,
	DRIVER_SUBJECT,
	EXTREME_NUMBERS,
	expectQuantitative,
	readFaultTexts,
	repeatValue,
	sequence,
	sparse,
	TRICKY_KEYS,
} from '../../../setup.js'
import type {
	Factor,
	FactorGroup,
	QuantitativeResult,
	ReasonResult,
	ReasonValidationResult,
} from '@src/core'
import { isContractError, numberShape, objectShape, stringShape } from '@orkestrel/contract'
import {
	createBounds,
	createCheck,
	createDefinitionBuilder,
	createFactorGroup,
	createFieldFactor,
	createLogicalDefinition,
	createLookupFactor,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createRangeFactor,
	createStaticFactor,
	createSubjectBuilder,
	createTransform,
	isReasonError,
	QuantitativeReasoner,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, invokeUnchecked } from '@orkestrel/test'

// `QuantitativeReasoner` behavior — the full factor pipeline (checks gate →
// source resolve with fallback → finite check → transforms → bounds clamp →
// finite recheck), all four source origins (static / field / lookup / range),
// stable ascending priority order, strict all-or-nothing groups, required-
// factor errors that never abort the run, stacked bases, weighted group
// aggregation, definition-level clamp + precision rounding, and the
// MISMATCH-throw vs malformed-shape-failure-result distinction, the
// parseNumber coercion rules (a non-finite subject number or a non-numeric
// string like '12px' is UNRESOLVABLE and takes the fallback path), and the
// FieldPath cases (a dotted STRING is ONE key; an ARRAY descends).

describe('QuantitativeReasoner — identity', () => {
	it('defaults its id to "quantitative" and reports its reasoning', () => {
		expect(reasoner.id).toBe('quantitative')
		expect(reasoner.reasoning).toBe('quantitative')
		expect(new QuantitativeReasoner().id).toBe('quantitative')
	})

	it('takes a custom id through the options object', () => {
		expect(new QuantitativeReasoner({ id: 'custom' }).id).toBe('custom')
	})
})

describe('QuantitativeReasoner — supports', () => {
	it('supports quantitative definitions only', () => {
		expect(reasoner.supports(createQuantitativeDefinition('d', 'd', []))).toBe(true)
		expect(reasoner.supports(createLogicalDefinition('d', 'd', []))).toBe(false)
	})
})

describe('QuantitativeReasoner — validate', () => {
	it('accepts a well-formed definition', () => {
		const validation = reasoner.validate(
			createQuantitativeDefinition('risk', 'Risk', [
				createFactorGroup('g1', 'sum', [createStaticFactor('f1', 1)]),
			]),
		)
		expect(validation.valid).toBe(true)
		expect(validation.errors).toEqual([])
	})

	it('rejects the wrong reasoning with the renamed message', () => {
		const validation = reasoner.validate(createLogicalDefinition('d', 'd', []))
		expect(validation.valid).toBe(false)
		expect(validation.errors[0]).toBe('Expected reasoning "quantitative", got "logical"')
	})

	it('demands an id, a name, and at least one group', () => {
		const validation = reasoner.validate(createQuantitativeDefinition('', '', []))
		expect(validation.valid).toBe(false)
		expect(validation.errors).toContain('Definition must have an id')
		expect(validation.errors).toContain('Definition must have a name')
		expect(validation.errors).toContain('Definition must have at least one group')
	})

	it('demands group and factor ids', () => {
		const validation = reasoner.validate(
			createQuantitativeDefinition('d', 'd', [
				createFactorGroup('', 'sum', [createStaticFactor('', 1)]),
			]),
		)
		expect(validation.errors).toContain('Group must have an id')
		expect(validation.errors).toContain('Factor must have an id')
	})

	it('reports a factorless group as a validation error', () => {
		const validation = reasoner.validate(
			createQuantitativeDefinition('d', 'd', [createFactorGroup('g1', 'sum', [])]),
		)
		expect(validation.valid).toBe(false)
		expect(validation.errors).toContain('Group "g1" has no factors')
	})

	it('reports a factor without a source as a validation error', () => {
		const validation = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [
			{
				reasoning: 'quantitative',
				id: 'd',
				name: 'd',
				groups: [{ id: 'g1', name: 'g1', aggregation: 'sum', factors: [{ id: 'f1', name: 'f1' }] }],
			},
		])
		expect(validation.valid).toBe(false)
		expect(validation.errors).toEqual([
			'Definition does not match the quantitative definition shape',
			'Group at index 0 is malformed',
		])
	})

	it('reports duplicate group and factor ids once per duplicated id', () => {
		const validation = reasoner.validate(
			createQuantitativeDefinition('d', 'd', [
				createFactorGroup('g', 'sum', [
					createStaticFactor('f', 1),
					createStaticFactor('f', 2),
					createStaticFactor('f', 3),
				]),
				createFactorGroup('g', 'sum', [createStaticFactor('solo', 1)]),
				createFactorGroup('g', 'sum', []),
			]),
		)
		expect(validation.valid).toBe(false)
		expect(validation.errors.filter((error) => error === 'Duplicate group id "g"')).toHaveLength(1)
		expect(validation.errors.filter((error) => error === 'Duplicate factor id "f"')).toHaveLength(1)
	})

	it('permits duplicate factor ids across different groups without warning', () => {
		const validation = reasoner.validate(
			createQuantitativeDefinition('d', 'd', [
				createFactorGroup('g1', 'sum', [createStaticFactor('base', 1)]),
				createFactorGroup('g2', 'sum', [createStaticFactor('base', 2)]),
			]),
		)
		expect(validation.warnings).toEqual([])
	})
})

describe('QuantitativeReasoner — reason (core pipeline)', () => {
	it('adds a static factor onto the definition base', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('f1', 50)])],
			{ base: 100 },
		)
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(150)
	})

	it('reads a field factor from the subject', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('price', 'price')]),
		])
		expect(expectQuantitative(reasoner.reason({ price: 200 }, definition)).value).toBe(200)
	})

	it('applies transforms to the factor value', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 100, { transforms: [createTransform('multiply', 2)] }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(200)
	})

	it('sums multiple factors in a group and multiple groups at the top', () => {
		const summed = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 10),
				createStaticFactor('f2', 20),
				createStaticFactor('f3', 30),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, summed)).value).toBe(60)

		const grouped = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 100)]),
			createFactorGroup('g2', 'sum', [createStaticFactor('f2', 200)]),
		])
		expect(expectQuantitative(reasoner.reason({}, grouped)).value).toBe(300)
	})

	it('multiplies under product aggregation at group and definition level', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[
				createFactorGroup('g1', 'product', [
					createStaticFactor('f1', 2),
					createStaticFactor('f2', 3),
				]),
			],
			{ aggregation: 'product' },
		)
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(6)
	})

	it('excludes a disabled group (with a skip trace) and a disabled factor', () => {
		const groupOff = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('off', 'sum', [createStaticFactor('f1', 50)], { enabled: false })],
			{ base: 100 },
		)
		const groupResult = expectQuantitative(reasoner.reason({}, groupOff))
		expect(groupResult.value).toBe(100)
		expect(groupResult.groups).toEqual([])
		expect(groupResult.trace).toContain('Skipped group "off" (disabled)')

		const factorOff = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 10),
				createStaticFactor('f2', 20, { enabled: false }),
			]),
		])
		const factorResult = expectQuantitative(reasoner.reason({}, factorOff))
		expect(factorResult.value).toBe(10)
		expect(factorResult.trace).toContain('Skipped factor "f2" (disabled)')
	})

	it('clamps the final value to the definition bounds', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('f1', 100)])],
			{ bounds: createBounds(undefined, 50) },
		)
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(50)
	})

	it('refuses a missing field and names it', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'missing')]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(0)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([])
		expect(readFaultTexts(result)).toEqual(['missing: missing; expected number'])
		expect(result.faults.map((fault) => fault.path)).toEqual(['missing'])
	})

	it('refuses a fallback on a static or field source to match validate', () => {
		const fieldFactor = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'missing', { fallback: 25 })]),
		])
		const fieldResult = expectQuantitative(reasoner.reason({ missing: 10 }, fieldFactor))
		expect(reasoner.validate(fieldFactor).errors).toEqual([
			'Factor "f1": a "field" source cannot use a fallback',
		])
		expect(fieldResult.success).toBe(false)
		expect(fieldResult.refusals).toEqual([{ cause: 'definition', group: 'g1', factor: 'f1' }])

		const staticFactor = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10, { fallback: 25 })]),
		])
		const staticResult = expectQuantitative(reasoner.reason({}, staticFactor))
		expect(reasoner.validate(staticFactor).errors).toEqual([
			'Factor "f1": a "static" source cannot use a fallback',
		])
		expect(staticResult.success).toBe(false)
		expect(staticResult.refusals).toEqual([{ cause: 'definition', group: 'g1', factor: 'f1' }])
	})

	it('produces a non-empty trace with the pipeline formats', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10)])],
			{ base: 100 },
		)
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.trace.length).toBeGreaterThan(0)
		expect(result.trace).toContain('Factor "f1": raw=10, value=10')
		expect(result.trace).toContain('Group "g1": 1/1 factors applied, value=10')
		expect(result.trace).toContain('Aggregated 1 groups with "sum": base=100, raw=110')
	})

	it('checks gate a factor in or out (with the renamed trace)', () => {
		const met = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 100, { checks: [createCheck('age', 'from', 18)] }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 25 }, met)).value).toBe(100)

		const unmet = createQuantitativeDefinition(
			'd',
			'd',
			[
				createFactorGroup('g1', 'sum', [
					createStaticFactor('f1', 100, { checks: [createCheck('age', 'from', 18)] }),
				]),
			],
			{ base: 50 },
		)
		const result = expectQuantitative(reasoner.reason({ age: 10 }, unmet))
		expect(result.value).toBe(50)
		expect(result.trace).toContain('Factor "f1": checks not met')
	})

	it('requires all checks on a factor with logical conjunction', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 100, {
					checks: [createCheck('age', 'from', 18), createCheck('state', 'equals', 'CA')],
				}),
			]),
		])
		expect(expectQuantitative(reasoner.reason(BASIC_SUBJECT, definition)).value).toBe(100)
		expect(expectQuantitative(reasoner.reason({ age: 30, state: 'TX' }, definition)).value).toBe(0)
	})
})

describe('QuantitativeReasoner — a readable value the source has no answer for', () => {
	it('returns a refusal without input fault on a lookup miss lacking fallback', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'state', { CA: 1 })]),
		])
		const result = expectQuantitative(reasoner.reason({ state: 'NY' }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'source', group: 'g1', factor: 'f1', field: 'state', actual: 'NY' },
		])
		expect(result.faults).toEqual([])
		expect(result.groups[0]?.factors[0]).toEqual({
			id: 'f1',
			applied: false,
			value: 0,
			actual: 'NY',
			fallback: false,
		})
	})

	it('returns a refusal without input fault on a range miss lacking fallback', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createRangeFactor('f1', 'age', [{ bounds: createBounds(0, 10), value: 1 }]),
			]),
		])
		const result = expectQuantitative(reasoner.reason({ age: 30 }, definition))
		expect(result.refusals).toEqual([
			{ cause: 'source', group: 'g1', factor: 'f1', field: 'age', actual: 30 },
		])
		expect(result.faults).toEqual([])
	})

	it('records an unreadable value as a fault', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'state', { CA: 1 })]),
		])
		const result = expectQuantitative(reasoner.reason({ state: {} }, definition))
		expect(result.faults.map((fault) => fault.reason)).toEqual(['type'])
	})
})

describe('QuantitativeReasoner — lookup & range sources', () => {
	const stateLookup = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [
			createLookupFactor('f1', 'state', { CA: 1.2, NY: 0.8 }, { fallback: 1 }),
		]),
	])

	it('maps lookup hits, uses fallback on misses, and refuses missing fields', () => {
		expect(expectQuantitative(reasoner.reason({ state: 'CA' }, stateLookup)).value).toBe(1.2)
		const missed = expectQuantitative(reasoner.reason({ state: 'FL' }, stateLookup))
		expect(missed.value).toBe(1)
		expect(missed.success).toBe(true)
		expect(missed.trace).toContain('Factor "f1": took its fallback, 1')
		const absent = expectQuantitative(reasoner.reason({}, stateLookup))
		expect(absent.success).toBe(false)
		expect(absent.faults.map((fault) => fault.path)).toEqual(['state'])
	})

	it('converts numeric field values into lookup table keys', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'code', { '42': 99 })]),
		])
		expect(expectQuantitative(reasoner.reason({ code: 42 }, definition)).value).toBe(99)
	})

	it('refuses missing or null lookup fields rather than using fallback or empty key', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'missing', { '': 9 }, { fallback: 3 }),
			]),
		])
		// Absent field and explicit null both bypass the '' key and the fallback.
		expect(
			expectQuantitative(reasoner.reason({}, definition)).faults.map((fault) => fault.path),
		).toEqual(['missing'])
		expect(
			expectQuantitative(reasoner.reason({ missing: null }, definition)).faults.map(
				(fault) => fault.path,
			),
		).toEqual(['missing'])
		// A PRESENT empty-string value still stringifies and hits the '' key.
		expect(expectQuantitative(reasoner.reason({ missing: '' }, definition)).value).toBe(9)
	})

	it('falls back on inherited property names rather than matching prototype keys', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'key', {}, { fallback: 7 })]),
		])
		const result = expectQuantitative(reasoner.reason({ key: 'toString' }, definition))
		expect(result.value).toBe(7)
		expect(result.success).toBe(true)
		expect(expectQuantitative(reasoner.reason({ key: 'constructor' }, definition)).value).toBe(7)
	})

	const ageBands = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [
			createRangeFactor('f1', 'age', [
				{ bounds: createBounds(undefined, 25), value: 1.5 },
				{ bounds: createBounds(26, 65), value: 1 },
				{ bounds: createBounds(66), value: 1.3 },
			]),
		]),
	])

	it('evaluates inclusive range bands with open missing bounds', () => {
		expect(expectQuantitative(reasoner.reason({ age: 20 }, ageBands)).value).toBe(1.5)
		expect(expectQuantitative(reasoner.reason({ age: 30 }, ageBands)).value).toBe(1)
		expect(expectQuantitative(reasoner.reason({ age: 70 }, ageBands)).value).toBe(1.3)
	})

	it('uses fallback when no range band matches', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createRangeFactor('f1', 'age', [{ bounds: createBounds(100), value: 5 }], { fallback: 0 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 30 }, definition)).value).toBe(0)
	})

	it('matches any numeric value with a boundless range band', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createRangeFactor('f1', 'age', [{ value: 42 }])]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 999 }, definition)).value).toBe(42)
	})

	it('selects the first matching band when range bands overlap', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createRangeFactor('f1', 'age', [
					{ bounds: createBounds(0, 100), value: 1 },
					{ bounds: createBounds(50, 150), value: 2 },
				]),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 75 }, definition)).value).toBe(1)
	})
})

describe('QuantitativeReasoner — strict groups & required factors', () => {
	it('excludes a strict group when any factor check fails', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup(
				'g1',
				'sum',
				[
					createStaticFactor('always', 10),
					createStaticFactor('gated', 20, { checks: [createCheck('missing', 'equals', true)] }),
				],
				{ strict: true },
			),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(0)
		expect(result.groups[0]?.applied).toBe(false)
		expect(result.trace).toContain('Group "g1" strict mode: not all factors applied')
	})

	it('includes a strict group when all factors apply', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10), createStaticFactor('f2', 20)], {
				strict: true,
			}),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(30)
	})

	it('fails the run on an unresolvable source regardless of required flag', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'missing', { required: true })]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([])
		expect(readFaultTexts(result)).toEqual(['missing: missing; expected number'])
		expect(result.trace).toContain('Factor "f1": could not resolve source')
	})

	it('fails the run when a required factor fails its checks', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 10, { required: true, checks: [createCheck('age', 'from', 18)] }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({ age: 10 }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'required', group: 'g1', factor: 'f1' }])
	})

	it('preserves other factor values when a required factor fails', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createFieldFactor('gone', 'missing', { required: true }),
				createStaticFactor('kept', 50),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.value).toBe(50)
	})
})

describe('QuantitativeReasoner — result shape, bases & weights', () => {
	it('exposes raw, value, and applied fields on factor results', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10)]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.groups[0]?.factors[0]).toEqual({
			id: 'f1',
			applied: true,
			value: 10,
			raw: 10,
			fallback: false,
		})
		expect(result.count).toBe(1)
	})

	it('adds group base before clamping with group bounds', () => {
		const based = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 5)], { base: 100 }),
		])
		expect(expectQuantitative(reasoner.reason({}, based)).value).toBe(105)

		const clamped = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 500)], {
				bounds: createBounds(undefined, 100),
			}),
		])
		expect(expectQuantitative(reasoner.reason({}, clamped)).value).toBe(100)

		const baseAndFactors = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10), createStaticFactor('f2', 20)], {
				base: 100,
			}),
		])
		expect(expectQuantitative(reasoner.reason({}, baseAndFactors)).value).toBe(130)
	})

	it('adds definition base atop group bases', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10)], { base: 50 })],
			{ base: 100 },
		)
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(160)
	})

	it('weights feed the group aggregation — weighted averages', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'average', [
				createStaticFactor('f1', 100, { weight: 3 }),
				createStaticFactor('f2', 0, { weight: 1 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(75)

		const second = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'average', [
				createStaticFactor('f1', 100, { weight: 3 }),
				createStaticFactor('f2', 200, { weight: 1 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, second)).value).toBe(125)
	})

	it('weights multiply into SUM aggregation too (the full pipeline combined)', () => {
		// raw 10 → ×3 = 30 → clamped to 25 → weight 2 in a sum → 50.
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 10, {
					transforms: [createTransform('multiply', 3)],
					bounds: createBounds(undefined, 25),
					weight: 2,
				}),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(50)
	})

	it('combines heterogeneous group aggregations at definition level', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'product', [
				createStaticFactor('f1', 2),
				createStaticFactor('f2', 3),
			]),
			createFactorGroup('g2', 'average', [
				createStaticFactor('f3', 10),
				createStaticFactor('f4', 20),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(21)
	})

	it('aggregates factors with product, minimum, and maximum modes', () => {
		const product = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'product', [
				createStaticFactor('f1', 3),
				createStaticFactor('f2', 4),
				createStaticFactor('f3', 5),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, product)).value).toBe(60)

		const minimum = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'minimum', [
				createStaticFactor('f1', 10),
				createStaticFactor('f2', 50),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, minimum)).value).toBe(10)

		const maximum = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'maximum', [
				createStaticFactor('f1', 10),
				createStaticFactor('f2', 50),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, maximum)).value).toBe(50)
	})

	it('factors evaluate in stable ascending priority order (trace-observable)', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('slow', 1, { priority: 10 }),
				createStaticFactor('fast', 2, { priority: 1 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		const fastAt = result.trace.findIndex((entry) => entry.includes('"fast"'))
		const slowAt = result.trace.findIndex((entry) => entry.includes('"slow"'))
		expect(fastAt).toBeGreaterThanOrEqual(0)
		expect(fastAt).toBeLessThan(slowAt)
	})

	it('orders negative priority factors before default-0 factors', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('unprioritized', 1),
				createStaticFactor('negative', 2, { priority: -5 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		const negativeAt = result.trace.findIndex((entry) => entry.includes('"negative"'))
		const defaultAt = result.trace.findIndex((entry) => entry.includes('"unprioritized"'))
		expect(negativeAt).toBeGreaterThanOrEqual(0)
		expect(negativeAt).toBeLessThan(defaultAt)
	})

	it('preserves declaration order on equal factor priorities', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('first', 1, { priority: 1 }),
				createStaticFactor('second', 2, { priority: 1 }),
				createStaticFactor('third', 3, { priority: 1 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		const positions = ['first', 'second', 'third'].map((id) =>
			result.trace.findIndex((entry) => entry.includes(`"${id}"`)),
		)
		expect(positions[0]).toBeGreaterThanOrEqual(0)
		expect(positions[0]).toBeLessThan(positions[1] ?? -1)
		expect(positions[1]).toBeLessThan(positions[2] ?? -1)
	})

	it('resolves duplicate factor weights from the first matching twin', () => {
		// Values 10 and 100 with declared weights 2 and 5 — BOTH resolve weight 2
		// (the by-id lookup finds the first twin): 10·2 + 100·2 = 220, not 520.
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('dup', 10, { weight: 2 }),
				createStaticFactor('dup', 100, { weight: 5 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(220)
	})
})

describe('QuantitativeReasoner — field paths (FieldPath semantics)', () => {
	it('descends into nested objects via an array path', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', ['data', 'score'])]),
		])
		expect(expectQuantitative(reasoner.reason({ data: { score: 95 } }, definition)).value).toBe(95)

		const deep = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', ['a', 'b', 'c', 'd'])]),
		])
		expect(expectQuantitative(reasoner.reason({ a: { b: { c: { d: 42 } } } }, deep)).value).toBe(42)
	})

	it('reads a dotted string path as a single flat key', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'data.score')]),
		])
		expect(expectQuantitative(reasoner.reason({ 'data.score': 95 }, definition)).value).toBe(95)
		const nested = expectQuantitative(reasoner.reason({ data: { score: 95 } }, definition))
		expect(nested.success).toBe(false)
		expect(nested.faults.map((fault) => fault.path)).toEqual(['data.score'])
	})
})

describe('QuantitativeReasoner — a field source reads a finite number and nothing else', () => {
	it('refuses numeric strings, whitespace-padded and hex included', () => {
		for (const value of ['42', '  42  ', '0x10']) {
			const result = expectQuantitative(reasoner.reason({ value }, createFieldDefinition()))
			expect(result.value).toBe(0)
			expect(result.success).toBe(false)
			expect(result.faults.map((fault) => fault.path)).toEqual(['value'])
		}
	})

	it('refuses a non-numeric string', () => {
		const result = expectQuantitative(reasoner.reason({ value: 'abc' }, createFieldDefinition()))
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.path)).toEqual(['value'])
	})

	it('refuses a prefix-numeric string like "12px"', () => {
		const result = expectQuantitative(reasoner.reason({ value: '12px' }, createFieldDefinition()))
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.path)).toEqual(['value'])
	})

	it('refuses a NaN subject number as unread, not as a non-finite value', () => {
		const result = expectQuantitative(
			reasoner.reason({ value: Number.NaN }, createFieldDefinition()),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([])
		expect(readFaultTexts(result)).toEqual(['value: type; expected number; received NaN'])
		expect(result.trace).toContain('Factor "f1": could not resolve source')
	})
})

describe('QuantitativeReasoner — non-finite guard', () => {
	it('errors with NaN description on a static NaN source', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', Number.NaN)]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.value).toBe(0)
		expect(result.refusals).toEqual([
			{ cause: 'value', group: 'g1', factor: 'f1', actual: Number.NaN },
		])
		expect(result.trace).toContain('Factor "f1": source produced non-finite value (NaN)')
	})

	it('errors with signed description on static Infinity sources', () => {
		const positive = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', Number.POSITIVE_INFINITY)]),
		])
		expect(expectQuantitative(reasoner.reason({}, positive)).refusals).toEqual([
			{ cause: 'value', group: 'g1', factor: 'f1', actual: Number.POSITIVE_INFINITY },
		])

		const negative = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', Number.NEGATIVE_INFINITY)]),
		])
		expect(expectQuantitative(reasoner.reason({}, negative)).refusals).toEqual([
			{ cause: 'value', group: 'g1', factor: 'f1', actual: Number.NEGATIVE_INFINITY },
		])
	})

	it('isolates non-finite factor errors from sibling factors', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('bad', Number.POSITIVE_INFINITY),
				createStaticFactor('good', 42),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(42)
		expect(result.success).toBe(false)
		expect(result.refusals).toHaveLength(1)
	})

	it('catches divide-by-zero transforms in the post-transform finite recheck', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 10, { transforms: [createTransform('divide', 0)] }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', group: 'g1', factor: 'f1', actual: Number.NaN },
		])
		expect(result.trace).toContain('Factor "f1": produced non-finite value (NaN)')
	})

	it('feeds a NaN fallback into the non-finite value error path', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'code', {}, { fallback: Number.NaN }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({ code: 'x' }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', group: 'g1', factor: 'f1', actual: Number.NaN },
		])
		expect(result.value).toBe(0)
	})

	it('reports NaN as a definition-level finite error for minimum or maximum over zero applied groups', () => {
		for (const aggregation of ['minimum', 'maximum'] as const) {
			const result = expectQuantitative(
				reasoner.reason({}, createQuantitativeDefinition('d', 'd', [], { aggregation })),
			)
			expect(Number.isNaN(result.value)).toBe(true)
			expect(result.success).toBe(false)
			expect(result.count).toBe(0)
			expect(result.refusals).toContainEqual({ cause: 'value', actual: Number.NaN })
			expect(result.trace).toContain(`Aggregated 0 groups with "${aggregation}": base=0, raw=NaN`)
			expect(result.trace).toContain('Definition "d": produced non-finite value (NaN)')
		}
	})

	it('excludes unapplied groups carrying NaN from the definition aggregate', () => {
		// The gated-out factor leaves a minimum aggregation over zero values:
		// base 0 + NaN. The group is unapplied, so the definition (sum) ignores it.
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'minimum', [
				createStaticFactor('gated', 5, { checks: [createCheck('flag', 'equals', true)] }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({ flag: false }, definition))
		expect(Number.isNaN(result.groups[0]?.value)).toBe(true)
		expect(result.groups[0]?.applied).toBe(false)
		expect(result.value).toBe(0)
		expect(result.success).toBe(true)
	})
})

describe('QuantitativeReasoner — precision, scale & scenarios', () => {
	it('sums negative values', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 10),
				createStaticFactor('f2', -5),
				createStaticFactor('f3', 3),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(8)
	})

	it('rounds only the definition value while leaving group values unrounded', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('f1', 0.1),
				createStaticFactor('f2', 0.2),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.groups[0]?.value).toBe(0.30000000000000004)
		expect(result.value).toBe(0.3)
	})

	it('rounds precision 0 to integers and defaults to four decimal places', () => {
		const integer = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('f1', 3.14159)])],
			{ precision: 0 },
		)
		expect(expectQuantitative(reasoner.reason({}, integer)).value).toBe(3)

		const defaulted = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 0.123456)]),
		])
		expect(expectQuantitative(reasoner.reason({}, defaulted)).value).toBe(0.1235)
	})

	it('sums 50 unit factors to 50', () => {
		const factors = Array.from({ length: 50 }, (_, index) => createStaticFactor(`f${index}`, 1))
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', factors),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(50)
	})

	it('combines all four factor source origins in one definition', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('static', 10),
				createFieldFactor('field', 'score'),
				createLookupFactor('lookup', 'state', { CA: 5 }),
				createRangeFactor('range', 'age', [{ bounds: createBounds(26, 65), value: 2 }]),
			]),
		])
		expect(expectQuantitative(reasoner.reason(BASIC_SUBJECT, definition)).value).toBe(102)
	})

	it('evaluates the driver scenario across sum and product groups', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('penalties', 'sum', [
				createFieldFactor('age', 'driverAge'),
				createFieldFactor('violations', 'violationCount'),
			]),
			createFactorGroup('vehicle', 'product', [createFieldFactor('year', 'vehicleYear')]),
		])
		const result = expectQuantitative(reasoner.reason(DRIVER_SUBJECT, definition))
		expect(result.value).toBe(2042)
		expect(result.groups).toHaveLength(2)
	})

	it('retains only definition base when all group factors are disabled', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10, { enabled: false })])],
			{ base: 50 },
		)
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(50)
	})
})

describe('QuantitativeReasoner — mismatch vs malformed shape', () => {
	it('throws coded ReasonError with context on MISMATCH reasoning', () => {
		const error = captureError(() =>
			reasoner.reason({}, createLogicalDefinition('other', 'Other', [])),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(error.message).toBe('Expected quantitative definition, got "logical"')
		expect(error.context).toEqual({ definition: 'other', reasoning: 'quantitative' })
	})

	it('returns a failure result rather than throwing on missing groups shape', () => {
		const result = expectQuantitative(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{ reasoning: 'quantitative', id: 'd', name: 'd' },
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})

	it('traces no factors defined and stays unapplied for empty factor groups', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('empty', 'sum', []),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.trace).toContain('Group "empty": no factors defined')
		expect(result.groups[0]?.applied).toBe(false)
	})

	it('refuses a factor lacking a source as a definition refusal', () => {
		const malformed = {
			reasoning: 'quantitative',
			id: 'd',
			name: 'd',
			aggregation: 'sum',
			groups: [{ id: 'g1', name: 'g1', aggregation: 'sum', factors: [{ id: 'f1', name: 'f1' }] }],
		}
		const result = expectQuantitative(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, malformed]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', group: 'g1', factor: 'f1' }])
		expect(result.groups[0]?.factors[0]).toEqual({
			id: 'f1',
			applied: false,
			value: 0,
			fallback: false,
		})

		// A required factor takes the same path, still no crash.
		const required = {
			...malformed,
			groups: [
				{
					id: 'g1',
					name: 'g1',
					aggregation: 'sum',
					factors: [{ id: 'f1', name: 'f1', required: true }],
				},
			],
		}
		const requiredResult = expectQuantitative(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, required]),
		)
		expect(requiredResult.success).toBe(false)
		expect(requiredResult.refusals).toEqual(result.refusals)
	})

	it('omits raw on unresolved-source factor results', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'missing')]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		const factorResult = result.groups[0]?.factors[0]
		expect(factorResult).toBeDefined()
		if (!factorResult) throw new Error('expected a factor result')
		expect(Object.keys(factorResult).sort()).toEqual([
			'actual',
			'applied',
			'fallback',
			'id',
			'value',
		])
	})
})

describe('QuantitativeReasoner — scale & stress', () => {
	it('sums 2000 factors in one group to an EXACT integer', () => {
		const factors = repeatValue(2000, 1).map((value, index) =>
			createStaticFactor(`f${index}`, value),
		)
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', factors),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(2000)
		expect(result.success).toBe(true)
		expect(result.count).toBe(1)
		expect(result.groups[0]?.factors).toHaveLength(2000)
	})

	it('aggregates 150 single-factor groups at the definition level', () => {
		const groups = sequence(150).map((index) =>
			createFactorGroup(`g${index}`, 'sum', [createStaticFactor(`f${index}`, 1)]),
		)
		const result = expectQuantitative(
			reasoner.reason({}, createQuantitativeDefinition('d', 'd', groups)),
		)
		expect(result.value).toBe(150)
		expect(result.count).toBe(150)
		expect(result.groups).toHaveLength(150)
	})

	it('sums a SINGLE 20,000-factor group exactly (O(1) hoisted weight lookup, was O(n²))', () => {
		// One group of 20k factors — before the id→weight Map hoist the per-applied-factor
		// `group.factors.find` made this O(n²); now the whole group is O(n). Σ of 20k ones.
		const factors = repeatValue(20000, 1).map((value, index) =>
			createStaticFactor(`f${index}`, value),
		)
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', factors),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(20000)
		expect(result.success).toBe(true)
		expect(result.count).toBe(1)
		expect(result.groups[0]?.factors).toHaveLength(20000)
	})

	it('completes 50,000 factors across 500 groups with the exact triangular sum', () => {
		// Values 0..49999 spread over 500 groups of 100 — the whole-path sum
		// n(n-1)/2 = 1,249,975,000 stays below 2^53, so the IEEE result is exact and
		// precision-4 rounding cannot perturb it. (Kept per-group small: the source's
		// weight lookup is a linear scan per applied factor, so one 50k group is O(n²).)
		const groups = sequence(500).map((groupIndex) =>
			createFactorGroup(
				`g${groupIndex}`,
				'sum',
				sequence(100, groupIndex * 100).map((value) =>
					createStaticFactor(`f${groupIndex}_${value}`, value),
				),
			),
		)
		const result = expectQuantitative(
			reasoner.reason({}, createQuantitativeDefinition('d', 'd', groups)),
		)
		expect(result.value).toBe(1249975000)
		expect(result.success).toBe(true)
		expect(result.count).toBe(500)
		const totalFactors = result.groups.reduce((sum, group) => sum + group.factors.length, 0)
		expect(totalFactors).toBe(50000)
	})
})

describe('QuantitativeReasoner — numeric extremes', () => {
	it('accumulates two MAX_SAFE_INTEGER factors across the 2^53 boundary (precision 0)', () => {
		// Precision 0 keeps the roundTo scale factor at 1 — a precision-4 factor would
		// multiply the ~2^54 sum past 2^53 and corrupt it on the round-trip.
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[
				createFactorGroup('g1', 'sum', [
					createStaticFactor('a', Number.MAX_SAFE_INTEGER),
					createStaticFactor('b', Number.MAX_SAFE_INTEGER),
				]),
			],
			{ precision: 0 },
		)
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(Number.MAX_SAFE_INTEGER * 2)
		expect(result.value).toBeGreaterThan(Number.MAX_SAFE_INTEGER)
		expect(result.success).toBe(true)
	})

	it('keeps MIN_VALUE subnormal through group aggregation and rounds to 0 at definition', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('tiny', Number.MIN_VALUE)]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		// Groups are never rounded, so the subnormal is intact there…
		expect(result.groups[0]?.value).toBe(Number.MIN_VALUE)
		// …but roundTo at precision 4 scales it below the double range → 0.
		expect(result.value).toBe(0)
		expect(result.success).toBe(true)
	})

	it('preserves MIN_VALUE subnormal under overflow-scale precision', () => {
		// 10^400 is Infinity, so roundTo short-circuits to the value unchanged.
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'sum', [createStaticFactor('tiny', Number.MIN_VALUE)])],
			{ precision: 400 },
		)
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(Number.MIN_VALUE)
	})

	it('catches factor transforms overflowing to Infinity in finite recheck', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('over', 1e308, { transforms: [createTransform('multiply', 10)] }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(0)
		expect(result.success).toBe(false)
		expect(result.refusals[0]).toEqual({
			cause: 'value',
			group: 'g1',
			factor: 'over',
			actual: Number.POSITIVE_INFINITY,
		})
		expect(result.count).toBe(0)
		const factorResult = result.groups[0]?.factors[0]
		expect(factorResult?.applied).toBe(false)
		expect(factorResult?.raw).toBe(1e308)
	})

	it('reports group sum overflow to Infinity as a definition finite error', () => {
		// Each 1e308 factor is finite (passes its own recheck); the overflow happens
		// in the group aggregation, so the group applies with an Infinity value and the
		// error surfaces at the definition finite-check after rounding.
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('a', 1e308),
				createStaticFactor('b', 1e308),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.groups[0]?.value).toBe(Number.POSITIVE_INFINITY)
		expect(result.groups[0]?.applied).toBe(true)
		expect(result.value).toBe(Number.POSITIVE_INFINITY)
		expect(result.success).toBe(false)
		expect(result.count).toBe(1)
		expect(result.refusals).toEqual([{ cause: 'value', actual: Number.POSITIVE_INFINITY }])
	})

	it('loses unit precision in catastrophic cancellation [1e16, 1, -1e16]', () => {
		// 1e16 + 1 === 1e16 in IEEE double, so the middle term vanishes before the
		// subtraction — the sum is +0, not 1.
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('big', 1e16),
				createStaticFactor('one', 1),
				createStaticFactor('negBig', -1e16),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(0)
		expect(Object.is(result.value, -0)).toBe(false)
		expect(result.success).toBe(true)
	})

	it('overflows to Infinity when summing all EXTREME_NUMBERS factors', () => {
		// MAX_VALUE + 1e308 overflows during aggregation, though all 14 factors are
		// individually finite and applied.
		const factors = EXTREME_NUMBERS.map((value, index) => createStaticFactor(`e${index}`, value))
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', factors),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.groups[0]?.factors).toHaveLength(14)
		expect(result.groups[0]?.factors.every((factor) => factor.applied)).toBe(true)
		expect(result.value).toBe(Number.POSITIVE_INFINITY)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'value', actual: Number.POSITIVE_INFINITY }])
	})
})

describe('QuantitativeReasoner — signed zero', () => {
	it('washes a -0 factor value from multiply-by-(-0) to +0 via group base', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('z', 5, { transforms: [createTransform('multiply', -0)] }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(Object.is(result.groups[0]?.factors[0]?.value, -0)).toBe(true)
		// base + reduce start at +0, so 0 + (-0) === +0 — the sign does not reach the group.
		expect(Object.is(result.groups[0]?.value, -0)).toBe(false)
		expect(Object.is(result.groups[0]?.value, 0)).toBe(true)
	})

	it('yields -0 when clamping to a minimum of -0', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('c', -5, { bounds: createBounds(-0) })]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(Object.is(result.groups[0]?.factors[0]?.value, -0)).toBe(true)
	})

	it('propagates -0 to definition value under product aggregation', () => {
		// Product reduce starts at 1 (1 * -0 === -0) and every base is -0, so no +0
		// addition ever washes the sign — the final rounded value is -0.
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g1', 'product', [createStaticFactor('z', -0)], { base: -0 })],
			{ aggregation: 'product', base: -0 },
		)
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(Object.is(result.groups[0]?.value, -0)).toBe(true)
		expect(Object.is(result.value, -0)).toBe(true)
	})
})

describe('QuantitativeReasoner — deep & adversarial field paths', () => {
	it('descends roughly 100 nested levels along an array path', () => {
		const deepKeys = sequence(100).map((index) => `level${index}`)
		const deepSubject = deepKeys.reduceRight<Record<string, unknown>>(
			(inner, key) => ({ [key]: inner }),
			{ deepest: 42 },
		)
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', [...deepKeys, 'deepest'])]),
		])
		expect(expectQuantitative(reasoner.reason(deepSubject, definition)).value).toBe(42)
	})

	it('reads dotted string key "a.b" flat without matching array path ["a", "b"]', () => {
		const subject: Record<string, unknown> = { 'a.b': 11, a: { b: 22 } }
		const flat = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'a.b')]),
		])
		const nested = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createFieldFactor('f1', ['a', 'b'])]),
		])
		expect(expectQuantitative(reasoner.reason(subject, flat)).value).toBe(11)
		expect(expectQuantitative(reasoner.reason(subject, nested)).value).toBe(22)
	})

	it('reads every TRICKY_KEYS field name as an OWN property (proto names included)', () => {
		// Object.fromEntries creates OWN data properties even for "__proto__", so the
		// dangerous names are read as data — never through the prototype chain.
		const subject: Record<string, unknown> = Object.fromEntries(
			TRICKY_KEYS.map((key, index): [string, number] => [key, index]),
		)
		TRICKY_KEYS.forEach((key, index) => {
			const definition = createQuantitativeDefinition('d', 'd', [
				createFactorGroup('g1', 'sum', [createFieldFactor('f1', key)]),
			])
			expect(expectQuantitative(reasoner.reason(subject, definition)).value).toBe(index)
		})
	})
})

describe('QuantitativeReasoner — adversarial lookup keys', () => {
	// A subject cannot carry duplicate keys — an object literal collapses them and
	// `Object.fromEntries` keeps the last — so a duplicate-subject-key lookup is not
	// expressible and is intentionally omitted here.
	const trickyTable: Readonly<Record<string, number>> = Object.fromEntries(
		TRICKY_KEYS.map((key, index): [string, number] => [key, index * 10]),
	)

	it('matches own __proto__ and unicode keys in lookup tables', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'code', trickyTable, { fallback: -1 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ code: '__proto__' }, definition)).value).toBe(0)
		expect(expectQuantitative(reasoner.reason({ code: '\u{1F600}' }, definition)).value).toBe(60)
		expect(expectQuantitative(reasoner.reason({ code: '' }, definition)).value).toBe(50)
	})

	it('falls back when subject __proto__ has no own lookup entry', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'code', {}, { fallback: 7 })]),
		])
		expect(expectQuantitative(reasoner.reason({ code: '__proto__' }, definition)).value).toBe(7)
	})

	it('maps numbers and matching numeric strings to the same lookup key', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'code', { '42': 99 }, { fallback: -1 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ code: 42 }, definition)).value).toBe(99)
		expect(expectQuantitative(reasoner.reason({ code: '42' }, definition)).value).toBe(99)
	})

	it('resolves hits and falls back on misses in a 1000-key lookup table', () => {
		const table: Readonly<Record<string, number>> = Object.fromEntries(
			sequence(1000).map((value): [string, number] => [String(value), value * 2]),
		)
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'code', table, { fallback: -1 })]),
		])
		expect(expectQuantitative(reasoner.reason({ code: 500 }, definition)).value).toBe(1000)
		expect(expectQuantitative(reasoner.reason({ code: 9999 }, definition)).value).toBe(-1)
	})

	it('matches an own toString entry in a lookup table', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'key', { toString: 55 }, { fallback: 7 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ key: 'toString' }, definition)).value).toBe(55)
	})
})

describe('QuantitativeReasoner — range band quirks', () => {
	it('falls back when a reversed band has minimum > maximum', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createRangeFactor('f1', 'age', [{ bounds: createBounds(50, 10), value: 5 }], {
					fallback: 0,
				}),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 30 }, definition)).value).toBe(0)
		expect(expectQuantitative(reasoner.reason({ age: 60 }, definition)).value).toBe(0)
		expect(expectQuantitative(reasoner.reason({ age: 5 }, definition)).value).toBe(0)
	})

	it('skips bands with NaN bounds so a later catch-all matches', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createRangeFactor('f1', 'age', [
					{ bounds: createBounds(Number.NaN), value: 5 },
					{ value: 9 },
				]),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 30 }, definition)).value).toBe(9)
	})

	it('matches a leading boundless band ahead of subsequent bands', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createRangeFactor('f1', 'age', [{ value: 1 }, { bounds: createBounds(0, 100), value: 2 }]),
			]),
		])
		expect(expectQuantitative(reasoner.reason({ age: 50 }, definition)).value).toBe(1)
	})
})

describe('QuantitativeReasoner — weight & priority extremes', () => {
	it('produces a definition NaN error on a NaN factor weight', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('a', 10, { weight: Number.NaN }),
				createStaticFactor('b', 20, { weight: 1 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(Number.isNaN(result.value)).toBe(true)
		expect(result.success).toBe(false)
		expect(result.refusals).toContainEqual({ cause: 'value', actual: Number.NaN })
	})

	it('produces a definition Infinity error on an Infinity factor weight', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('a', 10, { weight: Number.POSITIVE_INFINITY }),
				createStaticFactor('b', 20, { weight: 1 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(Number.POSITIVE_INFINITY)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'value', actual: Number.POSITIVE_INFINITY }])
	})

	it('zeroes factor contribution on a -0 weight', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('a', 5, { weight: -0 }),
				createStaticFactor('b', 20, { weight: 1 }),
			]),
		])
		expect(expectQuantitative(reasoner.reason({}, definition)).value).toBe(20)
	})

	it('sorts fractional priorities in ascending order', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('high', 1, { priority: 0.5 }),
				createStaticFactor('low', 2, { priority: 0.1 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		const lowAt = result.trace.findIndex((entry) => entry.includes('"low"'))
		const highAt = result.trace.findIndex((entry) => entry.includes('"high"'))
		expect(lowAt).toBeGreaterThanOrEqual(0)
		expect(lowAt).toBeLessThan(highAt)
	})

	it('applies all factors without throwing when a priority is NaN', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createStaticFactor('normal', 1, { priority: 5 }),
				createStaticFactor('nanp', 2, { priority: Number.NaN }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(3)
		expect(result.success).toBe(true)
		expect(result.groups[0]?.factors.every((factor) => factor.applied)).toBe(true)
	})
})

describe('QuantitativeReasoner — sparse range sources', () => {
	it('refuses sparse ranges arrays without reading past holes', () => {
		const first = evaluateSparseRanges()
		expect(first).toEqual([{ cause: 'definition', group: 'g1', factor: 'f1' }])
		const second = evaluateSparseRanges()
		expect(second).toEqual(first)
	})
})

describe('QuantitativeReasoner — sparse groups & factors arrays', () => {
	it('aggregates present entries in a sparse groups array and refuses', () => {
		const groups = sparse<FactorGroup>(3, [
			[0, createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10)])],
			[2, createFactorGroup('g2', 'sum', [createStaticFactor('f2', 20)])],
		])
		const definition = createQuantitativeDefinition('d', 'd', groups)

		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(30)
		expect(result.count).toBe(2)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 1 }])
	})

	it('aggregates present entries in a sparse factors array and refuses', () => {
		const factors = sparse<Factor>(3, [
			[0, createStaticFactor('f1', 10)],
			[2, createStaticFactor('f2', 20)],
		])
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', factors),
		])

		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(30)
		expect(result.groups[0]?.value).toBe(30)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', group: 'g1', index: 1 }])
	})
})

describe('QuantitativeReasoner — what a factor carries', () => {
	const gate = createCheck('age', 'from', 18)
	const definition = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g', 'sum', [
			createStaticFactor('flat', 1, { checks: [gate] }),
			createLookupFactor('state', 'state', { CA: 5 }, { fallback: 2 }),
		]),
	])

	it('records checks on applied factors without reading values for static sources', () => {
		const result = expectQuantitative(reasoner.reason({ age: 20, state: 'CA' }, definition))
		expect(result.groups[0]?.factors).toEqual([
			{
				id: 'flat',
				applied: true,
				value: 1,
				raw: 1,
				fallback: false,
				checks: [{ check: gate, state: 'met', actual: 20 }],
			},
			{ id: 'state', applied: true, value: 5, raw: 5, actual: 'CA', fallback: false },
		])
		expect(Object.keys(result.groups[0]?.factors[0] ?? {})).not.toContain('actual')
	})

	it('records checks on gated factors alongside fallback substitutions', () => {
		const result = expectQuantitative(reasoner.reason({ age: 10, state: 'NY' }, definition))
		expect(result.success).toBe(true)
		expect(result.groups[0]?.factors).toEqual([
			{
				id: 'flat',
				applied: false,
				value: 0,
				fallback: false,
				checks: [{ check: gate, state: 'unmet', actual: 10 }],
			},
			{ id: 'state', applied: true, value: 2, raw: 2, actual: 'NY', fallback: true },
		])
	})

	it('emits no check results for factors declaring no checks', () => {
		const empty = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g', 'sum', [createStaticFactor('flat', 1, { checks: [] })]),
		])
		const result = expectQuantitative(reasoner.reason({}, empty))
		expect(Object.keys(result.groups[0]?.factors[0] ?? {})).not.toContain('checks')
	})
})

describe('QuantitativeReasoner — an injected evaluator that contradicts its contract', () => {
	const check = createCheck('a', 'above', 0)
	const definition = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g', 'sum', [
			createStaticFactor('gated', 10, { checks: [check] }),
			createStaticFactor('kept', 1),
		]),
	])
	const met = { check, state: 'met', actual: 5 }

	it.each([
		['a short batch', []],
		['a long batch', [met, met]],
		['a result with no state', [{ actual: 5 }]],
		['a result that is no record', [null]],
		['no batch at all', undefined],
	])('refuses %s as malformed with factor and group context', (_label, answers) => {
		const evaluator = createBatchEvaluator(() => answers)
		const injected = new QuantitativeReasoner({ evaluator })
		const result = expectQuantitative(injected.reason({ a: 5 }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'malformed', group: 'g', factor: 'gated' }])
		expect(result.value).toBe(1)
	})

	it('surfaces a thrown evaluator error as thrown with its message', () => {
		const evaluator = createBatchEvaluator(() => {
			throw new Error('batch read failed')
		})
		const result = expectQuantitative(
			new QuantitativeReasoner({ evaluator }).reason({ a: 5 }, definition),
		)
		expect(result.refusals).toEqual([
			{ cause: 'thrown', group: 'g', factor: 'gated', message: 'batch read failed' },
		])
		expect(result.value).toBe(1)
	})

	it('refuses group and definition when an aggregator throws', () => {
		const injected = new QuantitativeReasoner({ aggregator: THROWING_AGGREGATOR })
		const result = expectQuantitative(injected.reason({ a: 5 }, definition))
		expect(result.refusals).toEqual([
			{ cause: 'thrown', group: 'g', message: 'no sum' },
			{ cause: 'thrown', message: 'no sum' },
		])
	})
})

describe('QuantitativeReasoner — a part that cannot run refuses, and is never dropped', () => {
	it.each<readonly [string, unknown, object]>([
		['a null factor', null, { index: 0 }],
		['a factor with no id', { name: 'f', source: { origin: 'static', value: 1 } }, { index: 0 }],
	])('refuses malformed factor %s', (_label, factor, located) => {
		const result = runUncheckedFactor(factor)
		expect(result.success).toBe(false)
		expect(result.faults).toEqual([])
		expect(result.refusals).toEqual([{ cause: 'definition', group: 'g', ...located }])
	})

	it.each<readonly [string, object]>([
		['a lookup with no table', { source: { origin: 'lookup', field: 'a' } }],
		['a table entry of text', { source: { origin: 'lookup', field: 'a', table: { x: '1' } } }],
		['a range with no ranges', { source: { origin: 'range', field: 'a' } }],
		['an unknown origin', { source: { origin: 'odd', field: 'a' } }],
		['a source value of text', { source: { origin: 'static', value: '1' } }],
		['a check with no field', { checks: [{ operator: 'above', value: 1 }] }],
		['a check with no value', { checks: [{ field: 'age', operator: 'above' }] }],
		['a transform with no operation', { transforms: [null] }],
		['a boolean operand', { transforms: [{ operation: 'add', operand: true }] }],
		['a null operand', { transforms: [{ operation: 'add', operand: null }] }],
		['an operand of text', { transforms: [{ operation: 'add', operand: '1' }] }],
		['a boolean minimum', { bounds: { minimum: true } }],
		['an array minimum', { bounds: { minimum: [] } }],
		['a record minimum', { bounds: { minimum: {} } }],
		['a null minimum', { bounds: { minimum: null } }],
		['a maximum of text', { bounds: { maximum: '9' } }],
		['an array weight', { weight: [] }],
		['a fallback of text', { fallback: '1' }],
		['a priority of text', { priority: '1' }],
		['an enabled that is no boolean', { enabled: 'no' }],
		['a required that is no boolean', { required: 'no' }],
	])('refuses malformed factor field %s', (_label, part) => {
		const result = runUncheckedFactor({ ...createStaticFactor('f', 1), ...part }, 'average')
		expect(result.success).toBe(false)
		expect(result.faults).toEqual([])
		expect(result.refusals[0]).toEqual({ cause: 'definition', group: 'g', factor: 'f' })
		expect(result.refusals).toHaveLength(1)
	})

	it.each<readonly [string, unknown]>([
		['text', 'zz'],
		['a number', 42],
		['null', null],
		['an array', []],
		['a boolean', true],
	])('refuses a range band whose bounds is %s instead of catching all', (_label, bounds) => {
		const ranges = [
			{ bounds, value: 3 },
			{ bounds: { minimum: 51 }, value: 1 },
		]
		const source = { origin: 'range', field: 'age', ranges }
		const result = runUncheckedFactor({ id: 'f', name: 'f', source })
		expect(result.value).toBe(0)
		expect(result.refusals).toEqual([{ cause: 'definition', group: 'g', factor: 'f' }])
	})

	it('classifies non-text aggregation as definition refusal and unknown text as operator refusal', () => {
		const plain = createStaticFactor('f', 1)
		for (const aggregation of [null, [], {}, 7, true]) {
			expect(runUncheckedFactor(plain, aggregation).refusals).toEqual([
				{ cause: 'definition', group: 'g' },
			])
			expect(runUncheckedFactor(plain, 'sum', aggregation).refusals).toEqual([
				{ cause: 'definition' },
			])
		}
		expect(runUncheckedFactor(plain, 'sum', '').refusals).toEqual([
			{ cause: 'operator', operator: '', actual: Number.NaN },
		])
	})

	it.each<readonly [string, unknown]>([
		['base', '1'],
		['base', null],
		['bounds', []],
		['bounds', { minimum: null }],
		['precision', '2'],
		['precision', null],
		['name', undefined],
	])('refuses a quantitative definition whose %s is %o', (member, value) => {
		const definition = {
			...createQuantitativeDefinition('d', 'd', [
				createFactorGroup('g', 'sum', [createStaticFactor('f', 1)]),
			]),
			[member]: value,
		}
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})

	it.each<readonly [string, unknown]>([
		['base', '1'],
		['base', null],
		['bounds', null],
		['bounds', { maximum: true }],
		['strict', 'no'],
		['enabled', 'no'],
		['name', 7],
	])('refuses a group whose %s is %o', (member, value) => {
		const group = {
			...createFactorGroup('g', 'sum', [createStaticFactor('f', 1)]),
			[member]: value,
		}
		const result = expectQuantitative(
			reasoner.reason({}, createQuantitativeDefinition('d', 'd', [group])),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', group: 'g' }])
	})

	it('routes non-finite numbers to their named refusal cause', () => {
		const nan = runUncheckedFactor(createStaticFactor('f', Number.NaN))
		expect(nan.refusals.map((refusal) => refusal.cause)).toEqual(['value'])
		const open = { ...createStaticFactor('f', 1), bounds: { maximum: Number.POSITIVE_INFINITY } }
		expect(runUncheckedFactor(open).refusals).toEqual([])
	})

	it.each<readonly [string, unknown, object]>([
		['factors that are no list', { id: 'g', factors: 'ab' }, { group: 'g' }],
		['a group with no id', { factors: [] }, { index: 0 }],
	])('refuses malformed group %s', (_label, group, located) => {
		const definition = {
			reasoning: 'quantitative',
			id: 'd',
			name: 'd',
			aggregation: 'sum',
			groups: [group],
		}
		const result = expectQuantitative(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, definition]),
		)
		expect(result.refusals).toEqual([{ cause: 'definition', ...located }])
	})

	it('isolates a post-guard factor throw to that factor refusal alone', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g', 'sum', [createHostileFactor(), createStaticFactor('kept', 1)]),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(result.value).toBe(1)
		expect(result.refusals).toEqual([
			{ cause: 'thrown', group: 'g', factor: 'hostile', message: 'bounds read failed' },
		])
	})
})

describe('QuantitativeReasoner — an operator the engine does not know', () => {
	const plain = createStaticFactor('f', 1)

	it('reports unknown check operator with its field path', () => {
		const checks = [{ field: 'a', operator: 'odd', value: 1 }]
		const result = runUncheckedFactor({ ...plain, checks })
		expect(result.faults).toEqual([])
		expect(result.refusals).toEqual([
			{ cause: 'operator', group: 'g', factor: 'f', operator: 'odd', field: 'a' },
		])
	})

	it.each<
		readonly [
			string,
			NonNullable<Factor['checks']>,
			Record<string, unknown>,
			Record<string, unknown>,
		]
	>([
		[
			'empty any beside an unmet check',
			[createCheck('age', 'from', 18), createCheck('tier', 'any', [])],
			{ age: 10, tier: 'gold' },
			{ cause: 'definition', group: 'g', factor: 'f' },
		],
		[
			'invalid between bounds beside an unmet check',
			[createCheck('age', 'from', 18), createCheck('score', 'between', [10, 5])],
			{ age: 10, score: 7 },
			{ cause: 'definition', group: 'g', factor: 'f' },
		],
		[
			'unknown operator beside an unmet check',
			[
				createCheck('age', 'from', 18),
				invokeUnchecked<ReturnType<typeof createCheck>>(undefined, createCheck, ['a', 'odd', 1]),
			],
			{ age: 10 },
			{ cause: 'operator', group: 'g', factor: 'f', operator: 'odd', field: 'a' },
		],
		[
			'standalone empty any check',
			[createCheck('tier', 'any', [])],
			{ tier: 'gold' },
			{ cause: 'definition', group: 'g', factor: 'f' },
		],
	])('refuses malformed sibling or standalone check %s', (_label, checks, subject, refusal) => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g', 'sum', [createStaticFactor('f', 1, { checks })]),
		])
		expect(reasoner.validate(definition).valid).toBe(false)
		const result = expectQuantitative(reasoner.reason(subject, definition))
		expect(result.success).toBe(false)
		expect(result.faults).toEqual([])
		expect(result.refusals).toEqual([refusal])
	})

	it('reports unknown transform operator', () => {
		const result = runUncheckedFactor({ ...plain, transforms: [{ operation: 'cube' }] })
		expect(result.refusals).toEqual([
			{ cause: 'operator', group: 'g', factor: 'f', operator: 'cube', actual: Number.NaN },
		])
	})

	it('reports unknown group and definition aggregation operators', () => {
		expect(runUncheckedFactor(plain, 'median').refusals[0]).toEqual({
			cause: 'operator',
			group: 'g',
			operator: 'median',
			actual: Number.NaN,
		})
		expect(runUncheckedFactor(plain, 'sum', 'median').refusals).toEqual([
			{ cause: 'operator', operator: 'median', actual: Number.NaN },
		])
	})
})

describe('QuantitativeReasoner — a field source refuses what it cannot read', () => {
	const definition = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'when')]),
	])

	it('rejects a Date field value without coercing it to a timestamp', () => {
		const result = expectQuantitative(reasoner.reason({ when: new Date(2020, 0, 1) }, definition))
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.path)).toEqual(['when'])
	})

	it('refuses a non-numeric string field value', () => {
		const result = expectQuantitative(reasoner.reason({ when: 'not-a-number' }, definition))
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.path)).toEqual(['when'])
	})
})

describe('QuantitativeReasoner — a lookup key is a string, a finite number, or a boolean', () => {
	it('refuses an array field value even when its text matches a lookup key', () => {
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'code', { '1,2': 77 }, { fallback: -1 }),
			]),
		])
		const result = expectQuantitative(reasoner.reason({ code: [1, 2] }, definition))
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.path)).toEqual(['code'])
	})

	it('refuses a plain-object field value on both table hit and miss paths', () => {
		const hitTable = { '[object Object]': 88 }
		const hitDefinition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [
				createLookupFactor('f1', 'code', hitTable, { fallback: -1 }),
			]),
		])
		expect(
			expectQuantitative(reasoner.reason({ code: {} }, hitDefinition)).faults.map(
				(fault) => fault.path,
			),
		).toEqual(['code'])

		const missDefinition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'code', {}, { fallback: -1 })]),
		])
		expect(
			expectQuantitative(reasoner.reason({ code: {} }, missDefinition)).faults.map(
				(fault) => fault.path,
			),
		).toEqual(['code'])
	})
})

describe('QuantitativeReasoner — large lookup table (2000 keys, TRICKY_KEYS mixed in)', () => {
	it('resolves exact hits for several tricky keys and an exact miss, twice, deep-equal', () => {
		const first = evaluateLookupTable()
		expect(first).toEqual({
			genHit: 1500,
			properHit: 100000,
			emojiHit: 100000 + TRICKY_KEYS.indexOf('\u{1F600}'),
			emptyHit: 100000 + TRICKY_KEYS.indexOf(''),
			miss: -1,
		})
		const second = evaluateLookupTable()
		expect(second).toEqual(first)
	})
})

describe('QuantitativeReasoner — precision drift then roundTo', () => {
	it('rounds 1000 factors of 0.1 from raw drift to exactly 100 at definition level', () => {
		const factors = repeatValue(1000, 0.1).map((value, index) =>
			createStaticFactor(`f${index}`, value),
		)
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', factors),
		])
		const result = expectQuantitative(reasoner.reason({}, definition))
		// The group-level value is clamped but NEVER rounded — pin the actual drifted float.
		expect(result.groups[0]?.value).toBe(99.9999999999986)
		expect(result.groups[0]?.value).toBeLessThan(100)
		// roundTo(., 4) at the definition level recovers the exact integer.
		expect(result.value).toBe(100)
		expect(result.success).toBe(true)
	})
})

describe('QuantitativeReasoner — scale: 300 groups × 30 factors, arithmetic series', () => {
	it('sums an arithmetic series of 9000 static factors to the exact formula total, twice', () => {
		const groupCount = 300
		const factorsPerGroup = 30
		const totalCount = groupCount * factorsPerGroup
		const expectedTotal = (totalCount * (totalCount - 1)) / 2

		const first = evaluateScale(groupCount, factorsPerGroup)
		expect(first.value).toBe(expectedTotal)
		expect(first.success).toBe(true)
		expect(first.count).toBe(groupCount)

		const second = evaluateScale(groupCount, factorsPerGroup)
		expect(second.value).toBe(first.value)
		expect(second.count).toBe(first.count)
	})
})

describe('QuantitativeReasoner — empty min/max aggregate over unapplied groups', () => {
	it('reports NaN finite error for a minimum definition over unapplied groups only', () => {
		// The group exists but its sole factor is gated out, so zero groups apply and
		// the minimum aggregation signals "no data" with NaN.
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[
				createFactorGroup('g1', 'sum', [
					createStaticFactor('gated', 5, { checks: [createCheck('missing', 'equals', true)] }),
				]),
			],
			{ aggregation: 'minimum' },
		)
		const result = expectQuantitative(reasoner.reason({}, definition))
		expect(Number.isNaN(result.value)).toBe(true)
		expect(result.success).toBe(false)
		expect(result.count).toBe(0)
		expect(result.groups).toHaveLength(1)
		expect(result.refusals).toContainEqual({ cause: 'value', actual: Number.NaN })
	})
})

describe('QuantitativeReasoner — builder build() output passed to supports/validate/reason', () => {
	const definition = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [createFieldFactor('age', 'age')]),
	])

	it('evaluates built definitions and subjects identically to inline equivalents', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's1', age: 25 }).build()

		expect(reasoner.supports(builtDefinition)).toBe(reasoner.supports(definition))
		expect(reasoner.validate(builtDefinition)).toEqual(reasoner.validate(definition))

		const plainResult = reasoner.reason({ age: 25 }, definition)
		const builtResult = reasoner.reason(builtSubject, builtDefinition)
		expect(builtResult).toEqual(plainResult)
		// Run twice — determinism.
		expect(reasoner.reason(builtSubject, builtDefinition)).toEqual(builtResult)
	})

	it('maps mixed plain and built payloads to positionally identical results', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's2', age: 2 }).build()
		const subjects = [{ age: 1 }, builtSubject]
		const results = subjects.map((subject) => reasoner.reason(subject, builtDefinition))
		const expected = [
			reasoner.reason({ age: 1 }, definition),
			reasoner.reason(builtSubject, definition),
		]
		expect(results).toEqual(expected)
	})
})

describe('QuantitativeReasoner — malformed factor with fallback and non-object source', () => {
	it('refuses cleanly with a definition refusal instead of throwing TypeError', () => {
		const result = runUncheckedFactor({ id: 'bad', fallback: 1, source: null })
		expect(result.success).toBe(false)
		expect(result.refusals).toContainEqual({ cause: 'definition', group: 'g', factor: 'bad' })
	})
})

describe('QuantitativeReasoner — options & trace toggle', () => {
	it('rejects unknown option keys and malformed option values via resolveOptions', () => {
		expect(() => new QuantitativeReasoner(undefined)).not.toThrow()

		for (const badOptions of [
			null,
			{ bogus: true },
			{ id: 123 },
			{ trace: 'false' },
			{ evaluator: {} },
			{ calculator: { id: 'calc' } },
			{ aggregator: { id: 'agg' } },
		]) {
			const error = captureError(() =>
				invokeUnchecked<QuantitativeReasoner>(
					QuantitativeReasoner,
					(input: unknown) => Reflect.construct(QuantitativeReasoner, [input]),
					[badOptions],
				),
			)
			expect(isContractError(error)).toBe(true)
		}
	})

	it('accepts callable objects carrying operator members', () => {
		const reasonerWithCallable = new QuantitativeReasoner({
			aggregator: Object.assign(() => 0, {
				id: 'callable-agg',
				aggregate: (values: readonly number[]) => values.reduce((total, next) => total + next, 0),
			}),
		})
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g1', 'sum', [createStaticFactor('f1', 7)]),
		])
		expect(expectQuantitative(reasonerWithCallable.reason({}, definition)).value).toBe(7)
	})

	it('skips all trace entries when trace is false while keeping scoring and outcome identical', () => {
		const traced = createQuantitativeReasoner({ trace: true })
		const untraced = createQuantitativeReasoner({ trace: false })
		const definition = createQuantitativeDefinition(
			'rich',
			'Rich',
			[
				createFactorGroup(
					'g-active',
					'sum',
					[
						createFieldFactor('age', 'age', {
							checks: [createCheck('licensed', 'equals', true)],
							transforms: [createTransform('multiply', 2)],
							priority: 2,
						}),
						createLookupFactor('region', 'region', { CA: 10 }, { fallback: 3, priority: 1 }),
						createStaticFactor('off-factor', 99, { enabled: false }),
						createFieldFactor('missing', 'missing', { required: true }),
					],
					{ base: 5 },
				),
				createFactorGroup(
					'g-strict',
					'sum',
					[
						createStaticFactor('ok', 1),
						createStaticFactor('gated', 2, { checks: [createCheck('licensed', 'equals', false)] }),
					],
					{ strict: true },
				),
				createFactorGroup('g-disabled', 'sum', [createStaticFactor('x', 50)], { enabled: false }),
				createFactorGroup('g-empty', 'sum', []),
			],
			{
				base: 10,
				shape: objectShape({
					age: numberShape(),
					licensed: { category: 'boolean' },
					region: stringShape(),
				}),
			},
		)
		const subject = { age: '20', licensed: true, region: 'NY' }
		const tracedResult = expectQuantitative(traced.reason(subject, definition))
		const untracedResult = expectQuantitative(untraced.reason(subject, definition))

		expect(tracedResult.trace.length).toBeGreaterThan(0)
		expect(untracedResult.trace).toEqual([])
		expect({ ...untracedResult, trace: tracedResult.trace }).toEqual(tracedResult)

		const nonFiniteDef = createQuantitativeDefinition('nf', 'NF', [], { aggregation: 'minimum' })
		const tracedNaN = expectQuantitative(traced.reason({}, nonFiniteDef))
		const untracedNaN = expectQuantitative(untraced.reason({}, nonFiniteDef))
		expect(tracedNaN.trace.length).toBeGreaterThan(0)
		expect(untracedNaN.trace).toEqual([])
		expect({ ...untracedNaN, trace: tracedNaN.trace }).toEqual(tracedNaN)
	})

	it('evaluates 250 factors cleanly across empty checks and transforms when trace is false', () => {
		const traced = new QuantitativeReasoner({ trace: true })
		const untraced = new QuantitativeReasoner({ trace: false })
		const factors = sequence(250).map((index) =>
			createFieldFactor(`f${index}`, `f${index}`, {
				...(index % 2 === 0 ? { checks: [] } : {}),
				...(index % 3 === 0 ? { transforms: [] } : {}),
				priority: index === 0 ? 10 : 0,
			}),
		)
		const definition = createQuantitativeDefinition('fast250', 'Fast250', [
			createFactorGroup('g1', 'sum', factors),
		])
		const subject = Object.fromEntries(sequence(250).map((index) => [`f${index}`, 1]))
		const tracedResult = expectQuantitative(traced.reason(subject, definition))
		const untracedResult = expectQuantitative(untraced.reason(subject, definition))

		expect(tracedResult.value).toBe(250)
		expect(untracedResult.trace).toEqual([])
		expect({ ...untracedResult, trace: tracedResult.trace }).toEqual(tracedResult)
	})

	it('preserves hostile factor containment on the optimized factor path', () => {
		const untraced = new QuantitativeReasoner({ trace: false })
		const definition = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g', 'sum', [createHostileFactor(), createStaticFactor('kept', 4)]),
		])
		const result = expectQuantitative(untraced.reason({}, definition))
		expect(result.value).toBe(4)
		expect(result.trace).toEqual([])
		expect(result.refusals).toEqual([
			{ cause: 'thrown', group: 'g', factor: 'hostile', message: 'bounds read failed' },
		])
	})

	it('matches trace true and false outcomes when disabled group ids are symbols, null prototypes, or single-read getters', () => {
		const traced = new QuantitativeReasoner({ trace: true })
		const untraced = new QuantitativeReasoner({ trace: false })

		const symbolGroupDef = {
			reasoning: 'quantitative',
			id: 'sym-disabled',
			name: 'Symbol Disabled',
			aggregation: 'sum',
			groups: [
				{
					id: Symbol('hidden-group'),
					aggregation: 'sum',
					factors: [createStaticFactor('x', 50)],
					enabled: false,
				},
				createFactorGroup('live', 'sum', [createStaticFactor('kept', 5)]),
			],
		}
		const tracedSymbol = expectQuantitative(
			invokeUnchecked<ReasonResult>(traced, traced.reason, [{}, symbolGroupDef]),
		)
		const untracedSymbol = expectQuantitative(
			invokeUnchecked<ReasonResult>(untraced, untraced.reason, [{}, symbolGroupDef]),
		)
		expect(tracedSymbol.success).toBe(false)
		expect(tracedSymbol.refusals[0]?.cause).toBe('thrown')
		expect(untracedSymbol.trace).toEqual([])
		expect({ ...untracedSymbol, trace: tracedSymbol.trace }).toEqual(tracedSymbol)

		const nullProtoDef = {
			reasoning: 'quantitative',
			id: 'null-proto-disabled',
			name: 'Null Proto',
			aggregation: 'sum',
			groups: [
				{
					id: Object.create(null),
					aggregation: 'sum',
					factors: [createStaticFactor('x', 50)],
					enabled: false,
				},
				createFactorGroup('live', 'sum', [createStaticFactor('kept', 5)]),
			],
		}
		const tracedNullProto = expectQuantitative(
			invokeUnchecked<ReasonResult>(traced, traced.reason, [{}, nullProtoDef]),
		)
		const untracedNullProto = expectQuantitative(
			invokeUnchecked<ReasonResult>(untraced, untraced.reason, [{}, nullProtoDef]),
		)
		expect(tracedNullProto.success).toBe(false)
		expect(tracedNullProto.refusals[0]?.cause).toBe('thrown')
		expect(untracedNullProto.trace).toEqual([])
		expect({ ...untracedNullProto, trace: tracedNullProto.trace }).toEqual(tracedNullProto)

		const throwingToStringDef = {
			reasoning: 'quantitative',
			id: 'throw-to-string-disabled',
			name: 'Throw ToString',
			aggregation: 'sum',
			groups: [
				{
					id: Object.defineProperty({}, 'toString', {
						value() {
							throw new Error('unstringifiable id')
						},
					}),
					aggregation: 'sum',
					factors: [createStaticFactor('x', 50)],
					enabled: false,
				},
				createFactorGroup('live', 'sum', [createStaticFactor('kept', 5)]),
			],
		}
		const tracedThrowingId = expectQuantitative(
			invokeUnchecked<ReasonResult>(traced, traced.reason, [{}, throwingToStringDef]),
		)
		const untracedThrowingId = expectQuantitative(
			invokeUnchecked<ReasonResult>(untraced, untraced.reason, [{}, throwingToStringDef]),
		)
		expect(tracedThrowingId.success).toBe(false)
		expect(tracedThrowingId.refusals).toEqual([
			{ cause: 'thrown', index: 0, message: 'unstringifiable id' },
		])
		expect(untracedThrowingId.trace).toEqual([])
		expect({ ...untracedThrowingId, trace: tracedThrowingId.trace }).toEqual(tracedThrowingId)

		const getterRuns: readonly QuantitativeReasoner[] = [traced, untraced]
		const results: QuantitativeResult[] = []
		for (const engine of getterRuns) {
			const counter = new ReadCounter()
			const disabledGroup = Object.defineProperty(
				{
					aggregation: 'sum',
					factors: [createStaticFactor('x', 99)],
					enabled: false,
				},
				'id',
				{
					enumerable: true,
					get() {
						counter.increment()
						if (counter.count > 1) throw new Error('group id read twice')
						return 'off-group'
					},
				},
			)
			const result = expectQuantitative(
				invokeUnchecked<ReasonResult>(engine, engine.reason, [
					{},
					{
						reasoning: 'quantitative',
						id: 'getter-group',
						name: 'Getter Group',
						aggregation: 'sum',
						groups: [
							disabledGroup,
							createFactorGroup('live', 'sum', [createStaticFactor('kept', 10)]),
						],
					},
				]),
			)
			expect(counter.count).toBe(1)
			expect(result.success).toBe(true)
			expect(result.value).toBe(10)
			results.push(result)
		}
		expect(results[1]?.trace).toEqual([])
		expect({ ...results[1], trace: results[0]?.trace ?? [] }).toEqual(results[0])
	})

	it('reads disabled factor getter ids at most once across trace true and false', () => {
		const engines: readonly QuantitativeReasoner[] = [
			new QuantitativeReasoner({ trace: true }),
			new QuantitativeReasoner({ trace: false }),
		]
		const results: QuantitativeResult[] = []
		for (const engine of engines) {
			const counter = new ReadCounter()
			const disabledFactor = Object.defineProperty(
				{
					source: { origin: 'static', value: 5 },
					enabled: false,
				},
				'id',
				{
					enumerable: true,
					get() {
						counter.increment()
						if (counter.count > 1) throw new Error('factor id read twice')
						return 'disabled-getter'
					},
				},
			)
			const result = expectQuantitative(
				invokeUnchecked<ReasonResult>(engine, engine.reason, [
					{},
					{
						reasoning: 'quantitative',
						id: 'getter-factor',
						name: 'Getter Factor',
						aggregation: 'sum',
						groups: [
							{
								id: 'g1',
								name: 'G1',
								aggregation: 'sum',
								factors: [disabledFactor, createStaticFactor('kept', 10)],
							},
						],
					},
				]),
			)
			expect(counter.count).toBe(1)
			expect(result.success).toBe(true)
			expect(result.value).toBe(10)
			results.push(result)
		}
		expect(results[1]?.trace).toEqual([])
		expect({ ...results[1], trace: results[0]?.trace ?? [] }).toEqual(results[0])
	})
})

describe('QuantitativeReasoner — deep-frozen validate caching (C4)', () => {
	it('caches validation results for deep-frozen valid, invalid, and shaped definitions', () => {
		const validFrozen = deepFreeze(
			createQuantitativeDefinition(
				'frozen-valid',
				'Frozen Valid',
				[
					createFactorGroup('g1', 'sum', [
						createFieldFactor('age', 'age', { checks: [createCheck('age', 'from', 0)] }),
					]),
				],
				{ shape: objectShape({ age: numberShape() }) },
			),
		)
		const first = reasoner.validate(validFrozen)
		const second = reasoner.validate(validFrozen)
		expect(first.valid).toBe(true)
		expect(second).toBe(first)
		expect(Object.isFrozen(first)).toBe(true)
		expect(Object.isFrozen(first.errors)).toBe(true)
		expect(Object.isFrozen(first.warnings)).toBe(true)

		const invalidFrozen = deepFreeze(createQuantitativeDefinition('frozen-bad', 'Frozen Bad', []))
		const badFirst = reasoner.validate(invalidFrozen)
		const badSecond = reasoner.validate(invalidFrozen)
		expect(badFirst.valid).toBe(false)
		expect(badSecond).toBe(badFirst)
	})

	it('recomputes validation when a mutable or shallow-frozen definition is mutated', () => {
		const mutableFactors = [createStaticFactor('f1', 10)]
		const mutableDef = createQuantitativeDefinition('mutable', 'Mutable', [
			createFactorGroup('g1', 'sum', mutableFactors),
		])
		expect(reasoner.validate(mutableDef).valid).toBe(true)
		mutableFactors.pop()
		const afterMutableEdit = reasoner.validate(mutableDef)
		expect(afterMutableEdit.valid).toBe(false)
		expect(afterMutableEdit.errors).toContain('Group "g1" has no factors')

		const innerFactors = [createStaticFactor('f1', 10)]
		const shallowFrozen = Object.freeze(
			createQuantitativeDefinition('shallow', 'Shallow', [
				createFactorGroup('g1', 'sum', innerFactors),
			]),
		)
		const beforeShallowEdit = reasoner.validate(shallowFrozen)
		expect(beforeShallowEdit.valid).toBe(true)
		innerFactors.length = 0
		const afterShallowEdit = reasoner.validate(shallowFrozen)
		expect(afterShallowEdit.valid).toBe(false)
		expect(afterShallowEdit).not.toBe(beforeShallowEdit)
	})

	it('refuses to cache frozen wrappers carrying getters or non-plain objects', () => {
		const reads = new ReadCounter()
		const getterGroups = [createFactorGroup('g1', 'sum', [createStaticFactor('f1', 1)])]
		const getterDef = Object.defineProperty(
			{
				reasoning: 'quantitative',
				id: 'getter-def',
				name: 'Getter Def',
				aggregation: 'sum',
			},
			'groups',
			{
				enumerable: true,
				get() {
					reads.increment()
					return getterGroups
				},
			},
		)
		Object.freeze(getterDef)
		const first = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [getterDef])
		const second = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [getterDef])
		expect(first.valid).toBe(true)
		expect(second).not.toBe(first)
		expect(reads.count).toBeGreaterThan(2)

		const withMap = deepFreeze(
			createQuantitativeDefinition('with-map', 'With Map', [
				createFactorGroup('g1', 'sum', [
					createStaticFactor('f1', 1, {
						checks: [createCheck('meta', 'equals', Object.freeze(new Map()))],
					}),
				]),
			]),
		)
		const mapFirst = reasoner.validate(withMap)
		const mapSecond = reasoner.validate(withMap)
		expect(mapSecond).not.toBe(mapFirst)
	})

	it('refuses to cache frozen definitions carrying subclassed arrays', () => {
		class SubclassArray extends Array<Factor> {}
		const factors = new SubclassArray()
		factors.push(createStaticFactor('f1', 1))
		const definition = deepFreeze(
			createQuantitativeDefinition('subclass-array', 'Subclass Array', [
				createFactorGroup('g1', 'sum', Object.freeze(factors)),
			]),
		)
		const first = reasoner.validate(definition)
		const second = reasoner.validate(definition)
		expect(first.valid).toBe(true)
		expect(second).not.toBe(first)
	})
})
