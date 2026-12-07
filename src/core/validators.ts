import type { ContractShape, FieldPath, Guard, LiteralValue } from '@orkestrel/contract'
import type {
	Aggregation,
	Bounds,
	ChainStrategy,
	Check,
	CheckResult,
	CheckState,
	Comparison,
	Definition,
	DefinitionBuilderInterface,
	Equation,
	Expression,
	Fact,
	Factor,
	FactorGroup,
	FactorRange,
	FactorResult,
	FactorSource,
	GroupResult,
	Deduction,
	DeductiveClearKey,
	DeductiveDefinition,
	DeductiveResult,
	DeductiveStep,
	LogicalClearKey,
	LogicalDefinition,
	LogicalOperator,
	LogicalResult,
	MathOperation,
	QuantitativeClearKey,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonRefusal,
	ReasonRefusalCause,
	ReasonResult,
	ReasonValidationResult,
	Reasoning,
	Rule,
	RuleResult,
	SubjectBuilderInterface,
	SymbolicClearKey,
	SymbolicDefinition,
	SymbolicExpression,
	SymbolicResult,
	Transform,
} from './types.js'
import {
	arrayOf,
	attempt,
	holds,
	isArray,
	isBoolean,
	isFiniteNumber,
	isJSONValue,
	isLiteralValue,
	isNull,
	isNumber,
	isAuditFault,
	isObject,
	isRecord,
	isString,
	isSuccess,
	lazyOf,
	literalOf,
	orOf,
	recordOf,
	tupleOf,
	unionOf,
	validateShape,
	whereOf,
} from '@orkestrel/contract'
import {
	AGGREGATIONS,
	CHAIN_STRATEGIES,
	CHECK_STATES,
	COMPARISONS,
	DEFINITION_BUILDER_BRAND,
	LOGICAL_OPERATORS,
	MATH_OPERATIONS,
	REASON_REFUSAL_CAUSES,
	REASONINGS,
	SUBJECT_BUILDER_BRAND,
} from './constants.js'

// Every guard here is a total function — adversarial input (junk,
// hostile prototypes, deep nesting) returns `false`, never throws. Input
// guards compose the contracts combinators; result guards use bespoke open
// member checks, with the combinators retained for nested values. Among the
// recursive shapes, `isExpression` and `isSymbolicExpression` recurse
// through `lazyOf`, which contains pathologically deep or cyclic input as a
// non-match, and the runtime's own guards walk an iterative worklist.
// Input record guards are exact (`recordOf`): an extra key fails, so a
// definition that drifted from its declared shape is rejected loudly. Result
// guards are open: exactness follows who produces the value, not who declares
// the type — caller-supplied inputs are exact, while package or
// foreign-interface outputs may carry extra members. Numeric definition
// fields guard with `isFiniteNumber` — JSON cannot carry `NaN` /
// `±Infinity`, so a non-finite number marks a corrupted definition. The one
// unconstrained field (`Check.value`, legitimately any value including `null`)
// uses the trivially-true guard `notOf(unionOf())` — `unionOf()` of zero guards
// is always-false, its negation always-true. Record-shape guards take the
// declared-predicate function form, with the `recordOf` shape inlined per
// call so no non-exported member lingers.

/**
 * Determines whether a value is a {@link CheckState} literal.
 *
 * @param value - The value to test
 * @returns True if `value` is `'met'`, `'unmet'`, or `'unread'`; false otherwise
 *
 * @example
 * ```ts
 * import { isCheckState } from '@src/core'
 *
 * isCheckState('unread') // true
 * isCheckState(true)     // false
 * ```
 */
export const isCheckState: Guard<CheckState> = literalOf(...CHECK_STATES)

/**
 * Determines whether a value can key a lookup table — a finite number, a string, or a
 * boolean.
 *
 * @param value - The value to test
 * @returns True if `value` is a finite number, a string, or a boolean; false otherwise
 *
 * @example
 * ```ts
 * import { isLookupKey } from '@src/core'
 *
 * isLookupKey('CA')       // true
 * isLookupKey(Number.NaN) // false
 * isLookupKey(null)       // false
 * ```
 */
export const isLookupKey: Guard<LiteralValue> = whereOf(
	isLiteralValue,
	(value) => !isNumber(value) || isFiniteNumber(value),
)

/**
 * Determines whether a value is one a comparison can settle — a lookup key or `null`, which
 * is a value of its own.
 *
 * @param value - The value to test
 * @returns True if `value` is a finite number, a string, a boolean, or `null`; false otherwise
 *
 * @example
 * ```ts
 * import { isComparable } from '@src/core'
 *
 * isComparable('CA')       // true
 * isComparable(null)       // true
 * isComparable(Number.NaN) // false
 * isComparable({})         // false
 * ```
 */
export const isComparable: Guard<LiteralValue | null> = unionOf(isLookupKey, isNull)

/**
 * Determines whether a value is a string that is blank or differs from its trim, which no
 * comparison reads as the text it would be without the padding.
 *
 * @param value - The value to test
 * @returns True for such a string; false for anything else
 *
 * @example
 * ```ts
 * import { isPaddedText } from '@src/core'
 *
 * isPaddedText(' CA ') // true
 * isPaddedText('')     // true
 * isPaddedText('CA')   // false
 * isPaddedText(1)      // false
 * ```
 */
export function isPaddedText(value: unknown): boolean {
	return isString(value) && (value === '' || value !== value.trim())
}

/**
 * Determines whether a value is a well-formed `ContractShape`, by asking `contract`.
 *
 * @param value - The value to test
 * @returns True if `validateShape` accepts `value`; false otherwise
 *
 * @example
 * ```ts
 * import { numberShape } from '@orkestrel/contract'
 * import { isContractShape } from '@src/core'
 *
 * isContractShape(numberShape())       // true
 * isContractShape({ category: 'nope' }) // false
 * ```
 */
export function isContractShape(value: unknown): value is ContractShape {
	return isSuccess(attempt(() => Reflect.apply(validateShape, undefined, [value])))
}

/**
 * Determines whether a value is a well-formed range for `between` and `outside` — two
 * finite numbers, the first no greater than the second.
 *
 * @param value - The value to test
 * @returns True if `value` is a two-element ordered numeric range; false otherwise
 *
 * @example
 * ```ts
 * import { isRange } from '@src/core'
 *
 * isRange([1, 10])  // true
 * isRange([10, 1])  // false — reversed
 * isRange([1])      // false
 * ```
 */
export const isRange: Guard<readonly [number, number]> = whereOf(
	tupleOf(isFiniteNumber, isFiniteNumber),
	(range) => range[0] <= range[1],
)

/**
 * Determines whether a value is a well-formed membership list for `any` and `none` —
 * a non-empty array of comparable values.
 *
 * @param value - The value to test
 * @returns True if `value` is a non-empty array of comparable values; false otherwise
 *
 * @example
 * ```ts
 * import { isMembership } from '@src/core'
 *
 * isMembership(['CA', 'NY']) // true
 * isMembership([])           // false
 * isMembership([null])       // true
 * isMembership([{}])         // false
 * ```
 */
export const isMembership: Guard<ReadonlyArray<LiteralValue | null>> = whereOf(
	arrayOf(isComparable),
	(values) => values.length > 0,
)

/**
 * Determines whether a value is a {@link Reasoning} literal.
 *
 * @param value - The value to test
 * @returns True if `value` names a reasoning strategy; false otherwise
 *
 * @example
 * ```ts
 * import { isReasoning } from '@src/core'
 *
 * isReasoning('logical') // true
 * isReasoning('fuzzy')   // false
 * ```
 */
export const isReasoning: Guard<Reasoning> = literalOf(...REASONINGS)

/**
 * Determines whether a value is a {@link ChainStrategy} literal.
 *
 * @param value - The value to test
 * @returns True if `value` is `'forward'` or `'backward'`; false otherwise
 *
 * @example
 * ```ts
 * import { isChainStrategy } from '@src/core'
 *
 * isChainStrategy('forward') // true
 * isChainStrategy('upward')  // false
 * ```
 */
export const isChainStrategy: Guard<ChainStrategy> = literalOf(...CHAIN_STRATEGIES)

