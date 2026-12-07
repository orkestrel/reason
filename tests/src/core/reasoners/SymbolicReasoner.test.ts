import {
	symbolicReasoner as reasoner,
	evaluateExpression,
	evaluateSubjectBinding,
	readSolution,
	readSubjectTrace,
	deepAddition,
	EXTREME_NUMBERS,
	expectSymbolic,
	HOSTILE_VALUE,
	INTEGER_KEY_SUBJECT,
	readFaultTexts,
	sequence,
	sparse,
	TRICKY_KEYS,
} from '../../../setup.js'
import type { Equation, ReasonResult, SymbolicExpression } from '@src/core'
import {
	createConstant,
	createDefinitionBuilder,
	createEquation,
	createOperation,
	createQuantitativeDefinition,
	createSubjectBuilder,
	createSymbolicDefinition,
	createVariable,
	isReasonError,
	roundTo,
	SymbolicReasoner,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorder, invokeUnchecked } from '@orkestrel/test'

// `SymbolicReasoner` behavior — bindings seeded from definition variables and
// OVERRIDDEN by numeric subject fields (parseNumber coercion: numeric strings
// bind, non-numeric strings and non-finite numbers do not; `id` is skipped),
// in-order equation solving with single-variable algebraic ISOLATION over the
// invertible operations (add / subtract / multiply / divide — target on either
// equation side and either operand), per-equation error containment (unbound
// variable / divide-by-zero / non-invertible power / unknown operator fail THAT
// equation and continue), precision rounding applied BEFORE binding (so later
// equations see the rounded value), and solutions keyed by equation targets
// only, all keyed on the `form` discriminant.

describe('SymbolicReasoner — identity', () => {
	it('defaults its id to "symbolic" and reports its reasoning', () => {
		expect(reasoner.id).toBe('symbolic')
		expect(reasoner.reasoning).toBe('symbolic')
		expect(new SymbolicReasoner().id).toBe('symbolic')
	})

	it('takes a custom id through the options object', () => {
		expect(new SymbolicReasoner({ id: 'custom' }).id).toBe('custom')
	})
})

describe('SymbolicReasoner — supports', () => {
	it('supports symbolic definitions only', () => {
		expect(reasoner.supports(createSymbolicDefinition('d', 'd', []))).toBe(true)
		expect(reasoner.supports(createQuantitativeDefinition('d', 'd', []))).toBe(false)
	})
})

describe('SymbolicReasoner — validate', () => {
	it('accepts a well-formed definition', () => {
		const validation = reasoner.validate(
			createSymbolicDefinition('d', 'd', [
				createEquation('e1', createVariable('x'), createConstant(42), 'x'),
			]),
		)
		expect(validation.valid).toBe(true)
		expect(validation.errors).toEqual([])
	})

	it('rejects the wrong reasoning with the renamed message', () => {
		const validation = reasoner.validate(createQuantitativeDefinition('d', 'd', []))
		expect(validation.errors[0]).toBe('Expected reasoning "symbolic", got "quantitative"')
	})

	it('demands an id, a name, and at least one equation', () => {
		const validation = reasoner.validate(createSymbolicDefinition('', '', []))
		expect(validation.errors).toContain('Definition must have an id')
		expect(validation.errors).toContain('Definition must have a name')
		expect(validation.errors).toContain('Definition must have at least one equation')
	})

	it('demands an equation id and a target variable', () => {
		const validation = reasoner.validate(
			createSymbolicDefinition('d', 'd', [
				createEquation('', createVariable('x'), createConstant(1), ''),
			]),
		)
		expect(validation.errors).toContain('Equation must have an id')
		expect(validation.errors).toContain('Equation "" must have a target variable')
	})

	it('reports duplicate equation ids once per duplicated id', () => {
		const validation = reasoner.validate(
			createSymbolicDefinition('d', 'd', [
				createEquation('dup', createVariable('x'), createConstant(1), 'x'),
				createEquation('dup', createVariable('y'), createConstant(2), 'y'),
				createEquation('dup', createVariable('z'), createConstant(3), 'z'),
			]),
		)
		expect(validation.valid).toBe(false)
		expect(
			validation.errors.filter((error) => error === 'Duplicate equation id "dup"'),
		).toHaveLength(1)
	})
})

