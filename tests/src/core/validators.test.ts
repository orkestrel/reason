import {
	ADVERSARIAL,
	DerivedFactResult,
	ResultGuardFixture,
	selectAccepted as accepted,
	ReadCounter,
	buildExpressionNest,
	buildSymbolicNest,
	deepAddition,
	deepCompound,
	findDepthBoundary,
	createValidatorsUnbrandedBuilder as createUnbrandedBuilder,
	SWEPT_RUNS,
	ADVERSARIAL_VALUE_SUBJECT,
	EXTREME_NUMBERS,
	TRICKY_KEYS,
	readArrayNode,
	sequence,
	sparse,
} from '../../setup.js'
import {
	createAggregator,
	createAtom,
	createBounds,
	createCalculator,
	createCheck,
	createCompound,
	createConstant,
	createEquation,
	createEvaluator,
	createFact,
	createFactorGroup,
	createFieldFactor,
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
	createVariable,
	DEFINITION_BUILDER_BRAND,
	isAggregation,
	isAggregator,
	isBounds,
	isCalculator,
	isChainStrategy,
	isCheck,
	isCheckResult,
	isCheckState,
	isComparable,
	isContractShape,
	isLookupKey,
	isPaddedText,
	isMembership,
	isRange,
	isComparison,
	isDefinition,
	isDefinitionBuilder,
	isEquation,
	isEvaluator,
	isExpression,
	isFact,
	isFactor,
	isFactorGroup,
	isFactorRange,
	isFactorResult,
	isFieldPath,
	isGroupResult,
	isDeduction,
	isDeductiveClearKey,
	isDeductiveDefinition,
	isDeductiveResult,
	isLogicalClearKey,
	isLogicalDefinition,
	isLogicalOperator,
	isLogicalResult,
	isMathOperation,
	isNumberRecord,
	isDeductiveStep,
	isReasoner,
	isReasonRefusal,
	isReasonRefusalCause,
	isRunnableBounds,
	isRunnableCheck,
	isRunnableDeduction,
	isRunnableDefinition,
	isRunnableEquation,
	isRunnableExpression,
	isRunnableFactor,
	isRunnableFactorGroup,
	isRunnableRule,
	isRunnableSymbolicExpression,
	isRunnableTree,
	REASON_REFUSAL_CAUSES,
	isQuantitativeClearKey,
	isQuantitativeDefinition,
	isQuantitativeResult,
	isReasoning,
	isReasonResult,
	isReasonValidationResult,
	isResultFact,
	isRule,
	isRuleResult,
	isSource,
	isSubjectBuilder,
	isSymbolicClearKey,
	isSymbolicDefinition,
	isSymbolicExpression,
	isSymbolicResult,
	isTransform,
	isTrendPoint,
	SUBJECT_BUILDER_BRAND,
} from '@src/core'
import type { FactorSource } from '@src/core'
import {
	GUARD_DEPTH_LIMIT,
	arrayOf,
	isArray,
	isBoolean,
	isFiniteNumber,
	isNumber,
	isObject,
	isRecord,
	isString,
	literalOf,
	objectOf,
	parseJSON,
	seededRandom,
	unionOf,
	whereOf,
} from '@orkestrel/contract'
import { describe, expect, it } from 'vitest'
import { captureError, createHostileValues } from '@orkestrel/test'

// The reasons validators are deep TOTAL guards. Input records are
// exact and use finite-only numeric checks because definitions must survive
// JSON. Result records are open, accept class instances, and follow published
// member types exactly. Every guard survives adversarial junk, including cyclic
// and pathologically deep expression trees contained by `lazyOf` as false,
// never a throw. `Check.value` must be present but may be anything, including
// null or undefined. `Fact.terms` elements are unrestricted.

// The shared adversarial spread — none of these is any reasons shape except
// the empty array, which ONLY isFieldPath accepts (an empty key path); every
// record guard must reject both array probes (records get their own tailored
// near-miss probes per guard).

// The subset of the adversarial values a guard accepts (empty = rejects all).

describe('literal-union guards', () => {
	it('accepts the four strategies in isReasoning and rejects everything else', () => {
		for (const value of ['quantitative', 'logical', 'symbolic', 'deductive']) {
			expect(isReasoning(value)).toBe(true)
		}
		expect(isReasoning('fuzzy')).toBe(false)
		expect(accepted(isReasoning)).toEqual([])
	})

	it('accepts forward and backward only in isChainingStrategy', () => {
		expect(isChainStrategy('forward')).toBe(true)
		expect(isChainStrategy('backward')).toBe(true)
		expect(isChainStrategy('upward')).toBe(false)
		expect(accepted(isChainStrategy)).toEqual([])
	})

	it('accepts all thirteen math operations in isMathOperation and rejects strays', () => {
		const operations = [
			'add',
			'subtract',
			'multiply',
			'divide',
			'percentage',
			'minimum',
			'maximum',
			'average',
			'power',
			'round',
			'ceil',
			'floor',
			'abs',
		]
		for (const value of operations) expect(isMathOperation(value)).toBe(true)
		expect(isMathOperation('modulo')).toBe(false)
		expect(accepted(isMathOperation)).toEqual([])
	})

	it('accepts the five aggregations only in isAggregation', () => {
		for (const value of ['sum', 'product', 'average', 'minimum', 'maximum']) {
			expect(isAggregation(value)).toBe(true)
		}
		expect(isAggregation('median')).toBe(false)
		expect(accepted(isAggregation)).toEqual([])
	})

	it('accepts only the ten comparison operators in isComparison', () => {
		const comparisons = [
			'equals',
			'not',
			'above',
			'below',
			'from',
			'to',
			'any',
			'none',
			'between',
			'outside',
		]
		for (const value of comparisons) expect(isComparison(value)).toBe(true)
		// The comparison vocabulary is the project-wide one-word set.
		expect(isComparison('greaterThan')).toBe(false)
		expect(isComparison('notEquals')).toBe(false)
		expect(accepted(isComparison)).toEqual([])
	})

	it('accepts the five logical connectives only in isLogicalOperator', () => {
		for (const value of ['and', 'or', 'not', 'implies', 'xor']) {
			expect(isLogicalOperator(value)).toBe(true)
		}
		expect(isLogicalOperator('nand')).toBe(false)
		// 'not' doubles as a Comparison — but is still a valid connective here.
		expect(accepted(isLogicalOperator)).toEqual([])
	})
})

describe('isFieldPath / isNumberRecord', () => {
	it('accepts string keys and string arrays including empty in isFieldPath', () => {
		expect(isFieldPath('age')).toBe(true)
		expect(isFieldPath('a.b')).toBe(true)
		expect(isFieldPath(['address', 'city'])).toBe(true)
		expect(isFieldPath([])).toBe(true)
	})

	it('rejects mixed arrays and non-strings in isFieldPath', () => {
		expect(isFieldPath(['a', 1])).toBe(false)
		expect(isFieldPath(42)).toBe(false)
		expect(isFieldPath({ path: 'a' })).toBe(false)
		// Of the adversarial spread only the string and the EMPTY array qualify.
		expect(accepted(isFieldPath)).toEqual(['junk', []])
	})

	it('requires finite-number values on every key in isNumberRecord', () => {
		expect(isNumberRecord({})).toBe(true)
		expect(isNumberRecord({ CA: 1.2, NY: 0.8 })).toBe(true)
		expect(isNumberRecord({ CA: '1.2' })).toBe(false)
		expect(isNumberRecord({ CA: Number.NaN })).toBe(false)
		expect(isNumberRecord({ CA: Number.POSITIVE_INFINITY })).toBe(false)
		expect(accepted(isNumberRecord)).toEqual([])
	})
})

describe('isCheck', () => {
	it('accepts the builder output and any JSON value, and the value key must be PRESENT', () => {
		expect(isCheck(createCheck('age', 'above', 18))).toBe(true)
		expect(isCheck(createCheck('a', 'equals', null))).toBe(true)
		expect(isCheck(createCheck('a', 'any', ['x', 1, null]))).toBe(true)
		expect(isCheck({ field: 'a', operator: 'equals' })).toBe(false)
	})

	it('refuses an expected value that is no JSON value', () => {
		expect(isCheck({ field: 'a', operator: 'equals', value: undefined })).toBe(false)
		expect(isCheck({ field: 'a', operator: 'above', value: Number.NaN })).toBe(false)
		expect(isCheck({ field: 'a', operator: 'equals', value: 1n })).toBe(false)
	})

	it('rejects unknown operators, bad field paths, extra keys, and junk', () => {
		expect(isCheck({ field: 'age', operator: 'over', value: 18 })).toBe(false)
		expect(isCheck({ field: 7, operator: 'equals', value: 18 })).toBe(false)
		expect(isCheck({ field: 'age', operator: 'equals', value: 18, negate: true })).toBe(false)
		expect(accepted(isCheck)).toEqual([])
	})

	it('rejects an own __proto__ key from parsed JSON as an extra key', () => {
		// JSON parsing creates __proto__ as an OWN key (no prototype poisoning),
		// so exact-record semantics see and reject it like any other stray key.
		const hostile = parseJSON(
			'{"field":"a","operator":"equals","value":1,"__proto__":{"polluted":true}}',
		)
		expect(isCheck(hostile)).toBe(false)
	})

	it('ignores symbol-keyed extras during exactness checks on string keys', () => {
		const extra = Symbol('extra')
		expect(isCheck({ ...createCheck('a', 'equals', 1), [extra]: 1 })).toBe(true)
	})
})

describe('isTransform / isBounds / isFactorRange', () => {
	it('accepts operand-less and operand-carrying transforms in isTransform', () => {
		expect(isTransform(createTransform('round'))).toBe(true)
		expect(isTransform(createTransform('multiply', 2))).toBe(true)
	})

	it('rejects non-finite operands, extra keys, and junk in isTransform', () => {
		expect(isTransform({ operation: 'multiply', operand: Number.NaN })).toBe(false)
		expect(isTransform({ operation: 'multiply', by: 2 })).toBe(false)
		expect(isTransform({ operation: 'modulo' })).toBe(false)
		expect(accepted(isTransform)).toEqual([])
	})

	it('accepts empty, one-sided, and two-sided bounds in isBounds', () => {
		expect(isBounds(createBounds())).toBe(true)
		expect(isBounds(createBounds(0))).toBe(true)
		expect(isBounds(createBounds(undefined, 100))).toBe(true)
		expect(isBounds(createBounds(0, 100))).toBe(true)
	})

	it('rejects non-finite sides, extra keys, and junk in isBounds', () => {
		expect(isBounds({ minimum: Number.NaN })).toBe(false)
		expect(isBounds({ minimum: 0, maximum: 100, step: 1 })).toBe(false)
		expect(accepted(isBounds)).toEqual([])
	})

	it('accepts banded and catch-all ranges in isFactorRange', () => {
		expect(isFactorRange({ bounds: { maximum: 25 }, value: 1.5 })).toBe(true)
		expect(isFactorRange({ value: 42 })).toBe(true)
	})

	it('rejects missing values, malformed bounds, and junk in isFactorRange', () => {
		expect(isFactorRange({ bounds: { maximum: 25 } })).toBe(false)
		expect(isFactorRange({ bounds: { maximum: 'high' }, value: 1 })).toBe(false)
		expect(isFactorRange({ value: 42, label: 'x' })).toBe(false)
		expect(accepted(isFactorRange)).toEqual([])
	})
})

describe('isSource', () => {
	it('accepts all four origins (builder round-trip)', () => {
		expect(isSource(createStaticSource(42))).toBe(true)
		expect(isSource({ origin: 'field', field: ['profile', 'score'] })).toBe(true)
		expect(isSource(createLookupSource('state', { CA: 5 }))).toBe(true)
		expect(isSource(createRangeSource('age', [{ bounds: { maximum: 25 }, value: 10 }]))).toBe(true)
	})

	it('rejects an unknown origin, cross-shape mixes, and junk', () => {
		expect(isSource({ origin: 'random' })).toBe(false)
		expect(isSource({ origin: 'static', value: Number.NaN })).toBe(false)
		// An exact record — a static source may not carry a field key.
		expect(isSource({ origin: 'static', value: 42, field: 'age' })).toBe(false)
		expect(isSource({ origin: 'lookup', field: 'state', table: { CA: 'high' } })).toBe(false)
		expect(accepted(isSource)).toEqual([])
	})

	it('narrows a mixed list to the FactorSource members', () => {
		const values: readonly unknown[] = [
			createStaticSource(42),
			{ origin: 'random' },
			createLookupSource('state', { CA: 5 }),
		]
		const sources: readonly FactorSource[] = values.filter(isSource)
		expect(sources.map((source) => source.origin)).toEqual(['static', 'lookup'])
	})
})

