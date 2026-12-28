import type { ContractShape, FieldPath } from '@orkestrel/contract'
import {
	attempt,
	booleanShape,
	describeFaults,
	isArray,
	isRecord,
	isSuccess,
	numberShape,
	objectShape,
	stringShape,
} from '@orkestrel/contract'
import type {
	Atom,
	ChainStrategy,
	Check,
	CheckResult,
	CheckState,
	EquationManager,
	EvaluatorInterface,
	FactManager,
	FactorManager,
	GroupManager,
	DeductionManager,
	RuleManager,
	VariableManager,
	createEquationManager,
	createFactManager,
	createDeductionManager,
	createRuleManager,
	createVariableManager,
	Comparison,
	Definition,
	DefinitionBuilderEventMap,
	DefinitionBuilderInterface,
	EquationManagerEventMap,
	Expression,
	FactManagerEventMap,
	FactorManagerEventMap,
	GroupManagerEventMap,
	DeductionManagerEventMap,
	DeductiveDefinition,
	DeductiveResult,
	Fact,
	LogicalDefinition,
	LogicalResult,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonEventMap,
	ReasonInterface,
	ReasonRefusalCause,
	ReasonResult,
	ReasonerInterface,
	Reasoning,
	Rule,
	RuleManagerEventMap,
	Subject,
	SubjectBuilderEventMap,
	SubjectBuilderInterface,
	SymbolicDefinition,
	SymbolicExpression,
	SymbolicResult,
	VariableManagerEventMap,
} from '@src/core'
import {
	CHECK_STATES,
	CONFIDENCE_PRECISION,
	REASON_REFUSAL_CAUSES,
	REASONINGS,
	ReasonError,
	SUBJECT_FACT_PREFIX,
	SUBJECT_PREDICATE,
	containsVariable,
	createAtom,
	createBounds,
	createCheck,
	createCompound,
	createConstant,
	createDefinitionBuilder,
	createEquation,
	createEvaluator,
	createFact,
	createFactorGroup,
	createFactorManager,
	createFieldFactor,
	createGroupManager,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createLogicalDefinition,
	createLogicalReasoner,
	createLookupFactor,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createRangeFactor,
	createReason,
	createRule,
	createStaticFactor,
	createSubjectBuilder,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createTransform,
	createVariable,
	factToKey,
	instantiateFact,
	isReasonError,
	matchFacts,
	roundTo,
	subjectToFacts,
} from '@src/core'
import { afterEach, vi } from 'vitest'
import type { createRecorder } from '@orkestrel/test'
import { collectTexts, createRecorders, invokeUnchecked, requireValue } from '@orkestrel/test'
import { BuilderCollection } from '../src/core/builders/managers/BuilderCollection.js'
import {
	createDefinitionContract,
	createLogicalDefinitionContract,
	createSymbolicDefinitionContract,
	deductiveDefinitionContract,
	quantitativeDefinitionContract,
	resultContract,
	quantitativeResultContract,
	logicalResultContract,
	symbolicResultContract,
	deductiveResultContract,
	isDefinition,
	isQuantitativeDefinition,
	isLogicalDefinition,
	isSymbolicDefinition,
	isDeductiveDefinition,
	isReasonResult,
	isQuantitativeResult,
	isLogicalResult,
	isSymbolicResult,
	isDeductiveResult,
	projectResult,
} from '@src/core'

/** Builds the package's guard/contract table using real producer outcomes. */
export function buildReasonContractCases() {
	const quantitative = createQuantitativeDefinition('score', 'Score', [
		createFactorGroup('sum', 'sum', [createFieldFactor('field', 'x')]),
	])
	const logical = createLogicalDefinition('rule', 'Rule', [
		createRule('above', [createAtom('x', 'above', 0)], createAtom('ok', 'equals', true)),
	])
	const symbolic = createSymbolicDefinition('solve', 'Solve', [
		createEquation('equation', createVariable('y'), createConstant(1), 'y'),
	])
	const deductive = createDeductiveDefinition(
		'deduce',
		'Deduce',
		[createFact('fact', 'p', ['a'])],
		[],
	)
	const definitions = [
		{
			name: 'definition',
			wire: createDefinitionContract(),
			guard: isDefinition,
			positive: logical,
		},
		{
			name: 'quantitative definition',
			wire: quantitativeDefinitionContract,
			guard: isQuantitativeDefinition,
			positive: quantitative,
		},
		{
			name: 'logical definition',
			wire: createLogicalDefinitionContract(),
			guard: isLogicalDefinition,
			positive: logical,
		},
		{
			name: 'symbolic definition',
			wire: createSymbolicDefinitionContract(),
			guard: isSymbolicDefinition,
			positive: symbolic,
		},
		{
			name: 'deductive definition',
			wire: deductiveDefinitionContract,
			guard: isDeductiveDefinition,
			positive: deductive,
		},
	].map((row) => ({ ...row, direction: 'is implies guard', project: undefined, negative: {} }))
	const producers = [
		{
			name: 'quantitative result',
			wire: quantitativeResultContract,
			guard: isQuantitativeResult,
			reasoner: createQuantitativeReasoner(),
			definition: quantitative,
		},
		{
			name: 'logical result',
			wire: logicalResultContract,
			guard: isLogicalResult,
			reasoner: createLogicalReasoner(),
			definition: logical,
		},
		{
			name: 'symbolic result',
			wire: symbolicResultContract,
			guard: isSymbolicResult,
			reasoner: createSymbolicReasoner(),
			definition: symbolic,
		},
		{
			name: 'deductive result',
			wire: deductiveResultContract,
			guard: isDeductiveResult,
			reasoner: createDeductiveReasoner(),
			definition: deductive,
		},
	]
	const results = producers.map((row) => ({
		...row,
		direction: 'producer implies wire after projection',
		project: projectResult,
		positive: row.reasoner.reason({ x: 1 }, row.definition),
		negative: {},
	}))
	return {
		definitions,
		results,
		union: {
			name: 'result',
			wire: resultContract,
			guard: isReasonResult,
			direction: 'producer implies wire after projection',
			project: projectResult,
			negative: {},
		},
	}
}

// Base test setup — environment-agnostic helpers loaded first by every
// Vitest project (`setupFiles[0]`). Keep this file free of `node:*` and of
// `document` / `window` / Vue.

afterEach(() => {
	vi.restoreAllMocks()
})

/**
 * Requires a result's `success` to be false exactly when it refuses or faults, so every result a
 * test narrows proves it.
 *
 * @param result - The result
 * @returns The same result
 */
export function requireVerdict<T extends ReasonResult>(result: T): T {
	const clean = result.refusals.length === 0 && result.faults.length === 0
	if (result.success === clean) return result
	throw new Error(
		`success is ${String(result.success)} beside ${result.refusals.length} refusals and ${result.faults.length} faults`,
	)
}

/**
 * Narrows a `reason()` return to a `QuantitativeResult` — throws on a batch
 * array or a result of another reasoning.
 *
 * @param result - The single-or-batch return of a `reason()` call
 * @returns The result, narrowed to `QuantitativeResult`
 */
export function expectQuantitative(
	result: ReasonResult | readonly ReasonResult[],
): QuantitativeResult {
	if (isArray<ReasonResult>(result)) throw new Error('Expected a single result, got a batch array')
	if (result.reasoning !== 'quantitative') {
		throw new Error(`Expected a quantitative result, got "${result.reasoning}"`)
	}
	return requireVerdict(result)
}

/**
 * Narrows a `reason()` return to a `LogicalResult` — throws on a batch array
 * or a result of another reasoning (the {@link expectQuantitative} sibling).
 *
 * @param result - The single-or-batch return of a `reason()` call
 * @returns The result, narrowed to `LogicalResult`
 */
export function expectLogical(result: ReasonResult | readonly ReasonResult[]): LogicalResult {
	if (isArray<ReasonResult>(result)) throw new Error('Expected a single result, got a batch array')
	if (result.reasoning !== 'logical') {
		throw new Error(`Expected a logical result, got "${result.reasoning}"`)
	}
	return requireVerdict(result)
}

/**
 * Narrows a `reason()` return to a `SymbolicResult` — throws on a batch array
 * or a result of another reasoning (the {@link expectQuantitative} sibling).
 *
 * @param result - The single-or-batch return of a `reason()` call
 * @returns The result, narrowed to `SymbolicResult`
 */
export function expectSymbolic(result: ReasonResult | readonly ReasonResult[]): SymbolicResult {
	if (isArray<ReasonResult>(result)) throw new Error('Expected a single result, got a batch array')
	if (result.reasoning !== 'symbolic') {
		throw new Error(`Expected a symbolic result, got "${result.reasoning}"`)
	}
	return requireVerdict(result)
}

/**
 * Narrows a `reason()` return to a `DeductiveResult` — throws on a batch
 * array or a result of another reasoning (the {@link expectQuantitative} sibling).
 *
 * @param result - The single-or-batch return of a `reason()` call
 * @returns The result, narrowed to `DeductiveResult`
 */
export function expectDeductive(result: ReasonResult | readonly ReasonResult[]): DeductiveResult {
	if (isArray<ReasonResult>(result)) throw new Error('Expected a single result, got a batch array')
	if (result.reasoning !== 'deductive') {
		throw new Error(`Expected a deductive result, got "${result.reasoning}"`)
	}
	return requireVerdict(result)
}

/**
 * Freezes a value and every nested plain object/array it reaches, recursively
 * — the deep-frozen-input stress the no-mutation reasoner tests share,
 * so a mutation anywhere in the input tree throws in strict
 * mode instead of silently succeeding. Narrows with {@link isArray} /
 * {@link isRecord} (never an `as`) and recurses only into a plain
 * array's elements or a plain record's `Object.values` — any other value
 * (a primitive, `Date`, `Map`, function) is returned unchanged.
 *
 * @typeParam T - The value's type
 * @param value - The value to deep-freeze
 * @returns `value`, the same reference, frozen (and every plain nested
 *   object/array it reaches, frozen too)
 */
export function deepFreeze<T>(value: T): T {
	if (isArray(value)) {
		for (const item of value) deepFreeze(item)
		Object.freeze(value)
		return value
	}
	if (isRecord(value)) {
		for (const item of Object.values(value)) deepFreeze(item)
		Object.freeze(value)
		return value
	}
	return value
}

/**
 * Holds the recurring flat `Subject` of the evaluator / reasoner tests — one field of
 * each scalar kind (number / string / boolean) plus an `id`, so check operators
 * and subject-binding paths read real data without re-typing the literal.
 */
export const BASIC_SUBJECT: Subject = {
	id: 'subject-1',
	age: 30,
	name: 'Alice',
	score: 85,
	state: 'CA',
	employed: true,
}

/**
 * Holds the recurring nested `Subject` — two levels of nesting for the `FieldPath`
 * array-descent cases (a STRING field is ONE key; an ARRAY descends).
 */
export const NESTED_SUBJECT: Subject = {
	id: 'nested-1',
	address: { city: 'NY', zip: '10001' },
	scores: { math: 90, english: 80 },
}

/**
 * Holds the recurring driver-scoring `Subject` — the multi-factor scenario the
 * evaluator and quantitative-reasoner tests share.
 */
export const DRIVER_SUBJECT: Subject = {
	driverAge: 22,
	violationCount: 0,
	vehicleYear: 2020,
}

/**
 * Builds a minimal runnable `QuantitativeDefinition` — one sum group holding
 * one static factor, producing `value` on ANY subject. The shared definition the
 * orchestrator / factory tests dispatch when the scenario only needs SOME
 * working definition.
 *
 * @param id - The definition id (and name); defaults to `'static-quant'`
 * @param value - The static factor's value (the run's result); defaults to `42`
 * @returns The assembled quantitative definition
 */
export function buildStaticDefinition(id = 'static-quant', value = 42): QuantitativeDefinition {
	return createQuantitativeDefinition(id, id, [
		createFactorGroup('g1', 'sum', [createStaticFactor('f1', value)]),
	])
}

/**
 * Creates a REAL `ReasonerInterface` whose `reason` always throws
 * `new Error(message)` — the scripted collaborator driving the orchestrator's
 * `bail` / `error`-event paths (a real implementation of the seam, not a mock
 * of the orchestrator).
 *
 * @param message - The thrown error's message; defaults to `'boom'`
 * @param reasoning - The reasoning to register under; defaults to `'quantitative'`
 * @returns A reasoner whose `reason` throws
 */
export function createThrowingReasoner(
	message = 'boom',
	reasoning: Reasoning = 'quantitative',
): ReasonerInterface {
	return {
		id: 'throwing',
		reasoning,
		supports: (definition) => definition.reasoning === reasoning,
		validate: () => ({ valid: true, errors: [], warnings: [] }),
		reason: () => {
			throw new Error(message)
		},
	}
}

/**
 * Runs `scenario` twice against fresh state and returns both outcomes — the shared
 * form of the byte-identical `twice(scenario)` closure `DefinitionBuilder.test.ts`
 * and `SubjectBuilder.test.ts` each define locally, used throughout
 * both files to run a mutation scenario twice and deep-equal the two outcomes,
 * pinning both correctness and determinism in one assertion.
 *
 * @typeParam T - The scenario's return type
 * @param scenario - The (fresh-state) operation to run twice
 * @returns The two outcomes, in call order
 */