describe('SymbolicReasoner — reason (evaluation)', () => {
	it('assigns a constant', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('x'), createConstant(42), 'x'),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.solutions.x).toBe(42)
	})

	it('binds subject fields as variables', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('x'), createVariable('a'), 'x'),
		])
		expect(expectSymbolic(reasoner.reason({ a: 10 }, definition)).solutions.x).toBe(10)
	})

	it('evaluates the four arithmetic operations', () => {
		const cases: ReadonlyArray<readonly [SymbolicExpression, number]> = [
			[createOperation('add', createConstant(10), createConstant(5)), 15],
			[createOperation('subtract', createConstant(10), createConstant(3)), 7],
			[createOperation('multiply', createConstant(6), createConstant(7)), 42],
			[createOperation('divide', createConstant(20), createConstant(4)), 5],
		]
		for (const [expression, expected] of cases) {
			const definition = createSymbolicDefinition('d', 'd', [
				createEquation('e1', createVariable('x'), expression, 'x'),
			])
			expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(expected)
		}
	})

	it('evaluates nested expressions', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation(
					'add',
					createOperation('multiply', createConstant(2), createConstant(3)),
					createConstant(4),
				),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(10)
	})

	it('evaluates unary operations, and refuses a binary one with no right operand', () => {
		const absolute = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createOperation('abs', createVariable('x')), 'y'),
		])
		expect(expectSymbolic(reasoner.reason({ x: -5 }, absolute)).solutions.y).toBe(5)

		const bare = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createOperation('add', createVariable('x')), 'y'),
		])
		const refused = expectSymbolic(reasoner.reason({ x: 7 }, bare))
		expect(refused.success).toBe(false)
		expect(refused.refusals).toEqual([{ cause: 'definition', equation: 'e1', operator: 'add' }])
		expect(refused.solutions).toEqual({})
		expect(reasoner.validate(bare).errors).toEqual(['Operation "add" has no right side'])
	})

	it('chains equations — earlier solutions bind later ones', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('a'), createConstant(10), 'a'),
			createEquation(
				'e2',
				createVariable('b'),
				createOperation('multiply', createVariable('a'), createConstant(2)),
				'b',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.solutions.a).toBe(10)
		expect(result.solutions.b).toBe(20)
	})

	it('uses pre-defined definition variables', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'e1',
					createVariable('circumference'),
					createOperation(
						'multiply',
						createOperation('multiply', createConstant(2), createVariable('pi')),
						createVariable('r'),
					),
					'circumference',
				),
			],
			{ variables: { pi: 3.14159, r: 5 } },
		)
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.circumference).toBeCloseTo(
			31.4159,
			3,
		)
	})

	it('chains three equations through subject + definition variables', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'interest',
					createVariable('interest'),
					createOperation(
						'multiply',
						createOperation('multiply', createVariable('principal'), createVariable('rate')),
						createVariable('years'),
					),
					'interest',
				),
				createEquation(
					'total',
					createVariable('total'),
					createOperation('add', createVariable('principal'), createVariable('interest')),
					'total',
				),
				createEquation(
					'monthly',
					createVariable('monthly'),
					createOperation(
						'divide',
						createVariable('total'),
						createOperation('multiply', createVariable('years'), createConstant(12)),
					),
					'monthly',
				),
			],
			{ variables: { rate: 0.1, years: 2 } },
		)
		const result = expectSymbolic(reasoner.reason({ principal: 1000 }, definition))
		expect(result.solutions.interest).toBe(200)
		expect(result.solutions.total).toBe(1200)
		expect(result.solutions.monthly).toBe(50)
	})

	it('produces a trace including the subject bindings', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('y'),
				createOperation('multiply', createVariable('x'), createConstant(2)),
				'y',
			),
		])
		const result = expectSymbolic(reasoner.reason({ x: 21 }, definition))
		expect(result.solutions.y).toBe(42)
		expect(result.trace).toContain('Subject field "x" bound as x = 21')
		expect(result.trace).toContain('Bound 1 variable(s) from subject')
		expect(result.trace).toContain('Equation "e1": y = 42')
	})
})

describe('SymbolicReasoner — bindings (parseNumber coercion & precedence)', () => {
	it('overrides definition variables with matching subject fields', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'e1',
					createVariable('y'),
					createOperation('add', createVariable('x'), createConstant(1)),
					'y',
				),
			],
			{ variables: { x: 10 } },
		)
		expect(expectSymbolic(reasoner.reason({ x: 41 }, definition)).solutions.y).toBe(42)
	})

	it('skips string subject fields without binding and names the field', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('y'),
				createOperation('add', createVariable('x'), createConstant(2)),
				'y',
			),
		])
		const numeric = expectSymbolic(reasoner.reason({ x: '40' }, definition))
		expect(numeric.success).toBe(false)
		expect(numeric.faults.map((fault) => fault.path)).toEqual(['x'])

		const unbound = expectSymbolic(reasoner.reason({ x: 'hello' }, definition))
		expect(unbound.success).toBe(false)
		expect(readFaultTexts(unbound)).toEqual(['x: type; expected number; received "hello"'])
		expect(unbound.faults.map((fault) => fault.path)).toEqual(['x'])
	})

	it('rejects non-finite subject numbers rather than binding', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createVariable('x'), 'y'),
		])
		const result = expectSymbolic(reasoner.reason({ x: Number.NaN }, definition))
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received NaN'])
	})

	it('leaves the subject id unbound for traceability rather than data', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createVariable('id'), 'y'),
		])
		const result = expectSymbolic(reasoner.reason({ id: 5 }, definition))
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['id: type; expected number; received 5'])
	})

	it('skips only the subject id while allowing definition variables to carry id', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('y'), createVariable('id'), 'y')],
			{ variables: { id: 5 } },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.solutions).toEqual({ y: 5 })
	})

	it('re-evaluates the right side and rebinds a pre-bound target', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('x'), createConstant(10), 'x')],
			{ variables: { x: 5 } },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.solutions).toEqual({ x: 10 })
		expect(result.trace).toContain('Equation "e1": x = 10')
	})

	it('errors as unbound when an unbound target appears on both equation sides', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('add', createVariable('x'), createConstant(1)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'unsolved', equation: 'e1', key: 'x' }])
		expect(result.faults).toEqual([])
	})
})

