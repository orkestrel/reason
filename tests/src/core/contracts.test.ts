import {
	createContract,
	seededRandom,
	objectShape,
	unionShape,
	oneOfShape,
	literalShape,
	stringShape,
	isJSONValue,
} from '@orkestrel/contract'
import { createHostileValues, roundTripJSON } from '@orkestrel/test'
import {
	createAtom,
	createCheck,
	createCompound,
	createConstant,
	createExpressionShape,
	createFact,
	createFactorGroup,
	createFieldFactor,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createLogicalDefinition,
	createLogicalReasoner,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createRule,
	createStaticFactor,
	createSymbolicDefinition,
	createSymbolicExpressionShape,
	createSymbolicReasoner,
	createVariable,
	createEquation,
	createDefinitionContract,
	createLogicalDefinitionContract,
	createSymbolicDefinitionContract,
	EXPRESSION_SHAPE_DEPTH,
	deductiveDefinitionContract,
	deductiveResultContract,
	isDefinition,
	isLogicalResult,
	isQuantitativeResult,
	isSymbolicResult,
	isDeductiveResult,
	isExpression,
	isReasonResult,
	isSymbolicExpression,
	logicalResultContract,
	projectResult,
	quantitativeDefinitionContract,
	quantitativeResultContract,
	resultContract,
	SYMBOLIC_SHAPE_DEPTH,
	symbolicResultContract,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildCompoundNest,
	buildOperationNest,
	buildSharedNest,
	requireVerdict,
	sequence,
	sparse,
	buildReasonContractCases,
} from '../../setup.js'

describe('standing guard contract table', () => {
	const table = buildReasonContractCases()

	it('verifies canonical positives and negative controls', () => {
		for (const row of table.definitions) {
			expect(row.direction).toBe('is implies guard')
			expect(row.project).toBeUndefined()
			expect(row.wire.is(row.positive)).toBe(true)
			expect(row.guard(row.positive)).toBe(true)
			expect(row.wire.is(row.negative)).toBe(false)
			expect(row.guard(row.negative)).toBe(false)
		}
		for (const row of table.results) {
			for (const pair of [row, table.union]) {
				expect(pair.direction).toBe('producer implies wire after projection')
				expect(pair.guard(row.positive)).toBe(true)
				expect(pair.wire.is(pair.project(row.positive))).toBe(true)
				expect(pair.wire.is(pair.negative)).toBe(false)
				expect(pair.guard(pair.negative)).toBe(false)
			}
		}
	})

	it.each(table.definitions)(
		'generates admissions for $name that imply the structural guard without discards',
		(row) => {
			const admissions = sequence(100).map((seed) => {
				const value = row.wire.generate(seededRandom(seed))
				return { seed, admitted: row.wire.is(value), guarded: row.guard(value) }
			})
			expect(admissions.filter((entry) => !entry.admitted)).toEqual([])
			expect(admissions.filter((entry) => !entry.guarded)).toEqual([])
		},
	)

	it.each(table.definitions)(
		'agrees with the guard over absent, undefined, extras, non-finite, and host values for $name',
		(row) => {
			for (const value of [
				row.positive,
				{ ...row.positive, shape: undefined },
				{ ...row.positive, extra: 1 },
				...[
					undefined,
					NaN,
					Infinity,
					-Infinity,
					new Date(0),
					new Map(),
					...createHostileValues(),
				].map((shape) => ({ ...row.positive, shape })),
			]) {
				expect.soft(!row.wire.is(value) || row.guard(value)).toBe(true)
			}
		},
	)

	it.each(table.results)(
		'preserves producer successes and refusals across JSON projection for $name',
		(row) => {
			for (const subject of [
				{ x: 1 },
				{},
				{ x: undefined },
				...[NaN, Infinity, -Infinity, new Date(0), new Map(), ...createHostileValues()].map(
					(x) => ({
						x,
					}),
				),
			]) {
				const outcome = row.reasoner.reason(subject, row.definition)
				expect(requireVerdict(outcome)).toBe(outcome)
				for (const pair of [row, table.union]) {
					const projected = pair.project(outcome)
					expect(pair.guard(outcome)).toBe(true)
					expect(pair.wire.is(projected)).toBe(true)
					if (!isJSONValue(projected)) throw new Error('Projection is not JSON')
					expect(pair.wire.is(roundTripJSON(projected))).toBe(true)
				}
			}
			const refusal = row.reasoner.reason(
				{},
				{ ...row.definition, shape: objectShape({ required: stringShape() }) },
			)
			expect(refusal.success).toBe(false)
			expect(refusal.faults.length).toBeGreaterThan(0)
			expect(refusal.refusals).toEqual([])
			expect(row.wire.is(row.project(refusal))).toBe(true)
			expect(table.union.wire.is(table.union.project(refusal))).toBe(true)
		},
	)
})