export function runTwice<T>(scenario: () => T): readonly [T, T] {
	return [scenario(), scenario()]
}

/**
 * Returns a `count`-long ascending integer range starting at `start` — the
 * shared numeric-range fixture the aggregation / scale tests build inputs from,
 * replacing repeated `Array.from({ length: n }, (_, i) => i)`. Produces an empty
 * range for `count <= 0`.
 *
 * @param count - How many integers to produce
 * @param start - The first integer of the range; defaults to `0`
 * @returns The `count`-long ascending integer range
 */
export function sequence(count: number, start = 0): readonly number[] {
	return Array.from({ length: Math.max(count, 0) }, (_unused, index) => start + index)
}

/**
 * Returns an array of `count` copies of `value` — the uniform-input fill the aggregator /
 * calculator scale tests exercise. For a reference `value` every slot
 * shares the one reference (a fill, not a deep clone); an empty array for `count <= 0`.
 *
 * @typeParam T - The element type
 * @param count - How many copies to produce
 * @param value - The value to repeat in every slot
 * @returns The `count`-long array of `value`
 */
export function repeatValue<T>(count: number, value: T): readonly T[] {
	return Array.from({ length: Math.max(count, 0) }, () => value)
}

/**
 * Lists the curated JavaScript numeric edge values the numeric-quirk tests probe — signed
 * zero, the safe-integer and representable-magnitude bounds, `EPSILON`, an overflow-scale
 * pair, and the classic `0.1 + 0.2 !== 0.3` floats. Every entry is FINITE; the non-finite
 * cases (`NaN` / `±Infinity`) are named explicitly at their own sites, never smuggled in
 * here. Frozen so a test can share it without risk of mutation.
 */
export const EXTREME_NUMBERS: readonly number[] = Object.freeze([
	0,
	-0,
	1,
	-1,
	Number.MAX_SAFE_INTEGER,
	Number.MIN_SAFE_INTEGER,
	Number.MAX_VALUE,
	Number.MIN_VALUE,
	Number.EPSILON,
	1e308,
	-1e308,
	0.1,
	0.2,
	0.3,
])

/**
 * Lists the curated adversarial / unicode object keys the field-path, subject-key, id, and
 * lookup-table tests probe — the `Object.prototype` / prototype-pollution names, an empty
 * key, a surrogate-pair (astral) key, a precomposed accented key (`é`, single code point
 * `U+00E9`, already NFC-stable), a precomposed key (`Å`, single code point `U+00C5` LATIN
 * CAPITAL LETTER A WITH RING ABOVE, already NFC-stable), and a DOTTED key (`'a.b'`) that
 * proves a single-string `FieldPath` is ONE key, never dot-split. Frozen so a test can share
 * it without risk of mutation.
 */
export const TRICKY_KEYS: readonly string[] = Object.freeze([
	'__proto__',
	'constructor',
	'prototype',
	'toString',
	'hasOwnProperty',
	'',
	'\u{1F600}',
	'é',
	'Å',
	'a.b',
])

/**
 * Returns a `length`-long array with REAL holes everywhere except the given
 * `(index, value)` pairs — the hole-bearing array fixture the array-handling
 * tests probe. Built from `new Array(length)`, so unfilled slots are
 * genuine holes (absent from `Object.keys` / `for…in`, skipped by `forEach` /
 * `map`), never `undefined` values written into every slot.
 *
 * @typeParam T - The element type
 * @param length - The array's `length`
 * @param filled - The `[index, value]` pairs to assign; every other index stays a hole
 * @returns The `length`-long sparse array
 */
export function sparse<T>(length: number, filled: ReadonlyArray<readonly [number, T]>): T[] {
	const result: T[] = new Array(length)
	for (const [index, value] of filled) {
		result[index] = value
	}
	return result
}

/**
 * Nests `leaf` inside `depth` layers of a single-operand `'and'`
 * compound — the deep-expression-tree fixture the recursion / stack
 * -depth tests probe. `depth <= 0` returns `leaf` itself,
 * unwrapped.
 *
 * @param depth - How many `'and'` compound layers to nest
 * @param leaf - The innermost expression
 * @returns `leaf` wrapped in `depth` nested `'and'` compounds
 */
export function deepCompound(depth: number, leaf: Expression): Expression {
	return sequence(Math.ceil(depth)).reduce((result) => createCompound('and', [result]), leaf)
}

/**
 * Nests `depth` left-leaning layers of an `'add'` operation around `leaf`,
 * each layer adding `step` — the deep-symbolic-tree fixture the recursion /
 * stack-depth tests probe. `depth <= 0` returns `leaf` itself,
 * unwrapped. When `step` is a `constant`, the resulting expression evaluates
 * to `leaf + depth * step`.
 *
 * @param depth - How many `'add'` operation layers to nest
 * @param leaf - The innermost expression
 * @param step - The right operand added at every layer
 * @returns `leaf` wrapped in `depth` nested `'add'` operations
 */
export function deepAddition(
	depth: number,
	leaf: SymbolicExpression,
	step: SymbolicExpression,
): SymbolicExpression {
	return sequence(Math.ceil(depth)).reduce((result) => createOperation('add', result, step), leaf)
}

/**
 * Holds a frozen `Subject` whose integer-like keys are authored deliberately
 * OUT of order — the enumeration-order fixture the subject-key / field-path
 * tests probe. Per the spec, integer-index string keys
 * (`"1"`, `"2"`, `"10"`) always enumerate ascending numerically FIRST,
 * regardless of authoring order, followed by the ordinary string keys in
 * insertion order: `Object.keys(INTEGER_KEY_SUBJECT)` yields
 * `['1', '2', '10', 'zeta', 'id', 'alpha']`. Every non-`id` value is a
 * NUMBER so the fixture serves `subjectToFacts` and symbolic binding alike.
 * Frozen so a test can share it without risk of mutation.
 */
export const INTEGER_KEY_SUBJECT: Subject = Object.freeze({
	'10': 10,
	'2': 2,
	zeta: 26,
	'1': 1,
	id: 'integer-key-subject',
	alpha: 1,
})

/** Provides the symbol key {@link ADVERSARIAL_VALUE_SUBJECT} carries — invisible to `Object.keys`. */
export const ADVERSARIAL_SYMBOL_KEY: unique symbol = Symbol('adversarial')

/**
 * Holds a frozen `Subject` exercising the adversarial value shapes
 * `subjectToFacts` must classify correctly: a
 * symbol-keyed property (invisible to `Object.keys`, so never surfaced as a
 * fact), plus string-keyed `bigint`, `symbol`, and `function` values — each
 * `typeof` is NOT `'object'`, so `subjectToFacts` keeps them as fact terms
 * rather than skipping them like it skips `null` / plain objects. Frozen so
 * a test can share it without risk of mutation.
 */
export const ADVERSARIAL_VALUE_SUBJECT: Subject = Object.freeze({
	id: 'adversarial-value-subject',
	[ADVERSARIAL_SYMBOL_KEY]: 'hidden',
	big: 9007199254740993n,
	sym: Symbol('value'),
	fn: () => 'adversarial',
})

/**
 * Builds `count` subjects `{ id: "s0", value: 0 }, { id: "s1", value: 1 }, …`
 * from {@link sequence} — the batch-of-subjects fixture the scale /
 * aggregation tests feed a reasoner instead of hand-writing a
 * literal array.
 *
 * @param count - How many subjects to produce
 * @returns The `count`-long array of subjects
 */
export function buildSubjects(count: number): readonly Subject[] {
	return sequence(count).map((index) => ({ id: `s${index}`, value: index }))
}

export const ADVERSARIAL: readonly unknown[] = [
	null,
	undefined,
	42,
	3.14,
	true,
	false,
	'junk',
	Symbol('s'),
	10n,
	() => 1,
	new Date(),
	new Map(),
	[],
	[1, 2, 3],
]

export class DerivedFactResult {
	readonly id = 'f1'
	readonly predicate = 'bird'
	readonly terms: readonly unknown[] = ['tweety']
}

export class ResultGuardFixture {
	// An own member beyond the seed, so every class control also proves
	// extra-member acceptance; its initializer keeps the class non-extraneous.
	readonly fixture: boolean = true

	constructor(seed: object) {
		Object.assign(this, seed)
	}
}

export function selectAccepted(guard: (value: unknown) => boolean): readonly unknown[] {
	return ADVERSARIAL.filter((value) => guard(value))
}

export class ReadCounter {
	#count = 0

	get count(): number {
		return this.#count
	}

	increment(): void {
		this.#count += 1
	}
}

export function buildExpressionNest(depth: number) {
	const leaf = createAtom('a', 'equals', 1)
	return sequence(depth).reduce((deep) => createCompound('not', [deep]), leaf)
}

export function buildSymbolicNest(depth: number) {
	return sequence(depth).reduce((deep) => createOperation('abs', deep), createConstant(1))
}

export function findDepthBoundary(
	low: number,
	high: number,
	build: (depth: number) => unknown,
	guard: (value: unknown) => boolean,
): readonly [number, number] {
	if (high - low <= 1) return [low, high]
	const middle = Math.floor((low + high) / 2)
	return guard(build(middle))
		? findDepthBoundary(middle, high, build, guard)
		: findDepthBoundary(low, middle, build, guard)
}

export function createValidatorsUnbrandedBuilder() {
	return {
		build: () => ({}),
		'reasons.definitionBuilder': true,
		'reasons.subjectBuilder': true,
	}
}

export const symbolicReasoner = createSymbolicReasoner()

export function evaluateExpression(expression: SymbolicExpression): number {
	const definition = createSymbolicDefinition('d', 'd', [
		createEquation('e1', createVariable('result'), expression, 'result'),
	])
	const result = expectSymbolic(symbolicReasoner.reason({}, definition)).solutions.result
	if (result === undefined) throw new Error('expected result solution')
	return result
}

export function evaluateSubjectBinding(value: unknown): SymbolicResult {
	const definition = createSymbolicDefinition('d', 'd', [
		createEquation('e1', createVariable('y'), createVariable('x'), 'y'),
	])
	return expectSymbolic(symbolicReasoner.reason({ x: value }, definition))
}

export function readSolution(definition: Definition): number {
	const result = expectSymbolic(symbolicReasoner.reason({}, definition)).solutions.x
	if (result === undefined) throw new Error('expected x solution')
	return result
}

export function readSubjectTrace(
	definition: Definition,
	verify: (result: SymbolicResult) => void,
): readonly string[] {
	const result = expectSymbolic(symbolicReasoner.reason(INTEGER_KEY_SUBJECT, definition))
	verify(result)
	return result.trace
}

export const quantitativeReasoner = createQuantitativeReasoner()

export function createFieldDefinition() {
	return createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [createFieldFactor('f1', 'value')]),
	])
}

export function evaluateSparseRanges() {
	const ranges = sparse<{ bounds: ReturnType<typeof createBounds>; value: number }>(5, [
		[0, { bounds: createBounds(0, 10), value: 1 }],
		[4, { bounds: createBounds(90, 100), value: 99 }],
	])
	const definition = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [createRangeFactor('f1', 'age', ranges, { fallback: 0 })]),
	])
	return expectQuantitative(quantitativeReasoner.reason({ age: 5 }, definition)).refusals
}

export function evaluateLookupTable() {
	const reasoner = quantitativeReasoner
	// `Object.fromEntries` creates OWN data properties even for "__proto__",
	// unlike a dynamic bracket assignment (which would hit the proto setter).
	const table: Readonly<Record<string, number>> = Object.fromEntries([
		...sequence(2000).map((value): [string, number] => [`gen-${value}`, value]),
		...TRICKY_KEYS.map((key, index): [string, number] => [key, 100000 + index]),
	])
	const definition = createQuantitativeDefinition('d', 'd', [
		createFactorGroup('g1', 'sum', [createLookupFactor('f1', 'code', table, { fallback: -1 })]),
	])
	return {
		genHit: expectQuantitative(reasoner.reason({ code: 'gen-1500' }, definition)).value,
		properHit: expectQuantitative(reasoner.reason({ code: TRICKY_KEYS[0] }, definition)).value,
		emojiHit: expectQuantitative(reasoner.reason({ code: '\u{1F600}' }, definition)).value,
		emptyHit: expectQuantitative(reasoner.reason({ code: '' }, definition)).value,
		miss: expectQuantitative(reasoner.reason({ code: 'not-in-table' }, definition)).value,
	}
}

export function evaluateScale(groupCount: number, factorsPerGroup: number) {
	const groups = sequence(groupCount).map((groupIndex) =>
		createFactorGroup(
			`g${groupIndex}`,
			'sum',
			sequence(factorsPerGroup, groupIndex * factorsPerGroup).map((value) =>
				createStaticFactor(`f${groupIndex}_${value}`, value),
			),
		),
	)
	const definition = createQuantitativeDefinition('d', 'd', groups)
	return expectQuantitative(quantitativeReasoner.reason({}, definition))
}

export const logicalReasoner = createLogicalReasoner()

export function createDerivationRule(
	id: string,
	field: string,
	value: unknown,
	derived: string,
	overrides?: { readonly priority?: number; readonly enabled?: boolean },
) {
	return createRule(
		id,
		[createAtom(field, 'equals', value)],
		createAtom(derived, 'equals', true),
		overrides,
	)
}