/**
 * Determines whether a value is a {@link MathOperation} literal.
 *
 * @param value - The value to test
 * @returns True if `value` is one of the thirteen math operations; false otherwise
 *
 * @example
 * ```ts
 * import { isMathOperation } from '@src/core'
 *
 * isMathOperation('multiply') // true
 * isMathOperation('modulo')   // false
 * ```
 */
export const isMathOperation: Guard<MathOperation> = literalOf(...MATH_OPERATIONS)

/**
 * Determines whether a value is an {@link Aggregation} literal.
 *
 * @param value - The value to test
 * @returns True if `value` names an aggregation; false otherwise
 *
 * @example
 * ```ts
 * import { isAggregation } from '@src/core'
 *
 * isAggregation('sum')    // true
 * isAggregation('median') // false
 * ```
 */
export const isAggregation: Guard<Aggregation> = literalOf(...AGGREGATIONS)

/**
 * Determines whether a value is a {@link Comparison} literal.
 *
 * @param value - The value to test
 * @returns True if `value` names a comparison operator; false otherwise
 *
 * @example
 * ```ts
 * import { isComparison } from '@src/core'
 *
 * isComparison('between')     // true
 * isComparison('greaterThan') // false — the operator vocabulary is single-word
 * ```
 */
export const isComparison: Guard<Comparison> = literalOf(...COMPARISONS)

/**
 * Determines whether a value is a {@link LogicalOperator} literal.
 *
 * @param value - The value to test
 * @returns True if `value` names a logical connective; false otherwise
 *
 * @example
 * ```ts
 * import { isLogicalOperator } from '@src/core'
 *
 * isLogicalOperator('implies') // true
 * isLogicalOperator('nand')    // false
 * ```
 */
export const isLogicalOperator: Guard<LogicalOperator> = literalOf(...LOGICAL_OPERATORS)

/**
 * Determines whether a value is a {@link FieldPath} — a single string key or an
 * array of keys descending into nested objects.
 *
 * @param value - The value to test
 * @returns True if `value` is a string or an array of strings; false otherwise
 *
 * @example
 * ```ts
 * import { isFieldPath } from '@src/core'
 *
 * isFieldPath('age')               // true — a single key (never dot-split)
 * isFieldPath(['address', 'city']) // true — descends
 * isFieldPath(42)                  // false
 * ```
 */
export const isFieldPath: Guard<FieldPath> = orOf(isString, arrayOf(isString))

/**
 * Determines whether a value is a record whose every value is a finite number —
 * the shape of a `LookupSource.table` and a `SymbolicDefinition.variables`.
 *
 * @param value - The value to test
 * @returns True if `value` is a plain record of finite numbers; false otherwise
 *
 * @example
 * ```ts
 * import { isNumberRecord } from '@src/core'
 *
 * isNumberRecord({ CA: 1.2, NY: 0.8 }) // true
 * isNumberRecord({ CA: '1.2' })        // false — strings do not coerce here
 * ```
 */
export const isNumberRecord: Guard<Readonly<Record<string, number>>> = whereOf(
	isRecord,
	(record): record is Record<string, number> => Object.values(record).every(isFiniteNumber),
)

/**
 * Determines whether a value is a {@link Check} — a field / operator / value
 * predicate.
 *
 * @remarks
 * `value` may be anything (including `null` / `undefined`) but the key must be
 * present — exact-record semantics reject a check that lost its `value` key.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed check; false otherwise
 *
 * @example
 * ```ts
 * import { isCheck } from '@src/core'
 *
 * isCheck({ field: 'age', operator: 'above', value: 18 }) // true
 * isCheck({ field: 'age', operator: 'over', value: 18 })  // false — unknown operator
 * ```
 */
export function isCheck(value: unknown): value is Check {
	return recordOf({
		field: isFieldPath,
		operator: isComparison,
		value: isJSONValue,
	})(value)
}

/**
 * Determines whether a value is a {@link Transform} — one math step.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed transform; false otherwise
 *
 * @example
 * ```ts
 * import { isTransform } from '@src/core'
 *
 * isTransform({ operation: 'multiply', operand: 2 }) // true
 * isTransform({ operation: 'round' })                // true — operand is optional
 * isTransform({ operation: 'multiply', by: 2 })      // false — extra key
 * ```
 */
export function isTransform(value: unknown): value is Transform {
	return recordOf({ operation: isMathOperation, operand: isFiniteNumber }, ['operand'])(value)
}

/**
 * Determines whether a value is a {@link Bounds} — an inclusive numeric clamp.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed bounds record (both sides optional); false otherwise
 *
 * @example
 * ```ts
 * import { isBounds } from '@src/core'
 *
 * isBounds({ minimum: 0, maximum: 100 }) // true
 * isBounds({})                           // true — unbounded
 * isBounds({ minimum: NaN })             // false — non-finite
 * ```
 */
export function isBounds(value: unknown): value is Bounds {
	return recordOf({ minimum: isFiniteNumber, maximum: isFiniteNumber }, true)(value)
}

/**
 * Determines whether a value is a {@link FactorRange} — one band of a range
 * source.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed factor range; false otherwise
 *
 * @example
 * ```ts
 * import { isFactorRange } from '@src/core'
 *
 * isFactorRange({ bounds: { maximum: 25 }, value: 1.5 }) // true
 * isFactorRange({ value: 42 })                           // true — a catch-all band
 * ```
 */
export function isFactorRange(value: unknown): value is FactorRange {
	return recordOf({ bounds: isBounds, value: isFiniteNumber }, ['bounds'])(value)
}

/**
 * Determines whether a value is a {@link FactorSource} — a static, field, lookup, or
 * range factor source, discriminated by `origin`.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed static / field / lookup / range source; false otherwise
 *
 * @example
 * ```ts
 * import { isSource } from '@src/core'
 *
 * isSource({ origin: 'static', value: 42 })                        // true
 * isSource({ origin: 'lookup', field: 'state', table: { CA: 5 } }) // true
 * isSource({ origin: 'random' })                                   // false
 * ```
 */
export function isSource(value: unknown): value is FactorSource {
	return unionOf(
		recordOf({ origin: literalOf('static'), value: isFiniteNumber }),
		recordOf({ origin: literalOf('field'), field: isFieldPath }),
		recordOf({ origin: literalOf('lookup'), field: isFieldPath, table: isNumberRecord }),
		recordOf({ origin: literalOf('range'), field: isFieldPath, ranges: arrayOf(isFactorRange) }),
	)(value)
}

/**
 * Determines whether a value is a {@link Factor} — one scored input of a
 * quantitative group.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed factor; false otherwise
 *
 * @example
 * ```ts
 * import { isFactor } from '@src/core'
 *
 * isFactor({ id: 'age', name: 'Age', source: { origin: 'field', field: 'age' } }) // true
 * isFactor({ id: 'age', name: 'Age' })                                            // false — no source
 * ```
 */