// The published contracts, held in lockstep with the guards that stay the authority: anything
// `is` admits the guard admits, and the shape is bounded where the guard is not. Results cross
// as a JSON projection, because the engine publishes `NaN` by design.

const quantitative = createQuantitativeDefinition('d', 'd', [
	createFactorGroup('g', 'sum', [createFieldFactor('f', 'x'), createStaticFactor('s', 1)]),
])
const logical = createLogicalDefinition('d', 'd', [
	createRule('r', [createAtom('a', 'above', 1)], createAtom('ok', 'equals', true)),
])
const symbolic = createSymbolicDefinition('d', 'd', [
	createEquation('e', createVariable('y'), createConstant(1), 'y'),
])
const deductive = createDeductiveDefinition(
	'd',
	'd',
	[createFact('f', 'p', ['a'])],
	[createDeduction('i', [createFact('q', 'p', ['?x'])], createFact('c', 'r', ['?x']))],
)

const definitionContract = createDefinitionContract()
const logicalDefinitionContract = createLogicalDefinitionContract()
const symbolicDefinitionContract = createSymbolicDefinitionContract()

describe('hinted engine faults', () => {
	it.each([
		[createLogicalReasoner(), logical, logicalResultContract, isLogicalResult],
		[createQuantitativeReasoner(), quantitative, quantitativeResultContract, isQuantitativeResult],
		[createSymbolicReasoner(), symbolic, symbolicResultContract, isSymbolicResult],
		[createDeductiveReasoner(), deductive, deductiveResultContract, isDeductiveResult],
	] as const)('accepts the union fault emitted by %s', (reasoner, definition, contract, guard) => {
		const shape = objectShape({
			pick: unionShape(
				objectShape({ kind: literalShape(['a']), a: stringShape() }),
				objectShape({ kind: literalShape(['b']), b: stringShape() }),
			),
		})
		const result = reasoner.reason({ pick: { kind: 'c' } }, { ...definition, shape })
		expect(result.faults).toContainEqual({
			reason: 'variant',
			path: ['pick'],
			variants: 2,
			key: 'kind',
			expected: ['a', 'b'],
		})
		expect(guard(result)).toBe(true)
		expect(contract.is(result)).toBe(true)
	})

	it('accepts the oneOf matched count emitted by the logical engine', () => {
		const shape = objectShape({
			pick: oneOfShape(
				objectShape({ kind: literalShape(['a']) }),
				objectShape({ kind: literalShape(['b']) }),
			),
		})
		const result = createLogicalReasoner().reason({ pick: { kind: 'c' } }, { ...logical, shape })
		expect(result.faults).toContainEqual({
			reason: 'oneOf',
			path: ['pick'],
			matched: 0,
			key: 'kind',
			expected: ['a', 'b'],
		})
		expect(isLogicalResult(result)).toBe(true)
		expect(logicalResultContract.is(result)).toBe(true)
	})
})