export function createCompoundDefinition(premise: Expression) {
	return createLogicalDefinition('d', 'd', [
		createRule('r1', [premise], createAtom('ok', 'equals', true)),
	])
}

export function createFlagAtom(name: FieldPath) {
	return createAtom(name, 'equals', true)
}

/** Creates an atom whose operator the types refuse, as an untrusted definition carries one. */
export function createUncheckedAtom(field: FieldPath, operator: string, value: unknown) {
	return invokeUnchecked<Atom>(undefined, createAtom, [field, operator, value])
}

export function createNegatedFlag(name: FieldPath) {
	return createCompound('not', [createFlagAtom(name)])
}

export function createFlagRule(id: string, key: FieldPath, premises?: readonly Expression[]) {
	return createRule(id, premises ?? [createAtom('x', 'equals', 1)], createFlagAtom(key))
}

// Two rules where `premise` decides `a` and `a` decides `b`, so a premise reading `b` closes a cycle.
export function createCycleThrough(premise: Expression) {
	return [createFlagRule('a', 'a', [premise]), createFlagRule('b', 'b', [createFlagAtom('a')])]
}

export function readRuleErrors(
	conclusion: Expression,
	premises: readonly Expression[] = [createFlagAtom('a')],
) {
	const definition = createLogicalDefinition('d', 'd', [createRule('r', premises, conclusion)])
	return logicalReasoner.validate(definition).errors
}

// A chain of `depth` single-operand connectives over one atom.
export function buildCompoundNest(depth: number): Expression {
	return depth <= 0
		? createAtom('a', 'equals', 1)
		: createCompound('and', [buildCompoundNest(depth - 1)])
}

// A chain of `depth` binary operations over one variable.
export function buildOperationNest(depth: number): SymbolicExpression {
	return depth <= 0
		? createVariable('x')
		: createOperation('add', buildOperationNest(depth - 1), createConstant(1))
}

// A value that throws the moment anything reads its member.
export const HOSTILE_VALUE = {
	keep: 1,
	get boom(): number {
		throw new Error('boom')
	},
}

// A proxy that throws the moment anything lists its keys.
export const HOSTILE_PROXY = new Proxy(
	{},
	{
		ownKeys() {
			throw new Error('boom')
		},
	},
)

// An evaluator that returns a result with no state, as one written against an older shape would.
export const SILENT_EVALUATOR = {
	id: 'silent',
	evaluate() {
		return { actual: 5 }
	},
	batch() {
		return []
	},
}

// An evaluator that throws on every read.
export const THROWING_EVALUATOR = {
	id: 'throwing',
	evaluate() {
		throw new Error('boom')
	},
	batch() {
		return []
	},
}

// An object of `depth` levels where each level holds the next twice, so its tree is 2^depth wide.
export function buildSharedNest(depth: number): Record<string, unknown> {
	if (depth <= 0) return { leaf: 1 }
	const next = buildSharedNest(depth - 1)
	return { a: next, b: next }
}

/** Builds a finite shared tree whose object-key visits the supplied counter records. */
export function buildCountedNest(
	depth: number,
	counter: ReadCounter,
): Readonly<Record<string, unknown>> {
	const next = depth <= 0 ? undefined : buildCountedNest(depth - 1, counter)
	const value = next === undefined ? { leaf: 1 } : { a: next, b: next }
	return new Proxy(value, {
		ownKeys(target) {
			counter.increment()
			return Reflect.ownKeys(target)
		},
	})
}

export function createShapedDefinition(premise: Expression, shape: ContractShape) {
	const conclusion = createFlagAtom('ok')
	return createLogicalDefinition('d', 'd', [createRule('r', [premise], conclusion)], { shape })
}

/**
 * Reads what a logical result's trace says about its answer, the same for either strategy.
 *
 * @remarks
 * Only the engine's own lines change: a proof's line drops, and the strategy's name reads as
 * forward on the line that carries it. Any other text stays as it is, so a difference in it fails.
 *
 * @param lines - A result's trace
 * @returns The lines without a proof's, with the strategy's name read as forward
 */
export function readAnswerLines(lines: readonly string[]): readonly string[] {
	return lines
		.filter((line) => !line.startsWith('Proof: '))
		.map((line) =>
			line.replace(/^Backward chaining (converged at iteration \d+)$/, 'Forward chaining $1'),
		)
}

/** Reads a result's faults as `contract`'s text, one line for each fault. */
export function readFaultTexts(result: Pick<ReasonResult, 'faults'>): readonly string[] {
	return result.faults.map((fault) => describeFaults([fault]))
}

/** Declares an evaluator with state: it records each field it reads. */
export interface ScriptedEvaluatorInterface extends EvaluatorInterface {
	readonly reads: readonly string[]
}

class ScriptedEvaluator implements ScriptedEvaluatorInterface {
	readonly id = 'scripted'
	readonly #inner = createEvaluator()
	readonly #script: (read: number) => Subject
	readonly #reads: string[] = []

	constructor(script: (read: number) => Subject) {
		this.#script = script
	}

	get reads(): readonly string[] {
		return this.#reads
	}

	evaluate(check: Check, _subject: Subject): CheckResult {
		this.#reads.push(String(check.field))
		return this.#inner.evaluate(check, this.#script(this.#reads.length))
	}

	batch(checks: readonly Check[], subject: Subject): readonly CheckResult[] {
		return checks.map((check) => this.evaluate(check, subject))
	}
}

/**
 * Creates an evaluator whose answer depends on how many reads it has had.
 *
 * @param script - Given the read's number, from 1, returns the subject that read sees, or throws
 * @returns The evaluator, which records each field it reads
 */
export function createScriptedEvaluator(
	script: (read: number) => Subject,
): ScriptedEvaluatorInterface {
	return new ScriptedEvaluator(script)
}

export function reasonRules(
	subject: Subject,
	rules: readonly Rule[],
	strategy: ChainStrategy = 'forward',
) {
	return expectLogical(
		logicalReasoner.reason(subject, createLogicalDefinition('d', 'd', rules, { strategy })),
	)
}

export function runAtDepth(depth: number) {
	const definition = createLogicalDefinition('d', 'd', FORWARD_CHAIN, { depth })
	return expectLogical(logicalReasoner.reason({ k0: true }, definition))
}

export function computeBackwardConclusion(
	provablePriority: number,
	unprovablePriority: number,
): CheckState {
	const definition = createLogicalDefinition(
		'd',
		'd',
		[
			createRule('provable', [createAtom('a', 'equals', true)], createAtom('x', 'equals', true), {
				priority: provablePriority,
			}),
			createRule(
				'unprovable',
				[createAtom('missing', 'equals', true)],
				createAtom('y', 'equals', true),
				{
					priority: unprovablePriority,
				},
			),
		],
		{ strategy: 'backward' },
	)
	return expectLogical(logicalReasoner.reason({ a: true, missing: false }, definition)).conclusion
}

export function buildBackwardChain() {
	return sequence(6, 1)
		.map((index) => createDerivationRule(`r${index}`, `k${index - 1}`, true, `k${index}`))
		.reverse()
}

export function readRuleApplied(id: string, depth: number | undefined) {
	const definition = createLogicalDefinition('d', 'd', buildBackwardChain(), {
		strategy: 'backward',
		...(depth === undefined ? {} : { depth }),
	})
	const result = expectLogical(logicalReasoner.reason({ k0: true }, definition))
	return result.rules.find((entry) => entry.id === id)?.state
}

export function computeDepthBoundary() {
	return sequence(6, 1).map((hops) => {
		const chain = sequence(hops, 1)
			.map((index) => createDerivationRule(`r${index}`, `k${index - 1}`, true, `k${index}`))
			.reverse()
		const definition = createLogicalDefinition('d', 'd', chain, { strategy: 'backward', depth: 3 })
		return expectLogical(logicalReasoner.reason({ k0: true }, definition)).success
	})
}

export function evaluateDeepCompound(leafValue: boolean) {
	const deep = deepCompound(1000, createAtom('deep', 'equals', true))
	const definition = createLogicalDefinition('d', 'd', [
		createRule('nest', [deep], createAtom('ok', 'equals', true)),
	])
	return expectLogical(logicalReasoner.reason({ deep: leafValue }, definition))
}

export const FORWARD_CHAIN = sequence(6, 1).map((index) =>
	createDerivationRule(`r${index}`, `k${index - 1}`, true, `k${index}`),
)

export const deductiveReasoner = createDeductiveReasoner()

export function createMortality(subjects: readonly string[] = ['socrates']) {
	return createDeductiveDefinition(
		'mortality',
		'Mortality',
		subjects.map((name, index) => createFact(`f${index + 1}`, 'human', [name])),
		[
			createDeduction(
				'i1',
				[createFact('p1', 'human', ['?x'])],
				createFact('c1', 'mortal', ['?x']),
			),
		],
	)
}

export function hasDerivedPair(
	result: ReturnType<typeof expectDeductive>,
	x: number,
	y: number,
): boolean {
	return result.derived.some((derived) => derived.terms[0] === x && derived.terms[1] === y)
}

export function readConfidence(
	result: ReturnType<typeof expectDeductive>,
	predicate: string,
): number | undefined {
	return result.derived.find((derived) => derived.predicate === predicate)?.confidence
}

export function createMixedArity() {
	return createDeductiveDefinition(
		'mixed-arity',
		'Mixed-arity',
		[
			createFact('f1', 'rel', ['a', 'b'], 0.9),
			createFact('f2', 'rel', ['x', 'y', 'z'], 0.8),
			createFact('f3', 'rel', ['b', 'c'], 0.7),
		],
		[
			createDeduction(
				'pair-rule',
				[createFact('p1', 'rel', ['?x', '?y'])],
				createFact('c1', 'pair', ['?x', '?y']),
				{
					confidence: 0.5,
				},
			),
			createDeduction(
				'triple-rule',
				[createFact('p2', 'rel', ['?x', '?y', '?z'])],
				createFact('c2', 'triple', ['?x', '?y', '?z']),
				{ confidence: 0.5 },
			),
		],
	)
}

export function createDeductionChain(length: number) {
	return sequence(length).map((step) =>
		createDeduction(
			`i${step}`,
			[createFact(`a${step}`, `p${step + 1}`, ['?x'])],
			createFact(`c${step}`, `p${step}`, ['?x']),
		),
	)
}

/**
 * Scans a deductive result's proof for a step that does not follow.
 *
 * @remarks
 * Each step is derived again from its own premises through its deduction, its premises must be
 * stated, subject, or earlier facts, every step but the last must be rested on, and the last must
 * state the result's one fact.
 *
 * @param definition - The definition the run read
 * @param subject - The subject the run read
 * @param result - The result
 * @returns One text for each break, so a sound proof gives none
 */
export function scanProof(
	definition: DeductiveDefinition,
	subject: Subject,
	result: DeductiveResult,
): readonly string[] {
	const proof = result.proof ?? []
	const identities = new Map<object, number>()
	const stated = [...definition.facts, ...subjectToFacts(subject).facts]
	return [
		...(proof.length > 0 && proof.at(-1)?.fact !== result.derived[0] ? ['goal is not last'] : []),
		...proof.flatMap((step, index) => {
			const deduction = definition.deductions.find((entry) => entry.id === step.deduction)
			if (deduction === undefined) return [`${index}: unknown deduction`]
			const known = new Set(
				[...stated, ...proof.slice(0, index).map((entry) => entry.fact)].map((fact) =>
					factToKey(fact, identities),
				),
			)
			const bindings = deduction.premises.reduce<Record<string, unknown> | undefined>(
				(bound, premise, position) => {
					const fact = step.premises[position]
					return bound === undefined || fact === undefined
						? undefined
						: matchFacts(premise, fact, bound)
				},
				{},
			)
			const conclusion = instantiateFact(deduction.conclusion, bindings ?? {})
			const product = step.premises.reduce((total, fact) => total * (fact.confidence ?? 1), 1)
			const confidence = roundTo(product * (deduction.confidence ?? 1), CONFIDENCE_PRECISION)
			const rested =
				index === proof.length - 1 ||
				proof.slice(index + 1).some((later) => later.premises.includes(step.fact))
			return [
				...(step.premises.length === deduction.premises.length ? [] : [`${index}: premise count`]),
				...(bindings === undefined ? [`${index}: a premise does not match`] : []),
				...(factToKey(conclusion, identities) === factToKey(step.fact, identities)
					? []
					: [`${index}: the fact does not follow`]),
				...(confidence === step.fact.confidence ? [] : [`${index}: confidence`]),
				...(step.premises.every((fact) => known.has(factToKey(fact, identities)))
					? []
					: [`${index}: a premise is neither stated nor derived before it`]),
				...(rested ? [] : [`${index}: no later step rests on it`]),
			]
		}),
	]
}

/**
 * Derives a deductive definition's facts by a second mechanism: a depth-first join over plain
 * lists, with no index, no keys, and its own one-way matching.
 *
 * @param definition - The definition, its stated facts distinct
 * @param subject - The subject
 * @returns The derived facts, in derivation order
 */