export function isFactor(value: unknown): value is Factor {
	return recordOf(
		{
			id: isString,
			name: isString,
			description: isString,
			source: isSource,
			fallback: isFiniteNumber,
			checks: arrayOf(isCheck),
			transforms: arrayOf(isTransform),
			bounds: isBounds,
			weight: isFiniteNumber,
			priority: isFiniteNumber,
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
	)(value)
}

/**
 * Determines whether a value is a {@link FactorGroup} — a group of factors
 * aggregated into one value.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed factor group; false otherwise
 *
 * @example
 * ```ts
 * import { createStaticFactor, isFactorGroup } from '@src/core'
 *
 * isFactorGroup({ id: 'g1', name: 'g1', aggregation: 'sum', factors: [createStaticFactor('f1', 10)] }) // true
 * isFactorGroup({ id: 'g1', name: 'g1', aggregation: 'median', factors: [] })                          // false
 * ```
 */
export function isFactorGroup(value: unknown): value is FactorGroup {
	return recordOf(
		{
			id: isString,
			name: isString,
			description: isString,
			factors: arrayOf(isFactor),
			aggregation: isAggregation,
			base: isFiniteNumber,
			bounds: isBounds,
			enabled: isBoolean,
			strict: isBoolean,
		},
		['description', 'base', 'bounds', 'enabled', 'strict'],
	)(value)
}

/**
 * Determines whether a value is an {@link Expression} — a boolean expression
 * tree of atoms and compounds, discriminated by `form`.
 *
 * @remarks
 * Recursive through `lazyOf` — recursion is bounded by the stack, not
 * unbounded: nesting beyond the engine's stack budget (roughly 1000 levels)
 * and cyclic input are contained as `false`, never a throw. Input past that
 * bound is rejected, not validated.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed expression tree; false otherwise
 *
 * @example
 * ```ts
 * import { createAtom, createCompound, isExpression } from '@src/core'
 *
 * isExpression(createAtom('age', 'from', 18))                          // true
 * isExpression(createCompound('and', [createAtom('age', 'from', 18)])) // true
 * isExpression({ form: 'compound', operator: 'and' })                  // false — operands missing
 * ```
 */
export function isExpression(value: unknown): value is Expression {
	return unionOf(
		recordOf({ form: literalOf('atom'), check: isCheck }),
		recordOf({
			form: literalOf('compound'),
			operator: isLogicalOperator,
			operands: arrayOf(lazyOf(() => isExpression)),
		}),
	)(value)
}

/**
 * Determines whether a value is a {@link Rule} — premises and a conclusion.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed rule; false otherwise
 *
 * @example
 * ```ts
 * import { createAtom, createRule, isRule } from '@src/core'
 *
 * isRule(createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true))) // true
 * isRule({ id: 'adult' })                                                                           // false
 * ```
 */
export function isRule(value: unknown): value is Rule {
	return recordOf(
		{
			id: isString,
			name: isString,
			description: isString,
			premises: arrayOf(isExpression),
			conclusion: isExpression,
			priority: isFiniteNumber,
			enabled: isBoolean,
		},
		['description', 'priority', 'enabled'],
	)(value)
}

/**
 * Determines whether a value is a {@link SymbolicExpression} — an algebraic
 * expression tree of variables, constants, and operations, discriminated by
 * `form`.
 *
 * @remarks
 * Recursive through `lazyOf` — recursion is bounded by the stack, not
 * unbounded: nesting beyond the engine's stack budget (roughly 1000 levels)
 * and cyclic input are contained as `false`, never a throw. Input past that
 * bound is rejected, not validated.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed symbolic expression tree; false otherwise
 *
 * @example
 * ```ts
 * import { createConstant, createOperation, createVariable, isSymbolicExpression } from '@src/core'
 *
 * isSymbolicExpression(createOperation('add', createVariable('x'), createConstant(1))) // true
 * isSymbolicExpression({ form: 'variable' })                                           // false — name missing
 * ```
 */
export function isSymbolicExpression(value: unknown): value is SymbolicExpression {
	return unionOf(
		recordOf({ form: literalOf('variable'), name: isString }),
		recordOf({ form: literalOf('constant'), value: isFiniteNumber }),
		recordOf(
			{
				form: literalOf('operation'),
				operator: isMathOperation,
				left: lazyOf(() => isSymbolicExpression),
				right: lazyOf(() => isSymbolicExpression),
			},
			['right'],
		),
	)(value)
}

/**
 * Determines whether a value is an {@link Equation} — `left = right`, solved for
 * `target`.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed equation; false otherwise
 *
 * @example
 * ```ts
 * import { createConstant, createEquation, createVariable, isEquation } from '@src/core'
 *
 * isEquation(createEquation('e1', createVariable('x'), createConstant(42), 'x')) // true
 * isEquation({ id: 'e1', target: 'x' })                                          // false — sides missing
 * ```
 */
export function isEquation(value: unknown): value is Equation {
	return recordOf(
		{
			id: isString,
			name: isString,
			description: isString,
			left: isSymbolicExpression,
			right: isSymbolicExpression,
			target: isString,
		},
		['description'],
	)(value)
}

/**
 * Determines whether a value is a {@link Fact} — a predicate over positional
 * terms.
 *
 * @remarks
 * `terms` elements are unconstrained (`unknown`) — a `'?'`-prefixed string term
 * is a variable in a pattern, anything else a constant.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed fact; false otherwise
 *
 * @example
 * ```ts
 * import { isFact } from '@src/core'
 *
 * isFact({ id: 'f1', predicate: 'human', terms: ['socrates'] }) // true
 * isFact({ id: 'f1', predicate: 'human' })                      // false — terms missing
 * ```
 */
export function isFact(value: unknown): value is Fact {
	return recordOf(
		{ id: isString, predicate: isString, terms: isArray, confidence: isFiniteNumber },
		['confidence'],
	)(value)
}

/**
 * Determines whether a value is a {@link Deduction} — premise patterns and a
 * conclusion pattern.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed deduction; false otherwise
 *
 * @example
 * ```ts
 * import { createFact, createDeduction, isDeduction } from '@src/core'
 *
 * isDeduction(createDeduction('mortal', [createFact('p1', 'human', ['?x'])], createFact('c1', 'mortal', ['?x']))) // true
 * isDeduction({ id: 'mortal' })                                                                                   // false
 * ```
 */
export function isDeduction(value: unknown): value is Deduction {
	return recordOf(
		{
			id: isString,
			name: isString,
			description: isString,
			premises: arrayOf(isFact),
			conclusion: isFact,
			confidence: isFiniteNumber,
			enabled: isBoolean,
		},
		['description', 'confidence', 'enabled'],
	)(value)
}

/**
 * Determines whether a value is a {@link QuantitativeDefinition}.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed quantitative definition; false otherwise
 *
 * @example
 * ```ts
 * import { createQuantitativeDefinition, isQuantitativeDefinition } from '@src/core'
 *
 * isQuantitativeDefinition(createQuantitativeDefinition('risk', 'Risk', [])) // true
 * isQuantitativeDefinition({ reasoning: 'quantitative', id: 'risk' })        // false
 * ```
 */
export function isQuantitativeDefinition(value: unknown): value is QuantitativeDefinition {
	return recordOf(
		{
			reasoning: literalOf('quantitative'),
			id: isString,
			name: isString,
			description: isString,
			groups: arrayOf(isFactorGroup),
			aggregation: isAggregation,
			base: isFiniteNumber,
			bounds: isBounds,
			precision: isFiniteNumber,
			shape: isContractShape,
		},
		['description', 'base', 'bounds', 'precision', 'shape'],
	)(value)
}

/**
 * Determines whether a value is a {@link LogicalDefinition}.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed logical definition; false otherwise
 *
 * @example
 * ```ts
 * import { createLogicalDefinition, isLogicalDefinition } from '@src/core'
 *
 * isLogicalDefinition(createLogicalDefinition('eligibility', 'Eligibility', [])) // true
 * isLogicalDefinition({ reasoning: 'logical', id: 'eligibility' })               // false
 * ```
 */
export function isLogicalDefinition(value: unknown): value is LogicalDefinition {
	return recordOf(
		{
			reasoning: literalOf('logical'),
			id: isString,
			name: isString,
			description: isString,
			rules: arrayOf(isRule),
			strategy: isChainStrategy,
			depth: isFiniteNumber,
			shape: isContractShape,
		},
		['description', 'depth', 'shape'],
	)(value)
}

/**
 * Determines whether a value is a {@link SymbolicDefinition}.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed symbolic definition; false otherwise
 *
 * @example
 * ```ts
 * import { createSymbolicDefinition, isSymbolicDefinition } from '@src/core'
 *
 * isSymbolicDefinition(createSymbolicDefinition('rate', 'Rate', [])) // true
 * isSymbolicDefinition({ reasoning: 'symbolic', id: 'rate' })        // false
 * ```
 */
export function isSymbolicDefinition(value: unknown): value is SymbolicDefinition {
	return recordOf(
		{
			reasoning: literalOf('symbolic'),
			id: isString,
			name: isString,
			description: isString,
			equations: arrayOf(isEquation),
			variables: isNumberRecord,
			precision: isFiniteNumber,
			shape: isContractShape,
		},
		['description', 'precision', 'shape'],
	)(value)
}

/**
 * Determines whether a value is a {@link DeductiveDefinition}.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed deductive definition; false otherwise
 *
 * @example
 * ```ts
 * import { createDeductiveDefinition, isDeductiveDefinition } from '@src/core'
 *
 * isDeductiveDefinition(createDeductiveDefinition('birds', 'Birds', [], [])) // true
 * isDeductiveDefinition({ reasoning: 'deductive', id: 'birds' })             // false
 * ```
 */
export function isDeductiveDefinition(value: unknown): value is DeductiveDefinition {
	return recordOf(
		{
			reasoning: literalOf('deductive'),
			id: isString,
			name: isString,
			description: isString,
			deductions: arrayOf(isDeduction),
			facts: arrayOf(isFact),
			strategy: isChainStrategy,
			depth: isFiniteNumber,
			shape: isContractShape,
		},
		['description', 'depth', 'shape'],
	)(value)
}

/**
 * Determines whether a value is a {@link Definition} — a quantitative, logical,
 * symbolic, or deductive definition shape, discriminated by `reasoning`.
 *
 * @param value - The value to test
 * @returns True if `value` is a well-formed definition of any reasoning; false otherwise
 *
 * @example
 * ```ts
 * import { createLogicalDefinition, isDefinition } from '@src/core'
 *
 * isDefinition(createLogicalDefinition('eligibility', 'Eligibility', [])) // true
 * isDefinition({ reasoning: 'quantum' })                                  // false
 * ```
 */
export function isDefinition(value: unknown): value is Definition {
	return (
		isQuantitativeDefinition(value) ||
		isLogicalDefinition(value) ||
		isSymbolicDefinition(value) ||
		isDeductiveDefinition(value)
	)
}

/**
 * Determines whether a value is a {@link QuantitativeClearKey} — an optional
 * field `clearQuantitativeDefinition` can delete.
 *
 * @param value - The value to test
 * @returns True if `value` names a clearable quantitative field; false otherwise
 *
 * @example
 * ```ts
 * import { isQuantitativeClearKey } from '@src/core'
 *
 * isQuantitativeClearKey('bounds') // true
 * isQuantitativeClearKey('groups') // false — a collection, not an optional scalar
 * ```
 */
export const isQuantitativeClearKey: Guard<QuantitativeClearKey> = literalOf(
	'description',
	'base',
	'bounds',
	'precision',
	'shape',
)

/**
 * Determines whether a value is a {@link LogicalClearKey} — an optional field
 * `clearLogicalDefinition` can delete.
 *
 * @param value - The value to test
 * @returns True if `value` names a clearable logical field; false otherwise
 *
 * @example
 * ```ts
 * import { isLogicalClearKey } from '@src/core'
 *
 * isLogicalClearKey('depth')    // true
 * isLogicalClearKey('strategy') // false — required, never clearable
 * ```
 */
export const isLogicalClearKey: Guard<LogicalClearKey> = literalOf('description', 'depth', 'shape')

/**
 * Determines whether a value is a {@link SymbolicClearKey} — an optional field
 * `clearSymbolicDefinition` can delete.
 *
 * @param value - The value to test
 * @returns True if `value` names a clearable symbolic field; false otherwise
 *
 * @example
 * ```ts
 * import { isSymbolicClearKey } from '@src/core'
 *
 * isSymbolicClearKey('precision') // true
 * isSymbolicClearKey('variables') // false — required, never clearable
 * ```
 */
export const isSymbolicClearKey: Guard<SymbolicClearKey> = literalOf(
	'description',
	'precision',
	'shape',
)

/**
 * Determines whether a value is a {@link DeductiveClearKey} — an optional
 * field `clearDeductiveDefinition` can delete.
 *
 * @param value - The value to test
 * @returns True if `value` names a clearable deductive field; false otherwise
 *
 * @example
 * ```ts
 * import { isDeductiveClearKey } from '@src/core'
 *
 * isDeductiveClearKey('depth')    // true
 * isDeductiveClearKey('strategy') // false — required, never clearable
 * ```
 */
export const isDeductiveClearKey: Guard<DeductiveClearKey> = literalOf(
	'description',
	'depth',
	'shape',
)

// The runtime's own guards: each reads every member its type declares, so a part no type allows
// never runs. They are open and looser than the exact guards in two places. An operator is any
// string and a number is any number, because an operator the engine does not know and a value
// that is not finite each have a cause that names them.

/**
 * Determines whether a value can run as a {@link Check} — a field path, an operator, and a value.
 *
 * @param value - The value to test
 * @returns True if the engine can read the check; false otherwise
 *
 * @example
 * ```ts
 * import { isRunnableCheck } from '@src/core'
 *
 * isRunnableCheck({ field: 'age', operator: 'odd', value: 1 }) // true — an unknown operator has its own cause
 * isRunnableCheck({ operator: 'above', value: 1 })             // false — no field
 * ```
 */
export function isRunnableCheck(value: unknown): boolean {
	try {
		if (!isObject(value)) return false
		const field: unknown = Reflect.get(value, 'field')
		return (
			(typeof field === 'string' || isFieldPath(field)) &&
			typeof Reflect.get(value, 'operator') === 'string' &&
			Reflect.has(value, 'value')
		)
	} catch {
		return false
	}
}

/**
 * Determines whether a value is a tree whose every node one reader can read.
 *
 * @remarks
 * Iterative, and each node is read once, so a deep tree is answered rather than walked without
 * end. A cycle refuses, because the engine's own walks would not end on it; a node two parents
 * share does not.
 *
 * @param value - The tree's root
 * @param read - Returns a node's children, or `undefined` when the node is malformed
 * @returns True if every reachable node is an object the reader reads and no node reaches itself; false otherwise
 *
 * @example
 * ```ts
 * import { isArray } from '@orkestrel/contract'
 * import { isRunnableTree } from '@src/core'
 *
 * isRunnableTree([[], []], (node) => (isArray(node) ? node : undefined)) // true
 * isRunnableTree([1], (node) => (isArray(node) ? node : undefined))      // false
 * ```
 */
export function isRunnableTree(
	value: unknown,
	read: (node: object) => readonly unknown[] | undefined,
): boolean {
	return holds(() => {
		const worklist: Array<readonly [unknown, boolean]> = [[value, false]]
		const active = new Set<object>()
		const settled = new Set<object>()
		while (worklist.length > 0) {
			const frame = worklist.pop()
			if (frame === undefined) continue
			const [node, done] = frame
			if (!isObject(node)) return false
			if (done) {
				active.delete(node)
				settled.add(node)
				continue
			}
			if (active.has(node)) return false
			if (settled.has(node)) continue
			const children = read(node)
			if (children === undefined) return false
			active.add(node)
			worklist.push([node, true])
			for (const child of children) worklist.push([child, false])
		}
		return true
	})
}

/**
 * Determines whether a value can run as an {@link Expression} tree.
 *
 * @remarks
 * A cyclic tree cannot run. An unknown connective runs, and reads `unread`.
 *
 * @param value - The value to test
 * @returns True if every node is an atom over a runnable check or a compound over runnable operands; false otherwise
 *
 * @example
 * ```ts
 * import { createAtom, isRunnableExpression } from '@src/core'
 *
 * isRunnableExpression(createAtom('age', 'from', 18))                            // true
 * isRunnableExpression({ form: 'compound', operator: 'and', operands: [null] }) // false
 * ```
 */
export function isRunnableExpression(value: unknown): boolean {
	try {
		if (isObject(value) && Reflect.get(value, 'form') === 'atom') {
			return isRunnableCheck(Reflect.get(value, 'check'))
		}
	} catch {
		return false
	}
	return isRunnableTree(value, (node) => {
		const form = Reflect.get(node, 'form')
		if (form === 'atom') return isRunnableCheck(Reflect.get(node, 'check')) ? [] : undefined
		const operands = Reflect.get(node, 'operands')
		if (form !== 'compound' || !isString(Reflect.get(node, 'operator'))) return undefined
		return isArray<unknown>(operands) ? operands : undefined
	})
}

/**
 * Determines whether a value can run as a {@link SymbolicExpression} tree.
 *
 * @remarks
 * A cyclic tree cannot run. A constant holds any number, because one that is not finite has a
 * cause of its own, and so does an unknown operator.
 *
 * @param value - The value to test
 * @returns True if every node is a named variable, a constant, or an operation over runnable sides; false otherwise
 *
 * @example
 * ```ts
 * import { createVariable, isRunnableSymbolicExpression } from '@src/core'
 *
 * isRunnableSymbolicExpression(createVariable('x'))                     // true
 * isRunnableSymbolicExpression({ form: 'operation', operator: 'add' }) // false — no left side
 * ```
 */
export function isRunnableSymbolicExpression(value: unknown): boolean {
	try {
		if (isObject(value)) {
			const form = Reflect.get(value, 'form')
			if (form === 'constant') return typeof Reflect.get(value, 'value') === 'number'
			if (form === 'variable') return typeof Reflect.get(value, 'name') === 'string'
		}
	} catch {
		return false
	}
	return isRunnableTree(value, (node) => {
		const form = Reflect.get(node, 'form')
		if (form === 'constant') return isNumber(Reflect.get(node, 'value')) ? [] : undefined
		if (form === 'variable') return isString(Reflect.get(node, 'name')) ? [] : undefined
		if (form !== 'operation' || !isString(Reflect.get(node, 'operator'))) return undefined
		const right = Reflect.get(node, 'right')
		return [Reflect.get(node, 'left'), ...(right === undefined ? [] : [right])]
	})
}

/**
 * Determines whether a value can run as {@link Bounds} — each side absent or a number.
 *
 * @param value - The value to test
 * @returns True if the engine can read both sides; false otherwise
 *
 * @example
 * ```ts
 * import { isRunnableBounds } from '@src/core'
 *
 * isRunnableBounds({ minimum: 0 })    // true
 * isRunnableBounds({ minimum: true }) // false
 * ```
 */
export function isRunnableBounds(value: unknown): value is Bounds {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		const minimum: unknown = Reflect.get(value, 'minimum')
		if (minimum !== undefined && typeof minimum !== 'number') return false
		const maximum: unknown = Reflect.get(value, 'maximum')
		if (maximum !== undefined && typeof maximum !== 'number') return false
		return true
	} catch {
		return false
	}
}