describe('definition contracts', () => {
	it('admits what the factories build', () => {
		expect(quantitativeDefinitionContract.is(quantitative)).toBe(true)
		expect(logicalDefinitionContract.is(logical)).toBe(true)
		expect(symbolicDefinitionContract.is(symbolic)).toBe(true)
		expect(deductiveDefinitionContract.is(deductive)).toBe(true)
		for (const definition of [quantitative, logical, symbolic, deductive]) {
			expect(definitionContract.is(definition)).toBe(true)
		}
	})

	it('refuses malformed nested shapes alongside the guard', () => {
		const pairs = [
			[definitionContract, logical],
			[logicalDefinitionContract, logical],
			[symbolicDefinitionContract, symbolic],
			[quantitativeDefinitionContract, quantitative],
			[deductiveDefinitionContract, deductive],
		] as const
		for (const [contract, definition] of pairs) {
			for (const shape of [42, null, {}, { type: 'nonsense' }]) {
				expect(contract.is({ ...definition, shape })).toBe(false)
				expect(isDefinition({ ...definition, shape })).toBe(false)
			}
		}
	})

	it('refuses what the guards refuse', () => {
		for (const junk of [
			{},
			null,
			'x',
			{ ...logical, reasoning: 'nope' },
			{ ...logical, extra: 1 },
		]) {
			expect(definitionContract.is(junk)).toBe(false)
			expect(isDefinition(junk)).toBe(false)
		}
	})

	it('admits through the guard whatever is admits', () => {
		for (const seed of sequence(200)) {
			const generated = definitionContract.generate(seededRandom(seed))
			expect(definitionContract.is(generated)).toBe(true)
			expect(isDefinition(generated)).toBe(true)
		}
	})

	it('keeps a schema small enough to travel', () => {
		expect(JSON.stringify(definitionContract.schema).length).toBeLessThan(50_000)
	})

	it('runs a deeper authored expression in memory while refusing it on is', () => {
		const deep = createSymbolicDefinition('d', 'd', [
			createEquation('e', createVariable('y'), buildOperationNest(SYMBOLIC_SHAPE_DEPTH + 1), 'y'),
		])
		expect(symbolicDefinitionContract.is(deep)).toBe(false)
		expect(isDefinition(deep)).toBe(true)
		const result = createSymbolicReasoner().reason({ x: 1 }, deep)
		expect(result.success).toBe(true)
	})

	it('publishes a schema a tool can carry', () => {
		const schema = logicalDefinitionContract.schema
		expect(schema.type).toBe('object')
		expect(schema.additionalProperties).toBe(false)
		expect(JSON.parse(JSON.stringify(schema))).toEqual(schema)
	})
})

describe('the depth the expression shapes hold', () => {
	const contract = createContract(createExpressionShape(EXPRESSION_SHAPE_DEPTH))

	it('passes an expression at the bound and keeps one past it on the guard alone', () => {
		const atThe = buildCompoundNest(EXPRESSION_SHAPE_DEPTH)
		expect(contract.is(atThe)).toBe(true)
		expect(isExpression(atThe)).toBe(true)
		const past = buildCompoundNest(EXPRESSION_SHAPE_DEPTH + 1)
		expect(contract.is(past)).toBe(false)
		expect(isExpression(past)).toBe(true)
	})

	it('enforces the ruled bounds', () => {
		expect(EXPRESSION_SHAPE_DEPTH).toBe(8)
		expect(SYMBOLIC_SHAPE_DEPTH).toBe(4)
	})

	it('leaves arity checking to validate', () => {
		const wrong = createCompound('not', [
			createAtom('a', 'equals', 1),
			createAtom('b', 'equals', 1),
		])
		expect(contract.is(wrong)).toBe(true)
	})

	it('holds its own bound on a symbolic expression', () => {
		const symbolicContract = createContract(createSymbolicExpressionShape(SYMBOLIC_SHAPE_DEPTH))
		const atThe = buildOperationNest(SYMBOLIC_SHAPE_DEPTH)
		expect(symbolicContract.is(atThe)).toBe(true)
		expect(isSymbolicExpression(atThe)).toBe(true)
		const past = buildOperationNest(SYMBOLIC_SHAPE_DEPTH + 1)
		expect(symbolicContract.is(past)).toBe(false)
		expect(isSymbolicExpression(past)).toBe(true)
		expect(symbolicContract.is(createOperation('abs', createVariable('x')))).toBe(true)
	})
})