describe('isFactor / isFactorGroup', () => {
	it('accepts minimal and full factors in isFactor', () => {
		expect(isFactor(createStaticFactor('f1', 10))).toBe(true)
		expect(
			isFactor(
				createFieldFactor('f2', 'income', {
					description: 'income score',
					fallback: 0,
					checks: [createCheck('income', 'above', 0)],
					transforms: [createTransform('divide', 1000)],
					bounds: createBounds(0, 40),
					weight: 2,
					priority: 1,
					enabled: true,
					required: true,
				}),
			),
		).toBe(true)
	})

	it('rejects missing sources, extra keys, and junk in isFactor', () => {
		expect(isFactor({ id: 'f1', name: 'f1' })).toBe(false)
		expect(isFactor({ ...createStaticFactor('f1', 10), label: 'legacy' })).toBe(false)
		expect(isFactor({ ...createStaticFactor('f1', 10), weight: Number.NaN })).toBe(false)
		expect(accepted(isFactor)).toEqual([])
	})

	it('accepts minimal and overridden groups in isFactorGroup', () => {
		expect(isFactorGroup(createFactorGroup('g1', 'sum', [createStaticFactor('f1', 10)]))).toBe(true)
		expect(
			isFactorGroup(
				createFactorGroup('g1', 'product', [], { base: 1, strict: true, enabled: false }),
			),
		).toBe(true)
	})

	it('rejects bad aggregations, bad factors, extra keys, and junk in isFactorGroup', () => {
		expect(isFactorGroup({ id: 'g1', name: 'g1', aggregation: 'median', factors: [] })).toBe(false)
		expect(
			isFactorGroup({ id: 'g1', name: 'g1', aggregation: 'sum', factors: [{ id: 'broken' }] }),
		).toBe(false)
		expect(isFactorGroup({ ...createFactorGroup('g1', 'sum', []), weight: 1 })).toBe(false)
		expect(accepted(isFactorGroup)).toEqual([])
	})
})

describe('isExpression — recursive through lazyOf', () => {
	it('accepts atoms, compounds, and deeply nested trees', () => {
		expect(isExpression(createAtom('age', 'from', 18))).toBe(true)
		expect(
			isExpression(
				createCompound('and', [createAtom('a', 'equals', 1), createAtom('b', 'equals', 2)]),
			),
		).toBe(true)
		// A 100-deep nest still validates (recursion is depth-tolerant at sane sizes).
		const deep = buildExpressionNest(100)
		expect(isExpression(deep)).toBe(true)
	})

	it('rejects missing operands, unknown forms, extra keys, and junk', () => {
		expect(isExpression({ form: 'compound', operator: 'and' })).toBe(false)
		expect(isExpression({ form: 'chain', operator: 'and', operands: [] })).toBe(false)
		expect(isExpression({ form: 'atom', check: createCheck('a', 'equals', 1), extra: true })).toBe(
			false,
		)
		expect(isExpression(createCompound('and', []))).toBe(true)
		expect(accepted(isExpression)).toEqual([])
	})

	it('contains a CYCLIC expression — false, never a throw', () => {
		const cyclic: Record<string, unknown> = { form: 'compound', operator: 'and' }
		cyclic.operands = [cyclic]
		expect(isExpression(cyclic)).toBe(false)
	})

	it('contains a BEYOND-STACK-BUDGET nest — false, never a RangeError', () => {
		// Recursion is stack-bounded, not unbounded: 100,000 levels of `not`
		// overflow the engine stack; lazyOf contains the overflow as a non-match.
		const deep = buildExpressionNest(100000)
		expect(isExpression(deep)).toBe(false)
	})
})

describe('isRule', () => {
	it('accepts the builder output (with and without overrides)', () => {
		expect(
			isRule(
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			),
		).toBe(true)
		expect(
			isRule(
				createRule('adult', [], createAtom('adult', 'equals', true), {
					priority: 1,
					enabled: false,
				}),
			),
		).toBe(true)
	})

	it('rejects a missing conclusion, a bad premise, extra keys, and junk', () => {
		expect(isRule({ id: 'adult', name: 'adult', premises: [] })).toBe(false)
		expect(
			isRule({
				id: 'r',
				name: 'r',
				premises: [{ bad: true }],
				conclusion: createAtom('x', 'equals', 1),
			}),
		).toBe(false)
		expect(isRule({ ...createRule('r', [], createAtom('x', 'equals', 1)), confidence: 0.5 })).toBe(
			false,
		)
		expect(accepted(isRule)).toEqual([])
	})
})

describe('isSymbolicExpression — recursive through lazyOf', () => {
	it('accepts variables, constants, and nested operations (right optional)', () => {
		expect(isSymbolicExpression(createVariable('x'))).toBe(true)
		expect(isSymbolicExpression(createConstant(42))).toBe(true)
		expect(
			isSymbolicExpression(createOperation('add', createVariable('x'), createConstant(1))),
		).toBe(true)
		expect(isSymbolicExpression(createOperation('abs', createVariable('x')))).toBe(true)
		expect(
			isSymbolicExpression(
				createOperation(
					'add',
					createOperation('multiply', createConstant(2), createVariable('x')),
					createConstant(3),
				),
			),
		).toBe(true)
	})

	it('rejects a non-finite constant, a nameless variable, unknown forms, and junk', () => {
		expect(isSymbolicExpression({ form: 'constant', value: Number.NaN })).toBe(false)
		expect(isSymbolicExpression({ form: 'variable' })).toBe(false)
		expect(
			isSymbolicExpression({
				form: 'operation',
				operator: 'add',
				left: createVariable('x'),
				extra: 1,
			}),
		).toBe(false)
		expect(isSymbolicExpression({ form: 'lambda', name: 'x' })).toBe(false)
		expect(accepted(isSymbolicExpression)).toEqual([])
	})

	it('contains a CYCLIC operation tree — false, never a throw', () => {
		const cyclic: Record<string, unknown> = { form: 'operation', operator: 'add' }
		cyclic.left = cyclic
		expect(isSymbolicExpression(cyclic)).toBe(false)
	})

	it('contains a BEYOND-STACK-BUDGET nest — false, never a RangeError', () => {
		const deep = buildSymbolicNest(100000)
		expect(isSymbolicExpression(deep)).toBe(false)
	})
})

describe('isEquation', () => {
	it('accepts the builder output', () => {
		expect(isEquation(createEquation('e1', createVariable('x'), createConstant(42), 'x'))).toBe(
			true,
		)
		expect(
			isEquation(
				createEquation('e1', createVariable('x'), createConstant(42), 'x', {
					description: 'solve x',
				}),
			),
		).toBe(true)
	})

	it('rejects missing sides, a missing target, extra keys, and junk', () => {
		expect(isEquation({ id: 'e1', name: 'e1', target: 'x' })).toBe(false)
		expect(
			isEquation({ id: 'e1', name: 'e1', left: createVariable('x'), right: createConstant(1) }),
		).toBe(false)
		expect(
			isEquation({
				...createEquation('e1', createVariable('x'), createConstant(1), 'x'),
				label: 'x',
			}),
		).toBe(false)
		expect(accepted(isEquation)).toEqual([])
	})
})