/**
 * Determines whether a value can run as a {@link Factor} — each member of the type the engine
 * reads it as.
 *
 * @param value - The value to test
 * @returns True if the engine can run the factor; false otherwise
 *
 * @example
 * ```ts
 * import { createStaticFactor, isRunnableFactor } from '@src/core'
 *
 * isRunnableFactor(createStaticFactor('base', 1))                        // true
 * isRunnableFactor({ ...createStaticFactor('base', 1), weight: 'twice' }) // false
 * ```
 */
export function isRunnableFactor(value: unknown): boolean {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		if (typeof Reflect.get(value, 'id') !== 'string') return false
		if (typeof Reflect.get(value, 'name') !== 'string') return false
		const description: unknown = Reflect.get(value, 'description')
		if (description !== undefined && typeof description !== 'string') return false
		const source: unknown = Reflect.get(value, 'source')
		if ((!isObject(source) && typeof source !== 'function') || Array.isArray(source)) return false
		const origin: unknown = Reflect.get(source, 'origin')
		if (origin === 'static') {
			if (typeof Reflect.get(source, 'value') !== 'number') return false
		} else if (origin === 'field') {
			const field: unknown = Reflect.get(source, 'field')
			if (typeof field !== 'string' && !isFieldPath(field)) return false
		} else if (origin === 'lookup') {
			const field: unknown = Reflect.get(source, 'field')
			if (typeof field !== 'string' && !isFieldPath(field)) return false
			const table: unknown = Reflect.get(source, 'table')
			if (!isRecord(table)) return false
			for (const key of Object.keys(table)) {
				if (typeof table[key] !== 'number') return false
			}
		} else if (origin === 'range') {
			const field: unknown = Reflect.get(source, 'field')
			if (typeof field !== 'string' && !isFieldPath(field)) return false
			const ranges: unknown = Reflect.get(source, 'ranges')
			if (!Array.isArray(ranges)) return false
			for (let index = 0; index < ranges.length; index += 1) {
				if (!Object.hasOwn(ranges, index)) return false
				const band: unknown = ranges[index]
				if ((!isObject(band) && typeof band !== 'function') || Array.isArray(band)) return false
				const bandBounds: unknown = Reflect.get(band, 'bounds')
				if (bandBounds !== undefined && !isRunnableBounds(bandBounds)) return false
				if (typeof Reflect.get(band, 'value') !== 'number') return false
			}
		} else {
			return false
		}
		const fallback: unknown = Reflect.get(value, 'fallback')
		if (fallback !== undefined && typeof fallback !== 'number') return false
		const checks: unknown = Reflect.get(value, 'checks')
		if (checks !== undefined) {
			if (!Array.isArray(checks)) return false
			for (let index = 0; index < checks.length; index += 1) {
				if (!Object.hasOwn(checks, index) || !isRunnableCheck(checks[index])) return false
			}
		}
		const transforms: unknown = Reflect.get(value, 'transforms')
		if (transforms !== undefined) {
			if (!Array.isArray(transforms)) return false
			for (let index = 0; index < transforms.length; index += 1) {
				if (!Object.hasOwn(transforms, index)) return false
				const step: unknown = transforms[index]
				if ((!isObject(step) && typeof step !== 'function') || Array.isArray(step)) return false
				if (typeof Reflect.get(step, 'operation') !== 'string') return false
				const operand: unknown = Reflect.get(step, 'operand')
				if (operand !== undefined && typeof operand !== 'number') return false
			}
		}
		const bounds: unknown = Reflect.get(value, 'bounds')
		if (bounds !== undefined && !isRunnableBounds(bounds)) return false
		const weight: unknown = Reflect.get(value, 'weight')
		if (weight !== undefined && typeof weight !== 'number') return false
		const priority: unknown = Reflect.get(value, 'priority')
		if (priority !== undefined && typeof priority !== 'number') return false
		const enabled: unknown = Reflect.get(value, 'enabled')
		if (enabled !== undefined && typeof enabled !== 'boolean') return false
		const required: unknown = Reflect.get(value, 'required')
		if (required !== undefined && typeof required !== 'boolean') return false
		return true
	} catch {
		return false
	}
}