describe('SymbolicReasoner — algebraic isolation', () => {
	it('solves 2x + 3 = 11 (peels add, then multiply)', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation(
					'add',
					createOperation('multiply', createConstant(2), createVariable('x')),
					createConstant(3),
				),
				createConstant(11),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(4)
	})

	it('solves x / 5 = 3', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('divide', createVariable('x'), createConstant(5)),
				createConstant(3),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(15)
	})

	it('solves 10 − x = 3 (target on the right operand)', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('subtract', createConstant(10), createVariable('x')),
				createConstant(3),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(7)
	})

	it('solves 100 = x × 4 (target on the right side of the equation)', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createConstant(100),
				createOperation('multiply', createVariable('x'), createConstant(4)),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(25)
	})

	it('fails an equation containing a non-invertible operation on the target', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('power', createVariable('x'), createConstant(2)),
				createConstant(16),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'unsolved', equation: 'e1', key: 'x', operator: 'power' },
		])
	})

	it('fails an equation where the target appears on both operands of an operation', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('add', createVariable('x'), createVariable('x')),
				createConstant(10),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'unsolved', equation: 'e1', key: 'x', operator: 'add' },
		])
	})

	it('reports a non-finite error when isolating through multiply by zero', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('multiply', createVariable('x'), createConstant(0)),
				createConstant(5),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.NaN },
		])
	})

	it('reports a non-finite error when inverting divide by zero rather than returning zero', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('divide', createVariable('x'), createConstant(0)),
				createConstant(5),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.NaN },
		])
		expect('x' in result.solutions).toBe(false)
	})
})

describe('SymbolicReasoner — error containment & precision', () => {
	it('reports an unbound variable as an error result rather than throwing', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createVariable('x'), 'y'),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: missing; expected number'])
		expect(result.faults.map((fault) => fault.path)).toEqual(['x'])
		expect(result.refusals).toEqual([])
		expect(result.trace).toContain('Equation "e1": FAILED — unbound variable')
	})

	it('reports division by zero as a non-finite error result rather than Infinity', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('divide', createConstant(10), createConstant(0)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.NaN },
		])
		expect(result.trace).toContain('Equation "e1": FAILED — produced non-finite value (NaN)')
	})

	it('isolates an unknown operator failure to that single equation', () => {
		const result = expectSymbolic(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{
					reasoning: 'symbolic',
					id: 'd',
					name: 'd',
					variables: {},
					equations: [
						{
							id: 'e1',
							name: 'e1',
							left: createVariable('y'),
							right: {
								form: 'operation',
								operator: 'modulo',
								left: createConstant(10),
								right: createConstant(3),
							},
							target: 'y',
						},
					],
				},
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'operator', equation: 'e1', operator: 'modulo' }])
	})

	it('continues past a failed equation — later solutions are retained', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'bad',
				createVariable('bad'),
				createOperation('divide', createConstant(10), createConstant(0)),
				'bad',
			),
			createEquation('good', createVariable('good'), createConstant(42), 'good'),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.solutions.good).toBe(42)
		expect(Object.keys(result.solutions)).toEqual(['good'])
	})

	it('retains a pre-bound target variable in solutions when its equation fails', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('a'), createVariable('unbound'), 'a')],
			{ variables: { a: 7 } },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['unbound: missing; expected number'])
		// The target was bound BEFORE the run — solutions read final bindings.
		expect(result.solutions).toEqual({ a: 7 })
	})

	it('rounds solutions using configured precision defaulting to four decimal places', () => {
		const rounded = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('x'), createConstant(3.14159), 'x')],
			{ precision: 2 },
		)
		expect(expectSymbolic(reasoner.reason({}, rounded)).solutions.x).toBe(3.14)

		const defaulted = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('divide', createConstant(1), createConstant(3)),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, defaulted)).solutions.x).toBe(0.3333)
	})

	it('rounds BEFORE binding — later equations see the rounded value', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation('e1', createVariable('a'), createConstant(2.6), 'a'),
				createEquation(
					'e2',
					createVariable('b'),
					createOperation('multiply', createVariable('a'), createConstant(2)),
					'b',
				),
			],
			{ precision: 0 },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.solutions.a).toBe(3)
		expect(result.solutions.b).toBe(6)
	})

	it('solutions contain ONLY equation targets, never intermediate variables', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'e1',
					createVariable('sum'),
					createOperation('add', createVariable('x'), createVariable('y')),
					'sum',
				),
			],
			{ variables: { x: 1, y: 2 } },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(Object.keys(result.solutions)).toEqual(['sum'])
		expect(result.solutions.sum).toBe(3)
	})

	it('traces no equations to solve and refuses on an empty equation list', () => {
		const definition = createSymbolicDefinition('d', 'd', [])
		expect(reasoner.validate(definition).valid).toBe(false)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.solutions).toEqual({})
		expect(result.trace).toContain('No equations to solve')
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})
})

describe('SymbolicReasoner — mismatch vs malformed shape', () => {
	it('throws coded ReasonError with context on MISMATCH reasoning', () => {
		const error = captureError(() =>
			reasoner.reason({}, createQuantitativeDefinition('other', 'Other', [])),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(error.message).toBe('Expected symbolic definition, got "quantitative"')
		expect(error.context).toEqual({ definition: 'other', reasoning: 'symbolic' })
	})

	it('returns a failure result rather than throwing on a malformed missing-equations shape', () => {
		const result = expectSymbolic(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{ reasoning: 'symbolic', id: 'd', name: 'd', variables: {} },
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})
})

describe('SymbolicReasoner — multi-variable systems', () => {
	it('solves a three-equation system where each solution feeds the next', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'a',
				createVariable('a'),
				createOperation('add', createConstant(2), createConstant(3)),
				'a',
			),
			createEquation(
				'b',
				createVariable('b'),
				createOperation('multiply', createVariable('a'), createConstant(4)),
				'b',
			),
			createEquation(
				'c',
				createVariable('c'),
				createOperation('subtract', createVariable('b'), createVariable('a')),
				'c',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.solutions).toEqual({ a: 5, b: 20, c: 15 })
	})

	it('solves a system seeded by subject fields that OVERRIDE definition variables', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'total',
					createVariable('total'),
					createOperation('multiply', createVariable('principal'), createVariable('rate')),
					'total',
				),
				createEquation(
					'net',
					createVariable('net'),
					createOperation('subtract', createVariable('total'), createVariable('fee')),
					'net',
				),
			],
			{ variables: { rate: 2, fee: 8 } },
		)
		const result = expectSymbolic(reasoner.reason({ principal: 10, rate: 5 }, definition))
		expect(result.success).toBe(true)
		// `rate` from the subject (5) overrides the definition's 2: total = 10 × 5 = 50.
		expect(result.solutions).toEqual({ total: 50, net: 42 })
	})
})

