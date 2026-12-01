import {
	createAggregator,
	createAtom,
	createBounds,
	createCheck,
	createCompound,
	createConstant,
	createEquation,
	createEvaluator,
	createFact,
	createFactorGroup,
	createFieldFactor,
	createFieldSource,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createLogicalDefinition,
	createLogicalReasoner,
	createLookupFactor,
	createLookupSource,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createRangeFactor,
	createRangeSource,
	createReason,
	createRule,
	createStaticFactor,
	createStaticSource,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createTransform,
	createCalculator,
	createVariable,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { buildStaticDefinition, expectQuantitative } from '../../setup.js'

// The reasons factories, in two families. The VALUE factories: each
// returns a fresh JSON-serializable value with absent optional keys OMITTED
// entirely (so outputs round-trip the exact-record validators — pinned through
// `Object.keys`, the guard round-trip itself lives in integration.test.ts),
// `name` defaulting to the `id`, and an override bag merged LAST (an override
// wins over a default). The ENTITY factories: each `create*` returns a
// WORKING instance behind its interface type, with the default id when no
// options are given and a custom id through the options object. Deep per-class behavior
// lives in the operator / reasoner / orchestrator test files; here each factory
// is proven usable end to end. Operator INJECTION through
// `createQuantitativeReasoner` is exercised in integration.test.ts (scenario 5).

describe('createCheck / createAtom / createCompound — expression factories', () => {
	it('builds the field, operator, and value triple with createCheck', () => {
		expect(createCheck('age', 'from', 18)).toEqual({ field: 'age', operator: 'from', value: 18 })
	})

	it('carries an array field path and any value including null in createCheck', () => {
		expect(createCheck(['address', 'city'], 'equals', null)).toEqual({
			field: ['address', 'city'],
			operator: 'equals',
			value: null,
		})
	})

	it('wraps one check as a leaf expression with createAtom', () => {
		expect(createAtom('age', 'from', 18)).toEqual({
			form: 'atom',
			check: { field: 'age', operator: 'from', value: 18 },
		})
	})

	it('nests operands under a connective with createCompound', () => {
		expect(
			createCompound('and', [createAtom('a', 'equals', true), createAtom('b', 'equals', true)]),
		).toEqual({
			form: 'compound',
			operator: 'and',
			operands: [createAtom('a', 'equals', true), createAtom('b', 'equals', true)],
		})
	})
})

describe('createRule — the rule factory', () => {
	it('defaults name to the id and omits absent optional keys', () => {
		const built = createRule(
			'adult',
			[createAtom('age', 'from', 18)],
			createAtom('adult', 'equals', true),
		)
		expect(built.name).toBe('adult')
		expect(Object.keys(built).sort()).toEqual(['conclusion', 'id', 'name', 'premises'])
	})

	it('merges overrides last — an override wins over a default', () => {
		const built = createRule('adult', [], createAtom('x', 'equals', 1), {
			name: 'Adult rule',
			priority: 5,
			enabled: false,
		})
		expect(built.name).toBe('Adult rule')
		expect(built.priority).toBe(5)
		expect(built.enabled).toBe(false)
	})
})

describe('createTransform / createBounds — factories', () => {
	it('omits the operand key when absent in createTransform', () => {
		expect(createTransform('multiply', 2)).toEqual({ operation: 'multiply', operand: 2 })
		expect(createTransform('round')).toEqual({ operation: 'round' })
		expect(Object.keys(createTransform('round'))).toEqual(['operation'])
	})

	it('omits absent bounds sides in createBounds', () => {
		expect(createBounds(0, 100)).toEqual({ minimum: 0, maximum: 100 })
		expect(createBounds(undefined, 100)).toEqual({ maximum: 100 })
		expect(createBounds(5)).toEqual({ minimum: 5 })
		expect(createBounds()).toEqual({})
		expect(Object.keys(createBounds(undefined, 100))).toEqual(['maximum'])
	})
})

describe('createVariable / createConstant / createOperation / createEquation — symbolic factories', () => {
	it('builds expression leaves with createVariable and createConstant', () => {
		expect(createVariable('x')).toEqual({ form: 'variable', name: 'x' })
		expect(createConstant(42)).toEqual({ form: 'constant', value: 42 })
	})

	it('omits the right key when absent in unary createOperation', () => {
		expect(createOperation('add', createVariable('x'), createConstant(1))).toEqual({
			form: 'operation',
			operator: 'add',
			left: createVariable('x'),
			right: createConstant(1),
		})
		const unary = createOperation('abs', createVariable('x'))
		expect(unary).toEqual({ form: 'operation', operator: 'abs', left: createVariable('x') })
		expect(Object.keys(unary).sort()).toEqual(['form', 'left', 'operator'])
	})

	it('defaults equation name to id and merges overrides in createEquation', () => {
		const built = createEquation('e1', createVariable('x'), createConstant(42), 'x')
		expect(built).toEqual({
			id: 'e1',
			name: 'e1',
			left: createVariable('x'),
			right: createConstant(42),
			target: 'x',
		})
		expect(
			createEquation('e1', createVariable('x'), createConstant(42), 'x', { name: 'Solve x' }).name,
		).toBe('Solve x')
	})
})

describe('createFact / createDeduction — factories', () => {
	it('always sets confidence defaulting to 1 in createFact', () => {
		expect(createFact('f1', 'human', ['socrates'])).toEqual({
			id: 'f1',
			predicate: 'human',
			terms: ['socrates'],
			confidence: 1,
		})
		expect(createFact('f2', 'laysEggs', ['tweety'], 0.9).confidence).toBe(0.9)
	})

	it('defaults deduction name to id and merges overrides in createDeduction', () => {
		const built = createDeduction(
			'mortal',
			[createFact('p1', 'human', ['?x'])],
			createFact('c1', 'mortal', ['?x']),
		)
		expect(built.name).toBe('mortal')
		expect(Object.keys(built).sort()).toEqual(['conclusion', 'id', 'name', 'premises'])
		const overridden = createDeduction('mortal', [], createFact('c1', 'mortal', ['?x']), {
			confidence: 0.8,
			enabled: false,
		})
		expect(overridden.confidence).toBe(0.8)
		expect(overridden.enabled).toBe(false)
	})
})

describe('source factories — the four origins', () => {
	it('assigns matching origins across static, field, lookup, and range source factories', () => {
		expect(createStaticSource(42)).toEqual({ origin: 'static', value: 42 })
		expect(createFieldSource(['profile', 'score'])).toEqual({
			origin: 'field',
			field: ['profile', 'score'],
		})
		expect(createLookupSource('state', { CA: 5 })).toEqual({
			origin: 'lookup',
			field: 'state',
			table: { CA: 5 },
		})
		expect(createRangeSource('age', [{ bounds: { maximum: 25 }, value: 10 }])).toEqual({
			origin: 'range',
			field: 'age',
			ranges: [{ bounds: { maximum: 25 }, value: 10 }],
		})
	})
})

describe('factor factories — one per source origin', () => {
	it('defaults factor name to id, wraps a static source, and omits absent keys in createStaticFactor', () => {
		const built = createStaticFactor('f1', 10)
		expect(built).toEqual({ id: 'f1', name: 'f1', source: { origin: 'static', value: 10 } })
		expect(Object.keys(built).sort()).toEqual(['id', 'name', 'source'])
	})

	it('merges name, weight, priority, and required overrides last in createStaticFactor', () => {
		const built = createStaticFactor('f1', 10, {
			name: 'Base',
			weight: 2,
			priority: 1,
			required: true,
		})
		expect(built.name).toBe('Base')
		expect(built.weight).toBe(2)
		expect(built.priority).toBe(1)
		expect(built.required).toBe(true)
	})

	it('wraps a field source and threads overrides in createFieldFactor', () => {
		const built = createFieldFactor('income', 'income', {
			fallback: 0,
			transforms: [createTransform('round')],
		})
		expect(built.source).toEqual({ origin: 'field', field: 'income' })
		expect(built.fallback).toBe(0)
		expect(built.transforms).toEqual([{ operation: 'round' }])
	})

	it('wraps a lookup source in createLookupFactor', () => {
		const built = createLookupFactor('state', 'state', { CA: 5 }, { fallback: 1 })
		expect(built.source).toEqual({ origin: 'lookup', field: 'state', table: { CA: 5 } })
		expect(built.fallback).toBe(1)
	})

	it('wraps a range source in createRangeFactor', () => {
		const built = createRangeFactor('band', 'age', [{ value: 42 }])
		expect(built.source).toEqual({ origin: 'range', field: 'age', ranges: [{ value: 42 }] })
	})
})

describe('createFactorGroup — the factor-group factory', () => {
	it('defaults name to the id and omits absent optional keys', () => {
		const built = createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10)])
		expect(built.name).toBe('g1')
		expect(built.aggregation).toBe('sum')
		expect(Object.keys(built).sort()).toEqual(['aggregation', 'factors', 'id', 'name'])
	})

	it('merges overrides last (base / bounds / strict / enabled)', () => {
		const built = createFactorGroup('g1', 'product', [], {
			base: 100,
			bounds: createBounds(0, 50),
			strict: true,
			enabled: false,
		})
		expect(built.base).toBe(100)
		expect(built.bounds).toEqual({ minimum: 0, maximum: 50 })
		expect(built.strict).toBe(true)
		expect(built.enabled).toBe(false)
	})
})