export function deriveReference(
	definition: DeductiveDefinition,
	subject: Subject,
): readonly Fact[] {
	const known: Fact[] = [...definition.facts, ...subjectToFacts(subject).facts]
	const base = known.length
	sequence(definition.depth ?? 10).some(() => extendReference(definition, known) === 0)
	return known.slice(base)
}

/** Appends what one pass of a deductive definition derives to `known`, and counts it. */
export function extendReference(definition: DeductiveDefinition, known: Fact[]): number {
	const before = known.length
	for (const deduction of definition.deductions) {
		if (deduction.enabled === false) continue
		const snapshot = [...known]
		for (const { bindings, weight } of joinReference(deduction.premises, snapshot, new Map(), 1)) {
			const terms = deduction.conclusion.terms.map((term) =>
				typeof term === 'string' && bindings.has(term) ? bindings.get(term) : term,
			)
			const predicate = deduction.conclusion.predicate
			const held = known.some(
				(fact) =>
					fact.predicate === predicate &&
					fact.terms.length === terms.length &&
					fact.terms.every((term, index) => [term].includes(terms[index])),
			)
			if (held) continue
			const product = weight * (deduction.confidence ?? 1)
			const confidence = Math.round(product * 10_000) / 10_000
			known.push({ id: deduction.conclusion.id, predicate, terms, confidence })
		}
	}
	return known.length - before
}

/** Joins premises depth-first over plain lists, carrying the product of the facts they matched. */
export function joinReference(
	premises: readonly Fact[],
	facts: readonly Fact[],
	bindings: ReadonlyMap<string, unknown>,
	weight: number,
): ReadonlyArray<{ readonly bindings: ReadonlyMap<string, unknown>; readonly weight: number }> {
	const [premise, ...rest] = premises
	if (premise === undefined) return [{ bindings, weight }]
	return facts.flatMap((fact) => {
		if (fact.predicate !== premise.predicate || fact.terms.length !== premise.terms.length)
			return []
		const bound = premise.terms.reduce<ReadonlyMap<string, unknown> | undefined>(
			(held, term, index) => {
				if (held === undefined) return undefined
				const value = fact.terms[index]
				const variable = typeof term === 'string' && term.startsWith('?')
				if (variable && !held.has(term)) return new Map([...held, [term, value]])
				return [variable ? held.get(term) : term].includes(value) ? held : undefined
			},
			bindings,
		)
		return bound === undefined
			? []
			: joinReference(rest, facts, bound, weight * (fact.confidence ?? 1))
	})
}

/** Represents one run beside what it read. */
export interface OwnedRun {
	readonly definition: Definition
	readonly subject: Subject
	readonly result: ReasonResult
	/** Holds the message of the error the run was made to throw. */
	readonly thrown?: string
}

/** Runs one subject through a reasoner and keeps what it read. */
export function runOwned(
	reasoner: ReasonerInterface,
	subject: Subject,
	definition: Definition,
	thrown?: string,
): OwnedRun {
	const result = requireVerdict(reasoner.reason(subject, definition))
	return { definition, subject, result, ...(thrown === undefined ? {} : { thrown }) }
}

/** Creates a quantitative definition of one group holding one factor. */
export function createFactorDefinition(
	factor: ReturnType<typeof createStaticFactor>,
): QuantitativeDefinition {
	return createQuantitativeDefinition('score', 'Score', [
		createFactorGroup('drivers', 'sum', [factor]),
	])
}

/** Creates a logical definition whose `adult` rule reads `age` and whose `ok` rule reads `adult`. */
export function createAdultDefinition(operator: Comparison, value: unknown) {
	return createLogicalDefinition('tier', 'Tier', [
		createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
		createRule('ok', [createAtom('adult', operator, value)], createAtom('ok', 'equals', true)),
	])
}

/** Creates a deductive definition of one join over a stated family and a subject's fields. */
export function createFamilyDefinition(strategy: ChainStrategy, depth = 10): DeductiveDefinition {
	return createDeductiveDefinition(
		'family',
		'Family',
		[
			createFact('f1', 'parent', ['alice', 'bob']),
			createFact('f2', 'parent', ['bob', 'carol'], 0.9),
		],
		[
			createDeduction(
				'elder',
				[createFact('p3', 'grand', ['?x', '?z']), createFact('p4', 'has', ['rank', '?r'])],
				createFact('c2', 'elder', ['?x', '?r']),
			),
			createDeduction(
				'grand',
				[createFact('p1', 'parent', ['?x', '?y']), createFact('p2', 'parent', ['?y', '?z'])],
				createFact('c1', 'grand', ['?x', '?z']),
			),
		],
		{ strategy, depth },
	)
}

/** Creates a symbolic definition of two equations, the first reading the second's target. */
export function createAheadDefinition() {
	return createSymbolicDefinition('rate', 'Rate', [
		createEquation(
			'first',
			createVariable('x'),
			createOperation('add', createVariable('y'), createVariable('seed')),
			'x',
		),
		createEquation('second', createVariable('y'), createConstant(1), 'y'),
	])
}

/** Holds a passing run of each reasoner. */
export const PASSED_RUNS: ReadonlyArray<() => OwnedRun> = Object.freeze([
	() =>
		runOwned(
			createQuantitativeReasoner(),
			{ state: 'CA', age: 30 },
			createFactorDefinition(
				createLookupFactor(
					'state',
					'state',
					{ CA: 5 },
					{ checks: [createCheck('age', 'from', 18)] },
				),
			),
		),
	() => runOwned(createLogicalReasoner(), { age: 30 }, createAdultDefinition('equals', true)),
	() =>
		runOwned(
			createSymbolicReasoner(),
			{ seed: 2 },
			createSymbolicDefinition('rate', 'Rate', [
				createEquation('second', createVariable('y'), createVariable('seed'), 'y'),
			]),
		),
	() => runOwned(createDeductiveReasoner(), { rank: 'first' }, createFamilyDefinition('forward')),
	() => runOwned(createDeductiveReasoner(), { rank: '?x' }, createFamilyDefinition('backward')),
])

/**
 * Holds a run that refuses for each cause a reasoner gives, and names the causes that belong to the
 * packages composing its runs.
 */
export const REFUSED_RUNS: Readonly<Record<ReasonRefusalCause, 'packages' | (() => OwnedRun)>> =
	Object.freeze({
		definition: () =>
			runOwned(
				createQuantitativeReasoner(),
				{},
				createQuantitativeDefinition('score', 'Score', [createFactorGroup('drivers', 'sum', [])]),
			),
		required: () =>
			runOwned(
				createQuantitativeReasoner(),
				{ age: 10 },
				createFactorDefinition(
					createStaticFactor('flat', 1, {
						required: true,
						checks: [createCheck('age', 'from', 18)],
					}),
				),
			),
		source: () =>
			runOwned(
				createQuantitativeReasoner(),
				{ state: 'NY' },
				createFactorDefinition(createLookupFactor('state', 'state', { CA: 5 })),
			),
		value: () =>
			runOwned(
				createQuantitativeReasoner(),
				{},
				createFactorDefinition(
					createStaticFactor('flat', 1, { transforms: [createTransform('divide', 0)] }),
				),
			),
		operator: () =>
			runOwned(
				createLogicalReasoner(),
				{ a: 1 },
				createLogicalDefinition('tier', 'Tier', [
					createRule('odd', [createUncheckedAtom('a', 'odd', 1)], createAtom('ok', 'equals', true)),
				]),
			),
		supplied: () =>
			runOwned(
				createLogicalReasoner(),
				{ age: 30, adult: true },
				createAdultDefinition('equals', true),
			),
		conflict: () =>
			runOwned(
				createLogicalReasoner(),
				{ flag: true },
				createLogicalDefinition('tier', 'Tier', [
					createRule(
						'low',
						[createAtom('flag', 'equals', true)],
						createAtom('tier', 'equals', 'a'),
					),
					createRule(
						'top',
						[createAtom('flag', 'equals', true)],
						createAtom('tier', 'equals', 'b'),
					),
				]),
			),
		order: () =>
			runOwned(
				createLogicalReasoner(),
				{},
				createLogicalDefinition('tier', 'Tier', [
					createRule(
						'self',
						[createCompound('not', [createAtom('a', 'equals', true)])],
						createAtom('a', 'equals', true),
					),
				]),
			),
		comparison: () =>
			runOwned(createLogicalReasoner(), { age: 10 }, createAdultDefinition('above', 5)),
		depth: () =>
			runOwned(createDeductiveReasoner(), { rank: 'first' }, createFamilyDefinition('backward', 1)),
		unsolved: () =>
			runOwned(
				createSymbolicReasoner(),
				{},
				createSymbolicDefinition('rate', 'Rate', [
					createEquation(
						'first',
						createOperation('abs', createVariable('x')),
						createConstant(5),
						'x',
					),
				]),
			),
		thrown: () =>
			runOwned(
				createLogicalReasoner({
					evaluator: {
						id: 'throwing',
						evaluate: () => {
							throw new Error('evaluator read failed')
						},
						batch: () => [],
					},
				}),
				{ age: 30 },
				createAdultDefinition('equals', true),
				'evaluator read failed',
			),
		malformed: () =>
			runOwned(
				createQuantitativeReasoner({
					evaluator: {
						id: 'short',
						evaluate: (check) => ({ check, state: 'met', actual: undefined }),
						batch: () => [],
					},
				}),
				{ age: 30 },
				createFactorDefinition(
					createStaticFactor('flat', 1, { checks: [createCheck('age', 'from', 18)] }),
				),
			),
		unread: 'packages',
		silent: 'packages',
	})

/** Lists each cause a reasoner gives beside the run that refuses for it. */
export const CAUSED_RUNS: ReadonlyArray<readonly [ReasonRefusalCause, () => OwnedRun]> =
	Object.freeze(
		REASON_REFUSAL_CAUSES.flatMap(
			(cause): ReadonlyArray<readonly [ReasonRefusalCause, () => OwnedRun]> => {
				const run = REFUSED_RUNS[cause]
				return run === 'packages' ? [] : [[cause, run]]
			},
		),
	)

/** Creates an evaluator whose `batch` answers what it is given, as an untrusted one can. */
export function createBatchEvaluator(answer: () => unknown): EvaluatorInterface {
	return invokeUnchecked<EvaluatorInterface>(Object, Object.assign, [
		{},
		{ id: 'batch', evaluate: answer, batch: answer },
	])
}

/** Holds an aggregator that throws on every list. */
export const THROWING_AGGREGATOR = {
	id: 'throwing',
	aggregate(): number {
		throw new Error('no sum')
	},
}

/** Creates a factor that reads as well formed once and throws after that. */
export function createHostileFactor(): ReturnType<typeof createStaticFactor> {
	const reads = new ReadCounter()
	return Object.defineProperty(createStaticFactor('hostile', 1), 'bounds', {
		get() {
			reads.increment()
			if (reads.count > 1) throw new Error('bounds read failed')
			return undefined
		},
	})
}

/** Runs one untrusted factor under the aggregations its group and its definition name. */
export function runUncheckedFactor(
	factor: unknown,
	aggregation: unknown = 'sum',
	outer: unknown = 'sum',
): QuantitativeResult {
	return expectQuantitative(
		invokeUnchecked<ReasonResult>(quantitativeReasoner, quantitativeReasoner.reason, [
			{ a: 'x', age: 70 },
			{
				reasoning: 'quantitative',
				id: 'd',
				name: 'd',
				aggregation: outer,
				groups: [{ id: 'g', name: 'g', aggregation, factors: [factor] }],
			},
		]),
	)
}

/** Creates a rule whose one check names an operator the engine does not know. */
export function createOddRule(field: string): Rule {
	return createRule('odd', [createUncheckedAtom(field, 'odd', 1)], createFlagAtom('odd'))
}

/** Creates a deductive definition that grants all to what its premises match. */
export function createGrantDefinition(
	premises: readonly Fact[],
	strategy: ChainStrategy,
): DeductiveDefinition {
	return createDeductiveDefinition(
		'grant',
		'Grant',
		[createFact('f', 'allowed', ['admin'])],
		[createDeduction('i', premises, createFact('c', 'granted', ['all']))],
		{ strategy },
	)
}

/** Represents one definition the member sweep mutates, beside the run that accepts it. */
export interface SweptRun {
	readonly name: string
	readonly reasoner: ReasonerInterface
	readonly subject: Subject
	readonly definition: Definition
}

/** Represents what one mutated member came to. */
export interface SweptMember {
	readonly path: string
	readonly replacement: string
	/**
	 * Holds `named` when a refusal names the part, and `unnamed` when none does, or when one gives an
	 * operator nobody wrote.
	 */
	readonly outcome: 'accepted' | 'named' | 'unnamed' | 'ran'
	/** Holds whether `validate` accepts what the run refuses as a `definition`. */
	readonly disputed: boolean
}

/** Holds the values the sweep writes in each member's place; an empty list deletes it. */
export const REPLACEMENTS: ReadonlyArray<readonly [string, readonly unknown[]]> = Object.freeze([
	['null', [null]],
	['deleted', []],
	['a number', [7]],
	['a string', ['zz']],
	['an array', [[]]],
	['an object', [{}]],
	['true', [true]],
	['false', [false]],
])