/**
 * Determines whether a value can run as a {@link FactorGroup}, its factors left to their own guard.
 *
 * @param value - The value to test
 * @returns True if the engine can run the group; false otherwise
 *
 * @example
 * ```ts
 * import { createFactorGroup, isRunnableFactorGroup } from '@src/core'
 *
 * const group = createFactorGroup('drivers', 'sum', [])
 * isRunnableFactorGroup(group)                  // true
 * isRunnableFactorGroup({ ...group, base: '1' }) // false
 * ```
 */
export function isRunnableFactorGroup(value: unknown): boolean {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		if (typeof Reflect.get(value, 'id') !== 'string') return false
		if (typeof Reflect.get(value, 'name') !== 'string') return false
		const description: unknown = Reflect.get(value, 'description')
		if (description !== undefined && typeof description !== 'string') return false
		if (!Array.isArray(Reflect.get(value, 'factors'))) return false
		if (typeof Reflect.get(value, 'aggregation') !== 'string') return false
		const base: unknown = Reflect.get(value, 'base')
		if (base !== undefined && typeof base !== 'number') return false
		const bounds: unknown = Reflect.get(value, 'bounds')
		if (bounds !== undefined && !isRunnableBounds(bounds)) return false
		const enabled: unknown = Reflect.get(value, 'enabled')
		if (enabled !== undefined && typeof enabled !== 'boolean') return false
		const strict: unknown = Reflect.get(value, 'strict')
		if (strict !== undefined && typeof strict !== 'boolean') return false
		return true
	} catch {
		return false
	}
}

/**
 * Determines whether a value can run as a {@link Rule} — at least one premise, and every tree one
 * the engine can read.
 *
 * @param value - The value to test
 * @returns True if the engine can run the rule; false otherwise
 *
 * @example
 * ```ts
 * import { createAtom, createRule, isRunnableRule } from '@src/core'
 *
 * const rule = createRule('r', [createAtom('a', 'from', 1)], createAtom('b', 'equals', true))
 * isRunnableRule(rule)                      // true
 * isRunnableRule({ ...rule, priority: '1' }) // false
 * ```
 */