describe('SymbolicReasoner — multi-peel isolation', () => {
	it('peels three operations to isolate x in ((x + 3) × 2) − 5 = 9', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation(
					'subtract',
					createOperation(
						'multiply',
						createOperation('add', createVariable('x'), createConstant(3)),
						createConstant(2),
					),
					createConstant(5),
				),
				createConstant(9),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(4)
	})

	it('peels four operations to isolate x in (((x + 1) × 3) − 4) / 2 = 7', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation(
					'divide',
					createOperation(
						'subtract',
						createOperation(
							'multiply',
							createOperation('add', createVariable('x'), createConstant(1)),
							createConstant(3),
						),
						createConstant(4),
					),
					createConstant(2),
				),
				createConstant(7),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(5)
	})

	it('isolates the target on the RIGHT operand of an outer subtract: 20 − (x × 2) = 6', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation(
					'subtract',
					createConstant(20),
					createOperation('multiply', createVariable('x'), createConstant(2)),
				),
				createConstant(6),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(7)
	})

	it('isolates the target as the DIVISOR: 20 / x = 4', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('divide', createConstant(20), createVariable('x')),
				createConstant(4),
				'x',
			),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(5)
	})
})

describe('SymbolicReasoner — full-operator evaluation', () => {
	// The target appears on neither side, so the right expression is evaluated directly.

	it('evaluates power, percentage, minimum, maximum and average', () => {
		expect(
			evaluateExpression(createOperation('power', createConstant(2), createConstant(10))),
		).toBe(1024)
		expect(
			evaluateExpression(createOperation('percentage', createConstant(200), createConstant(15))),
		).toBe(30)
		expect(
			evaluateExpression(createOperation('minimum', createConstant(3), createConstant(8))),
		).toBe(3)
		expect(
			evaluateExpression(createOperation('maximum', createConstant(3), createConstant(8))),
		).toBe(8)
		expect(
			evaluateExpression(createOperation('average', createConstant(10), createConstant(20))),
		).toBe(15)
	})

	it('evaluates the unary operations round, ceil, floor and abs', () => {
		expect(evaluateExpression(createOperation('round', createConstant(2.5)))).toBe(3)
		expect(evaluateExpression(createOperation('ceil', createConstant(2.1)))).toBe(3)
		expect(evaluateExpression(createOperation('floor', createConstant(2.9)))).toBe(2)
		expect(evaluateExpression(createOperation('abs', createConstant(-7)))).toBe(7)
	})

	it('ignores any supplied right operand on a unary operation', () => {
		expect(
			evaluateExpression(createOperation('abs', createConstant(-7), createConstant(999))),
		).toBe(7)
		expect(
			evaluateExpression(createOperation('round', createConstant(2.5), createConstant(999))),
		).toBe(3)
	})

	it('refuses every binary operation missing a right operand', () => {
		for (const operator of [
			'power',
			'multiply',
			'minimum',
			'maximum',
			'subtract',
			'percentage',
			'divide',
		] as const) {
			const definition = createSymbolicDefinition('d', 'd', [
				createEquation(
					'e1',
					createVariable('result'),
					createOperation(operator, createConstant(5)),
					'result',
				),
			])
			const result = expectSymbolic(reasoner.reason({}, definition))
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([{ cause: 'definition', equation: 'e1', operator }])
			expect(result.solutions).toEqual({})
		}
	})
})