/** Holds the members whose own members no definition type declares. */
export const OPAQUE_MEMBERS: ReadonlySet<string> = Object.freeze(
	new Set(['shape', 'terms', 'value']),
)

/** Holds the refusal members that locate a part of a definition. */
export const PART_LOCATORS = [
	'group',
	'factor',
	'rule',
	'equation',
	'deduction',
	'index',
	'key',
] as const

/** Lists the path of every member a definition's types declare. */
export function listMemberPaths(
	value: unknown,
	path: readonly string[] = [],
): ReadonlyArray<readonly string[]> {
	if (!isArray<unknown>(value) && !isRecord(value)) return []
	return Object.entries(value).flatMap(([key, member]) => [
		[...path, key],
		...(OPAQUE_MEMBERS.has(key) ? [] : listMemberPaths(member, [...path, key])),
	])
}

/** Copies a value with one member replaced, or deleted when the replacement is empty. */
export function replaceMember(
	value: unknown,
	path: readonly string[],
	replacement: readonly unknown[],
): unknown {
	const [key, ...rest] = path
	if (key === undefined) return replacement[0]
	const copy: object = isArray<unknown>(value) ? [...value] : { ...Object(value) }
	if (rest.length === 0 && replacement.length === 0) Reflect.deleteProperty(copy, key)
	else Reflect.set(copy, key, replaceMember(Reflect.get(copy, key), rest, replacement))
	return copy
}

/** Reads the members that locate the part a path runs through, in the definition as it was. */
export function locateMember(
	definition: Definition,
	path: readonly string[],
): Readonly<Record<string, unknown>> {
	const [list = '', place, member, nested, inner] = path
	if (place === undefined || list === 'bounds') return {}
	if (list === 'variables') return { key: place }
	const parts: readonly unknown[] = Object(Reflect.get(definition, list))
	const index = Number(place)
	const part: object = Object(parts[index])
	const id: unknown = Reflect.get(part, 'id')
	if (list === 'groups' && member === 'factors' && nested !== undefined) {
		const factors: readonly unknown[] = Object(Reflect.get(part, 'factors'))
		const factor: object = Object(factors[Number(nested)])
		return inner === undefined || inner === 'id'
			? { group: id, index: Number(nested) }
			: { group: id, factor: Reflect.get(factor, 'id') }
	}
	if (list === 'facts' || member === undefined || member === 'id') return { index }
	return { [list.slice(0, -1)]: id }
}

/** Runs a definition with one member replaced and reads what it came to. */
export function runMember(
	run: SweptRun,
	path: readonly string[],
	[replacement, values]: readonly [string, readonly unknown[]],
): SweptMember {
	const { reasoner, subject, definition } = run
	const mutated = replaceMember(definition, path, values)
	const place = { path: path.join('.'), replacement, disputed: false }
	if (isDefinition(mutated) && mutated.reasoning === definition.reasoning) {
		const { refusals } = requireVerdict(reasoner.reason(subject, mutated))
		const refused = refusals.some((refusal) => refusal.cause === 'definition')
		return {
			...place,
			outcome: 'accepted',
			disputed: refused && reasoner.validate(mutated).valid,
		}
	}
	const ran = attempt(() =>
		invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [subject, mutated]),
	)
	if (!isSuccess(ran)) {
		const mismatched = isReasonError(ran.error) && ran.error.code === 'MISMATCH'
		return { ...place, outcome: mismatched && path[0] === 'reasoning' ? 'named' : 'ran' }
	}
	const { success, refusals } = requireVerdict(ran.value)
	if (success || refusals.length === 0) return { ...place, outcome: 'ran' }
	const expected = locateMember(definition, path)
	// A rule's check on a derived key is located by the rule and the key.
	const named = refusals.some((refusal) =>
		PART_LOCATORS.every(
			(locator) =>
				refusal[locator] === expected[locator] || (locator === 'key' && refusal.rule !== undefined),
		),
	)
	// The one operator a swept definition does not know is the text a replacement wrote.
	const authored = refusals.every(
		(refusal) =>
			refusal.cause !== 'operator' ||
			(typeof refusal.operator === 'string' && refusal.operator === values[0]),
	)
	return { ...place, outcome: named && authored ? 'named' : 'unnamed' }
}

/** Runs every replacement of every member of one definition. */
export function sweepMembers(run: SweptRun): readonly SweptMember[] {
	return listMemberPaths(run.definition).flatMap((path) =>
		REPLACEMENTS.map((replacement) => runMember(run, path, replacement)),
	)
}

/** Creates a sweep run whose reasoner gives one result whatever it reads. */
export function createSweptAnswer(run: SweptRun, result: ReasonResult): SweptRun {
	return {
		...run,
		reasoner: {
			id: run.reasoner.id,
			reasoning: run.reasoner.reasoning,
			supports: () => true,
			validate: () => ({ valid: true, errors: [], warnings: [] }),
			reason: () => result,
		},
	}
}

/** Creates a quantitative definition that holds every member its types declare. */
export function createSweptScore(): QuantitativeDefinition {
	return {
		reasoning: 'quantitative',
		id: 'score',
		name: 'Score',
		description: 'Every member.',
		groups: [
			{
				id: 'drivers',
				name: 'Drivers',
				description: 'Every origin.',
				factors: [
					{
						id: 'base',
						name: 'Base',
						description: 'Every member but a fallback.',
						source: { origin: 'static', value: 2 },
						checks: [
							{ field: 'age', operator: 'from', value: 18 },
							{ field: ['home', 'rooms'], operator: 'above', value: 1 },
						],
						transforms: [{ operation: 'multiply', operand: 2 }, { operation: 'round' }],
						bounds: { minimum: 0, maximum: 100 },
						weight: 2,
						priority: 1,
						enabled: true,
						required: true,
					},
					{ id: 'age', name: 'Age', source: { origin: 'field', field: 'age' } },
					{
						id: 'zone',
						name: 'Zone',
						source: { origin: 'lookup', field: 'state', table: { CA: 5, NY: 6 } },
						fallback: 1,
					},
					{
						id: 'band',
						name: 'Band',
						source: {
							origin: 'range',
							field: 'age',
							ranges: [
								{ bounds: { maximum: 17 }, value: 1 },
								{ bounds: { minimum: 18, maximum: 50 }, value: 3 },
								{ value: 9 },
							],
						},
					},
				],
				aggregation: 'average',
				base: 1,
				bounds: { minimum: 0, maximum: 1000 },
				enabled: true,
				strict: true,
			},
		],
		aggregation: 'sum',
		base: 1,
		bounds: { minimum: 0, maximum: 1000 },
		precision: 2,
		shape: objectShape({
			age: numberShape(),
			state: stringShape(),
			home: objectShape({ rooms: numberShape() }),
		}),
	}
}

/** Creates a logical definition that holds every member its types declare. */
export function createSweptTier(strategy: ChainStrategy): LogicalDefinition {
	return {
		reasoning: 'logical',
		id: 'tier',
		name: 'Tier',
		description: 'Every member.',
		rules: [
			{
				id: 'adult',
				name: 'Adult',
				description: 'Both forms.',
				premises: [
					createCompound('and', [
						createAtom('age', 'from', 18),
						createCompound('not', [createAtom('banned', 'equals', true)]),
					]),
				],
				conclusion: createCompound('and', [
					createAtom('adult', 'equals', true),
					createAtom('tier', 'equals', 'gold'),
				]),
				priority: 1,
				enabled: true,
			},
			{
				id: 'ok',
				name: 'Ok',
				premises: [createAtom('adult', 'equals', true)],
				conclusion: createAtom('ok', 'equals', true),
			},
		],
		strategy,
		depth: 10,
		shape: objectShape({ age: numberShape(), banned: booleanShape() }),
	}
}

/** Creates a symbolic definition that holds every member its types declare. */
export function createSweptRate(): SymbolicDefinition {
	return {
		reasoning: 'symbolic',
		id: 'rate',
		name: 'Rate',
		description: 'Every member.',
		equations: [
			{
				id: 'first',
				name: 'First',
				description: 'Every form.',
				left: createOperation('multiply', createVariable('x'), createConstant(2)),
				right: createOperation('add', createVariable('y'), createVariable('seed')),
				target: 'x',
			},
			{
				id: 'second',
				name: 'Second',
				left: createVariable('z'),
				right: createOperation('abs', createVariable('x')),
				target: 'z',
			},
		],
		variables: { seed: 3 },
		precision: 2,
		shape: objectShape({ y: numberShape() }),
	}
}

/** Creates a deductive definition that holds every member its types declare. */
export function createSweptFamily(strategy: ChainStrategy): DeductiveDefinition {
	return {
		reasoning: 'deductive',
		id: 'family',
		name: 'Family',
		description: 'Every member.',
		deductions: [
			{
				id: 'grand',
				name: 'Grand',
				description: 'Every member.',
				premises: [
					createFact('p1', 'parent', ['?x', '?y'], 1),
					createFact('p2', 'parent', ['?y', '?z']),
				],
				conclusion: createFact('c1', 'grand', ['?x', '?z'], 1),
				confidence: 0.9,
				enabled: true,
			},
		],
		facts: [
			createFact('f1', 'parent', ['alice', 'bob'], 0.9),
			createFact('f2', 'parent', ['bob', 'carol']),
		],
		strategy,
		depth: 10,
		shape: objectShape({ rank: stringShape() }),
	}
}

/** Holds the definitions the member sweep mutates, one of each kind and strategy. */
export const SWEPT_RUNS: readonly SweptRun[] = Object.freeze([
	{
		name: 'quantitative',
		reasoner: quantitativeReasoner,
		subject: { age: 30, state: 'CA', home: { rooms: 3 } },
		definition: createSweptScore(),
	},
	...(['forward', 'backward'] as const).map((strategy) => ({
		name: `logical, ${strategy}`,
		reasoner: logicalReasoner,
		subject: { age: 30, banned: false },
		definition: createSweptTier(strategy),
	})),
	{
		name: 'symbolic',
		reasoner: symbolicReasoner,
		subject: { y: 5 },
		definition: createSweptRate(),
	},
	...(['forward', 'backward'] as const).map((strategy) => ({
		name: `deductive, ${strategy}`,
		reasoner: deductiveReasoner,
		subject: { rank: 'first' },
		definition: createSweptFamily(strategy),
	})),
])

/** Reads an array node's entries as its children. */
export function readArrayNode(node: object): readonly unknown[] | undefined {
	return isArray<unknown>(node) ? node : undefined
}

/**
 * Scans a run's result for a text nothing it read holds.
 *
 * @remarks
 * `trace`, `faults`, and `repairs` are left out, because the first is narration and the others are
 * `contract`'s own entries. Any other text must sit in the definition, the subject, a closed
 * vocabulary this package exports, or the message of the error the run was made to throw.
 *
 * @param run - The run
 * @returns The texts nothing holds
 */
export function scanOwnedTexts(run: OwnedRun): readonly string[] {
	const { trace: _trace, faults: _faults, repairs: _repairs, ...result } = run.result
	const subject = new Set(Object.keys(run.subject))
	const held = new Set([
		...collectTexts(run.definition, { keyed: true }),
		...collectTexts(run.subject, { keyed: true }),
		...REASONINGS,
		...CHECK_STATES,
		...REASON_REFUSAL_CAUSES,
		SUBJECT_PREDICATE,
		...(run.thrown === undefined ? [] : [run.thrown]),
	])
	return collectTexts(result).filter(
		(text) =>
			!held.has(text) &&
			!(
				text.startsWith(SUBJECT_FACT_PREFIX) && subject.has(text.slice(SUBJECT_FACT_PREFIX.length))
			),
	)
}

/** Generates a small deductive definition and a subject, `?` strings and NaN among their terms. */
export function generateDeductiveRun(random: () => number): {
	readonly definition: DeductiveDefinition
	readonly subject: Subject
} {
	const predicates: ReadonlyArray<readonly [string, number]> = [
		['p', 1],
		['q', 1],
		['r', 2],
		['s', 2],
		['has', 2],
	]
	const derivable: ReadonlyArray<readonly [string, number]> = [
		['t', 1],
		['u', 2],
		['v', 1],
	]
	const values = ['a', 'b', 1, Number.NaN, '?x', '?k']
	const variables = ['?x', '?y', '?z']
	const stated = sequence(2 + Math.floor(random() * 6)).map((index) => {
		const [predicate, arity] = pickOne(random, predicates)
		const terms = sequence(arity).map(() => pickOne(random, values))
		const confidence = pickOne(random, [1, 1, 0.9, 0.5])
		return createFact(`f${index}`, predicate, terms, confidence)
	})
	const facts = stated.filter(
		(fact, index) =>
			stated.findIndex(
				(other) =>
					other.predicate === fact.predicate &&
					other.terms.length === fact.terms.length &&
					other.terms.every((term, position) => [term].includes(fact.terms[position])),
			) === index,
	)
	const deductions = sequence(2 + Math.floor(random() * 6)).map((index) => {
		const premises = sequence(1 + Math.floor(random() * 3)).map((position) => {
			const pool = random() < 0.4 ? derivable : predicates
			const [predicate, arity] = pickOne(random, pool)
			const terms = sequence(arity).map((place) =>
				predicate === 'has' && place === 0
					? pickOne(random, ['role', 'rank'])
					: pickOne(random, random() < 0.9 ? variables : values),
			)
			return createFact(`p${index}.${position}`, predicate, terms)
		})
		const [predicate, arity] = pickOne(random, random() < 0.8 ? derivable : predicates)
		const terms = sequence(arity).map(() => pickOne(random, random() < 0.85 ? variables : values))
		return createDeduction(`i${index}`, premises, createFact(`c${index}`, predicate, terms), {
			confidence: pickOne(random, [1, 1, 0.8]),
			enabled: random() < 0.92,
		})
	})
	return {
		definition: createDeductiveDefinition('g', 'G', facts, deductions),
		subject: { role: pickOne(random, values), rank: pickOne(random, values) },
	}
}