export function isRunnableRule(value: unknown): boolean {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		if (typeof Reflect.get(value, 'id') !== 'string') return false
		if (typeof Reflect.get(value, 'name') !== 'string') return false
		const description: unknown = Reflect.get(value, 'description')
		if (description !== undefined && typeof description !== 'string') return false
		const premises: unknown = Reflect.get(value, 'premises')
		if (!Array.isArray(premises) || premises.length === 0) return false
		for (let index = 0; index < premises.length; index += 1) {
			if (!Object.hasOwn(premises, index) || !isRunnableExpression(premises[index])) return false
		}
		const conclusion: unknown = Reflect.get(value, 'conclusion')
		if (!isObject(conclusion) || !isRunnableExpression(conclusion)) return false
		const priority: unknown = Reflect.get(value, 'priority')
		if (priority !== undefined && typeof priority !== 'number') return false
		const enabled: unknown = Reflect.get(value, 'enabled')
		if (enabled !== undefined && typeof enabled !== 'boolean') return false
		return true
	} catch {
		return false
	}
}

/**
 * Determines whether a value can run as an {@link Equation} — both sides trees the engine can read.
 *
 * @param value - The value to test
 * @returns True if the engine can run the equation; false otherwise
 *
 * @example
 * ```ts
 * import { createConstant, createEquation, createVariable, isRunnableEquation } from '@src/core'
 *
 * const equation = createEquation('e', createVariable('x'), createConstant(1), 'x')
 * isRunnableEquation(equation)                  // true
 * isRunnableEquation({ ...equation, target: 1 }) // false
 * ```
 */
export function isRunnableEquation(value: unknown): boolean {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		if (typeof Reflect.get(value, 'id') !== 'string') return false
		if (typeof Reflect.get(value, 'name') !== 'string') return false
		const description: unknown = Reflect.get(value, 'description')
		if (description !== undefined && typeof description !== 'string') return false
		const left: unknown = Reflect.get(value, 'left')
		if (!isObject(left) || !isRunnableSymbolicExpression(left)) return false
		const right: unknown = Reflect.get(value, 'right')
		if (!isObject(right) || !isRunnableSymbolicExpression(right)) return false
		if (typeof Reflect.get(value, 'target') !== 'string') return false
		return true
	} catch {
		return false
	}
}

/**
 * Determines whether a value can run as a {@link Deduction} — at least one premise, and every
 * pattern one the engine can read.
 *
 * @param value - The value to test
 * @returns True if the engine can run the deduction; false otherwise
 *
 * @example
 * ```ts
 * import { createDeduction, createFact, isRunnableDeduction } from '@src/core'
 *
 * const deduction = createDeduction('d', [createFact('p', 'a', ['?x'])], createFact('c', 'b', ['?x']))
 * isRunnableDeduction(deduction)                      // true
 * isRunnableDeduction({ ...deduction, confidence: '1' }) // false
 * ```
 */
export function isRunnableDeduction(value: unknown): boolean {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		if (typeof Reflect.get(value, 'id') !== 'string') return false
		if (typeof Reflect.get(value, 'name') !== 'string') return false
		const description: unknown = Reflect.get(value, 'description')
		if (description !== undefined && typeof description !== 'string') return false
		const premises: unknown = Reflect.get(value, 'premises')
		if (!Array.isArray(premises) || premises.length === 0) return false
		for (let index = 0; index < premises.length; index += 1) {
			if (!Object.hasOwn(premises, index) || !isResultFact(premises[index])) return false
		}
		if (!isResultFact(Reflect.get(value, 'conclusion'))) return false
		const confidence: unknown = Reflect.get(value, 'confidence')
		if (confidence !== undefined && typeof confidence !== 'number') return false
		const enabled: unknown = Reflect.get(value, 'enabled')
		if (enabled !== undefined && typeof enabled !== 'boolean') return false
		return true
	} catch {
		return false
	}
}

/**
 * Determines whether a value's own members can run as a {@link Definition}, its parts and its
 * `shape` left to their own guards.
 *
 * @remarks
 * `depth` is finite, because a depth that is no finite number bounds nothing.
 *
 * @param value - The value to test
 * @returns True if a reasoner can run the definition; false otherwise
 *
 * @example
 * ```ts
 * import { createLogicalDefinition, isRunnableDefinition } from '@src/core'
 *
 * const definition = createLogicalDefinition('tier', 'Tier', [])
 * isRunnableDefinition(definition)                           // true
 * isRunnableDefinition({ ...definition, strategy: 'sideways' }) // false
 * ```
 */
export function isRunnableDefinition(value: unknown): boolean {
	try {
		if ((!isObject(value) && typeof value !== 'function') || Array.isArray(value)) return false
		const reasoning: unknown = Reflect.get(value, 'reasoning')
		if (typeof Reflect.get(value, 'id') !== 'string') return false
		if (typeof Reflect.get(value, 'name') !== 'string') return false
		const description: unknown = Reflect.get(value, 'description')
		if (description !== undefined && typeof description !== 'string') return false
		if (reasoning === 'quantitative') {
			if (!Array.isArray(Reflect.get(value, 'groups'))) return false
			if (typeof Reflect.get(value, 'aggregation') !== 'string') return false
			const base: unknown = Reflect.get(value, 'base')
			if (base !== undefined && typeof base !== 'number') return false
			const bounds: unknown = Reflect.get(value, 'bounds')
			if (bounds !== undefined && !isRunnableBounds(bounds)) return false
			const precision: unknown = Reflect.get(value, 'precision')
			return precision === undefined || typeof precision === 'number'
		}
		if (reasoning === 'logical') {
			if (!Array.isArray(Reflect.get(value, 'rules'))) return false
			const strategy: unknown = Reflect.get(value, 'strategy')
			if (strategy !== 'forward' && strategy !== 'backward') return false
			const depth: unknown = Reflect.get(value, 'depth')
			return depth === undefined || (typeof depth === 'number' && Number.isFinite(depth))
		}
		if (reasoning === 'symbolic') {
			if (!Array.isArray(Reflect.get(value, 'equations'))) return false
			if (!isRecord(Reflect.get(value, 'variables'))) return false
			const precision: unknown = Reflect.get(value, 'precision')
			return precision === undefined || typeof precision === 'number'
		}
		if (reasoning === 'deductive') {
			if (!Array.isArray(Reflect.get(value, 'deductions'))) return false
			if (!Array.isArray(Reflect.get(value, 'facts'))) return false
			const strategy: unknown = Reflect.get(value, 'strategy')
			if (strategy !== 'forward' && strategy !== 'backward') return false
			const depth: unknown = Reflect.get(value, 'depth')
			return depth === undefined || (typeof depth === 'number' && Number.isFinite(depth))
		}
		return false
	} catch {
		return false
	}
}

/**
 * Determines whether a value is a {@link ReasonRefusalCause} literal.
 *
 * @param value - The value to test
 * @returns True if `value` names a refusal cause; false otherwise
 *
 * @example
 * ```ts
 * import { isReasonRefusalCause } from '@src/core'
 *
 * isReasonRefusalCause('depth') // true
 * isReasonRefusalCause('tired') // false
 * ```
 */
export const isReasonRefusalCause: Guard<ReasonRefusalCause> = literalOf(...REASON_REFUSAL_CAUSES)

/**
 * Determines whether a value is a result-side {@link Fact}.
 *
 * @remarks
 * Unlike the exact input guard {@link isFact}, this guard accepts unknown
 * members, class instances, and every JavaScript `number` confidence.
 *
 * @param value - The value to test
 * @returns True if every published fact member is valid for a result; false otherwise
 *
 * @example
 * ```ts
 * import { isResultFact } from '@src/core'
 *
 * isResultFact({ id: 'f1', predicate: 'bird', terms: ['tweety'], note: 'derived' }) // true
 * isResultFact({ id: 'f1', predicate: 'bird' })                                     // false
 * ```
 */