describe('SymbolicReasoner — numeric extremes', () => {
	it('round-trips every finite-after-round EXTREME_NUMBER', () => {
		// corrected: finite check now runs post-round; the solution is the input rounded BEFORE binding
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createVariable('x'), 'y'),
		])
		const finiteAfterRound = EXTREME_NUMBERS.filter((value) => Number.isFinite(roundTo(value, 4)))
		for (const value of finiteAfterRound) {
			const result = expectSymbolic(reasoner.reason({ x: value }, definition))
			expect(result.success).toBe(true)
			expect(result.solutions.y).toBe(roundTo(value, 4))
		}
	})

	it('reports round-overflow EXTREME_NUMBER values as non-finite errors rather than Infinity', () => {
		// corrected: MAX_VALUE / ±1e308 are finite INPUTS, but roundTo(·, 4) overflows the 1e4
		// scale factor to ±Infinity — the post-round gate fails the equation instead of binding
		// a non-finite solution with success:true.
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createVariable('x'), 'y'),
		])
		const overflowAfterRound = EXTREME_NUMBERS.filter(
			(value) => !Number.isFinite(roundTo(value, 4)),
		)
		expect(overflowAfterRound.length).toBeGreaterThan(0)
		for (const value of overflowAfterRound) {
			const result = expectSymbolic(reasoner.reason({ x: value }, definition))
			expect(result.success).toBe(false)
			expect('y' in result.solutions).toBe(false)
		}
	})

	it('passes MAX_SAFE_INTEGER through exactly at precision 0', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('x'), createConstant(Number.MAX_SAFE_INTEGER), 'x')],
			{ precision: 0 },
		)
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(
			Number.MAX_SAFE_INTEGER,
		)
	})

	it('exhibits rounding drift on MAX_SAFE_INTEGER at default precision', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('x'), createConstant(Number.MAX_SAFE_INTEGER), 'x'),
		])
		// roundTo scales by 10^4 before Math.round, pushing the value past 2^53 and losing
		// the low digits — a REAL roundTo artifact at extreme magnitude, not a solve bug.
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(9007199254740990)
	})

	it('reports an evaluation overflowing to Infinity as a non-finite error', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('multiply', createConstant(1e308), createConstant(10)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.POSITIVE_INFINITY },
		])
		expect(result.trace).toContain('Equation "e1": FAILED — produced non-finite value (Infinity)')
		expect('x' in result.solutions).toBe(false)
	})

	it('reports power overflow to Infinity as a non-finite error', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('power', createConstant(10), createConstant(400)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.POSITIVE_INFINITY },
		])
	})

	it('reports post-round rounding overflow as a non-finite error rather than Infinity', () => {
		// corrected: finite check now runs post-round
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('x'), createConstant(1e308), 'x'),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		// 1e308 is finite, but roundTo(1e308, 4) overflows to Infinity; the finite gate
		// now runs AFTER rounding, so the equation fails instead of binding Infinity.
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.POSITIVE_INFINITY },
		])
		expect(result.trace).toContain('Equation "e1": FAILED — produced non-finite value (Infinity)')
		expect('x' in result.solutions).toBe(false)
	})

	it('preserves subnormal division underflow at overflow-passthrough precision', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'e1',
					createVariable('x'),
					createOperation('divide', createConstant(1e-323), createConstant(2)),
					'x',
				),
			],
			{ precision: 400 },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.solutions.x).toBe(Number.MIN_VALUE)
	})

	it('rounds subnormal division underflow to 0 at default precision', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('divide', createConstant(1e-323), createConstant(2)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.solutions.x).toBe(0)
	})
})

describe('SymbolicReasoner — signed-zero solutions', () => {
	it('preserves NEGATIVE zero through multiply and rounding (-0 × 5)', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('multiply', createConstant(-0), createConstant(5)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(Object.is(result.solutions.x, -0)).toBe(true)
	})

	it('keeps POSITIVE zero positive (0 × 5) — distinct from -0', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('multiply', createConstant(0), createConstant(5)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(Object.is(result.solutions.x, 0)).toBe(true)
		expect(Object.is(result.solutions.x, -0)).toBe(false)
	})
})

describe('SymbolicReasoner — precision extremes', () => {
	it('rounds to whole numbers at precision 0', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('x'), createConstant(2.6), 'x')],
			{ precision: 0 },
		)
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(3)
	})

	it('rounds at whole-number scales under negative precision', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('x'), createConstant(1250), 'x')],
			{ precision: -2 },
		)
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(1300)
	})

	it('passes the value through when extreme precision overflows the scale factor', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e1', createVariable('x'), createConstant(3.14159), 'x')],
			{ precision: 400 },
		)
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.x).toBe(3.14159)
	})

	it('rounds BEFORE binding at precision 1 — the next equation sees 0.3, not 1/3', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'e1',
					createVariable('a'),
					createOperation('divide', createConstant(1), createConstant(3)),
					'a',
				),
				createEquation(
					'e2',
					createVariable('b'),
					createOperation('multiply', createVariable('a'), createConstant(3)),
					'b',
				),
			],
			{ precision: 1 },
		)
		const result = expectSymbolic(reasoner.reason({}, definition))
		// a = roundTo(1/3, 1) = 0.3; b = roundTo(0.3 × 3, 1) = 0.9 (NOT roundTo(1/3 × 3) = 1).
		expect(result.solutions.a).toBe(0.3)
		expect(result.solutions.b).toBe(0.9)
	})
})

describe('SymbolicReasoner — unicode & adversarial variable names', () => {
	const emoji = '\u{1F600}'

	it('solves with an emoji-named variable bound through definition variables', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation(
					'e1',
					createVariable('y'),
					createOperation('add', createVariable(emoji), createConstant(1)),
					'y',
				),
			],
			{ variables: { [emoji]: 41 } },
		)
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.y).toBe(42)
	})

	it('solves with an emoji-named variable bound through a subject field', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('y'),
				createOperation('add', createVariable(emoji), createConstant(1)),
				'y',
			),
		])
		expect(expectSymbolic(reasoner.reason({ [emoji]: 41 }, definition)).solutions.y).toBe(42)
	})

	it('solves FOR an emoji-named target', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable(emoji), createConstant(99), emoji),
		])
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions[emoji]).toBe(99)
	})

	it.for(TRICKY_KEYS.filter((key) => key !== '__proto__'))(
		'binds non-__proto__ TRICKY_KEY %s as a definition variable name',
		(key) => {
			const definition = createSymbolicDefinition(
				'd',
				'd',
				[
					createEquation(
						'e1',
						createVariable('y'),
						createOperation('add', createVariable(key), createConstant(1)),
						'y',
					),
				],
				{ variables: { [key]: 41 } },
			)
			expect(expectSymbolic(reasoner.reason({}, definition)).solutions.y).toBe(42)
		},
	)

	it('fails to bind a __proto__ subject field when setter drops the number', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createVariable('__proto__'), 'y'),
		])
		const result = expectSymbolic(reasoner.reason({ ['__proto__']: 5 }, definition))
		// `bindings['__proto__'] = 5` hits the prototype setter, which ignores a non-object, so
		// no own key is created; reading `__proto__` yields Object.prototype — a non-number that
		// trips the non-finite guard as "[object Object]". A prototype-key hazard; flagged, not fixed.
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'y', actual: Object.prototype },
		])
	})
})