describe('definition factories — defaults & overrides', () => {
	it('fixes quantitative reasoning and defaults aggregation to sum in createQuantitativeDefinition', () => {
		const built = createQuantitativeDefinition('risk', 'Risk', [])
		expect(built.reasoning).toBe('quantitative')
		expect(built.aggregation).toBe('sum')
		expect(Object.keys(built).sort()).toEqual(['aggregation', 'groups', 'id', 'name', 'reasoning'])
		expect(
			createQuantitativeDefinition('risk', 'Risk', [], { aggregation: 'product' }).aggregation,
		).toBe('product')
		expect(createQuantitativeDefinition('risk', 'Risk', [], { base: 10, precision: 2 }).base).toBe(
			10,
		)
	})

	it('defaults strategy to forward in createLogicalDefinition', () => {
		const built = createLogicalDefinition('elig', 'Eligibility', [])
		expect(built.reasoning).toBe('logical')
		expect(built.strategy).toBe('forward')
		expect(
			createLogicalDefinition('elig', 'Eligibility', [], { strategy: 'backward' }).strategy,
		).toBe('backward')
		expect(createLogicalDefinition('elig', 'Eligibility', [], { depth: 5 }).depth).toBe(5)
	})

	it('defaults variables to empty object in createSymbolicDefinition', () => {
		const built = createSymbolicDefinition('rate', 'Rate', [])
		expect(built.reasoning).toBe('symbolic')
		expect(built.variables).toEqual({})
		expect(
			createSymbolicDefinition('rate', 'Rate', [], { variables: { pi: 3.14 }, precision: 2 })
				.variables,
		).toEqual({ pi: 3.14 })
	})

	it('defaults strategy to forward in createDeductiveDefinition', () => {
		const built = createDeductiveDefinition('birds', 'Birds', [], [])
		expect(built.reasoning).toBe('deductive')
		expect(built.strategy).toBe('forward')
		expect(built.facts).toEqual([])
		expect(built.deductions).toEqual([])
		expect(
			createDeductiveDefinition('birds', 'Birds', [], [], { strategy: 'backward', depth: 3 }).depth,
		).toBe(3)
	})
})