export function isResultFact(value: unknown): value is Fact {
	try {
		if (!isObject(value) || Array.isArray(value)) return false
		const confidence: unknown = Reflect.get(value, 'confidence')
		return (
			typeof Reflect.get(value, 'id') === 'string' &&
			typeof Reflect.get(value, 'predicate') === 'string' &&
			Array.isArray(Reflect.get(value, 'terms')) &&
			(confidence === undefined || typeof confidence === 'number')
		)
	} catch {
		return false
	}
}

/**
 * Determines whether a value is a {@link CheckResult}.
 *
 * @remarks
 * `actual` must be present and may hold anything, including `undefined` — the
 * guard reads its presence, never its value. A result whose `actual` is
 * `undefined` therefore does not survive a JSON round trip: `JSON.stringify`
 * drops the key, and the parsed record is refused here. The check's `operator` may be any
 * string, because a run that refuses an unknown operator carries it as authored.
 *
 * @param value - The value to test
 * @returns True if every published check-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { createCheck, isCheckResult } from '@src/core'
 *
 * isCheckResult({ check: createCheck('age', 'from', 18), state: 'met', actual: 30 }) // true
 * isCheckResult({ check: createCheck('age', 'from', 18), state: true, actual: 30 })  // false
 * ```
 */
export function isCheckResult(value: unknown): value is CheckResult {
	return whereOf(isObject, (result): result is CheckResult => {
		if (isArray(result)) return false
		const check = Reflect.get(result, 'check')
		return (
			isObject(check) &&
			!isArray(check) &&
			isFieldPath(Reflect.get(check, 'field')) &&
			isString(Reflect.get(check, 'operator')) &&
			isCheckState(Reflect.get(result, 'state')) &&
			Reflect.has(result, 'actual')
		)
	})(value)
}

/**
 * Determines whether a value is a {@link ReasonRefusal}.
 *
 * @remarks
 * Every optional member is absent-or-valid: an absent key passes, a present key is checked in
 * full. `index` and `depth` are finite, so a refusal this guard admits is one its JSON projection
 * keeps. `actual` may hold anything.
 *
 * @param value - The value to test
 * @returns True if every published refusal member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isReasonRefusal } from '@src/core'
 *
 * isReasonRefusal({ cause: 'depth', depth: 10 })   // true
 * isReasonRefusal({ cause: 'depth', depth: '10' }) // false
 * isReasonRefusal({ cause: 'tired' })              // false
 * ```
 */
export function isReasonRefusal(value: unknown): value is ReasonRefusal {
	return whereOf(isObject, (refusal): refusal is ReasonRefusal => {
		if (isArray(refusal)) return false
		const path = Reflect.get(refusal, 'path')
		const field = Reflect.get(refusal, 'field')
		return (
			isReasonRefusalCause(Reflect.get(refusal, 'cause')) &&
			(path === undefined || arrayOf(isString)(path)) &&
			(field === undefined || isFieldPath(field)) &&
			['rule', 'group', 'factor', 'equation', 'deduction', 'key', 'operator', 'message'].every(
				(member) => {
					const text = Reflect.get(refusal, member)
					return text === undefined || isString(text)
				},
			) &&
			['index', 'depth'].every((member) => {
				const count = Reflect.get(refusal, member)
				return count === undefined || isFiniteNumber(count)
			})
		)
	})(value)
}

/**
 * Determines whether a value is a {@link FactorResult}.
 *
 * @remarks
 * The optional `raw` and `checks` members are absent-or-valid: an absent key
 * passes, a present key is checked in full. `actual` may hold anything.
 *
 * @param value - The value to test
 * @returns True if every published factor-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isFactorResult } from '@src/core'
 *
 * isFactorResult({ id: 'age', applied: true, value: 5, fallback: false })   // true
 * isFactorResult({ id: 'age', applied: true, value: '5', fallback: false }) // false
 * ```
 */