export function createAncestry(depth: number) {
	return createDeductiveDefinition(
		'ancestry',
		'Ancestry',
		sequence(5).map((node) => createFact(`p${node}`, 'parent', [node, node + 1])),
		[
			createDeduction(
				'base',
				[createFact('b1', 'parent', ['?x', '?y'])],
				createFact('cb', 'ancestor', ['?x', '?y']),
			),
			createDeduction(
				'trans',
				[createFact('t1', 'parent', ['?x', '?y']), createFact('t2', 'ancestor', ['?y', '?z'])],
				createFact('ct', 'ancestor', ['?x', '?z']),
			),
		],
		{ depth },
	)
}

export const AGE_DEFINITION = createQuantitativeDefinition(
	'age-score',
	'Age Score',
	[createFactorGroup('g1', 'sum', [createFieldFactor('age', 'age')])],
	{ base: 100 },
)

export const LOGICAL_DEFINITION = createLogicalDefinition('activation', 'Activation', [
	createRule(
		'activate',
		[createAtom('active', 'equals', true)],
		createAtom('result', 'equals', true),
	),
])

export const REASON_EVENTS = ['register', 'reason', 'error', 'destroy'] as const
export type ReasonEvent = (typeof REASON_EVENTS)[number]

export function createStringThrower(): ReasonerInterface {
	return {
		id: 'string-thrower',
		reasoning: 'quantitative',
		supports: (definition) => definition.reasoning === 'quantitative',
		validate: () => ({ valid: true, errors: [], warnings: [] }),
		reason: () => {
			// A deliberately non-Error throw — the String(error) branch.
			throw 'string-throw'
		},
	}
}

export function createMismatchedReasoner(): ReasonerInterface {
	return {
		id: 'mismatched',
		reasoning: 'logical',
		supports: (definition) => definition.reasoning === 'logical',
		validate: () => ({ valid: true, errors: [], warnings: [] }),
		reason: (_subject, definition) => {
			if (definition.reasoning !== 'quantitative') {
				throw new ReasonError(
					'MISMATCH',
					`Expected quantitative definition, got "${definition.reasoning}"`,
					{ definition: definition.id, reasoning: 'quantitative' },
				)
			}
			throw new Error('unreachable')
		},
	}
}

export const conditional: ReasonerInterface = {
	id: 'conditional',
	reasoning: 'quantitative',
	supports: (definition) => definition.reasoning === 'quantitative',
	validate: () => ({ valid: true, errors: [], warnings: [] }),
	reason: (subject) => {
		if (subject.fail === true) throw new Error('fail')
		const n = subject.n
		return {
			reasoning: 'quantitative',
			value: typeof n === 'number' ? n * 2 : 0,
			groups: [],
			count: 0,
			success: true,
			trace: [],
			refusals: [],
			faults: [],
			repairs: [],
			defaulted: [],
		}
	},
}

export const REAL_FAILURE_REASONER: ReasonerInterface = {
	id: 'real-failure',
	reasoning: 'quantitative',
	supports: (definition) => definition.reasoning === 'quantitative',
	validate: () => ({ valid: true, errors: [], warnings: [] }),
	reason: () => ({
		reasoning: 'quantitative',
		value: 0,
		groups: [],
		count: 0,
		success: false,
		trace: ['deliberate failure'],
		refusals: [{ cause: 'silent' }],
		faults: [],
		repairs: [],
		defaulted: [],
	}),
}

export function createRecordedReasoner(
	validations: ReturnType<typeof createRecorder<[Definition]>>,
): ReasonerInterface {
	return {
		id: 'counting',
		reasoning: 'quantitative',
		supports: (definition) => definition.reasoning === 'quantitative',
		validate: (definition) => {
			validations.handler(definition)
			return { valid: true, errors: [], warnings: [] }
		},
		reason: () => ({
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
		}),
	}
}

export function createReasonDestroyedCalls(
	reason: ReturnType<typeof createReason>,
): ReadonlyArray<() => unknown> {
	return [
		() => reason.reasoners(),
		() => reason.reasoner('quantitative'),
		() => reason.supports('quantitative'),
		() => reason.register(createQuantitativeReasoner()),
		() => reason.validate(buildStaticDefinition()),
		() => reason.reason({}, buildStaticDefinition()),
	]
}

export function runDefinitionScale() {
	const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
	const definitions = sequence(300).map((n) => buildStaticDefinition(`def-${n}`, n))
	const results = definitions.map((definition) => {
		return expectQuantitative(reason.reason({}, definition))
	})
	reason.destroy()
	return results
}

export function runSubjectScale() {
	const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
	const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
	const subjects = buildSubjects(7500)
	const results = reason.reason(subjects, buildStaticDefinition('scale-def', 9))
	return { results, events }
}

export const evaluator = createEvaluator()

export const ageFrom18 = createCheck('age', 'from', 18)
export const scoreAbove50 = createCheck('score', 'above', 50)
export const nameEqualsAlice = createCheck('name', 'equals', 'Alice')

export function evaluateArray(
	comparison: Comparison,
	expected: readonly unknown[],
	actual: unknown,
): CheckState {
	return evaluator.evaluate(createCheck('a', comparison, expected), { a: actual }).state
}

export const RISK_DEFINITION = createQuantitativeDefinition(
	'risk-score',
	'Risk Score',
	[
		createFactorGroup('age', 'sum', [
			createRangeFactor('age-band', 'age', [
				{ bounds: createBounds(undefined, 24), value: 30 },
				{ bounds: createBounds(25, 64), value: 15 },
				{ bounds: createBounds(65), value: 10 },
			]),
		]),
		createFactorGroup('financial', 'sum', [
			createFieldFactor('income-score', 'income', {
				transforms: [createTransform('divide', 1000)],
				bounds: createBounds(0, 40),
			}),
			createLookupFactor('state-score', 'state', { CA: 5, NY: 8, TX: 2 }, { fallback: 1 }),
		]),
	],
	{ base: 10, bounds: createBounds(0, 100), precision: 2 },
)

export const ELIGIBILITY_DEFINITION = createLogicalDefinition(
	'eligibility',
	'Eligibility',
	[
		createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
		createRule('risk', [createAtom('riskScore', 'from', 40)], createAtom('riskOk', 'equals', true)),
		createRule(
			'eligible',
			[createAtom('adult', 'equals', true), createAtom('riskOk', 'equals', true)],
			createAtom('eligible', 'equals', true),
		),
	],
	{ depth: 5 },
)

export const RATE_DEFINITION = createSymbolicDefinition(
	'rate',
	'Rate',
	[
		createEquation(
			'base-rate',
			createVariable('baseRate'),
			createOperation(
				'subtract',
				createConstant(15),
				createOperation('divide', createVariable('riskScore'), createConstant(10)),
			),
			'baseRate',
		),
		createEquation(
			'final-rate',
			createVariable('finalRate'),
			createOperation('maximum', createVariable('baseRate'), createConstant(3)),
			'finalRate',
		),
	],
	{ precision: 2 },
)

export function readApplied(
	result: ReturnType<typeof expectLogical>,
	id: string,
): CheckState | undefined {
	return result.rules.find((rule) => rule.id === id)?.state
}

export function runReasonScenarios(
	reason: ReasonInterface,
	quantitativeSubject: Subject,
	logicalSubject: Subject,
	symbolicSubject: Subject,
	detDeductiveDefinition: Definition,
) {
	return {
		quantitative: reason.reason(quantitativeSubject, RISK_DEFINITION),
		logical: reason.reason(logicalSubject, ELIGIBILITY_DEFINITION),
		symbolic: reason.reason(symbolicSubject, RATE_DEFINITION),
		deductive: reason.reason({}, detDeductiveDefinition),
	}
}

export function runScalePipeline(
	SCALE_SCORE_DEFINITION: Definition,
	SCALE_THRESHOLD_DEFINITION: Definition,
) {
	const reason = createReason({
		reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
	})
	const subjects = buildSubjects(5000)

	const quantitativeResults = reason.reason(subjects, SCALE_SCORE_DEFINITION)
	const scores = quantitativeResults.map((result) => expectQuantitative(result).value)

	const logicalSubjects = scores.map((score) => ({ score }))
	const logicalResults = reason.reason(logicalSubjects, SCALE_THRESHOLD_DEFINITION)
	const conclusions = logicalResults.map((result) => expectLogical(result).conclusion)

	reason.destroy()
	return { scores, conclusions }
}

export const SCORE_DEFINITION = createQuantitativeDefinition(
	'score',
	'Score',
	[
		createFactorGroup('risk', 'sum', [
			createRangeFactor(
				'age',
				'age',
				[
					{ bounds: createBounds(undefined, 25), value: 30 },
					{ bounds: createBounds(26, 50), value: 15 },
					{ bounds: createBounds(51), value: 25 },
				],
				{ weight: 2 },
			),
			createLookupFactor(
				'region',
				'region',
				{ west: 10, east: 5, north: 8 },
				{ fallback: 0, weight: 1 },
			),
			createFieldFactor('claims', 'claims', { weight: 3 }),
		]),
		createFactorGroup('loyalty', 'average', [
			createFieldFactor('tenure', 'tenure', { weight: 1 }),
			createFieldFactor('incomeScore', 'income', {
				transforms: [createTransform('divide', 10000)],
				bounds: createBounds(0, 10),
				weight: 3,
			}),
		]),
		createFactorGroup('bonus', 'sum', [createStaticFactor('flat', 5)]),
	],
	{ base: 10, precision: 2 },
)

export const TIER_DEFINITION = createLogicalDefinition('tier', 'Tier', [
	createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
	createRule('senior', [createAtom('age', 'from', 65)], createAtom('senior', 'equals', true)),
	createRule(
		'scoreHigh',
		[createAtom('score', 'above', 60)],
		createAtom('highScore', 'equals', true),
	),
	createRule(
		'scoreMid',
		[createAtom('score', 'between', [40, 60])],
		createAtom('midScore', 'equals', true),
	),
	createRule('lowClaims', [createAtom('claims', 'to', 3)], createAtom('lowClaims', 'equals', true)),
	createRule('loyal', [createAtom('tenure', 'from', 5)], createAtom('loyal', 'equals', true)),
	createRule(
		'preferred',
		[createAtom('highScore', 'equals', true), createAtom('lowClaims', 'equals', true)],
		createAtom('preferred', 'equals', true),
	),
	createRule(
		'premium',
		[createAtom('preferred', 'equals', true), createAtom('loyal', 'equals', true)],
		createAtom('premium', 'equals', true),
	),
	createRule(
		'discountEligible',
		[createAtom('premium', 'equals', true), createAtom('adult', 'equals', true)],
		createAtom('discountEligible', 'equals', true),
	),
	createRule(
		'vip',
		[
			createAtom('premium', 'equals', true),
			createAtom('highScore', 'equals', true),
			createAtom('loyal', 'equals', true),
		],
		createAtom('vip', 'equals', true),
	),
	createRule(
		'finalTier',
		[createAtom('vip', 'equals', true), createAtom('discountEligible', 'equals', true)],
		createAtom('tier', 'equals', 3),
	),
])

export const RATE_CHAIN = createSymbolicDefinition(
	'rateChain',
	'Rate Chain',
	[
		createEquation(
			'e1',
			createVariable('premium'),
			createOperation('divide', createVariable('score'), createConstant(10)),
			'premium',
		),
		createEquation(
			'e2',
			createVariable('adjusted'),
			createOperation('add', createVariable('premium'), createVariable('rules')),
			'adjusted',
		),
		createEquation(
			'e3',
			createVariable('final'),
			createOperation('multiply', createVariable('adjusted'), createConstant(2)),
			'final',
		),
	],
	{ precision: 2 },
)

export const CLASSIFY = createDeductiveDefinition(
	'classify',
	'Classify',
	[],
	[
		createDeduction(
			'cls',
			[createFact('p', 'has', ['final', '?f'])],
			createFact('c', 'classified', ['?f']),
		),
		createDeduction(
			'rev',
			[createFact('p2', 'classified', ['?f'])],
			createFact('c2', 'reviewed', ['?f']),
		),
	],
)

export function readVariablePresence(expression: SymbolicExpression) {
	return {
		present: containsVariable(expression, 'x', {}),
		absent: containsVariable(expression, 'y', {}),
	}
}

export interface Item {
	readonly id: string
	readonly v?: number
}

export function runUpsertScenario(seed: Subject): Subject {
	const subject = createSubjectBuilder(seed)
	subject.set('age', 31)
	subject.set('name', 'Alice')
	return subject.build()
}