describe('isFact / isDeduction', () => {
	it('accepts mixed unrestricted terms with optional confidence in isFact', () => {
		expect(isFact(createFact('f1', 'human', ['socrates']))).toBe(true)
		expect(isFact({ id: 'f1', predicate: 'has', terms: ['age', 30, null, { deep: true }] })).toBe(
			true,
		)
	})

	it('rejects non-array terms, non-finite confidence, extra keys, and junk in isFact', () => {
		expect(isFact({ id: 'f1', predicate: 'human', terms: 'socrates' })).toBe(false)
		expect(isFact({ id: 'f1', predicate: 'human', terms: [], confidence: Number.NaN })).toBe(false)
		expect(isFact({ ...createFact('f1', 'human', ['x']), arguments: ['x'] })).toBe(false)
		expect(accepted(isFact)).toEqual([])
	})

	it('accepts builder output with and without overrides in isDeduction', () => {
		expect(
			isDeduction(
				createDeduction(
					'mortal',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			),
		).toBe(true)
		expect(
			isDeduction(
				createDeduction('mortal', [], createFact('c1', 'mortal', ['?x']), {
					confidence: 0.8,
					enabled: true,
				}),
			),
		).toBe(true)
	})

	it('rejects missing conclusions, bad premises, extra keys, and junk in isDeduction', () => {
		expect(isDeduction({ id: 'i1', name: 'i1', premises: [] })).toBe(false)
		expect(
			isDeduction({ id: 'i1', name: 'i1', premises: [{}], conclusion: createFact('c', 'p', []) }),
		).toBe(false)
		expect(
			isDeduction({ ...createDeduction('i1', [], createFact('c', 'p', [])), priority: 1 }),
		).toBe(false)
		expect(accepted(isDeduction)).toEqual([])
	})
})

describe('definition guards', () => {
	it('accepts minimal and loaded builder output in isQuantitativeDefinition', () => {
		expect(isQuantitativeDefinition(createQuantitativeDefinition('risk', 'Risk', []))).toBe(true)
		expect(
			isQuantitativeDefinition(
				createQuantitativeDefinition(
					'risk',
					'Risk',
					[createFactorGroup('g1', 'sum', [createStaticFactor('f', 1)])],
					{
						base: 10,
						bounds: createBounds(0, 100),
						precision: 2,
					},
				),
			),
		).toBe(true)
	})

	it('rejects wrong reasoning, missing groups, and extras in isQuantitativeDefinition', () => {
		expect(isQuantitativeDefinition(createLogicalDefinition('x', 'x', []))).toBe(false)
		expect(isQuantitativeDefinition({ reasoning: 'quantitative', id: 'risk' })).toBe(false)
		expect(
			isQuantitativeDefinition({
				...createQuantitativeDefinition('r', 'r', []),
				strategy: 'forward',
			}),
		).toBe(false)
		expect(accepted(isQuantitativeDefinition)).toEqual([])
	})

	it('accepts builder output and rejects drift in isLogicalDefinition', () => {
		expect(isLogicalDefinition(createLogicalDefinition('elig', 'Eligibility', []))).toBe(true)
		expect(
			isLogicalDefinition(
				createLogicalDefinition(
					'elig',
					'Eligibility',
					[createRule('r', [], createAtom('x', 'equals', 1))],
					{
						strategy: 'backward',
						depth: 5,
					},
				),
			),
		).toBe(true)
		expect(isLogicalDefinition({ reasoning: 'logical', id: 'elig' })).toBe(false)
		expect(
			isLogicalDefinition({ ...createLogicalDefinition('e', 'e', []), depth: Number.NaN }),
		).toBe(false)
		expect(accepted(isLogicalDefinition)).toEqual([])
	})

	it('accepts builder output and rejects drift in isSymbolicDefinition', () => {
		expect(isSymbolicDefinition(createSymbolicDefinition('rate', 'Rate', []))).toBe(true)
		expect(
			isSymbolicDefinition(
				createSymbolicDefinition(
					'rate',
					'Rate',
					[createEquation('e1', createVariable('x'), createConstant(1), 'x')],
					{
						variables: { pi: 3.14 },
						precision: 2,
					},
				),
			),
		).toBe(true)
		expect(isSymbolicDefinition({ reasoning: 'symbolic', id: 'rate' })).toBe(false)
		expect(
			isSymbolicDefinition({ ...createSymbolicDefinition('r', 'r', []), variables: { x: 'ten' } }),
		).toBe(false)
		expect(accepted(isSymbolicDefinition)).toEqual([])
	})

	it('accepts builder output and rejects drift in isDeductiveDefinition', () => {
		expect(isDeductiveDefinition(createDeductiveDefinition('birds', 'Birds', [], []))).toBe(true)
		expect(
			isDeductiveDefinition(
				createDeductiveDefinition(
					'birds',
					'Birds',
					[createFact('f1', 'hasFeathers', ['tweety'])],
					[
						createDeduction(
							'i1',
							[createFact('p1', 'hasFeathers', ['?x'])],
							createFact('c1', 'isBird', ['?x']),
						),
					],
					{ strategy: 'backward', depth: 5 },
				),
			),
		).toBe(true)
		expect(isDeductiveDefinition({ reasoning: 'deductive', id: 'birds' })).toBe(false)
		expect(
			isDeductiveDefinition({ ...createDeductiveDefinition('b', 'b', [], []), rules: [] }),
		).toBe(false)
		expect(accepted(isDeductiveDefinition)).toEqual([])
	})

	it('unions the four definition types and rejects a fifth in isDefinition', () => {
		expect(isDefinition(createQuantitativeDefinition('a', 'a', []))).toBe(true)
		expect(isDefinition(createLogicalDefinition('b', 'b', []))).toBe(true)
		expect(isDefinition(createSymbolicDefinition('c', 'c', []))).toBe(true)
		expect(isDefinition(createDeductiveDefinition('d', 'd', [], []))).toBe(true)
		expect(isDefinition({ reasoning: 'quantum', id: 'x', name: 'x' })).toBe(false)
		expect(accepted(isDefinition)).toEqual([])
	})
})

// ── Clearable-key guards ───────────────────────────────────────────────────────
// The four `clear*Definition` signatures and `DefinitionBuilder.clear` narrow a
// caller string through these guards, so each admits exactly its kind's
// optional scalar fields and refuses every required field and every collection.

describe('clearable-key guards', () => {
	it('admits the four optional quantitative fields in isQuantitativeClearKey', () => {
		for (const key of ['description', 'base', 'bounds', 'precision']) {
			expect(isQuantitativeClearKey(key)).toBe(true)
		}
		expect(isQuantitativeClearKey('groups')).toBe(false)
		expect(isQuantitativeClearKey('aggregation')).toBe(false)
		expect(isQuantitativeClearKey('depth')).toBe(false)
		expect(accepted(isQuantitativeClearKey)).toEqual([])
	})

	it('admits description and depth only in isLogicalClearKey', () => {
		expect(isLogicalClearKey('description')).toBe(true)
		expect(isLogicalClearKey('depth')).toBe(true)
		expect(isLogicalClearKey('strategy')).toBe(false)
		expect(isLogicalClearKey('rules')).toBe(false)
		expect(isLogicalClearKey('precision')).toBe(false)
		expect(accepted(isLogicalClearKey)).toEqual([])
	})

	it('admits description and precision only in isSymbolicClearKey', () => {
		expect(isSymbolicClearKey('description')).toBe(true)
		expect(isSymbolicClearKey('precision')).toBe(true)
		expect(isSymbolicClearKey('variables')).toBe(false)
		expect(isSymbolicClearKey('equations')).toBe(false)
		expect(isSymbolicClearKey('depth')).toBe(false)
		expect(accepted(isSymbolicClearKey)).toEqual([])
	})

	it('admits description and depth only in isDeductiveClearKey', () => {
		expect(isDeductiveClearKey('description')).toBe(true)
		expect(isDeductiveClearKey('depth')).toBe(true)
		expect(isDeductiveClearKey('strategy')).toBe(false)
		expect(isDeductiveClearKey('facts')).toBe(false)
		expect(isDeductiveClearKey('precision')).toBe(false)
		expect(accepted(isDeductiveClearKey)).toEqual([])
	})
})

// ── Entity brand guards — isDefinitionBuilder / isSubjectBuilder ────────────────
// A plain subject is an open record whose values may legally be
// functions, so a method-presence check (`typeof value.build === 'function'`)
// is FORGEABLE. These guards check a `unique symbol` brand through `Reflect.get`
// instead — a module-owned symbol cannot be produced by a plain object
// literal (JSON has no symbol keys), so plain data can never forge either
// entity, and the two brands are distinct symbols so neither entity can match
// the other's guard.

describe('isResultFact', () => {
	const sound = { id: 'fact', predicate: 'bird', terms: ['tweety'] }

	it('accepts open facts and follows every published member type', () => {
		expect(isResultFact(sound)).toBe(true)
		expect(isResultFact({ ...sound, note: 'richer' })).toBe(true)
		expect(isResultFact({ ...sound, confidence: Number.POSITIVE_INFINITY })).toBe(true)
		expect(isResultFact({ predicate: 'bird', terms: [] })).toBe(false)
		expect(isResultFact({ id: 'fact', terms: [] })).toBe(false)
		expect(isResultFact({ id: 'fact', predicate: 'bird' })).toBe(false)
		expect(isResultFact({ ...sound, confidence: 'certain' })).toBe(false)
		expect(isResultFact(Object.assign([], sound))).toBe(false)
	})

	it('accepts a class instance satisfying Fact as a result', () => {
		expect(isResultFact(new DerivedFactResult())).toBe(true)
	})
})

describe('isCheckResult', () => {
	const check = { field: 'age', operator: 'from', value: 18 }
	const sound = { check, state: 'met', actual: 42 }

	it('accepts a class instance satisfying CheckResult', () => {
		expect(isCheckResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts the whole open result and checks every required member', () => {
		expect(isCheckResult(sound)).toBe(true)
		expect(isCheckResult({ ...sound, note: 'richer' })).toBe(true)
		expect(isCheckResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		expect(isCheckResult({ state: 'met', actual: 42 })).toBe(false)
		expect(isCheckResult({ check, actual: 42 })).toBe(false)
		expect(isCheckResult({ check, state: 'met' })).toBe(false)
		expect(isCheckResult({ ...sound, check: 1 })).toBe(false)
		expect(isCheckResult({ ...sound, check: { ...check, field: 1 } })).toBe(false)
		expect(isCheckResult({ ...sound, check: { ...check, operator: 1 } })).toBe(false)
		expect(isCheckResult({ ...sound, state: 'yes' })).toBe(false)
		expect(isCheckResult({ ...sound, state: true })).toBe(false)
		expect(isCheckResult(Object.assign([], sound))).toBe(false)
	})

	it('accepts unrestricted actual values, and the operator a run refused', () => {
		for (const actual of [...EXTREME_NUMBERS, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(isCheckResult({ ...sound, actual })).toBe(true)
		}
		expect(isCheckResult({ ...sound, actual: undefined })).toBe(true)
		expect(isCheckResult({ ...sound, check: { ...check, operator: 'odd' } })).toBe(true)
		expect(isCheckResult({ ...sound, check: { field: 'age', operator: 'from' } })).toBe(true)
	})
})

describe('isReasonRefusal', () => {
	const sound = {
		cause: 'comparison',
		path: ['tier'],
		rule: 'r',
		group: 'g',
		factor: 'f',
		equation: 'e',
		deduction: 'i',
		index: 1,
		key: 'score',
		operator: 'above',
		field: ['a', 'b'],
		actual: undefined,
		depth: 10,
		message: 'boom',
	}

	it('accepts every cause alone, and a class instance satisfying ReasonRefusal', () => {
		for (const cause of REASON_REFUSAL_CAUSES) {
			expect(isReasonRefusalCause(cause)).toBe(true)
			expect(isReasonRefusal({ cause })).toBe(true)
		}
		expect(isReasonRefusal(new ResultGuardFixture(sound))).toBe(true)
		expect(isReasonRefusal({ ...sound, note: 'richer' })).toBe(true)
	})

	it('refuses an unknown cause, and checks each member that is present', () => {
		expect(isReasonRefusalCause('tired')).toBe(false)
		expect(isReasonRefusal({})).toBe(false)
		expect(isReasonRefusal({ cause: 'tired' })).toBe(false)
		expect(isReasonRefusal(Object.assign([], sound))).toBe(false)
		for (const member of Object.keys(sound)) {
			const wrong = isReasonRefusal({ ...sound, [member]: false })
			expect([member, wrong]).toEqual([member, member === 'actual'])
		}
	})
})

describe('the runtime guards', () => {
	it('reads a field path, any operator, and any value in isRunnableCheck', () => {
		expect(isRunnableCheck({ field: ['a', 'b'], operator: 'odd', value: undefined })).toBe(true)
		expect(isRunnableCheck({ field: 1, operator: 'above', value: 1 })).toBe(false)
		expect(isRunnableCheck({ field: 'a', value: 1 })).toBe(false)
		expect(isRunnableCheck({ field: 'a', operator: 'above' })).toBe(false)
		expect(isRunnableCheck(null)).toBe(false)
	})

	it('reads each side as any number in isRunnableBounds', () => {
		expect(isRunnableBounds({})).toBe(true)
		expect(isRunnableBounds({ minimum: Number.NaN, maximum: Number.POSITIVE_INFINITY })).toBe(true)
		for (const side of [null, true, '1', [], {}]) {
			expect(isRunnableBounds({ minimum: side })).toBe(false)
			expect(isRunnableBounds({ maximum: side })).toBe(false)
		}
		expect(isRunnableBounds([])).toBe(false)
	})

	it('reads factor group members and defers factors in isRunnableFactorGroup', () => {
		const group = createFactorGroup('g', 'sum', [])
		expect(isRunnableFactorGroup({ ...group, factors: [null], aggregation: 'odd' })).toBe(true)
		for (const part of [{ factors: 'ab' }, { aggregation: null }, { base: '1' }, { strict: 1 }]) {
			expect([part, isRunnableFactorGroup({ ...group, ...part })]).toEqual([part, false])
		}
	})

	it('reads every member in isRunnableRule, isRunnableEquation, and isRunnableDeduction', () => {
		const rule = createRule('r', [createAtom('a', 'from', 1)], createAtom('b', 'equals', true))
		const equation = createEquation('e', createVariable('x'), createConstant(1), 'x')
		const premise = createFact('p', 'a', ['?x'])
		const deduction = createDeduction('d', [premise], createFact('c', 'b', ['?x']))
		expect(isRunnableRule(rule)).toBe(true)
		expect(isRunnableEquation(equation)).toBe(true)
		expect(isRunnableDeduction(deduction)).toBe(true)
		for (const part of [{ name: 1 }, { premises: [] }, { conclusion: 1 }, { enabled: 'no' }]) {
			expect([part, isRunnableRule({ ...rule, ...part })]).toEqual([part, false])
			expect([part, isRunnableDeduction({ ...deduction, ...part })]).toEqual([part, false])
		}
		expect(isRunnableRule({ ...rule, priority: '1' })).toBe(false)
		expect(isRunnableDeduction({ ...deduction, confidence: '1' })).toBe(false)
		for (const part of [{ name: 1 }, { target: 1 }, { left: 1 }, { right: undefined }]) {
			expect([part, isRunnableEquation({ ...equation, ...part })]).toEqual([part, false])
		}
	})

	it('reads definition members per reasoning and leaves parts to guards in isRunnableDefinition', () => {
		for (const { definition } of SWEPT_RUNS) expect(isRunnableDefinition(definition)).toBe(true)
		const tier = createLogicalDefinition('t', 't', [])
		expect(isRunnableDefinition({ ...tier, rules: [null] })).toBe(true)
		expect(isRunnableDefinition({ ...tier, reasoning: 'odd' })).toBe(false)
		expect(isRunnableDefinition({ ...tier, depth: Number.NaN })).toBe(false)
	})

	it('admits shared nodes and refuses cycles or unreadable values in isRunnableTree', () => {
		const shared: unknown[] = []
		const cycle: unknown[] = []
		cycle.push([cycle])
		expect(isRunnableTree([shared, [shared]], readArrayNode)).toBe(true)
		expect(isRunnableTree(cycle, readArrayNode)).toBe(false)
		expect(isRunnableTree([{}], readArrayNode)).toBe(false)
		expect(isRunnableTree([1], readArrayNode)).toBe(false)
		expect(
			isRunnableTree([], () => {
				throw new Error('read failed')
			}),
		).toBe(false)
	})

	it('reads a shared tower once per node in isRunnableTree', () => {
		const tower = sequence(30).reduce<unknown[]>((inner) => [inner, inner], [])
		const reads = new ReadCounter()
		expect(
			isRunnableTree(tower, (node) => {
				reads.increment()
				return readArrayNode(node)
			}),
		).toBe(true)
		expect(reads.count).toBe(31)
	})

	it('reads atoms and compounds at any depth or connective in isRunnableExpression', () => {
		const atom = { form: 'atom', check: { field: 'a', operator: 'equals', value: 1 } }
		const odd = { form: 'compound', operator: 'nand', operands: [atom] }
		expect(isRunnableExpression(deepCompound(10_000, createAtom('a', 'equals', 1)))).toBe(true)
		expect(isRunnableExpression(odd)).toBe(true)
		expect(isRunnableExpression({ form: 'compound', operands: [atom] })).toBe(false)
		expect(isRunnableExpression({ form: 'compound', operator: 'and', operands: 'ab' })).toBe(false)
		expect(isRunnableExpression({ form: 'atom', check: {} })).toBe(false)
		expect(isRunnableExpression(sparse(1, []))).toBe(false)
	})

	it('reads variables, constants, and operations in isRunnableSymbolicExpression', () => {
		const variable = { form: 'variable', name: 'x' }
		const one = createConstant(1)
		const halved = { form: 'operation', operator: 'add', left: variable, right: null }
		expect(isRunnableSymbolicExpression(deepAddition(10_000, one, one))).toBe(true)
		expect(isRunnableSymbolicExpression({ form: 'constant', value: Number.NaN })).toBe(true)
		for (const value of [true, '2', [2], null, undefined]) {
			expect(isRunnableSymbolicExpression({ form: 'constant', value })).toBe(false)
		}
		expect(isRunnableSymbolicExpression({ form: 'variable' })).toBe(false)
		expect(
			isRunnableSymbolicExpression({ form: 'operation', operator: 'modulo', left: variable }),
		).toBe(true)
		expect(isRunnableSymbolicExpression(halved)).toBe(false)
		expect(isRunnableSymbolicExpression({ form: 'operation', left: variable })).toBe(false)
	})

	it('reads each declared factor member in isRunnableFactor', () => {
		const sound = { id: 'f', name: 'f', source: { origin: 'static', value: 1 } }
		expect(isRunnableFactor(sound)).toBe(true)
		expect(isRunnableFactor({ ...sound, weight: Number.NaN, priority: -0 })).toBe(true)
		expect(isRunnableFactor(createFieldFactor('f', ['a', 'b']))).toBe(true)
		expect(isRunnableFactor(createLookupFactor('f', 'a', { x: 1 }))).toBe(true)
		expect(isRunnableFactor(createRangeFactor('f', 'a', [{ value: 1 }]))).toBe(true)
		const odd = { field: 'a', operator: 'odd', value: 1 }
		expect(isRunnableFactor({ ...sound, checks: [odd] })).toBe(true)
		for (const part of [
			{ id: 1 },
			{ name: undefined },
			{ source: { origin: 'lookup', field: 'a', table: { x: '1' } } },
			{ source: { origin: 'lookup', field: 'a', table: [] } },
			{ source: { origin: 'range', field: 'a', ranges: [{ bounds: null, value: 1 }] } },
			{ transforms: [{ operation: 'add', operand: true }] },
			{ bounds: { minimum: [] } },
			{ weight: [] },
			{ source: undefined },
			{ source: { origin: 'static' } },
			{ source: { origin: 'odd', field: 'a' } },
			{ source: { origin: 'field' } },
			{ source: { origin: 'lookup', field: 'a' } },
			{ source: { origin: 'range', field: 'a' } },
			{ source: { origin: 'range', field: 'a', ranges: sparse(1, []) } },
			{ source: { origin: 'range', field: 'a', ranges: [{}] } },
			{ checks: [{}] },
			{ transforms: [{}] },
			{ bounds: null },
		]) {
			expect([part, isRunnableFactor({ ...sound, ...part })]).toEqual([part, false])
		}
	})
})

describe('isFactorResult', () => {
	const sound = { id: 'factor', applied: true, value: 4, fallback: false }

	it('accepts a class instance satisfying FactorResult', () => {
		expect(isFactorResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts open literal and prototype-carrying results and refuses every required-member fault', () => {
		expect(isFactorResult(sound)).toBe(true)
		expect(isFactorResult({ ...sound, note: 'richer' })).toBe(true)
		expect(isFactorResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		for (const member of Object.keys(sound)) {
			expect(isFactorResult({ ...sound, [member]: undefined })).toBe(false)
		}
		expect(isFactorResult({ ...sound, id: 1 })).toBe(false)
		expect(isFactorResult({ ...sound, fallback: 'no' })).toBe(false)
		expect(isFactorResult({ ...sound, applied: 'yes' })).toBe(false)
		expect(isFactorResult({ ...sound, value: '4' })).toBe(false)
		expect(isFactorResult(Object.assign([], sound))).toBe(false)
	})

	it('accepts every number value and absent-or-valid raw and checks', () => {
		for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(isFactorResult({ ...sound, value })).toBe(true)
			expect(isFactorResult({ ...sound, raw: value })).toBe(true)
		}
		expect(isFactorResult({ ...sound, raw: undefined, checks: undefined })).toBe(true)
		expect(isFactorResult({ ...sound, raw: 2, checks: [] })).toBe(true)
		expect(isFactorResult({ ...sound, raw: '2' })).toBe(false)
		expect(isFactorResult({ ...sound, checks: [1] })).toBe(false)
		expect(
			isFactorResult({
				...sound,
				actual: 42n,
				checks: [
					{
						check: { field: 'age', operator: 'from', value: 18 },
						state: 'met',
						actual: 42,
						note: 'nested-extra',
					},
				],
			}),
		).toBe(true)
	})
})

describe('isGroupResult', () => {
	const sound = {
		id: 'group',
		applied: true,
		value: 4,
		factors: [{ id: 'factor', applied: true, value: 4, fallback: false }],
	}

	it('accepts a class instance satisfying GroupResult', () => {
		expect(isGroupResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts open nested results and refuses every required-member fault', () => {
		expect(isGroupResult(sound)).toBe(true)
		expect(isGroupResult({ ...sound, note: 'richer' })).toBe(true)
		expect(
			isGroupResult({ ...sound, factors: [{ ...sound.factors[0], note: 'nested-extra' }] }),
		).toBe(true)
		expect(isGroupResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		expect(isGroupResult({ applied: true, value: 4, factors: [] })).toBe(false)
		expect(isGroupResult({ id: 'group', value: 4, factors: [] })).toBe(false)
		expect(isGroupResult({ id: 'group', applied: true, factors: [] })).toBe(false)
		expect(isGroupResult({ id: 'group', applied: true, value: 4 })).toBe(false)
		expect(isGroupResult({ ...sound, factors: [1] })).toBe(false)
		expect(isGroupResult(Object.assign([], sound))).toBe(false)
	})

	it('accepts non-finite numeric values', () => {
		for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(isGroupResult({ ...sound, value })).toBe(true)
		}
	})
})

describe('isRuleResult', () => {
	const sound = { id: 'rule', state: 'unmet', premises: ['met', 'unmet'], checks: [] }

	it('accepts a class instance satisfying RuleResult', () => {
		expect(isRuleResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts an empty id because RuleResult publishes string, not non-empty string', () => {
		expect(isRuleResult({ ...sound, id: '' })).toBe(true)
	})

	it('accepts open literal and prototype-carrying results and refuses every required-member fault', () => {
		expect(isRuleResult(sound)).toBe(true)
		expect(isRuleResult({ ...sound, note: 'richer' })).toBe(true)
		expect(isRuleResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		expect(isRuleResult({ state: 'met', premises: [], checks: [] })).toBe(false)
		expect(isRuleResult({ id: 'rule', premises: [], checks: [] })).toBe(false)
		expect(isRuleResult({ id: 'rule', state: 'met', checks: [] })).toBe(false)
		expect(isRuleResult({ id: 'rule', state: 'met', premises: [] })).toBe(false)
		expect(isRuleResult({ ...sound, state: true })).toBe(false)
		expect(isRuleResult({ ...sound, premises: [true] })).toBe(false)
		expect(isRuleResult({ ...sound, checks: [{ field: 'age' }] })).toBe(false)
		expect(isRuleResult(Object.assign([], sound))).toBe(false)
	})
})

describe('isDeductiveStep', () => {
	const fact = { id: 'c', predicate: 'bird', terms: ['tweety'] }
	const sound = { fact, deduction: 'bird-rule', premises: [fact] }

	it('accepts a class instance satisfying DeductiveStep, and open members', () => {
		expect(isDeductiveStep(new ResultGuardFixture(sound))).toBe(true)
		expect(isDeductiveStep({ ...sound, note: 'richer', premises: [] })).toBe(true)
	})

	it('refuses every required-member fault', () => {
		for (const member of Object.keys(sound)) {
			expect(isDeductiveStep({ ...sound, [member]: undefined })).toBe(false)
		}
		expect(isDeductiveStep({ ...sound, fact: 'c' })).toBe(false)
		expect(isDeductiveStep({ ...sound, premises: ['c'] })).toBe(false)
		expect(isDeductiveStep({ ...sound, premises: sparse(1, []) })).toBe(false)
		expect(isDeductiveStep(Object.assign([], sound))).toBe(false)
	})
})

describe('isQuantitativeResult', () => {
	const soundFactor = { id: 'factor', applied: true, value: 4, fallback: false }
	const soundGroup = { id: 'group', applied: true, value: 4, factors: [soundFactor] }
	const sound = {
		reasoning: 'quantitative',
		value: 4,
		groups: [soundGroup],
		count: 1,
		success: true,
		trace: ['factor'],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
	}

	it('accepts a class instance satisfying QuantitativeResult', () => {
		expect(isQuantitativeResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts a real engine result and its nested result objects', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const result = reason.reason(
			{ enabled: true },
			createQuantitativeDefinition('real', 'Real', [
				createFactorGroup('group', 'sum', [
					createStaticFactor('factor', 4, { checks: [createCheck('enabled', 'equals', false)] }),
				]),
			]),
		)
		expect(isQuantitativeResult(result)).toBe(true)
		if (!isQuantitativeResult(result)) throw new Error('expected quantitative result')
		expect(isGroupResult(result.groups[0])).toBe(true)
		expect(isFactorResult(result.groups[0]?.factors[0])).toBe(true)
		expect(isCheckResult(result.groups[0]?.factors[0]?.checks?.[0])).toBe(true)
		reason.destroy()
	})

	it('accepts open nested results and refuses every required-member fault', () => {
		expect(isQuantitativeResult(sound)).toBe(true)
		expect(isQuantitativeResult({ ...sound, note: 'richer' })).toBe(true)
		expect(
			isQuantitativeResult({
				...sound,
				groups: [{ ...soundGroup, factors: [{ ...soundFactor, x: 1 }] }],
			}),
		).toBe(true)
		expect(isQuantitativeResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(
			true,
		)
		expect(isQuantitativeResult({ ...sound, reasoning: undefined })).toBe(false)
		expect(isQuantitativeResult({ ...sound, value: undefined })).toBe(false)
		expect(isQuantitativeResult({ ...sound, groups: undefined })).toBe(false)
		expect(isQuantitativeResult({ ...sound, count: undefined })).toBe(false)
		expect(isQuantitativeResult({ ...sound, success: undefined })).toBe(false)
		expect(isQuantitativeResult({ ...sound, trace: undefined })).toBe(false)
		expect(isQuantitativeResult({ ...sound, refusals: undefined })).toBe(false)
		expect(isQuantitativeResult(Object.assign([], sound))).toBe(false)
	})

	it('accepts non-finite numeric value and count members', () => {
		for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(isQuantitativeResult({ ...sound, value })).toBe(true)
			expect(isQuantitativeResult({ ...sound, count: value })).toBe(true)
		}
	})
})

describe('isLogicalResult', () => {
	const sound = {
		reasoning: 'logical',
		conclusion: 'met',
		rules: [{ id: 'adult', state: 'met', premises: ['met'], checks: [] }],
		count: 1,
		success: true,
		trace: ['adult'],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
	}

	it('accepts a class instance satisfying LogicalResult', () => {
		expect(isLogicalResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts a real engine result and its rule result', () => {
		const reason = createReason({ reasoners: [createLogicalReasoner()] })
		const result = reason.reason(
			{ age: 30 },
			createLogicalDefinition('real', 'Real', [
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			]),
		)
		expect(isLogicalResult(result)).toBe(true)
		if (!isLogicalResult(result)) throw new Error('expected logical result')
		expect(isRuleResult(result.rules[0])).toBe(true)
		reason.destroy()
	})

	it('accepts open nested results and refuses every required-member fault', () => {
		expect(isLogicalResult(sound)).toBe(true)
		expect(isLogicalResult({ ...sound, note: 'richer' })).toBe(true)
		expect(
			isLogicalResult({ ...sound, rules: [{ ...sound.rules[0], note: 'nested-extra' }] }),
		).toBe(true)
		expect(isLogicalResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		expect(isLogicalResult({ ...sound, reasoning: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, conclusion: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, conclusion: true })).toBe(false)
		expect(isLogicalResult({ ...sound, repairs: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, defaulted: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, faults: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, rules: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, count: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, success: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, trace: undefined })).toBe(false)
		expect(isLogicalResult({ ...sound, refusals: undefined })).toBe(false)
		expect(isLogicalResult(Object.assign([], sound))).toBe(false)
	})

	it('accepts non-finite count values', () => {
		for (const count of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(isLogicalResult({ ...sound, count })).toBe(true)
		}
	})

	it('accepts valid derived records and refuses malformed derived payloads', () => {
		expect(
			isLogicalResult({ ...sound, derived: { adult: true, tier: 'gold', score: 1, tag: null } }),
		).toBe(true)
		expect(isLogicalResult({ ...sound, derived: Object.freeze(Object.create(null)) })).toBe(true)
		expect(isLogicalResult({ ...sound, derived: null })).toBe(false)
		expect(isLogicalResult({ ...sound, derived: [] })).toBe(false)
		expect(isLogicalResult({ ...sound, derived: { bad: {} } })).toBe(false)
		expect(isLogicalResult({ ...sound, derived: { bad: Number.NaN } })).toBe(false)
	})
})

describe('isSymbolicResult', () => {
	const sound = {
		reasoning: 'symbolic',
		solutions: { x: 4 },
		bindings: { y: 1 },
		success: true,
		trace: ['x'],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
	}

	it('accepts a class instance satisfying SymbolicResult', () => {
		expect(isSymbolicResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts a real engine result', () => {
		const reason = createReason({ reasoners: [createSymbolicReasoner()] })
		const result = reason.reason(
			{},
			createSymbolicDefinition('real', 'Real', [
				createEquation('x', createVariable('x'), createConstant(4), 'x'),
			]),
		)
		expect(isSymbolicResult(result)).toBe(true)
		reason.destroy()
	})

	it('accepts open prototype-carrying results and solutions with arbitrary numeric keys', () => {
		const solutions = Object.assign(Object.create({ inherited: 'ignored' }), {
			...Object.fromEntries(TRICKY_KEYS.map((key) => [key, 1])),
			nan: Number.NaN,
			infinite: Number.POSITIVE_INFINITY,
		})
		expect(isSymbolicResult({ ...sound, solutions })).toBe(true)
		expect(isSymbolicResult({ ...sound, note: 'richer' })).toBe(true)
		expect(isSymbolicResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		expect(isSymbolicResult({ ...sound, reasoning: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, solutions: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, bindings: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, bindings: { y: '1' } })).toBe(false)
		expect(isSymbolicResult({ ...sound, success: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, trace: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, refusals: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, faults: undefined })).toBe(false)
		expect(isSymbolicResult({ ...sound, solutions: { x: '4' } })).toBe(false)
		expect(isSymbolicResult({ ...sound, solutions: Object.assign([], { x: 4 }) })).toBe(false)
		expect(isSymbolicResult(Object.assign([], sound))).toBe(false)
	})

	it('rejects a non-enumerable non-number solution member', () => {
		const solutions = Object.defineProperty({}, 'bad', { value: 'not-a-number' })
		expect(isSymbolicResult({ ...sound, solutions })).toBe(false)
	})
})

describe('isDeductiveResult', () => {
	const sound = {
		reasoning: 'deductive',
		derived: [{ id: 'f1', predicate: 'bird', terms: ['tweety'] }],
		success: true,
		trace: ['bird'],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
	}

	it('accepts a class instance satisfying DeductiveResult', () => {
		expect(isDeductiveResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('accepts a real engine result and its proof', () => {
		const reason = createReason({ reasoners: [createDeductiveReasoner()] })
		const result = reason.reason(
			{},
			createDeductiveDefinition(
				'real',
				'Real',
				[createFact('feathers', 'feathers', ['tweety'])],
				[
					createDeduction(
						'bird-rule',
						[createFact('premise', 'feathers', ['?x'])],
						createFact('bird', 'bird', ['?x']),
					),
				],
				{ strategy: 'backward' },
			),
		)
		expect(isDeductiveResult(result)).toBe(true)
		if (!isDeductiveResult(result)) throw new Error('expected deductive result')
		expect(result.proof?.map((step) => isDeductiveStep(step))).toEqual([true])
		reason.destroy()
	})

	it('accepts open derived facts, class instances, and every numeric confidence', () => {
		expect(isDeductiveResult(sound)).toBe(true)
		expect(isDeductiveResult({ ...sound, note: 'richer' })).toBe(true)
		expect(isDeductiveResult(Object.assign(Object.create({ inherited: true }), sound))).toBe(true)
		const step = { fact: sound.derived[0], deduction: 'bird-rule', premises: [] }
		expect(isDeductiveResult({ ...sound, proof: [step] })).toBe(true)
		expect(isDeductiveResult({ ...sound, proof: [] })).toBe(true)
		expect(isDeductiveResult({ ...sound, proof: undefined })).toBe(true)
		expect(isDeductiveResult({ ...sound, derived: [{ ...sound.derived[0], note: 'extra' }] })).toBe(
			true,
		)
		expect(isDeductiveResult({ ...sound, derived: [new DerivedFactResult()] })).toBe(true)
		expect(
			isDeductiveResult({
				...sound,
				derived: [{ ...sound.derived[0], confidence: Number.POSITIVE_INFINITY }],
			}),
		).toBe(true)
		expect(isDeductiveResult({ ...sound, reasoning: undefined })).toBe(false)
		expect(isDeductiveResult({ ...sound, derived: undefined })).toBe(false)
		expect(isDeductiveResult({ ...sound, success: undefined })).toBe(false)
		expect(isDeductiveResult({ ...sound, trace: undefined })).toBe(false)
		expect(isDeductiveResult({ ...sound, refusals: undefined })).toBe(false)
		expect(isDeductiveResult({ ...sound, faults: undefined })).toBe(false)
		expect(isDeductiveResult({ ...sound, proof: step })).toBe(false)
		expect(isDeductiveResult({ ...sound, proof: [{ ...step, premises: undefined }] })).toBe(false)
		expect(isDeductiveResult(Object.assign([], sound))).toBe(false)
	})
})

describe('isReasonResult', () => {
	it('accepts a class instance satisfying ReasonResult', () => {
		expect(
			isReasonResult(
				new ResultGuardFixture({
					reasoning: 'symbolic',
					solutions: {},
					bindings: {},
					success: true,
					trace: [],
					refusals: [],
					faults: [],
					repairs: [],
					defaulted: [],
				}),
			),
		).toBe(true)
	})

	it('accepts each complete arm with extras and rejects partial or unknown arms', () => {
		expect(
			isReasonResult({
				reasoning: 'quantitative',
				value: 0,
				groups: [],
				count: 0,
				success: true,
				trace: [],
				refusals: [],
				faults: [],
				repairs: [],
				defaulted: [],
				note: 'richer',
			}),
		).toBe(true)
		expect(
			isReasonResult({
				reasoning: 'logical',
				conclusion: 'unmet',
				rules: [],
				count: 0,
				success: true,
				trace: [],
				refusals: [],
				faults: [],
				repairs: [],
				defaulted: [],
			}),
		).toBe(true)
		expect(
			isReasonResult({
				reasoning: 'symbolic',
				solutions: {},
				bindings: {},
				success: true,
				trace: [],
				refusals: [],
				faults: [],
				repairs: [],
				defaulted: [],
			}),
		).toBe(true)
		expect(
			isReasonResult({
				reasoning: 'deductive',
				derived: [],
				success: true,
				trace: [],
				refusals: [],
				faults: [],
				repairs: [],
				defaulted: [],
			}),
		).toBe(true)
		expect(isReasonResult({ reasoning: 'logical' })).toBe(false)
		expect(isReasonResult({ reasoning: 'unknown' })).toBe(false)
		expect(isReasonResult([])).toBe(false)
	})

	it('keeps every result guard total for hostile and repository adversarial values', () => {
		for (const guard of [
			isResultFact,
			isCheckResult,
			isFactorResult,
			isGroupResult,
			isRuleResult,
			isReasonRefusal,
			isDeductiveStep,
			isRunnableCheck,
			isRunnableExpression,
			isRunnableSymbolicExpression,
			isRunnableFactor,
			isRunnableFactorGroup,
			isRunnableRule,
			isRunnableEquation,
			isRunnableDeduction,
			isRunnableDefinition,
			isQuantitativeResult,
			isLogicalResult,
			isSymbolicResult,
			isDeductiveResult,
			isReasonResult,
			isReasonValidationResult,
		]) {
			const hostileReads = new ReadCounter()
			const hostile = new Proxy(
				{},
				{
					get() {
						hostileReads.increment()
						throw new Error('hostile getter')
					},
				},
			)
			const values = [
				hostile,
				...createHostileValues(),
				ADVERSARIAL_VALUE_SUBJECT,
				...EXTREME_NUMBERS,
				...TRICKY_KEYS.map((key) => ({ [key]: key })),
			]
			for (const [index, value] of values.entries()) {
				expect(guard(value), `${guard.name} on value ${index}`).toBe(false)
				expect(captureError(() => guard(value))).toBeUndefined()
			}
			// The trap must have run for THIS guard, or its totality was never exercised.
			expect(hostileReads.count).toBeGreaterThan(0)
		}
	})
})

describe('isReasonValidationResult', () => {
	const sound = { valid: true, errors: [], warnings: [] }

	it('accepts an open ReasonValidationResult', () => {
		expect(isReasonValidationResult(sound)).toBe(true)
		expect(isReasonValidationResult({ ...sound, note: 'richer' })).toBe(true)
	})

	it('accepts a class instance satisfying ReasonValidationResult', () => {
		expect(isReasonValidationResult(new ResultGuardFixture(sound))).toBe(true)
	})

	it('rejects every required-member fault', () => {
		expect(isReasonValidationResult({ errors: [], warnings: [] })).toBe(false)
		expect(isReasonValidationResult({ valid: true, warnings: [] })).toBe(false)
		expect(isReasonValidationResult({ valid: true, errors: [] })).toBe(false)
		expect(isReasonValidationResult({ ...sound, valid: 'yes' })).toBe(false)
		expect(isReasonValidationResult({ ...sound, errors: [1] })).toBe(false)
		expect(isReasonValidationResult({ ...sound, warnings: [1] })).toBe(false)
		expect(isReasonValidationResult(Object.assign([], sound))).toBe(false)
	})

	it('accepts a real engine validation result', () => {
		const reason = createReason({ reasoners: [createDeductiveReasoner()] })
		const result = reason.validate(
			createDeductiveDefinition(
				'real',
				'Real',
				[createFact('feathers', 'feathers', ['tweety'])],
				[
					createDeduction(
						'bird-rule',
						[createFact('premise', 'feathers', ['?x'])],
						createFact('bird', 'bird', ['?x']),
					),
				],
				{ strategy: 'backward' },
			),
		)
		expect(isReasonValidationResult(result)).toBe(true)
		reason.destroy()
	})

	it('rejects adversarial values', () => {
		for (const value of [...ADVERSARIAL, ADVERSARIAL_VALUE_SUBJECT]) {
			expect(isReasonValidationResult(value)).toBe(false)
		}
	})
})

describe('isDefinitionBuilder / isSubjectBuilder — entity brand guards', () => {
	it('accepts only DEFINITION_BUILDER_BRAND === true in isDefinitionBuilder', () => {
		expect(isDefinitionBuilder({ [DEFINITION_BUILDER_BRAND]: true })).toBe(true)
		expect(isDefinitionBuilder({ [DEFINITION_BUILDER_BRAND]: false })).toBe(false)
		expect(isDefinitionBuilder({})).toBe(false)
		// Plain definition DATA is not the entity — the guard is brand-based, not shape-based.
		expect(isDefinitionBuilder(createQuantitativeDefinition('r', 'R', []))).toBe(false)
		expect(accepted(isDefinitionBuilder)).toEqual([])
	})

	it('accepts only SUBJECT_BUILDER_BRAND === true in isSubjectBuilder', () => {
		expect(isSubjectBuilder({ [SUBJECT_BUILDER_BRAND]: true })).toBe(true)
		expect(isSubjectBuilder({ [SUBJECT_BUILDER_BRAND]: false })).toBe(false)
		expect(isSubjectBuilder({})).toBe(false)
		// Plain subject DATA is not the entity — the guard is brand-based, not shape-based.
		expect(isSubjectBuilder({ id: 's1', age: 30 })).toBe(false)
		expect(accepted(isSubjectBuilder)).toEqual([])
	})

	it('keeps builder brands distinct across entity guards', () => {
		expect(isDefinitionBuilder({ [SUBJECT_BUILDER_BRAND]: true })).toBe(false)
		expect(isSubjectBuilder({ [DEFINITION_BUILDER_BRAND]: true })).toBe(false)
	})

	it('rejects a forged record with a build field and string-keyed brand', () => {
		// The forge-negative: JSON data can carry a `build` field (a subject legally
		// may) and string keys resembling the brand's Symbol description, but never
		// the actual `unique symbol` key — so neither guard is fooled.
		const forged = createUnbrandedBuilder()
		expect(isDefinitionBuilder(forged)).toBe(false)
		expect(isSubjectBuilder(forged)).toBe(false)
	})
})

// ── Recursion-depth boundary, numeric extremes & adversarial keys ─────────────
// The deep hardening pass: a binary-search sweep locating the EXACT
// depth where the two lazyOf-recursive guards flip true → false (contained by
// `GUARD_DEPTH_LIMIT` / stack containment — never a RangeError), a cycle buried deep in an otherwise
// valid tree, a symbolic cycle through the RIGHT operand, the numeric-field guards
// across signed-zero / safe-integer / subnormal extremes, and adversarial /
// unicode record keys against the exact-record guarantee. Nests are built
// ITERATIVELY so the test's OWN stack cannot overflow — only the guard recurses.

describe('recursion-depth boundary — isExpression / isSymbolicExpression', () => {
	it('accepts a modest nest, rejects a beyond-stack nest, and never throws', () => {
		expect(isExpression(buildExpressionNest(100))).toBe(true)
		expect(isExpression(buildExpressionNest(100000))).toBe(false)
		expect(isSymbolicExpression(buildSymbolicNest(100))).toBe(true)
		expect(isSymbolicExpression(buildSymbolicNest(100000))).toBe(false)
		// Containment, not a thrown RangeError (lazyOf catches the overflow).
		expect(captureError(() => isExpression(buildExpressionNest(100000)))).toBeUndefined()
		expect(captureError(() => isSymbolicExpression(buildSymbolicNest(100000)))).toBeUndefined()
	})

	it('binary-searches the exact depth where isExpression flips true → false', () => {
		expect(isExpression(buildExpressionNest(100))).toBe(true)
		expect(isExpression(buildExpressionNest(100000))).toBe(false)
		const [low, high] = findDepthBoundary(100, 100000, buildExpressionNest, isExpression)
		// A single adjacent boundary inside the probed window: `low` is the deepest
		// accepted, `high === low + 1` the shallowest rejected.
		expect(high).toBe(low + 1)
		expect(low).toBeGreaterThanOrEqual(100)
		expect(high).toBeLessThanOrEqual(100000)
		// Re-confirm the WINDOW after the sweep, never depths near the flip: the
		// boundary is the engine's stack budget, and JIT re-tiering during the
		// sweep resizes frames — a depth that rejected mid-search can validate
		// afterward, so only the probed window's edges are contract. The
		// known-true floor still validates and the known-false ceiling still
		// rejects post-warm-up.
		expect(isExpression(buildExpressionNest(100))).toBe(true)
		expect(isExpression(buildExpressionNest(100000))).toBe(false)
	})

	it('binary-searches the exact depth where isSymbolicExpression flips true → false', () => {
		expect(isSymbolicExpression(buildSymbolicNest(100))).toBe(true)
		expect(isSymbolicExpression(buildSymbolicNest(100000))).toBe(false)
		const [low, high] = findDepthBoundary(100, 100000, buildSymbolicNest, isSymbolicExpression)
		expect(high).toBe(low + 1)
		expect(low).toBeGreaterThanOrEqual(100)
		expect(high).toBeLessThanOrEqual(100000)
		// Same post-sweep re-confirmation as the expression sweep: window edges
		// only — near-flip margins drift with JIT re-tiering and are unsound to pin.
		expect(isSymbolicExpression(buildSymbolicNest(100))).toBe(true)
		expect(isSymbolicExpression(buildSymbolicNest(100000))).toBe(false)
	})

	it('never throws a RangeError at any probed depth (both guards)', () => {
		for (const depth of [1, 50, 100, 500, 1000, 2000, 5000, 20000, 100000]) {
			expect(captureError(() => isExpression(buildExpressionNest(depth)))).toBeUndefined()
			expect(captureError(() => isSymbolicExpression(buildSymbolicNest(depth)))).toBeUndefined()
		}
	})

	it('enforces GUARD_DEPTH_LIMIT deterministically at 512 across both recursive guards', () => {
		expect(GUARD_DEPTH_LIMIT).toBe(512)
		expect(isExpression(buildExpressionNest(100))).toBe(true)
		expect(isExpression(buildExpressionNest(100000))).toBe(false)
		expect(isExpression(buildExpressionNest(GUARD_DEPTH_LIMIT))).toBe(true)
		expect(isExpression(buildExpressionNest(GUARD_DEPTH_LIMIT + 1))).toBe(false)
		expect(isSymbolicExpression(buildSymbolicNest(GUARD_DEPTH_LIMIT))).toBe(true)
		expect(isSymbolicExpression(buildSymbolicNest(GUARD_DEPTH_LIMIT + 1))).toBe(false)
		let alternating = createVariable('x')
		for (let i = 0; i < GUARD_DEPTH_LIMIT + 1; i += 1) {
			alternating =
				i % 2 === 0
					? createOperation('add', alternating, createConstant(1))
					: createOperation('add', createConstant(1), alternating)
		}
		expect(isSymbolicExpression(alternating)).toBe(false)
	})

	it('rejects a cycle buried DEEP inside an otherwise-valid expression tree', () => {
		const cyclic: Record<string, unknown> = { form: 'compound', operator: 'and' }
		cyclic.operands = [cyclic]
		// Wrap the cyclic node under 50 valid compound layers — the cycle is not at root.
		const deep = sequence(50).reduce<unknown>(
			(child) => ({ form: 'compound', operator: 'and', operands: [child] }),
			cyclic,
		)
		expect(isExpression(deep)).toBe(false)
		expect(captureError(() => isExpression(deep))).toBeUndefined()
	})

	it('rejects a symbolic operation cyclic through RIGHT (existing coverage is LEFT only)', () => {
		const cyclic: Record<string, unknown> = {
			form: 'operation',
			operator: 'add',
			left: createConstant(1),
		}
		cyclic.right = cyclic
		expect(isSymbolicExpression(cyclic)).toBe(false)
		expect(captureError(() => isSymbolicExpression(cyclic))).toBeUndefined()
	})
})

describe('numeric-field guards — signed zero, safe-integer & subnormal extremes', () => {
	it('accepts -0, MAX/MIN_SAFE_INTEGER, and smallest subnormal finite values', () => {
		for (const value of [-0, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, Number.MIN_VALUE]) {
			expect(isBounds({ minimum: value, maximum: value })).toBe(true)
			expect(isTransform({ operation: 'multiply', operand: value })).toBe(true)
			expect(isFactorRange({ value })).toBe(true)
			expect(isNumberRecord({ k: value })).toBe(true)
			expect(isSource({ origin: 'static', value })).toBe(true)
			expect(isFactor({ ...createStaticFactor('f', 1), weight: value })).toBe(true)
		}
	})

	it('rejects NaN and Infinity on every numeric field', () => {
		for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(isBounds({ minimum: value })).toBe(false)
			expect(isTransform({ operation: 'multiply', operand: value })).toBe(false)
			expect(isFactorRange({ value })).toBe(false)
			expect(isNumberRecord({ k: value })).toBe(false)
			expect(isSource({ origin: 'static', value })).toBe(false)
			expect(isFactor({ ...createStaticFactor('f', 1), weight: value })).toBe(false)
		}
	})
})

describe('adversarial record keys — prototype names, unicode & exactness', () => {
	it('accepts adversarial and unicode own keys in isNumberRecord', () => {
		const record: Record<string, unknown> = {}
		for (const key of TRICKY_KEYS) record[key] = 1
		expect(isNumberRecord(record)).toBe(true)
	})

	it('treats an own __proto__ key on Object.create(null) as a stray on exact-record guards', () => {
		// A null-prototype object has no __proto__ setter, so the assignment creates a
		// plain OWN data key — exact-record semantics see it and reject it as extra.
		const hostile: Record<string, unknown> = Object.create(null)
		hostile['operation'] = 'multiply'
		hostile['__proto__'] = 5
		expect(Object.hasOwn(hostile, '__proto__')).toBe(true)
		expect(isTransform(hostile)).toBe(false)
	})

	it('rejects surrogate-pair and combining unicode extra keys during exactness checks', () => {
		expect(isTransform({ operation: 'multiply', ['\u{1F600}']: 1 })).toBe(false)
		expect(isBounds({ minimum: 0, é: 1 })).toBe(false)
	})

	it('ignores symbol extra keys while rejecting string tricky extras', () => {
		const extra = Symbol('x')
		expect(isBounds({ minimum: 0, [extra]: 1 })).toBe(true)
		expect(isBounds({ minimum: 0, ['a.b']: 1 })).toBe(false)
	})
})

describe('isFieldPath — long arrays & adversarial segments', () => {
	it('accepts a very long all-string array', () => {
		const long = sequence(2000).map((index) => `k${index}`)
		expect(isFieldPath(long)).toBe(true)
	})

	it('rejects an array carrying a non-string element (number or null)', () => {
		expect(isFieldPath([...sequence(500).map(String), 7])).toBe(false)
		expect(isFieldPath([...sequence(100).map(String), null])).toBe(false)
	})

	it('accepts adversarial / unicode strings as path segments', () => {
		expect(isFieldPath([...TRICKY_KEYS])).toBe(true)
	})
})

describe('isCheckState', () => {
	it('accepts the three states and nothing else', () => {
		expect(isCheckState('met')).toBe(true)
		expect(isCheckState('unmet')).toBe(true)
		expect(isCheckState('unread')).toBe(true)
		expect(isCheckState(true)).toBe(false)
		expect(isCheckState('MET')).toBe(false)
		expect(isCheckState(undefined)).toBe(false)
	})
})

describe('isLookupKey', () => {
	it('accepts a finite number, a string, or a boolean', () => {
		expect(isLookupKey(0)).toBe(true)
		expect(isLookupKey('')).toBe(true)
		expect(isLookupKey(false)).toBe(true)
	})

	it('refuses everything else, null and the non-finite numbers included', () => {
		expect(isLookupKey(null)).toBe(false)
		expect(isLookupKey(Number.NaN)).toBe(false)
		expect(isLookupKey(Number.POSITIVE_INFINITY)).toBe(false)
		expect(isLookupKey(undefined)).toBe(false)
		expect(isLookupKey({})).toBe(false)
	})
})

describe('isComparable', () => {
	it('accepts a lookup key or null', () => {
		expect(isComparable(0)).toBe(true)
		expect(isComparable(-1.5)).toBe(true)
		expect(isComparable('')).toBe(true)
		expect(isComparable(false)).toBe(true)
		expect(isComparable(null)).toBe(true)
	})

	it('refuses everything else, the non-finite numbers included', () => {
		expect(isComparable(Number.NaN)).toBe(false)
		expect(isComparable(Number.POSITIVE_INFINITY)).toBe(false)
		expect(isComparable(undefined)).toBe(false)
		expect(isComparable({})).toBe(false)
		expect(isComparable([1])).toBe(false)
	})
})

describe('isPaddedText', () => {
	it('is a string that is blank or differs from its trim', () => {
		expect(isPaddedText('')).toBe(true)
		expect(isPaddedText('  ')).toBe(true)
		expect(isPaddedText(' a')).toBe(true)
		expect(isPaddedText('a ')).toBe(true)
		expect(isPaddedText('a b')).toBe(false)
		expect(isPaddedText('a')).toBe(false)
		expect(isPaddedText(1)).toBe(false)
		expect(isPaddedText(null)).toBe(false)
	})
})

describe('isContractShape', () => {
	it('asks contract, and never throws', () => {
		expect(isContractShape({ category: 'number' })).toBe(true)
		expect(isContractShape({ category: 'nope' })).toBe(false)
		expect(isContractShape(null)).toBe(false)
		expect(isContractShape('number')).toBe(false)
	})

	it('refuses a pattern after JSON serialization', () => {
		expect(isContractShape({ category: 'string', pattern: {} })).toBe(false)
	})
})

describe('isMembership', () => {
	it('accepts a non-empty list of comparable values', () => {
		expect(isMembership(['a', 1, true, null])).toBe(true)
	})

	it('refuses an empty list, a non-list, and a list holding anything else', () => {
		expect(isMembership([])).toBe(false)
		expect(isMembership('a')).toBe(false)
		expect(isMembership(['a', {}])).toBe(false)
		expect(isMembership([Number.NaN])).toBe(false)
	})
})

describe('isRange', () => {
	it('accepts two finite numbers in order, equal ends included', () => {
		expect(isRange([1, 2])).toBe(true)
		expect(isRange([2, 2])).toBe(true)
	})

	it('refuses reversed ends, the wrong length, and anything not finite', () => {
		expect(isRange([2, 1])).toBe(false)
		expect(isRange([1])).toBe(false)
		expect(isRange([1, 2, 3])).toBe(false)
		expect(isRange([1, Number.NaN])).toBe(false)
		expect(isRange(['1', '2'])).toBe(false)
		expect(isRange(1)).toBe(false)
	})
})

describe('the runtime hand guards — adversarial, differential, and directional parity', () => {
	const runnableGuards: ReadonlyArray<readonly [string, (value: unknown) => boolean]> = [
		['isRunnableCheck', isRunnableCheck],
		['isRunnableBounds', isRunnableBounds],
		['isRunnableFactor', isRunnableFactor],
		['isRunnableFactorGroup', isRunnableFactorGroup],
		['isRunnableRule', isRunnableRule],
		['isRunnableEquation', isRunnableEquation],
		['isRunnableDeduction', isRunnableDeduction],
		['isRunnableDefinition', isRunnableDefinition],
		['isResultFact', isResultFact],
	]

	it('never throws and returns false on hostile, cyclic, sparse, and revoked-proxy inputs', () => {
		const revokedObject = Proxy.revocable({ id: 'x', name: 'x' }, {})
		revokedObject.revoke()
		const revokedArray = Proxy.revocable([1, 2], {})
		revokedArray.revoke()

		const cyclicObj: Record<string, unknown> = { id: 'c', name: 'c' }
		cyclicObj.bounds = cyclicObj
		cyclicObj.source = cyclicObj
		cyclicObj.factors = [cyclicObj]
		cyclicObj.premises = [cyclicObj]
		cyclicObj.conclusion = cyclicObj
		cyclicObj.left = cyclicObj
		cyclicObj.right = cyclicObj

		const throwingGetter = Object.defineProperty({ id: 't', name: 't' }, 'source', {
			get() {
				throw new Error('boom')
			},
		})
		const throwingRuleGetter = Object.defineProperty({ id: 't', name: 't' }, 'premises', {
			get() {
				throw new Error('boom')
			},
		})
		const throwingBoundsGetter = Object.defineProperty({}, 'minimum', {
			get() {
				throw new Error('boom')
			},
		})

		const hostileInputs: readonly unknown[] = [
			...createHostileValues(),
			revokedObject.proxy,
			revokedArray.proxy,
			cyclicObj,
			throwingGetter,
			throwingRuleGetter,
			throwingBoundsGetter,
			sparse(1, []),
			Object.assign(Object.create(null), { bad: true }),
		]

		for (const [_name, guard] of runnableGuards) {
			for (const sample of hostileInputs) {
				expect(() => {
					expect(typeof guard(sample)).toBe('boolean')
				}).not.toThrow()
			}
			expect(guard(revokedObject.proxy)).toBe(false)
			expect(guard(revokedArray.proxy)).toBe(false)
			expect(guard(throwingBoundsGetter)).toBe(false)
		}
		expect(isRunnableFactor(throwingGetter)).toBe(false)
		expect(isRunnableRule(throwingRuleGetter)).toBe(false)
		expect(isRunnableFactor(cyclicObj)).toBe(false)
		expect(isRunnableRule(cyclicObj)).toBe(false)
		expect(isRunnableEquation(cyclicObj)).toBe(false)
		expect(isRunnableDeduction(cyclicObj)).toBe(false)
		expect(
			isRunnableFactor({
				id: 'f',
				name: 'f',
				source: { origin: 'static', value: 1 },
				checks: sparse(1, []),
			}),
		).toBe(false)
		expect(
			isRunnableFactor({
				id: 'f',
				name: 'f',
				source: { origin: 'static', value: 1 },
				transforms: sparse(1, []),
			}),
		).toBe(false)
	})

	it('matches exact combinator semantics across 200 seeded variants per guard', () => {
		const baseFactor = createStaticFactor('f', 1)
		const baseGroup = createFactorGroup('g', 'sum', [baseFactor])
		const baseAtom = createAtom('age', 'from', 18)
		const baseRule = createRule('r', [baseAtom], createAtom('ok', 'equals', true))
		const baseEquation = createEquation('e', createVariable('x'), createConstant(1), 'x')
		const baseFact = createFact('f1', 'p', ['?x'])
		const baseDeduction = createDeduction('d', [baseFact], createFact('c', 'q', ['?x']))

		const oracleBounds = objectOf({ minimum: isNumber, maximum: isNumber }, true)
		const oracleFactor = objectOf(
			{
				id: isString,
				name: isString,
				description: isString,
				source: unionOf(
					objectOf({ origin: literalOf('static'), value: isNumber }),
					objectOf({ origin: literalOf('field'), field: isFieldPath }),
					objectOf({
						origin: literalOf('lookup'),
						field: isFieldPath,
						table: whereOf(isRecord, (table) => Object.values(table).every(isNumber)),
					}),
					objectOf({
						origin: literalOf('range'),
						field: isFieldPath,
						ranges: arrayOf(objectOf({ bounds: oracleBounds, value: isNumber }, ['bounds'])),
					}),
				),
				fallback: isNumber,
				checks: arrayOf(isRunnableCheck),
				transforms: arrayOf(objectOf({ operation: isString, operand: isNumber }, ['operand'])),
				bounds: oracleBounds,
				weight: isNumber,
				priority: isNumber,
				enabled: isBoolean,
				required: isBoolean,
			},
			[
				'description',
				'fallback',
				'checks',
				'transforms',
				'bounds',
				'weight',
				'priority',
				'enabled',
				'required',
			],
		)
		const oracleGroup = objectOf(
			{
				id: isString,
				name: isString,
				description: isString,
				factors: isArray,
				aggregation: isString,
				base: isNumber,
				bounds: oracleBounds,
				enabled: isBoolean,
				strict: isBoolean,
			},
			['description', 'base', 'bounds', 'enabled', 'strict'],
		)
		const oracleRule = objectOf(
			{
				id: isString,
				name: isString,
				description: isString,
				premises: whereOf(arrayOf(isRunnableExpression), (premises) => premises.length > 0),
				conclusion: whereOf(isObject, isRunnableExpression),
				priority: isNumber,
				enabled: isBoolean,
			},
			['description', 'priority', 'enabled'],
		)
		const oracleEquation = objectOf(
			{
				id: isString,
				name: isString,
				description: isString,
				left: whereOf(isObject, isRunnableSymbolicExpression),
				right: whereOf(isObject, isRunnableSymbolicExpression),
				target: isString,
			},
			['description'],
		)
		const oracleDeduction = objectOf(
			{
				id: isString,
				name: isString,
				description: isString,
				premises: whereOf(arrayOf(isResultFact), (premises) => premises.length > 0),
				conclusion: isResultFact,
				confidence: isNumber,
				enabled: isBoolean,
			},
			['description', 'confidence', 'enabled'],
		)
		const oracleDefinition = unionOf(
			objectOf(
				{
					reasoning: literalOf('quantitative'),
					id: isString,
					name: isString,
					description: isString,
					groups: isArray,
					aggregation: isString,
					base: isNumber,
					bounds: oracleBounds,
					precision: isNumber,
				},
				['description', 'base', 'bounds', 'precision'],
			),
			objectOf(
				{
					reasoning: literalOf('logical'),
					id: isString,
					name: isString,
					description: isString,
					rules: isArray,
					strategy: isChainStrategy,
					depth: isFiniteNumber,
				},
				['description', 'depth'],
			),
			objectOf(
				{
					reasoning: literalOf('symbolic'),
					id: isString,
					name: isString,
					description: isString,
					equations: isArray,
					variables: isRecord,
					precision: isNumber,
				},
				['description', 'precision'],
			),
			objectOf(
				{
					reasoning: literalOf('deductive'),
					id: isString,
					name: isString,
					description: isString,
					deductions: isArray,
					facts: isArray,
					strategy: isChainStrategy,
					depth: isFiniteNumber,
				},
				['description', 'depth'],
			),
		)

		const junkPool: readonly unknown[] = [
			undefined,
			null,
			true,
			false,
			0,
			1,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			'',
			'x',
			[],
			sparse(1, []),
			{},
			Object.assign(() => undefined, { id: 'fn', minimum: 1 }),
			Object.assign(Object.create(null), { a: 1 }),
			new Date(0),
		]
		const factorBases: readonly unknown[] = [
			baseFactor,
			createFieldFactor('f', ['a', 'b']),
			createLookupFactor('f', 's', { CA: 1 }),
			createRangeFactor('f', 'r', [{ bounds: createBounds(0, 10), value: 5 }]),
			{
				...baseFactor,
				checks: [createCheck('a', 'equals', 1)],
				transforms: [createTransform('abs')],
			},
		]
		const definitionBases: readonly unknown[] = [
			createQuantitativeDefinition('d', 'd', [baseGroup]),
			createLogicalDefinition('d', 'd', [baseRule]),
			createSymbolicDefinition('d', 'd', [baseEquation]),
			createDeductiveDefinition('d', 'd', [baseFact], [baseDeduction]),
		]

		for (let seed = 1; seed <= 200; seed += 1) {
			const random = seededRandom(seed)
			const pickJunk = junkPool[Math.floor(random() * junkPool.length)]

			const boundsSample =
				seed % 5 === 0
					? pickJunk
					: {
							...(random() > 0.3 ? { minimum: random() > 0.3 ? 1 : pickJunk } : {}),
							...(random() > 0.3 ? { maximum: random() > 0.3 ? 5 : pickJunk } : {}),
						}
			expect(isRunnableBounds(boundsSample)).toBe(oracleBounds(boundsSample))

			const factorTemplate = factorBases[seed % factorBases.length]
			const factorKey = [
				'id',
				'name',
				'source',
				'fallback',
				'checks',
				'transforms',
				'bounds',
				'weight',
				'enabled',
			][Math.floor(random() * 9)]
			const factorSample =
				seed % 7 === 0
					? pickJunk
					: isRecord(factorTemplate) && factorKey !== undefined
						? { ...factorTemplate, [factorKey]: pickJunk }
						: factorTemplate
			expect(isRunnableFactor(factorSample)).toBe(oracleFactor(factorSample))

			const groupKey = ['id', 'name', 'factors', 'aggregation', 'base', 'bounds', 'strict'][
				Math.floor(random() * 7)
			]
			const groupSample =
				seed % 7 === 0
					? pickJunk
					: groupKey !== undefined
						? { ...baseGroup, [groupKey]: pickJunk }
						: baseGroup
			expect(isRunnableFactorGroup(groupSample)).toBe(oracleGroup(groupSample))

			const ruleKey = ['id', 'name', 'premises', 'conclusion', 'priority', 'enabled'][
				Math.floor(random() * 6)
			]
			const ruleSample =
				seed % 7 === 0
					? pickJunk
					: ruleKey !== undefined
						? { ...baseRule, [ruleKey]: pickJunk }
						: baseRule
			expect(isRunnableRule(ruleSample)).toBe(oracleRule(ruleSample))

			const eqKey = ['id', 'name', 'left', 'right', 'target', 'description'][
				Math.floor(random() * 6)
			]
			const eqSample =
				seed % 7 === 0
					? pickJunk
					: eqKey !== undefined
						? { ...baseEquation, [eqKey]: pickJunk }
						: baseEquation
			expect(isRunnableEquation(eqSample)).toBe(oracleEquation(eqSample))

			const dedKey = ['id', 'name', 'premises', 'conclusion', 'confidence', 'enabled'][
				Math.floor(random() * 6)
			]
			const dedSample =
				seed % 7 === 0
					? pickJunk
					: dedKey !== undefined
						? { ...baseDeduction, [dedKey]: pickJunk }
						: baseDeduction
			expect(isRunnableDeduction(dedSample)).toBe(oracleDeduction(dedSample))

			const defTemplate = definitionBases[seed % definitionBases.length]
			const defKey = [
				'reasoning',
				'id',
				'name',
				'groups',
				'rules',
				'equations',
				'variables',
				'deductions',
				'facts',
				'strategy',
				'depth',
				'precision',
				'aggregation',
			][Math.floor(random() * 13)]
			const defSample =
				seed % 7 === 0
					? pickJunk
					: isRecord(defTemplate) && defKey !== undefined
						? { ...defTemplate, [defKey]: pickJunk }
						: defTemplate
			expect(isRunnableDefinition(defSample)).toBe(oracleDefinition(defSample))
		}
	})

	it('satisfies directional parity: exact input guard implies runnable guard', () => {
		const bounds = createBounds(0, 10)
		expect(isBounds(bounds)).toBe(true)
		expect(isRunnableBounds(bounds)).toBe(true)

		for (const factor of [
			createStaticFactor('s', 1),
			createFieldFactor('f', ['a', 'b']),
			createLookupFactor('l', 'k', { CA: 1 }),
			createRangeFactor('r', 'x', [{ bounds, value: 2 }]),
		]) {
			expect(isFactor(factor)).toBe(true)
			expect(isRunnableFactor(factor)).toBe(true)
		}

		const group = createFactorGroup('g', 'sum', [createStaticFactor('f', 1)])
		expect(isFactorGroup(group)).toBe(true)
		expect(isRunnableFactorGroup(group)).toBe(true)

		const rule = createRule('r', [createAtom('a', 'from', 1)], createAtom('b', 'equals', true))
		expect(isRule(rule)).toBe(true)
		expect(isRunnableRule(rule)).toBe(true)

		const equation = createEquation('e', createVariable('x'), createConstant(1), 'x')
		expect(isEquation(equation)).toBe(true)
		expect(isRunnableEquation(equation)).toBe(true)

		const deduction = createDeduction(
			'd',
			[createFact('p', 'a', ['?x'])],
			createFact('c', 'b', ['?x']),
		)
		expect(isDeduction(deduction)).toBe(true)
		expect(isRunnableDeduction(deduction)).toBe(true)

		for (const { definition } of SWEPT_RUNS) {
			expect(isDefinition(definition)).toBe(true)
			expect(isRunnableDefinition(definition)).toBe(true)
		}
	})
})

describe('interface contract guards — isEvaluator / isCalculator / isAggregator / isReasoner', () => {
	it('accepts default instances and callable functions carrying all required members', () => {
		expect(isEvaluator(createEvaluator())).toBe(true)
		expect(isCalculator(createCalculator())).toBe(true)
		expect(isAggregator(createAggregator())).toBe(true)
		expect(isReasoner(createQuantitativeReasoner())).toBe(true)
		expect(isReasoner(createLogicalReasoner())).toBe(true)
		expect(isReasoner(createSymbolicReasoner())).toBe(true)
		expect(isReasoner(createDeductiveReasoner())).toBe(true)

		expect(
			isEvaluator(
				Object.assign(() => undefined, {
					id: 'fn-eval',
					evaluate: () => ({
						check: createCheck('a', 'equals', 1),
						state: 'unread',
						actual: undefined,
					}),
					batch: () => [],
				}),
			),
		).toBe(true)
		expect(
			isCalculator(
				Object.assign(() => undefined, {
					id: 'fn-calc',
					apply: (value: number) => value,
					chain: (value: number) => value,
				}),
			),
		).toBe(true)
		expect(
			isAggregator(
				Object.assign(() => undefined, {
					id: 'fn-agg',
					aggregate: () => 0,
				}),
			),
		).toBe(true)
		expect(
			isReasoner(
				Object.assign(() => undefined, {
					id: 'fn-reasoner',
					reasoning: 'logical',
					supports: () => true,
					validate: () => ({ valid: true, errors: [], warnings: [] }),
					reason: () => ({}),
				}),
			),
		).toBe(true)
	})

	it('rejects missing members, non-string ids, non-function methods, wrong reasoning, arrays, and primitives', () => {
		const realEval = createEvaluator()
		const validEval = { id: realEval.id, evaluate: realEval.evaluate, batch: realEval.batch }
		expect(isEvaluator({ evaluate: validEval.evaluate, batch: validEval.batch })).toBe(false)
		expect(isEvaluator({ id: validEval.id, batch: validEval.batch })).toBe(false)
		expect(isEvaluator({ id: validEval.id, evaluate: validEval.evaluate })).toBe(false)
		expect(isEvaluator({ ...validEval, id: 1 })).toBe(false)
		expect(isEvaluator({ ...validEval, evaluate: 'fn' })).toBe(false)
		expect(isEvaluator({ ...validEval, batch: null })).toBe(false)

		const realCalc = createCalculator()
		const validCalc = { id: realCalc.id, apply: realCalc.apply, chain: realCalc.chain }
		expect(isCalculator({ apply: validCalc.apply, chain: validCalc.chain })).toBe(false)
		expect(isCalculator({ id: validCalc.id, chain: validCalc.chain })).toBe(false)
		expect(isCalculator({ id: validCalc.id, apply: validCalc.apply })).toBe(false)
		expect(isCalculator({ ...validCalc, id: undefined })).toBe(false)
		expect(isCalculator({ ...validCalc, apply: {} })).toBe(false)
		expect(isCalculator({ ...validCalc, chain: true })).toBe(false)

		const realAgg = createAggregator()
		const validAgg = { id: realAgg.id, aggregate: realAgg.aggregate }
		expect(isAggregator({ aggregate: validAgg.aggregate })).toBe(false)
		expect(isAggregator({ id: validAgg.id })).toBe(false)
		expect(isAggregator({ ...validAgg, id: false })).toBe(false)
		expect(isAggregator({ ...validAgg, aggregate: null })).toBe(false)

		const realReasoner = createSymbolicReasoner()
		const validReasoner = {
			id: realReasoner.id,
			reasoning: realReasoner.reasoning,
			supports: realReasoner.supports,
			validate: realReasoner.validate,
			reason: realReasoner.reason,
		}
		expect(
			isReasoner({
				reasoning: validReasoner.reasoning,
				supports: validReasoner.supports,
				validate: validReasoner.validate,
				reason: validReasoner.reason,
			}),
		).toBe(false)
		expect(
			isReasoner({
				id: validReasoner.id,
				supports: validReasoner.supports,
				validate: validReasoner.validate,
				reason: validReasoner.reason,
			}),
		).toBe(false)
		expect(
			isReasoner({
				id: validReasoner.id,
				reasoning: validReasoner.reasoning,
				validate: validReasoner.validate,
				reason: validReasoner.reason,
			}),
		).toBe(false)
		expect(
			isReasoner({
				id: validReasoner.id,
				reasoning: validReasoner.reasoning,
				supports: validReasoner.supports,
				reason: validReasoner.reason,
			}),
		).toBe(false)
		expect(
			isReasoner({
				id: validReasoner.id,
				reasoning: validReasoner.reasoning,
				supports: validReasoner.supports,
				validate: validReasoner.validate,
			}),
		).toBe(false)
		expect(isReasoner({ ...validReasoner, id: 9 })).toBe(false)
		expect(isReasoner({ ...validReasoner, reasoning: 'fuzzy' })).toBe(false)
		expect(isReasoner({ ...validReasoner, validate: 42 })).toBe(false)

		for (const guard of [isEvaluator, isCalculator, isAggregator, isReasoner]) {
			expect(guard(null)).toBe(false)
			expect(guard(undefined)).toBe(false)
			expect(guard(0)).toBe(false)
			expect(guard('id')).toBe(false)
			expect(guard(true)).toBe(false)
			expect(guard(Symbol('s'))).toBe(false)
			expect(guard([])).toBe(false)
			expect(guard(Object.assign([], validReasoner))).toBe(false)
			expect(guard(Object.assign([], validEval))).toBe(false)
			expect(guard(Object.assign([], validCalc))).toBe(false)
			expect(guard(Object.assign([], validAgg))).toBe(false)
		}
	})

	it('contains throwing getters, throwing proxies, and revoked proxies safely as false', () => {
		const throwingProxy = new Proxy(
			{},
			{
				get() {
					throw new Error('hostile getter')
				},
			},
		)
		const throwingId = Object.defineProperty({}, 'id', {
			get() {
				throw new Error('id getter')
			},
		})
		const throwingMethod = Object.defineProperties(
			{ id: 'x', reasoning: 'logical' },
			{
				evaluate: {
					get() {
						throw new Error('eval getter')
					},
				},
				apply: {
					get() {
						throw new Error('apply getter')
					},
				},
				aggregate: {
					get() {
						throw new Error('agg getter')
					},
				},
				supports: {
					get() {
						throw new Error('supports getter')
					},
				},
			},
		)
		const revoked = Proxy.revocable({ id: 'x' }, {})
		revoked.revoke()

		for (const guard of [isEvaluator, isCalculator, isAggregator, isReasoner]) {
			for (const hostile of [
				throwingProxy,
				throwingId,
				throwingMethod,
				revoked.proxy,
				...createHostileValues(),
			]) {
				expect(guard(hostile)).toBe(false)
				expect(captureError(() => guard(hostile))).toBeUndefined()
			}
		}
	})
})

describe('isTrendPoint', () => {
	it('accepts finite numeric coordinate pairs including negative zero', () => {
		expect(isTrendPoint({ x: 0, y: 1 })).toBe(true)
		expect(isTrendPoint({ x: -0, y: 3.5 })).toBe(true)
		expect(isTrendPoint({ x: -10, y: 0 })).toBe(true)
	})

	it('rejects non-objects, arrays, missing fields, non-finite numbers, and hostile values', () => {
		expect(isTrendPoint({ x: 1, y: Number.NaN })).toBe(false)
		expect(isTrendPoint({ x: Number.POSITIVE_INFINITY, y: 1 })).toBe(false)
		expect(isTrendPoint({ x: '1', y: 2 })).toBe(false)
		expect(isTrendPoint({ x: 1 })).toBe(false)
		expect(isTrendPoint([1, 2])).toBe(false)
		expect(isTrendPoint(null)).toBe(false)
		expect(isTrendPoint(undefined)).toBe(false)
		const trapProxy = new Proxy(
			{},
			{
				get() {
					throw new Error('hostile')
				},
			},
		)
		expect(isTrendPoint(trapProxy)).toBe(false)
		expect(captureError(() => isTrendPoint(trapProxy))).toBeUndefined()
	})
})