describe('SymbolicReasoner — deep expression tree', () => {
	it('evaluates a 300-deep left-nested addition without stack overflow', () => {
		const expression = deepAddition(300, createConstant(0), createConstant(1))
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('result'), expression, 'result'),
		])
		// Depth 300 sits comfortably within V8's default stack; #evaluate and
		// #containsVariable each descend the left spine once. 0 + 300 × 1 = 300.
		expect(expectSymbolic(reasoner.reason({}, definition)).solutions.result).toBe(300)
	})
})

describe('SymbolicReasoner — large equation list', () => {
	it('solves 150 chained equations in declaration order', () => {
		const equations = sequence(150).map((index) =>
			index === 0
				? createEquation('v0', createVariable('v0'), createConstant(0), 'v0')
				: createEquation(
						`v${index}`,
						createVariable(`v${index}`),
						createOperation('add', createVariable(`v${index - 1}`), createConstant(1)),
						`v${index}`,
					),
		)
		const result = expectSymbolic(
			reasoner.reason({}, createSymbolicDefinition('d', 'd', equations)),
		)
		expect(result.success).toBe(true)
		const keys = Object.keys(result.solutions)
		expect(keys).toHaveLength(150)
		expect(keys[0]).toBe('v0')
		expect(keys[149]).toBe('v149')
		expect(result.solutions.v75).toBe(75)
		expect(result.solutions.v149).toBe(149)
	})
})

describe('SymbolicReasoner — bindings, and the variables that stay unbound', () => {
	it('bindings hold the seeds and the subject before any equation solved', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[
				createEquation('e1', createVariable('a'), createConstant(10), 'a'),
				createEquation('e2', createVariable('y'), createVariable('b'), 'y'),
			],
			{ variables: { a: 1, b: 2 } },
		)
		const result = expectSymbolic(reasoner.reason({ id: 7, b: 3, c: 'no' }, definition))
		expect(result.bindings).toEqual({ a: 1, b: 3 })
		expect(result.solutions).toEqual({ a: 10, y: 3 })
	})

	it('refuses an unsolved target beside the missing field fault', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('add', createVariable('y'), createVariable('rate')),
				'x',
			),
			createEquation('e2', createVariable('y'), createConstant(1), 'y'),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.refusals).toEqual([{ cause: 'unsolved', equation: 'e1', key: 'y' }])
		expect(readFaultTexts(result)).toEqual(['rate: missing; expected number'])
	})

	it('refuses a non-numeric seed as a malformed part without binding', () => {
		const definition = {
			...createSymbolicDefinition('d', 'd', [
				createEquation('e1', createVariable('y'), createConstant(1), 'y'),
			]),
			variables: { a: 'x' },
		}
		const result = expectSymbolic(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, definition]),
		)
		expect(result.refusals).toEqual([{ cause: 'definition', key: 'a' }])
		expect(result.bindings).toEqual({})
	})

	it('refuses as thrown when reading a subject throws', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createConstant(1), 'y'),
		])
		const result = expectSymbolic(reasoner.reason(HOSTILE_VALUE, definition))
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'boom' }])
	})
})

describe('SymbolicReasoner — an equation that cannot run refuses, and is never dropped', () => {
	const side = createVariable('x')
	const cycle: Record<string, unknown> = { form: 'operation', operator: 'abs' }
	cycle.left = cycle

	it.each<readonly [string, unknown, object]>([
		['no left side', { id: 'e', name: 'e', target: 'x', right: side }, { equation: 'e' }],
		[
			'a null right side',
			{ id: 'e', name: 'e', target: 'x', left: side, right: null },
			{ equation: 'e' },
		],
		[
			'an unknown form',
			{ id: 'e', name: 'e', target: 'x', left: side, right: { form: 'odd' } },
			{ equation: 'e' },
		],
		[
			'a side that reaches itself',
			{ id: 'e', name: 'e', target: 'x', left: side, right: cycle },
			{ equation: 'e' },
		],
		['no target', { id: 'e', name: 'e', left: side, right: side }, { equation: 'e' }],
		[
			'a boolean constant',
			{ id: 'e', name: 'e', target: 'x', left: side, right: { form: 'constant', value: true } },
			{ equation: 'e' },
		],
		[
			'a constant of text',
			{ id: 'e', name: 'e', target: 'x', left: side, right: { form: 'constant', value: '2' } },
			{ equation: 'e' },
		],
		[
			'an array constant under an operation',
			{
				id: 'e',
				name: 'e',
				target: 'x',
				left: side,
				right: createOperation(
					'add',
					createConstant(1),
					invokeUnchecked<SymbolicExpression>(undefined, createConstant, [[2]]),
				),
			},
			{ equation: 'e' },
		],
		['no name', { id: 'e', target: 'x', left: side, right: side }, { equation: 'e' }],
		['no id', { target: 'x', left: side, right: side }, { index: 0 }],
		['no record', null, { index: 0 }],
	])('refuses malformed equation %s', (_label, equation, located) => {
		const definition = {
			reasoning: 'symbolic',
			id: 'd',
			name: 'd',
			variables: {},
			equations: [equation],
		}
		const result = expectSymbolic(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{ x: 1 }, definition]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', ...located }])
		expect(result.faults).toEqual([])
	})

	it.each<readonly [string, unknown]>([
		['precision', '2'],
		['precision', null],
		['variables', undefined],
		['variables', []],
		['variables', 'x'],
		['name', 7],
	])('refuses a symbolic definition whose %s is %o', (member, value) => {
		const definition = {
			...createSymbolicDefinition('d', 'd', [createEquation('e', side, createConstant(1), 'x')]),
			[member]: value,
		}
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})

	it('refuses as thrown when an over-deep expression tree exceeds stack during evaluation', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e',
				createVariable('y'),
				deepAddition(100_000, createConstant(1), createConstant(1)),
				'y',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.refusals).toHaveLength(1)
		expect(result.refusals[0]).toMatchObject({ cause: 'thrown', equation: 'e' })
	})
})