export function isFactorResult(value: unknown): value is FactorResult {
	return whereOf(isObject, (result): result is FactorResult => {
		if (isArray(result)) return false
		const raw = Reflect.get(result, 'raw')
		const checks = Reflect.get(result, 'checks')
		return (
			isString(Reflect.get(result, 'id')) &&
			isBoolean(Reflect.get(result, 'applied')) &&
			isNumber(Reflect.get(result, 'value')) &&
			isBoolean(Reflect.get(result, 'fallback')) &&
			(raw === undefined || isNumber(raw)) &&
			(checks === undefined || arrayOf(isCheckResult)(checks))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link GroupResult}.
 *
 * @param value - The value to test
 * @returns True if every published group-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isGroupResult } from '@src/core'
 *
 * isGroupResult({ id: 'risk', applied: true, value: 5, factors: [] }) // true
 * isGroupResult({ id: 'risk', applied: true, value: 5 })              // false
 * ```
 */
export function isGroupResult(value: unknown): value is GroupResult {
	return whereOf(isObject, (result): result is GroupResult => {
		return (
			!isArray(result) &&
			isString(Reflect.get(result, 'id')) &&
			isBoolean(Reflect.get(result, 'applied')) &&
			isNumber(Reflect.get(result, 'value')) &&
			arrayOf(isFactorResult)(Reflect.get(result, 'factors'))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link RuleResult}.
 *
 * @param value - The value to test
 * @returns True if every published rule-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isRuleResult } from '@src/core'
 *
 * isRuleResult({ id: 'adult', state: 'met', premises: ['met'], checks: [] }) // true
 * isRuleResult({ id: 'adult', state: 'met', premises: [true], checks: [] })  // false
 * ```
 */
export function isRuleResult(value: unknown): value is RuleResult {
	return whereOf(isObject, (result): result is RuleResult => {
		return (
			!isArray(result) &&
			isString(Reflect.get(result, 'id')) &&
			isCheckState(Reflect.get(result, 'state')) &&
			arrayOf(isCheckState)(Reflect.get(result, 'premises')) &&
			arrayOf(isCheckResult)(Reflect.get(result, 'checks'))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link DeductiveStep}.
 *
 * @param value - The value to test
 * @returns True if every published step member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { createFact, isDeductiveStep } from '@src/core'
 *
 * const fact = createFact('c', 'mortal', ['socrates'])
 * const premises = [createFact('f', 'human', ['socrates'])]
 * isDeductiveStep({ fact, deduction: 'mortal', premises }) // true
 * isDeductiveStep({ fact, deduction: 'mortal' })           // false
 * ```
 */
export function isDeductiveStep(value: unknown): value is DeductiveStep {
	return whereOf(isObject, (step): step is DeductiveStep => {
		return (
			!isArray(step) &&
			isResultFact(Reflect.get(step, 'fact')) &&
			isString(Reflect.get(step, 'deduction')) &&
			arrayOf(isResultFact)(Reflect.get(step, 'premises'))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link QuantitativeResult}.
 *
 * @param value - The value to test
 * @returns True if every published quantitative-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isQuantitativeResult } from '@src/core'
 *
 * const rest = { success: true, trace: [], refusals: [], faults: [], repairs: [], defaulted: [] }
 * isQuantitativeResult({ reasoning: 'quantitative', value: 0, groups: [], count: 0, ...rest }) // true
 * isQuantitativeResult({ reasoning: 'quantitative' })                                          // false
 * ```
 */
export function isQuantitativeResult(value: unknown): value is QuantitativeResult {
	return whereOf(isObject, (result): result is QuantitativeResult => {
		return (
			!isArray(result) &&
			Reflect.get(result, 'reasoning') === 'quantitative' &&
			isNumber(Reflect.get(result, 'value')) &&
			arrayOf(isGroupResult)(Reflect.get(result, 'groups')) &&
			isNumber(Reflect.get(result, 'count')) &&
			isBoolean(Reflect.get(result, 'success')) &&
			arrayOf(isString)(Reflect.get(result, 'trace')) &&
			arrayOf(isReasonRefusal)(Reflect.get(result, 'refusals')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'faults')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'repairs')) &&
			arrayOf(isFieldPath)(Reflect.get(result, 'defaulted'))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link LogicalResult}.
 *
 * @param value - The value to test
 * @returns True if every published logical-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isLogicalResult } from '@src/core'
 *
 * const rest = { success: true, trace: [], refusals: [], faults: [], repairs: [], defaulted: [] }
 * isLogicalResult({ reasoning: 'logical', conclusion: 'unmet', rules: [], count: 0, ...rest }) // true
 * isLogicalResult({ reasoning: 'logical', rules: [] })                                         // false
 * ```
 */
export function isLogicalResult(value: unknown): value is LogicalResult {
	return whereOf(isObject, (result): result is LogicalResult => {
		return (
			!isArray(result) &&
			Reflect.get(result, 'reasoning') === 'logical' &&
			isCheckState(Reflect.get(result, 'conclusion')) &&
			arrayOf(isRuleResult)(Reflect.get(result, 'rules')) &&
			isNumber(Reflect.get(result, 'count')) &&
			isBoolean(Reflect.get(result, 'success')) &&
			arrayOf(isString)(Reflect.get(result, 'trace')) &&
			arrayOf(isReasonRefusal)(Reflect.get(result, 'refusals')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'faults')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'repairs')) &&
			arrayOf(isFieldPath)(Reflect.get(result, 'defaulted'))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link SymbolicResult}.
 *
 * @remarks
 * `solutions` and `bindings` are each checked across their own string-named members,
 * enumerable or not. Inherited members are deliberately unread: they belong to the
 * accepted-prototype property, not to the record this guard certifies.
 *
 * @param value - The value to test
 * @returns True if every published symbolic-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isSymbolicResult } from '@src/core'
 *
 * const rest = { success: true, trace: [], refusals: [], faults: [], repairs: [], defaulted: [] }
 * isSymbolicResult({ reasoning: 'symbolic', solutions: { x: 4 }, bindings: {}, ...rest })   // true
 * isSymbolicResult({ reasoning: 'symbolic', solutions: { x: '4' }, bindings: {}, ...rest }) // false
 * ```
 */
export function isSymbolicResult(value: unknown): value is SymbolicResult {
	return whereOf(isObject, (result): result is SymbolicResult => {
		return (
			!isArray(result) &&
			Reflect.get(result, 'reasoning') === 'symbolic' &&
			['solutions', 'bindings'].every((member) =>
				whereOf(
					isObject,
					(values) =>
						!isArray(values) &&
						Object.getOwnPropertyNames(values).every((key) => isNumber(Reflect.get(values, key))),
				)(Reflect.get(result, member)),
			) &&
			isBoolean(Reflect.get(result, 'success')) &&
			arrayOf(isString)(Reflect.get(result, 'trace')) &&
			arrayOf(isReasonRefusal)(Reflect.get(result, 'refusals')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'faults')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'repairs')) &&
			arrayOf(isFieldPath)(Reflect.get(result, 'defaulted'))
		)
	})(value)
}

/**
 * Determines whether a value is a {@link DeductiveResult}.
 *
 * @param value - The value to test
 * @returns True if every published deductive-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isDeductiveResult } from '@src/core'
 *
 * const rest = { success: true, trace: [], refusals: [], faults: [], repairs: [], defaulted: [] }
 * isDeductiveResult({ reasoning: 'deductive', derived: [], ...rest })     // true
 * isDeductiveResult({ reasoning: 'deductive', derived: [null], ...rest }) // false
 * ```
 */
export function isDeductiveResult(value: unknown): value is DeductiveResult {
	return whereOf(isObject, (result): result is DeductiveResult => {
		if (isArray(result)) return false
		const proof = Reflect.get(result, 'proof')
		return (
			Reflect.get(result, 'reasoning') === 'deductive' &&
			arrayOf(isResultFact)(Reflect.get(result, 'derived')) &&
			(proof === undefined || arrayOf(isDeductiveStep)(proof)) &&
			isBoolean(Reflect.get(result, 'success')) &&
			arrayOf(isString)(Reflect.get(result, 'trace')) &&
			arrayOf(isReasonRefusal)(Reflect.get(result, 'refusals')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'faults')) &&
			arrayOf(isAuditFault)(Reflect.get(result, 'repairs')) &&
			arrayOf(isFieldPath)(Reflect.get(result, 'defaulted'))
		)
	})(value)
}

/**
 * Determines whether a value is any {@link ReasonResult} arm.
 *
 * @param value - The value to test
 * @returns True if one complete reasoning-result guard accepts the value; false otherwise
 *
 * @example
 * ```ts
 * import { isReasonResult } from '@src/core'
 *
 * const rest = { success: true, trace: [], refusals: [], faults: [], repairs: [], defaulted: [] }
 * isReasonResult({ reasoning: 'symbolic', solutions: {}, bindings: {}, ...rest }) // true
 * isReasonResult({ reasoning: 'unknown' })                                        // false
 * ```
 */
export function isReasonResult(value: unknown): value is ReasonResult {
	return (
		isQuantitativeResult(value) ||
		isLogicalResult(value) ||
		isSymbolicResult(value) ||
		isDeductiveResult(value)
	)
}

/**
 * Determines whether a value is a {@link ReasonValidationResult}.
 *
 * @param value - The value to test
 * @returns True if every published validation-result member is valid; false otherwise
 *
 * @example
 * ```ts
 * import { isReasonValidationResult } from '@src/core'
 *
 * isReasonValidationResult({ valid: true, errors: [], warnings: [] }) // true
 * isReasonValidationResult({ valid: true, errors: [] })               // false
 * ```
 */
export function isReasonValidationResult(value: unknown): value is ReasonValidationResult {
	return whereOf(isObject, (result): result is ReasonValidationResult => {
		return (
			!isArray(result) &&
			isBoolean(Reflect.get(result, 'valid')) &&
			arrayOf(isString)(Reflect.get(result, 'errors')) &&
			arrayOf(isString)(Reflect.get(result, 'warnings'))
		)
	})(value)
}

/**
 * Determines whether a value is a `DefinitionBuilder` entity — the brand-guarded
 * stateful workspace, not the plain {@link Definition} data union.
 *
 * @remarks
 * A `unique symbol` brand check (`Reflect.get`): a plain subject
 * is an open record whose values may legally be functions, so a
 * method-presence check (`typeof value.build === 'function'`) is forgeable —
 * this guard is not. A module-owned `unique symbol` cannot be produced by
 * `JSON.parse` or written by any consumer that does not import
 * `DEFINITION_BUILDER_BRAND`, so plain data can never forge it. Total: a
 * non-object, a missing brand, or a hostile prototype all return `false`,
 * never throw.
 *
 * @param value - The value to test
 * @returns True if `value` carries the `DefinitionBuilder` entity brand; false otherwise
 *
 * @example
 * ```ts
 * import { createDefinitionBuilder, createQuantitativeDefinition, isDefinitionBuilder } from '@src/core'
 *
 * const definition = createDefinitionBuilder(createQuantitativeDefinition('risk', 'Risk', []))
 * isDefinitionBuilder(definition)                                 // true
 * isDefinitionBuilder({ build: () => undefined })                 // false — forged build field
 * isDefinitionBuilder(createQuantitativeDefinition('r', 'R', [])) // false — plain data, not the entity
 * ```
 */
export function isDefinitionBuilder(value: unknown): value is DefinitionBuilderInterface {
	return isObject(value) && Reflect.get(value, DEFINITION_BUILDER_BRAND) === true
}

/**
 * Determines whether a value is a `SubjectBuilder` entity — the brand-guarded
 * stateful workspace, not the plain {@link Subject} data record.
 *
 * @remarks
 * A `unique symbol` brand check (`Reflect.get`), distinct from
 * {@link isDefinitionBuilder} — neither entity can ever match the other's
 * guard. Total: a non-object, a missing brand, or a hostile prototype all
 * return `false`, never throw.
 *
 * @param value - The value to test
 * @returns True if `value` carries the `SubjectBuilder` entity brand; false otherwise
 *
 * @example
 * ```ts
 * import { createSubjectBuilder, isSubjectBuilder } from '@src/core'
 *
 * const subject = createSubjectBuilder({ id: 's1', age: 30 })
 * isSubjectBuilder(subject)               // true
 * isSubjectBuilder({ build: () => ({}) }) // false — forged build field
 * isSubjectBuilder({ id: 's1', age: 30 }) // false — plain data, not the entity
 * ```
 */
export function isSubjectBuilder(value: unknown): value is SubjectBuilderInterface {
	return isObject(value) && Reflect.get(value, SUBJECT_BUILDER_BRAND) === true
}