export function runRemoveScenario(seed: Subject) {
	const subject = createSubjectBuilder(seed)
	const allExisted = subject.remove(['age', 'name'])
	const built = subject.build()
	return { allExisted, built }
}

export function runSubjectBuilderMergeScenario(base: Subject, incoming: Subject) {
	const subject = createSubjectBuilder(base)
	const events = createRecorders<SubjectBuilderEventMap, 'merge'>(subject.emitter, ['merge'])
	subject.merge(incoming)
	return { built: subject.build(), mergeCalls: events.merge.calls }
}

export function createSubjectBuilderDestroyedCalls(
	subject: SubjectBuilderInterface,
): ReadonlyArray<() => unknown> {
	return [
		() => subject.field('age'),
		() => subject.fields(),
		() => subject.set('age', 31),
		() => subject.remove('age'),
		() => subject.merge({ age: 31 }),
		() => subject.clear(),
		() => subject.repeat(2),
		() => subject.build(),
	]
}

export function createSubjectBuilderUnbrandedBuilder() {
	return { build: () => ({ id: 's1' }) }
}

export function createVariableManagerEvents(manager: Pick<VariableManager, 'emitter'>) {
	return createRecorders<VariableManagerEventMap, 'add' | 'remove' | 'destroy'>(manager.emitter, [
		'add',
		'remove',
		'destroy',
	])
}

export function createVariableManagerDestroyedCalls(
	variables: ReturnType<typeof createVariableManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => variables.variable('x'),
		() => variables.variables(),
		() => variables.add('y', 2),
		() => variables.remove('x'),
		() => variables.remove(['x']),
		() => variables.remove(),
		() => variables.seat({}),
	]
}

export function createRuleFixture(id: string) {
	return createRule(id, [createAtom('age', 'from', 18)], createAtom(id, 'equals', true))
}

export function createRuleManagerEvents(manager: Pick<RuleManager, 'emitter'>) {
	return createRecorders<
		RuleManagerEventMap,
		'append' | 'prepend' | 'replace' | 'remove' | 'destroy'
	>(manager.emitter, ['append', 'prepend', 'replace', 'remove', 'destroy'])
}

export function createRuleManagerTargetCalls(
	rules: ReturnType<typeof createRuleManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => rules.append(createRuleFixture('b'), 'absent'),
		() => rules.prepend(createRuleFixture('c'), 'absent'),
	]
}

export function createRuleManagerDestroyedCalls(
	rules: ReturnType<typeof createRuleManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => rules.rule('a'),
		() => rules.rules(),
		() => rules.append(createRuleFixture('b')),
		() => rules.prepend(createRuleFixture('c')),
		() => rules.replace(createRuleFixture('a')),
		() => rules.remove('a'),
		() => rules.remove(['a']),
		() => rules.remove(),
		() => rules.seat([]),
	]
}

export function createDeductionFixture(id: string, predicate = 'mortal') {
	const premise = createFact('p1', 'human', ['?x'])
	const conclusion = createFact('c1', predicate, ['?x'])
	return createDeduction(id, [premise], conclusion)
}

export function createDeductionManagerEvents(manager: Pick<DeductionManager, 'emitter'>) {
	return createRecorders<
		DeductionManagerEventMap,
		'append' | 'prepend' | 'replace' | 'remove' | 'destroy'
	>(manager.emitter, ['append', 'prepend', 'replace', 'remove', 'destroy'])
}

export function createDeductionManagerTargetCalls(
	deductions: ReturnType<typeof createDeductionManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => deductions.append(createDeductionFixture('b'), 'absent'),
		() => deductions.prepend(createDeductionFixture('c'), 'absent'),
	]
}

export function createDeductionManagerDestroyedCalls(
	deductions: ReturnType<typeof createDeductionManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => deductions.deduction('a'),
		() => deductions.deductions(),
		() => deductions.append(createDeductionFixture('b')),
		() => deductions.prepend(createDeductionFixture('c')),
		() => deductions.replace(createDeductionFixture('a')),
		() => deductions.remove('a'),
		() => deductions.remove(['a']),
		() => deductions.remove(),
	]
}

export function createGroupManagerEvents(manager: Pick<GroupManager, 'emitter'>) {
	return createRecorders<
		GroupManagerEventMap,
		'append' | 'prepend' | 'replace' | 'remove' | 'destroy'
	>(manager.emitter, ['append', 'prepend', 'replace', 'remove', 'destroy'])
}

export function createGroupManagerTargetCalls(
	groups: ReturnType<typeof createGroupManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => groups.append(createFactorGroup('b', 'sum', []), 'absent'),
		() => groups.prepend(createFactorGroup('c', 'sum', []), 'absent'),
	]
}

export function createGroupManagerDestroyedCalls(
	groups: ReturnType<typeof createGroupManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => groups.group('a'),
		() => groups.groups(),
		() => groups.append(createFactorGroup('b', 'sum', [createStaticFactor('f', 1)])),
		() => groups.prepend(createFactorGroup('c', 'sum', [])),
		() => groups.replace(createFactorGroup('a', 'sum', [])),
		() => groups.remove('a'),
		() => groups.remove(['a']),
		() => groups.remove(),
		() => groups.seat([]),
	]
}

export function createSeededManagers(ids: readonly string[] = []) {
	const values = ids.map((id) => createStaticFactor(id, 1))
	const groups = createGroupManager({
		groups: [createFactorGroup('drivers', 'sum', values)],
	})
	return { groups, factors: createFactorManager(groups) }
}

export function createFactorManagerEvents(manager: Pick<FactorManager, 'emitter'>) {
	return createRecorders<
		FactorManagerEventMap,
		'append' | 'prepend' | 'replace' | 'remove' | 'destroy'
	>(manager.emitter, ['append', 'prepend', 'replace', 'remove', 'destroy'])
}

export function createLocatorCalls(
	factors: ReturnType<typeof createSeededManagers>['factors'],
): ReadonlyArray<() => unknown> {
	return [
		() => factors.factor('absent', 'a'),
		() => factors.factors('absent'),
		() => factors.append('absent', createStaticFactor('a', 1)),
		() => factors.prepend('absent', createStaticFactor('a', 1)),
		() => factors.replace('absent', createStaticFactor('a', 1)),
		() => factors.remove('absent', 'a'),
		() => factors.remove('absent'),
	]
}

export function createFactorManagerTargetCalls(
	factors: ReturnType<typeof createSeededManagers>['factors'],
): ReadonlyArray<() => unknown> {
	return [
		() => factors.append('drivers', createStaticFactor('b', 1), 'absent'),
		() => factors.prepend('drivers', createStaticFactor('c', 1), 'absent'),
	]
}

export function createFactorManagerDestroyedCalls(
	factors: ReturnType<typeof createSeededManagers>['factors'],
): ReadonlyArray<() => unknown> {
	return [
		() => factors.factor('drivers', 'a'),
		() => factors.factors('drivers'),
		() => factors.append('drivers', createStaticFactor('b', 1)),
		() => factors.prepend('drivers', createStaticFactor('c', 1)),
		() => factors.replace('drivers', createStaticFactor('a', 1)),
		() => factors.remove('drivers', 'a'),
		() => factors.remove('drivers', ['a']),
		() => factors.remove('drivers'),
	]
}

export function createFactFixture(id: string, term = 'socrates') {
	return createFact(id, 'human', [term])
}

export function createFactManagerEvents(manager: Pick<FactManager, 'emitter'>) {
	return createRecorders<
		FactManagerEventMap,
		'append' | 'prepend' | 'replace' | 'remove' | 'destroy'
	>(manager.emitter, ['append', 'prepend', 'replace', 'remove', 'destroy'])
}

export function createFactManagerTargetCalls(
	facts: ReturnType<typeof createFactManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => facts.append(createFactFixture('b'), 'absent'),
		() => facts.prepend(createFactFixture('c'), 'absent'),
	]
}

export function createFactManagerDestroyedCalls(
	facts: ReturnType<typeof createFactManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => facts.fact('a'),
		() => facts.facts(),
		() => facts.append(createFactFixture('b')),
		() => facts.prepend(createFactFixture('c')),
		() => facts.replace(createFactFixture('a')),
		() => facts.remove('a'),
		() => facts.remove(['a']),
		() => facts.remove(),
	]
}

export function createEquationFixture(id: string, value = 42) {
	return createEquation(id, createVariable(id), createConstant(value), id)
}

export function createEquationManagerEvents(manager: Pick<EquationManager, 'emitter'>) {
	return createRecorders<
		EquationManagerEventMap,
		'append' | 'prepend' | 'replace' | 'remove' | 'destroy'
	>(manager.emitter, ['append', 'prepend', 'replace', 'remove', 'destroy'])
}

export function createEquationManagerTargetCalls(
	equations: ReturnType<typeof createEquationManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => equations.append(createEquationFixture('b'), 'absent'),
		() => equations.prepend(createEquationFixture('c'), 'absent'),
	]
}

export function createEquationManagerDestroyedCalls(
	equations: ReturnType<typeof createEquationManager>,
): ReadonlyArray<() => unknown> {
	return [
		() => equations.equation('a'),
		() => equations.equations(),
		() => equations.append(createEquationFixture('b')),
		() => equations.prepend(createEquationFixture('c')),
		() => equations.replace(createEquationFixture('a')),
		() => equations.remove('a'),
		() => equations.remove(['a']),
		() => equations.remove(),
	]
}

export interface Entry {
	readonly id: string
	readonly value: number
}

export function createEntry(id: string, value = 0): Entry {
	return { id, value }
}

export function createBuilderCollection(...ids: readonly string[]) {
	const collection = new BuilderCollection<Entry>('TestOwner')
	collection.seat(ids.map((id) => createEntry(id)))
	return collection
}

export function createBuilderCollectionTargetCalls(
	collection: ReturnType<typeof createBuilderCollection>,
): ReadonlyArray<() => unknown> {
	return [
		() => collection.append(createEntry('b'), 'absent'),
		() => collection.prepend(createEntry('c'), 'absent'),
	]
}

export function createBuilderCollectionDestroyedCalls(
	collection: ReturnType<typeof createBuilderCollection>,
): ReadonlyArray<() => unknown> {
	return [
		() => collection.entry('a'),
		() => collection.entries(),
		() => collection.append(createEntry('b')),
		() => collection.prepend(createEntry('c')),
		() => collection.replace(createEntry('a')),
		() => collection.remove('a'),
		() => collection.seat([]),
	]
}

export function runQuantitativeScenario(seed: Definition): QuantitativeDefinition {
	const definition = createDefinitionBuilder(seed)
	definition.groups.append(createFactorGroup('g1', 'sum', []))
	definition.groups.append(createFactorGroup('g2', 'sum', []))
	definition.groups.prepend(createFactorGroup('g0', 'sum', []))
	definition.factors.append('g1', createStaticFactor('f1', 10))
	definition.factors.prepend('g1', createStaticFactor('f0', 5))
	definition.factors.append('g1', createStaticFactor('f2', 1))
	definition.factors.replace('g1', createStaticFactor('f2', 99))
	definition.factors.remove('g1', 'f0')
	definition.groups.replace(createFactorGroup('g2', 'product', []))
	definition.groups.remove('g0')
	const built = definition.build()
	if (built.reasoning !== 'quantitative') throw new Error('expected quantitative')
	return built
}

export function runLogicalScenario(
	seed: Definition,
	r1: ReturnType<typeof createRule>,
	r2: ReturnType<typeof createRule>,
	r3: ReturnType<typeof createRule>,
) {
	const definition = createDefinitionBuilder(seed)
	definition.rules.append(r1)
	definition.rules.append(r2)
	definition.rules.prepend(r3)
	definition.rules.replace(createRule('r2', [], createAtom('flag', 'equals', false)))
	const built = definition.build()
	if (built.reasoning !== 'logical') throw new Error('expected logical')
	return built
}

export function runSymbolicScenario(
	seed: Definition,
	e1: ReturnType<typeof createEquation>,
	e2: ReturnType<typeof createEquation>,
) {
	const definition = createDefinitionBuilder(seed)
	definition.equations.append(e1)
	definition.equations.prepend(e2)
	definition.equations.replace(createEquation('e1', createVariable('x'), createConstant(9), 'x'))
	definition.variables.add('a', 1)
	definition.variables.add('b', 2)
	definition.variables.remove('a')
	const built = definition.build()
	if (built.reasoning !== 'symbolic') throw new Error('expected symbolic')
	return built
}

export function runDeductiveScenario(
	seed: Definition,
	f1: ReturnType<typeof createFact>,
	f2: ReturnType<typeof createFact>,
	i1: ReturnType<typeof createDeduction>,
	i2: ReturnType<typeof createDeduction>,
) {
	const definition = createDefinitionBuilder(seed)
	definition.facts.append(f1)
	definition.facts.prepend(f2)
	definition.deductions.append(i1)
	definition.deductions.replace(
		createDeduction('i1', [createFact('p', 'human', ['?z'])], createFact('c', 'mortal', ['?z'])),
	)
	definition.deductions.prepend(i2)
	const built = definition.build()
	if (built.reasoning !== 'deductive') throw new Error('expected deductive')
	return built
}