describe('result contracts read the JSON projection', () => {
	it('projects every settled reasoner result cleanly', () => {
		const pairs = [
			[quantitativeResultContract, createQuantitativeReasoner().reason({ x: 1 }, quantitative)],
			[logicalResultContract, createLogicalReasoner().reason({ a: 2 }, logical)],
			[symbolicResultContract, createSymbolicReasoner().reason({}, symbolic)],
			[deductiveResultContract, createDeductiveReasoner().reason({}, deductive)],
		] as const
		for (const [contract, result] of pairs) {
			expect(result.success).toBe(true)
			expect(contract.is(projectResult(result))).toBe(true)
			expect(resultContract.is(projectResult(result))).toBe(true)
		}
	})

	it('projects a refusal where every field carries what the engine could not read', () => {
		const result = createLogicalReasoner().reason({ a: 'x' }, logical)
		expect(result.success).toBe(false)
		expect(resultContract.is(projectResult(result))).toBe(true)
	})

	it('fails the raw result where the engine publishes NaN or an absent actual, and passes the projection', () => {
		const missing = createLogicalReasoner().reason({}, logical)
		expect(resultContract.is(missing)).toBe(false)
		expect(resultContract.is(projectResult(missing))).toBe(true)
		const empty = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g', 'minimum', [createFieldFactor('f', 'flag')])],
			{ aggregation: 'minimum' },
		)
		const noData = createQuantitativeReasoner().reason({ flag: 'x' }, empty)
		expect(Number.isNaN(noData.reasoning === 'quantitative' ? noData.value : 0)).toBe(true)
		expect(resultContract.is(noData)).toBe(false)
		expect(resultContract.is(projectResult(noData))).toBe(true)
	})

	it.each<[string, unknown]>([
		['shared sub-objects', buildSharedNest(14)],
		['an array with holes', sparse<number>(3, [[0, 1]])],
		['a bigint', 1n],
		['a symbol', Symbol('s')],
		...createHostileValues().map((value, index): [string, unknown] => [
			`hostile value ${index}`,
			value,
		]),
	])('projects %s as an actual to what the contract admits', (_name, actual) => {
		const projected = projectResult(createLogicalReasoner().reason({ a: actual }, logical))
		expect(resultContract.audit(projected)).toEqual([])
	})

	it('prevents one huge actual from starving the checks around it', () => {
		const rules = [
			createRule('r1', [createAtom('a', 'equals', 1)], createAtom('x', 'equals', true)),
			createRule('r2', [createAtom('b', 'equals', 1)], createAtom('y', 'equals', true)),
		]
		const subject = { a: buildSharedNest(14), b: buildSharedNest(14) }
		const result = createLogicalReasoner().reason(subject, createLogicalDefinition('d', 'd', rules))
		expect(resultContract.audit(projectResult(result))).toEqual([])
	})

	it('projects a quantitative check and its value too', () => {
		const gated = createQuantitativeDefinition('d', 'd', [
			createFactorGroup('g', 'sum', [
				createStaticFactor('f', 1, { checks: [createCheck('a', 'equals', 1)] }),
			]),
		])
		const result = createQuantitativeReasoner().reason({ a: buildSharedNest(14) }, gated)
		expect(resultContract.audit(projectResult(result))).toEqual([])
	})

	it('preserves the in-memory result and its guard', () => {
		const result = createLogicalReasoner().reason({}, logical)
		expect(isReasonResult(result)).toBe(true)
	})
})