describe('SymbolicReasoner — sparse equations array', () => {
	it('solves present entries in a sparse equations array and refuses', () => {
		const equations = sparse<Equation>(3, [
			[0, createEquation('e1', createVariable('x'), createConstant(5), 'x')],
			[2, createEquation('e2', createVariable('y'), createConstant(7), 'y')],
		])
		const result = expectSymbolic(
			reasoner.reason({}, createSymbolicDefinition('d', 'd', equations)),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 1 }])
		expect(result.solutions).toEqual({ x: 5, y: 7 })
	})
})

describe('SymbolicReasoner — divide-by-zero inversion (zero guards)', () => {
	it('produces NaN when inverting multiply by zero on the right operand', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('multiply', createConstant(0), createVariable('x')),
				createConstant(5),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.NaN },
		])
		// NaN is NEVER bound (the finite guard `continue`s before binding), so x is absent.
		expect('x' in result.solutions).toBe(false)
	})

	it('produces NaN when inverting divide whose dividend target forces zero', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('divide', createConstant(20), createVariable('x')),
				createConstant(0),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.NaN },
		])
		expect('x' in result.solutions).toBe(false)
	})
})

describe('SymbolicReasoner — the binding site reads a finite number and nothing else', () => {
	it('refuses binding exponential-notation string "1e3"', () => {
		const result = evaluateSubjectBinding('1e3')
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received "1e3"'])
	})

	it('refuses binding hex-notation string "0x10"', () => {
		const result = evaluateSubjectBinding('0x10')
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received "0x10"'])
	})

	it('refuses binding a numeric string with surrounding spaces', () => {
		const result = evaluateSubjectBinding(' 42 ')
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received " 42 "'])
	})

	it('refuses binding an empty string', () => {
		const result = evaluateSubjectBinding('')
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received ""'])
	})

	it('refuses binding a whitespace-only string', () => {
		const result = evaluateSubjectBinding('   ')
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received "   "'])
	})

	it('refuses binding string "Infinity" through the finite guard', () => {
		const result = evaluateSubjectBinding('Infinity')
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received "Infinity"'])
	})

	it('refuses binding boolean true without coercing to 1', () => {
		const result = evaluateSubjectBinding(true)
		expect(result.success).toBe(false)
		expect(readFaultTexts(result)).toEqual(['x: type; expected number; received true'])
	})

	it('refuses binding a bigint value', () => {
		const result = evaluateSubjectBinding(9007199254740993n)
		expect(result.success).toBe(false)
		expect(result.faults.map((fault) => fault.reason)).toEqual(['type'])
		expect(result.refusals).toEqual([])
	})
})

describe('SymbolicReasoner — isolation edge pins', () => {
	it('fails with exact Unbound message when an unbound target spans different operations', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('multiply', createVariable('x'), createConstant(2)),
				createOperation('add', createVariable('x'), createConstant(3)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'unsolved', equation: 'e1', key: 'x' }])
		expect(result.faults).toEqual([])
	})

	it('fails with exact appears-on-both-sides message when target occupies both multiply operands', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation('multiply', createVariable('x'), createVariable('x')),
				createConstant(9),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'unsolved', equation: 'e1', key: 'x', operator: 'multiply' },
		])
	})

	it('fails with exact non-invertible message on abs along the isolation path', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createOperation('abs', createVariable('x')), createConstant(5), 'x'),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'unsolved', equation: 'e1', key: 'x', operator: 'abs' },
		])
	})

	it('produces NaN and non-finite rejection when division-inverse hits zero deep in isolation', () => {
		// (x / 0) + 3 = 10 — peels "add" first (x/0 = 7), then invertLeft("divide", 7, 0) = NaN.
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createOperation(
					'add',
					createOperation('divide', createVariable('x'), createConstant(0)),
					createConstant(3),
				),
				createConstant(10),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'value', equation: 'e1', key: 'x', actual: Number.NaN },
		])
		expect('x' in result.solutions).toBe(false)
	})
})