describe('createEvaluator', () => {
	it('returns a working evaluator with the default id', () => {
		const evaluator = createEvaluator()
		expect(evaluator.id).toBe('evaluator')
		expect(evaluator.evaluate(createCheck('age', 'above', 18), { age: 25 }).state).toBe('met')
	})

	it('honors a custom id', () => {
		expect(createEvaluator({ id: 'custom-eval' }).id).toBe('custom-eval')
	})
})

describe('createCalculator', () => {
	it('returns a working calculator with the default id', () => {
		const calculator = createCalculator()
		expect(calculator.id).toBe('calculator')
		expect(
			calculator.chain(100, [createTransform('add', 50), createTransform('multiply', 2)]),
		).toBe(300)
	})

	it('honors a custom id', () => {
		expect(createCalculator({ id: 'custom-transform' }).id).toBe('custom-transform')
	})
})

describe('createAggregator', () => {
	it('returns a working aggregator with the default id', () => {
		const aggregator = createAggregator()
		expect(aggregator.id).toBe('aggregator')
		expect(aggregator.aggregate([10, 20], 'average', [1, 3])).toBe(17.5)
	})

	it('honors a custom id', () => {
		expect(createAggregator({ id: 'custom-agg' }).id).toBe('custom-agg')
	})
})

describe('create*Reasoner — the four strategies', () => {
	it('reports quantitative reasoning and default id in createQuantitativeReasoner', () => {
		const reasoner = createQuantitativeReasoner()
		expect(reasoner.reasoning).toBe('quantitative')
		expect(reasoner.id).toBe('quantitative')
		expect(createQuantitativeReasoner({ id: 'custom' }).id).toBe('custom')
	})

	it('reports logical reasoning and default id in createLogicalReasoner', () => {
		const reasoner = createLogicalReasoner()
		expect(reasoner.reasoning).toBe('logical')
		expect(reasoner.id).toBe('logical')
		expect(createLogicalReasoner({ id: 'custom' }).id).toBe('custom')
	})

	it('reports symbolic reasoning and default id in createSymbolicReasoner', () => {
		const reasoner = createSymbolicReasoner()
		expect(reasoner.reasoning).toBe('symbolic')
		expect(reasoner.id).toBe('symbolic')
		expect(createSymbolicReasoner({ id: 'custom' }).id).toBe('custom')
	})

	it('reports deductive reasoning and default id in createDeductiveReasoner', () => {
		const reasoner = createDeductiveReasoner()
		expect(reasoner.reasoning).toBe('deductive')
		expect(reasoner.id).toBe('deductive')
		expect(createDeductiveReasoner({ id: 'custom' }).id).toBe('custom')
	})
})