export function runOffKindScenario(): QuantitativeDefinition {
	const definition = createDefinitionBuilder(createQuantitativeDefinition('risk', 'Risk', []))
	definition.rules.append(createRule('r1', [], createAtom('a', 'equals', true)))
	definition.equations.append(createEquation('e1', createVariable('x'), createConstant(1), 'x'))
	definition.variables.add('x', 1)
	definition.facts.append(createFact('f1', 'human', ['socrates']))
	definition.deductions.append(
		createDeduction('i1', [createFact('p', 'human', ['?x'])], createFact('c', 'mortal', ['?x'])),
	)
	const built = definition.build()
	if (built.reasoning !== 'quantitative') throw new Error('expected quantitative')
	return built
}

export function runDefinitionBuilderMergeScenario(base: Definition, incoming: Definition) {
	const definition = createDefinitionBuilder(base)
	const events = createRecorders<DefinitionBuilderEventMap, 'merge'>(definition.emitter, ['merge'])
	definition.merge(incoming)
	const built = definition.build()
	if (built.reasoning !== 'quantitative') throw new Error('expected quantitative')
	return { built, mergeCalls: events.merge.calls }
}

export function createDefinitionBuilderDestroyedCalls(
	definition: DefinitionBuilderInterface,
): ReadonlyArray<() => unknown> {
	return [
		() => definition.build(),
		() => definition.merge(createQuantitativeDefinition('risk', 'Risk', [])),
		() => definition.clear('description'),
		() => definition.groups.groups(),
		() => definition.groups.append(createFactorGroup('g2', 'sum', [])),
		() => definition.factors.factors('g1'),
		() => definition.factors.append('g1', createStaticFactor('f1', 10)),
		() => definition.rules.rules(),
		() => definition.equations.equations(),
		() => definition.variables.variables(),
		() => definition.facts.facts(),
		() => definition.deductions.deductions(),
	]
}

export function createDefinitionBuilderUnbrandedBuilder() {
	return { build: () => createQuantitativeDefinition('risk', 'Risk', []) }
}

export const QUANTITATIVE_RESULT: QuantitativeResult = {
	reasoning: 'quantitative',
	value: 42,
	groups: [],
	count: 0,
	success: true,
	trace: [],
	refusals: [],
	faults: [],
	repairs: [],
	defaulted: [],
}

export const LOGICAL_RESULT: LogicalResult = {
	reasoning: 'logical',
	conclusion: 'met',
	rules: [],
	count: 0,
	success: true,
	trace: [],
	refusals: [],
	faults: [],
	repairs: [],
	defaulted: [],
}

export const SYMBOLIC_RESULT: SymbolicResult = {
	reasoning: 'symbolic',
	solutions: {},
	bindings: {},
	success: true,
	trace: [],
	refusals: [],
	faults: [],
	repairs: [],
	defaulted: [],
}

export const DEDUCTIVE_RESULT: DeductiveResult = {
	reasoning: 'deductive',
	derived: [],
	success: true,
	trace: [],
	refusals: [],
	faults: [],
	repairs: [],
	defaulted: [],
}

export const NARROWERS: ReadonlyArray<{
	readonly reasoning: Reasoning
	readonly narrow: (result: ReasonResult | readonly ReasonResult[]) => ReasonResult
	readonly result: ReasonResult
}> = Object.freeze([
	{ reasoning: 'quantitative', narrow: expectQuantitative, result: QUANTITATIVE_RESULT },
	{ reasoning: 'logical', narrow: expectLogical, result: LOGICAL_RESULT },
	{ reasoning: 'symbolic', narrow: expectSymbolic, result: SYMBOLIC_RESULT },
	{ reasoning: 'deductive', narrow: expectDeductive, result: DEDUCTIVE_RESULT },
])

export const LEAF: Expression = {
	form: 'atom',
	check: { field: 'age', operator: 'equals', value: 30 },
}

export const TERM: SymbolicExpression = { form: 'constant', value: 5 }

export const STEP: SymbolicExpression = { form: 'constant', value: 2 }

export function readCompoundLayers(
	node: Expression,
	visit: (node: Extract<Expression, { readonly form: 'compound' }>) => void,
	layers = 0,
): readonly [Expression, number] {
	if (node.form !== 'compound') return [node, layers]
	visit(node)
	return readCompoundLayers(requireValue(node.operands[0]), visit, layers + 1)
}

export function readAdditionLayers(
	node: SymbolicExpression,
	visit: (node: Extract<SymbolicExpression, { readonly form: 'operation' }>) => void,
	layers = 0,
): readonly [SymbolicExpression, number] {
	if (node.form !== 'operation') return [node, layers]
	visit(node)
	return readAdditionLayers(node.left, visit, layers + 1)
}

/** Holds the subjects a generated rule set is read against. */
export const GENERATED_SUBJECTS: readonly Subject[] = Object.freeze([
	{},
	{ x: 1 },
	{ x: 2 },
	{ y: true },
	{ x: 1, y: true },
	{ x: 2, y: false },
	{ x: 'old', y: 1 },
])

export function pickOne<T>(random: () => number, items: readonly T[]): T {
	const item = items[Math.floor(random() * items.length)]
	if (item === undefined) throw new Error('pickOne needs items')
	return item
}

function generateAtom(random: () => number): Expression {
	const field = pickOne(random, ['a', 'b', 'c', 'd', 'x', 'y'])
	const kind = pickOne(random, ['equals', 'not', 'any', 'above', 'between'] as const)
	if (kind === 'any') return createAtom(field, 'any', [1, 2])
	if (kind === 'above') return createAtom(field, 'above', pickOne(random, [0, 1]))
	if (kind === 'between') return createAtom(field, 'between', [0, 1])
	return createAtom(field, kind, pickOne(random, [true, 1, 2, '30']))
}

function generatePremise(random: () => number): Expression {
	const form = pickOne(random, ['atom', 'atom', 'and', 'or', 'not'] as const)
	if (form === 'atom') return generateAtom(random)
	if (form === 'not') return createCompound('not', [generateAtom(random)])
	return createCompound(form, [generateAtom(random), generateAtom(random)])
}

/** Generates a small rule set over keys that read and conclude each other, from one source. */
export function generateRuleSet(random: () => number): readonly Rule[] {
	const count = 1 + Math.floor(random() * 6)
	return sequence(count, 1).map((index) =>
		createRule(
			`r${String(index)}`,
			[generatePremise(random)],
			createAtom(
				pickOne(random, ['a', 'b', 'c', 'd']),
				'equals',
				pickOne(random, [true, 1, 2, '30']),
			),
			{ priority: pickOne(random, [-1, 0, 1]) },
		),
	)
}

/** Advances a deterministic Mulberry32 generator and returns a uniform number in `(0, 1)`. */
export function nextUnitRandom(state: { seed: number }): number {
	state.seed = (state.seed + 0x6d2b79f5) | 0
	const t1 = Math.imul(state.seed ^ (state.seed >>> 15), 1 | state.seed)
	const t2 = (t1 + Math.imul(t1 ^ (t1 >>> 7), 61 | t1)) ^ t1
	const unit = ((t2 ^ (t2 >>> 14)) >>> 0) / 4294967296
	return unit <= 1e-12 ? 1e-12 : unit
}

/** Draws a deterministic standard normal sample using Box-Muller transform. */
export function nextStandardNormal(state: { seed: number }): number {
	const u1 = nextUnitRandom(state)
	const u2 = nextUnitRandom(state)
	return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/** Computes equal-width expected calibration error (ECE) over binary outcomes. */
export function computeBinaryEce(
	scores: readonly number[],
	outcomes: ReadonlyArray<0 | 1>,
	bins: number,
): number {
	const counts = new Int32Array(bins)
	const predSum = new Float64Array(bins)
	const trueSum = new Float64Array(bins)
	const cursor = { index: 0 }
	while (cursor.index < scores.length) {
		const score = scores[cursor.index] ?? 0
		const outcome = outcomes[cursor.index] ?? 0
		const clamped = score < 0 ? 0 : score > 1 ? 1 : score
		const rawBin = Math.floor(clamped * bins)
		const bin = rawBin >= bins ? bins - 1 : rawBin
		counts[bin] = (counts[bin] ?? 0) + 1
		predSum[bin] = (predSum[bin] ?? 0) + clamped
		trueSum[bin] = (trueSum[bin] ?? 0) + outcome
		cursor.index += 1
	}
	const acc = { total: 0 }
	const bState = { index: 0 }
	while (bState.index < bins) {
		const count = counts[bState.index] ?? 0
		if (count > 0) {
			const meanPred = (predSum[bState.index] ?? 0) / count
			const meanTrue = (trueSum[bState.index] ?? 0) / count
			acc.total += (count / scores.length) * Math.abs(meanPred - meanTrue)
		}
		bState.index += 1
	}
	return acc.total
}

/** Counts post-warmup false alarms emitted by `observe` over stationary standard-normal trials. */
export function countStationaryAlarms(
	runs: number,
	warmup: number,
	steps: number,
	make: () => { observe(value: number): { readonly status: 'stable' | 'shifted' } },
): { readonly alarms: number; readonly checks: number } {
	const stats = { alarms: 0, checks: 0 }
	const seedState = { index: 0 }
	while (seedState.index < runs) {
		const prng = { seed: 2000 + seedState.index * 53 }
		const monitor = make()
		const step = { index: 0 }
		while (step.index < warmup + steps) {
			const snap = monitor.observe(nextStandardNormal(prng))
			if (step.index >= warmup) {
				stats.checks += 1
				if (snap.status === 'shifted') stats.alarms += 1
			}
			step.index += 1
		}
		seedState.index += 1
	}
	return stats
}

/** Measures mean detection delay (in post-warmup samples) for a signed mean shift. */
export function measureShiftDelay(
	runs: number,
	warmup: number,
	horizon: number,
	shift: number,
	seedBase: number,
	make: () => { observe(value: number): { readonly status: 'stable' | 'shifted' } },
): number {
	const totals = { sum: 0 }
	const seedState = { index: 0 }
	while (seedState.index < runs) {
		const prng = { seed: seedBase + seedState.index * 37 }
		const monitor = make()
		const warm = { index: 0 }
		while (warm.index < warmup) {
			monitor.observe(nextStandardNormal(prng))
			warm.index += 1
		}
		const probe = { count: 0 }
		while (probe.count < horizon) {
			probe.count += 1
			if (monitor.observe(nextStandardNormal(prng) + shift).status === 'shifted') break
		}
		totals.sum += probe.count
		seedState.index += 1
	}
	return totals.sum / runs
}

/** Runs `runs` null Bernoulli trajectories with every-step peeking and returns the Type-I reject rate. */
export function measureEvidenceNullRate(
	runs: number,
	horizon: number,
	baseline: number,
	make: () => { observe(sample: number): { readonly status: 'open' | 'rejected' } },
): number {
	const stats = { rejected: 0 }
	const seedState = { index: 0 }
	while (seedState.index < runs) {
		const prng = { seed: 9000 + seedState.index * 71 }
		const monitor = make()
		const step = { index: 0, hit: false }
		while (step.index < horizon) {
			const sample = nextUnitRandom(prng) < baseline ? 1 : 0
			if (monitor.observe(sample).status === 'rejected') {
				step.hit = true
				break
			}
			step.index += 1
		}
		if (step.hit) stats.rejected += 1
		seedState.index += 1
	}
	return stats.rejected / runs
}

/** Measures mean stopping step (capped at `horizon`) under Bernoulli rate `rate`. */
export function measureEvidenceStopTime(
	runs: number,
	horizon: number,
	rate: number,
	seedBase: number,
	make: () => { observe(sample: number): { readonly status: 'open' | 'rejected' } },
): number {
	const stats = { total: 0 }
	const seedState = { index: 0 }
	while (seedState.index < runs) {
		const prng = { seed: seedBase + seedState.index * 59 }
		const monitor = make()
		const step = { count: 0 }
		while (step.count < horizon) {
			step.count += 1
			const sample = nextUnitRandom(prng) < rate ? 1 : 0
			if (monitor.observe(sample).status === 'rejected') break
		}
		stats.total += step.count
		seedState.index += 1
	}
	return stats.total / runs
}

/** Formats a {@link SymbolicExpression} tree into unambiguous fully parenthesized infix notation. */
export function formatSymbolicFormula(node: SymbolicExpression): string {
	if (node.form === 'variable') return node.name
	if (node.form === 'constant') return String(node.value)
	const left = formatSymbolicFormula(node.left)
	if (
		node.operator === 'round' ||
		node.operator === 'ceil' ||
		node.operator === 'floor' ||
		node.operator === 'abs'
	) {
		return `${node.operator}(${left})`
	}
	const right = node.right === undefined ? '0' : formatSymbolicFormula(node.right)
	if (node.operator === 'minimum') return `min(${left}, ${right})`
	if (node.operator === 'maximum') return `max(${left}, ${right})`
	if (node.operator === 'average') return `avg(${left}, ${right})`
	if (node.operator === 'percentage') return `pct(${left}, ${right})`
	const symbol =
		node.operator === 'add'
			? '+'
			: node.operator === 'subtract'
				? '-'
				: node.operator === 'multiply'
					? '*'
					: node.operator === 'divide'
						? '/'
						: '^'
	return `(${left} ${symbol} ${right})`
}