describe('SymbolicReasoner — pre-bound target rebinding', () => {
	it('overwrites a subject-bound target when the re-evaluated right side contains no unbound occurrence', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				createVariable('x'),
				createOperation('add', createConstant(3), createConstant(4)),
				'x',
			),
		])
		const result = expectSymbolic(reasoner.reason({ x: 5 }, definition))
		expect(result.success).toBe(true)
		// x was subject-bound to 5, but neither side contains an UNBOUND x, so the
		// right side (3 + 4 = 7) is evaluated directly and rebinds the target.
		expect(result.solutions).toEqual({ x: 7 })
	})

	it('refuses an unread malformed left side when the target is pre-bound', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createOperation('add', createVariable('x')), createConstant(10), 'x'),
		])
		expect(reasoner.validate(definition).valid).toBe(false)
		const result = expectSymbolic(reasoner.reason({ x: 5 }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', equation: 'e1' }])
	})

	it('refuses an unread unknown operator on the left side when the target is pre-bound', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				invokeUnchecked<ReturnType<typeof createOperation>>(undefined, createOperation, [
					'modulo',
					createVariable('x'),
					createConstant(2),
				]),
				createConstant(10),
				'x',
			),
		])
		expect(reasoner.validate(definition).valid).toBe(false)
		const result = expectSymbolic(reasoner.reason({ x: 5 }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'operator', equation: 'e1', operator: 'modulo' }])
	})
})

describe('SymbolicReasoner — deep invertible isolation (750-peel)', () => {
	it('isolates x through 750 nested "add 1" layers: x + 750×1 = 1000 → x = 250', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				deepAddition(750, createVariable('x'), createConstant(1)),
				createConstant(1000),
				'x',
			),
		])
		const first = readSolution(definition)
		const second = readSolution(definition)
		expect(first).toBe(250)
		expect(second).toBe(250)
	})
})

describe('SymbolicReasoner — binding enumeration order (INTEGER_KEY_SUBJECT)', () => {
	it('binds integer-like keys ascending (1, 2, 10) before insertion-ordered string keys', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation('e1', createVariable('y'), createConstant(0), 'y'),
		])
		const first = readSubjectTrace(definition, (result) => expect(result.success).toBe(true))
		const second = readSubjectTrace(definition, (result) => expect(result.success).toBe(true))
		expect(first).toEqual(second)

		const order = ['1', '2', '10', 'zeta', 'alpha']
		const indices = order.map((key) =>
			first.indexOf(`Subject field "${key}" bound as ${key} = ${INTEGER_KEY_SUBJECT[key]}`),
		)
		expect(indices.every((index) => index >= 0)).toBe(true)
		expect(indices).toEqual([...indices].sort((left, right) => left - right))
		expect(new Set(indices).size).toBe(indices.length)
	})
})

describe('SymbolicReasoner — precision drift over a long additive chain', () => {
	it('isolates x through 100 nested "add 0.1" layers and rounds the drifted result to 4 places', () => {
		const definition = createSymbolicDefinition('d', 'd', [
			createEquation(
				'e1',
				deepAddition(100, createVariable('x'), createConstant(0.1)),
				createConstant(1000),
				'x',
			),
		])
		const first = readSolution(definition)
		const second = readSolution(definition)
		// Repeated floating-point subtraction of 0.1 across 100 peels drifts the raw
		// solve to 989.9999999999977 — roundTo(·, 4) settles it at exactly 990.
		expect(first).toBe(990)
		expect(second).toBe(990)
	})
})

describe('SymbolicReasoner — builder build() output passed to supports/validate/reason', () => {
	const definition = createSymbolicDefinition('d', 'd', [
		createEquation('e1', createVariable('x'), createConstant(42), 'x'),
	])

	it('solves built definitions and subjects identically to inline equivalents across runs', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's1' }).build()

		expect(reasoner.supports(builtDefinition)).toBe(reasoner.supports(definition))
		expect(reasoner.validate(builtDefinition)).toEqual(reasoner.validate(definition))

		const plainResult = reasoner.reason({}, definition)
		const builtResult = reasoner.reason(builtSubject, builtDefinition)
		expect(builtResult).toEqual(plainResult)
		// Run twice — determinism.
		expect(reasoner.reason(builtSubject, builtDefinition)).toEqual(builtResult)
	})

	it('maps mixed plain and built subject payloads to positionally identical results', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's2' }).build()
		const subjects = [{}, builtSubject]
		const results = subjects.map((subject) => reasoner.reason(subject, builtDefinition))
		const expected = [reasoner.reason({}, definition), reasoner.reason(builtSubject, definition)]
		expect(results).toEqual(expected)
	})
})

describe('SymbolicReasoner — assignment before trace failure', () => {
	it('retains a solved binding when the following trace read throws', () => {
		const reads = createRecorder<[]>()
		const first = Object.defineProperty(
			createEquation('first', createVariable('x'), createConstant(5), 'x'),
			'id',
			{
				get() {
					reads.handler()
					if (reads.count === 1) throw new Error('trace read failed')
					return 'first'
				},
			},
		)
		const definition = createSymbolicDefinition('d', 'd', [
			first,
			createEquation(
				'second',
				createVariable('y'),
				createOperation('add', createVariable('x'), createConstant(1)),
				'y',
			),
		])
		const result = expectSymbolic(reasoner.reason({}, definition))
		expect(result.solutions).toEqual({})
		expect(result.refusals).toEqual([{ cause: 'thrown', index: 0, message: 'trace read failed' }])
		expect(readFaultTexts(result)).toEqual(['x: missing; expected number'])
		expect(result.success).toBe(false)
		expect(reads.calls).toEqual([[]])
	})

	it('refuses callable function equations passed to reason() alongside validate()', () => {
		const equation = createEquation('e1', createVariable('x'), createConstant(5), 'x')
		const fnEquation = Object.assign(() => 0, {
			id: equation.id,
			left: equation.left,
			right: equation.right,
			target: equation.target,
		})
		const result = expectSymbolic(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{ reasoning: 'symbolic', id: 'd', name: 'd', variables: {}, equations: [fnEquation] },
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 0 }])
	})
})