describe('createReason', () => {
	it('returns an empty orchestrator by default', () => {
		const reason = createReason()
		expect(reason.reasoners()).toEqual([])
	})

	it('seeds the registry from options and dispatches end to end', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		expect(reason.supports('quantitative')).toBe(true)
		const result = expectQuantitative(reason.reason({}, buildStaticDefinition()))
		expect(result.value).toBe(42)
		expect(result.success).toBe(true)
		reason.destroy()
	})
})

describe('reasons factories — id semantics & instance independence', () => {
	it('preserves an explicit empty-string id (`??` treats only null / undefined as absent)', () => {
		expect(createEvaluator({ id: '' }).id).toBe('')
		expect(createCalculator({ id: '' }).id).toBe('')
		expect(createAggregator({ id: '' }).id).toBe('')
		expect(createQuantitativeReasoner({ id: '' }).id).toBe('')
		expect(createLogicalReasoner({ id: '' }).id).toBe('')
		expect(createSymbolicReasoner({ id: '' }).id).toBe('')
		expect(createDeductiveReasoner({ id: '' }).id).toBe('')
	})

	it('builds independent working instances when sharing one custom reasoner id', () => {
		const first = createQuantitativeReasoner({ id: 'dup' })
		const second = createQuantitativeReasoner({ id: 'dup' })
		expect(first).not.toBe(second)
		expect(first.id).toBe('dup')
		expect(second.id).toBe('dup')
		expect(expectQuantitative(first.reason({}, buildStaticDefinition('a', 7))).value).toBe(7)
		expect(expectQuantitative(second.reason({}, buildStaticDefinition('b', 9))).value).toBe(9)
	})

	it('builds fresh independent reasoners without mutating a shared default when options are omitted', () => {
		const first = createQuantitativeReasoner()
		const second = createQuantitativeReasoner()
		expect(first).not.toBe(second)
		expect(expectQuantitative(first.reason({}, buildStaticDefinition('x', 3))).value).toBe(3)
		expect(expectQuantitative(second.reason({}, buildStaticDefinition('y', 5))).value).toBe(5)
		// The first still runs correctly AFTER the second ran — no shared mutable state.
		expect(expectQuantitative(first.reason({}, buildStaticDefinition('x2', 11))).value).toBe(11)
	})

	it('keeps custom ids on injected operators and runs end to end', () => {
		const evaluator = createEvaluator({ id: 'e' })
		const calculator = createCalculator({ id: 't' })
		const aggregator = createAggregator({ id: 'a' })
		const reasoner = createQuantitativeReasoner({ id: 'q', evaluator, calculator, aggregator })
		expect(reasoner.id).toBe('q')

		const definition = createQuantitativeDefinition('inj', 'Inj', [
			createFactorGroup('g', 'sum', [
				createFieldFactor('s', 'score', {
					checks: [createCheck('score', 'above', 0)],
					transforms: [createTransform('multiply', 2)],
				}),
			]),
		])
		// score 21 passes the check, doubles to 42 — all three injected operators fire.
		expect(expectQuantitative(reasoner.reason({ score: 21 }, definition)).value).toBe(42)
		expect(evaluator.id).toBe('e')
		expect(calculator.id).toBe('t')
		expect(aggregator.id).toBe('a')
	})
})
