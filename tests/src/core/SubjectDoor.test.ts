import type { SubjectAdmission } from '@src/core'
import type { ContractShape } from '@orkestrel/contract'
import {
	arrayShape,
	booleanShape,
	compileSchema,
	createContract,
	errorToMessage,
	FAULT_LIMIT,
	integerShape,
	jsonShape,
	literalShape,
	nullableShape,
	numberShape,
	objectShape,
	optionalShape,
	rawShape,
	stringShape,
	unionShape,
} from '@orkestrel/contract'
import {
	createAtom,
	createConstant,
	createEquation,
	createFact,
	createFactorGroup,
	createFieldFactor,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createLogicalDefinition,
	createLogicalReasoner,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createRule,
	createSubjectDoor,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createVariable,
	SubjectDoor,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, invokeUnchecked } from '@orkestrel/test'
import { buildSharedNest, expectLogical } from '../../setup.js'

// The door a subject passes before a reasoner reads it: the order of its refusals, the
// lossless rule on repairs, and that each reasoner puts it first. Filling a default needs
// a `contract` that has them, so the fill itself is proved through `findFilledPaths`.

const door = new SubjectDoor()
const age = objectShape({ age: numberShape() })

describe('SubjectDoor — no shape', () => {
	it('admits the subject unchanged, by identity', () => {
		const subject = { anything: 'at all' }
		const admission = door.admit(subject)
		expect(admission.subject).toBe(subject)
		expect(admission).toMatchObject({ faults: [], repairs: [], defaulted: [], refusals: [] })
	})
})

describe('SubjectDoor — refusals, in order', () => {
	it('preserves an unchecked scalar union fault before the record-shape refusal', () => {
		const admission = invokeUnchecked<SubjectAdmission>(door, door.admit, [
			'1',
			unionShape(numberShape(), booleanShape()),
		])
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([{ reason: 'variant', path: [], variants: 2 }])
		expect(admission.refusals).toEqual([])
	})

	it('refuses an absent required key and names it', () => {
		const admission = door.admit({}, age)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([{ reason: 'missing', path: ['age'], expected: 'number' }])
		expect(admission.refusals).toEqual([])
	})

	it('refuses an own undefined required key without repairs', () => {
		const admission = door.admit({ age: undefined }, age)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toContainEqual({
			reason: 'missing',
			path: ['age'],
			expected: 'number',
		})
		expect(admission.repairs).toEqual([])
		expect(admission.refusals).toEqual([])
	})

	it('refuses a value that parse cannot answer', () => {
		const admission = door.admit({ age: 'old' }, age)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([
			{ reason: 'type', path: ['age'], expected: 'number', received: '"old"' },
		])
	})

	it('refuses an undeclared key rather than dropping it silently', () => {
		const admission = door.admit({ age: 30, agee: 1 }, age)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([{ reason: 'extra', path: ['agee'] }])
		expect(admission.refusals).toEqual([])
	})

	it('reports both the missing key and the extra key on a typo', () => {
		const admission = door.admit({ agee: 30 }, age)
		expect(admission.faults).toEqual([
			{ reason: 'missing', path: ['age'], expected: 'number' },
			{ reason: 'extra', path: ['agee'] },
		])
	})

	it('admits extras on an object declared open', () => {
		const open = objectShape({ age: numberShape() }, { additionalProperties: true })
		expect(door.admit({ age: 30, other: 1 }, open).subject).toEqual({ age: 30, other: 1 })
	})

	it('refuses an audit at the fault limit when another fault could follow', () => {
		const properties = Object.fromEntries(
			Array.from({ length: FAULT_LIMIT + 1 }, (_, index) => [`n${String(index)}`, numberShape()]),
		)
		const subject = Object.fromEntries(
			Array.from({ length: FAULT_LIMIT + 1 }, (_, index) => [`n${String(index)}`, '1']),
		)
		const admission = door.admit(subject, objectShape(properties))
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toHaveLength(FAULT_LIMIT)
		expect(admission.refusals).toEqual([])
	})

	it('refuses a union that would repair by declaration order', () => {
		const union = objectShape({ x: unionShape(numberShape(), booleanShape()) })
		const admission = door.admit({ x: '1' }, union)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults.map((fault) => fault.reason)).toContain('variant')
	})
})

describe('SubjectDoor — the lossless rule on repairs', () => {
	it.each(['30', ' 30 '])('repairs a number from %j', (value) => {
		const admission = door.admit({ age: value }, age)
		expect(admission.subject).toEqual({ age: 30 })
		expect(admission.repairs).toEqual([
			{ reason: 'type', path: ['age'], expected: 'number', received: JSON.stringify(value) },
		])
		expect(admission.refusals).toEqual([])
	})

	it.each(['30.0', '1.500', '007', '0x10', '1e3', '+5', '.5', '-0', '9007199254740993'])(
		'refuses a number from %j when text says more than the number',
		(value) => {
			const admission = door.admit({ age: value }, age)
			expect(admission.subject).toBeUndefined()
			expect(admission.faults.map((fault) => fault.reason)).toEqual(['type'])
		},
	)

	it('applies the same lossless rule to an integer field', () => {
		const shape = objectShape({ n: integerShape() })
		expect(door.admit({ n: '5' }, shape).subject).toEqual({ n: 5 })
		expect(door.admit({ n: '5.0' }, shape).subject).toBeUndefined()
	})

	const flag = objectShape({ flag: booleanShape() })

	it.each([
		['true', true],
		['false', false],
	])('repairs a boolean from %j', (value, parsed) => {
		expect(door.admit({ flag: value }, flag).subject).toEqual({ flag: parsed })
	})

	it.each(['1', '0', 1, 0])('refuses a boolean from %j', (value) => {
		expect(door.admit({ flag: value }, flag).subject).toBeUndefined()
	})

	it('repairs a literal from its trimmed text', () => {
		const shape = objectShape({ state: literalShape(['CA', 'NY']) })
		const admission = door.admit({ state: ' CA ' }, shape)
		expect(admission.subject).toEqual({ state: 'CA' })
		expect(admission.repairs.map((fault) => fault.path)).toEqual([['state']])
	})

	it('repairs a string from a finite number', () => {
		const shape = objectShape({ zip: stringShape() })
		expect(door.admit({ zip: 94105 }, shape).subject).toEqual({ zip: '94105' })
	})

	it('leaves a canonical value unrepaired', () => {
		expect(door.admit({ age: 30 }, age)).toMatchObject({ subject: { age: 30 }, repairs: [] })
	})
})

describe('SubjectDoor — a union whose literal names its arm', () => {
	const pay = unionShape(
		objectShape({ kind: literalShape(['card']), last: numberShape() }),
		objectShape({ kind: literalShape(['cash']), amount: numberShape() }),
	)
	const shape = objectShape({ pay })

	it('records a lossless repair in the named union arm at its real path', () => {
		const admission = door.admit({ pay: { kind: 'cash', amount: '30' } }, shape)
		expect(admission.subject).toEqual({ pay: { kind: 'cash', amount: 30 } })
		expect(admission.repairs).toEqual([
			{ reason: 'type', path: ['pay', 'amount'], expected: 'number', received: '"30"' },
		])
		expect(admission.refusals).toEqual([])
	})

	it.each(['30.0', '1e3', '0x10', '007'])(
		'refuses a repair from %j in the named union arm when text adds meaning',
		(amount) => {
			const admission = door.admit({ pay: { kind: 'cash', amount } }, shape)
			expect(admission.subject).toBeUndefined()
			expect(admission.faults.map((fault) => fault.path)).toEqual([['pay', 'amount']])
		},
	)

	it('refuses a missing field in the named union arm at its real path alone', () => {
		const admission = door.admit({ pay: { kind: 'cash' } }, shape)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([
			{ reason: 'missing', path: ['pay', 'amount'], expected: 'number' },
		])
	})

	it('refuses a key omitted from the named arm even if another arm declares it', () => {
		const admission = door.admit({ pay: { kind: 'cash', amount: 30, last: 4 } }, shape)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([{ reason: 'extra', path: ['pay', 'last'] }])
	})

	it.each([
		['no arm holds it', { kind: 'cheque', amount: 30 }],
		['it is padded', { kind: ' cash ', amount: 30 }],
		['it is absent', { amount: 30 }],
	])('refuses as a variant when %s names no arm', (_reason, value) => {
		const admission = door.admit({ pay: value }, shape)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults.map((fault) => fault.reason)).toContain('variant')
	})

	it('applies the same rule to a one-of union whose literal names its arm', () => {
		const single = objectShape({ pay: { ...pay, mode: 'oneOf' } })
		const repaired = door.admit({ pay: { kind: 'cash', amount: '30' } }, single)
		expect(repaired.subject).toEqual({ pay: { kind: 'cash', amount: 30 } })
		const lossy = door.admit({ pay: { kind: 'cash', amount: '30.0' } }, single)
		expect(lossy.subject).toBeUndefined()
	})
})

describe('SubjectDoor — defaults', () => {
	const shape = objectShape({
		age: numberShape(),
		licensed: optionalShape(booleanShape(), { default: false }),
		address: optionalShape(
			objectShape({ city: optionalShape(stringShape(), { default: 'none' }) }),
		),
	})

	it('fills an absent key and an undefined one, and says so', () => {
		for (const subject of [{ age: 30 }, { age: 30, licensed: undefined }]) {
			const admission = door.admit(subject, shape)
			expect(admission.subject).toEqual({ age: 30, licensed: false })
			expect(admission.defaulted).toEqual([['licensed']])
			expect(admission.repairs).toEqual([])
		}
	})

	it('keeps a stated value rather than filling a default', () => {
		const admission = door.admit({ age: 30, licensed: false }, shape)
		expect(admission.subject).toEqual({ age: 30, licensed: false })
		expect(admission.defaulted).toEqual([])
	})

	it('reports a nested fill by its path', () => {
		const admission = door.admit({ age: 30, address: {} }, shape)
		expect(admission.subject).toEqual({ age: 30, licensed: false, address: { city: 'none' } })
		expect(admission.defaulted).toEqual([['licensed'], ['address', 'city']])
	})

	it('refuses a typo beside a default instead of filling the default', () => {
		const admission = door.admit({ age: 30, licenced: true }, shape)
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([{ reason: 'extra', path: ['licenced'] }])
	})

	it('passes a default through to the rule before settling', () => {
		const rule = createRule(
			'r',
			[createAtom('licensed', 'equals', false)],
			createAtom('ok', 'equals', true),
		)
		const definition = createLogicalDefinition('d', 'd', [rule], { shape })
		const result = expectLogical(createLogicalReasoner().reason({ age: 30 }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.defaulted).toEqual([['licensed']])
	})

	it('reaches the schema', () => {
		const schema = compileSchema(shape)
		expect(schema.properties?.licensed?.default).toBe(false)
	})
})

describe('SubjectDoor — null', () => {
	it('is a fault unless the field admits it', () => {
		expect(door.admit({ age: null }, age).subject).toBeUndefined()
		const nullable = objectShape({ age: nullableShape(numberShape()) })
		expect(door.admit({ age: null }, nullable).subject).toEqual({ age: null })
	})

	it('treats an absent nullable field as missing rather than null', () => {
		const nullable = objectShape({ age: nullableShape(numberShape()) })
		expect(door.admit({}, nullable).faults.map((fault) => fault.reason)).toEqual(['missing'])
	})
})

describe('SubjectDoor — optional and untyped fields', () => {
	it('admits an absent optional field without inserting a default', () => {
		const shape = objectShape({ age: optionalShape(numberShape()) })
		const admission = door.admit({}, shape)
		expect(admission.subject).toEqual({})
		expect(admission.defaulted).toEqual([])
	})

	it('treats an optional key holding undefined as absent without repairs or fills', () => {
		const shape = objectShape({ age: optionalShape(numberShape()) })
		const admission = door.admit({ age: undefined }, shape)
		expect(admission.subject).toEqual({})
		expect(admission.repairs).toEqual([])
		expect(admission.defaulted).toEqual([])
	})

	it('refuses an undeclared key holding undefined on presence', () => {
		const shape = objectShape({ age: optionalShape(numberShape()) })
		expect(door.admit({ agee: undefined }, shape).subject).toBeUndefined()
	})

	it('passes a raw or json field unchanged until typed reads inspect it', () => {
		expect(door.admit({ r: '700' }, objectShape({ r: rawShape({}) })).subject).toEqual({ r: '700' })
		expect(door.admit({ r: '700' }, objectShape({ r: jsonShape() })).subject).toEqual({ r: '700' })
	})

	it('reads nested paths through objects and arrays', () => {
		const shape = objectShape({ items: arrayShape(objectShape({ n: numberShape() })) })
		const admission = door.admit({ items: [{ n: '5' }] }, shape)
		expect(admission.subject).toEqual({ items: [{ n: 5 }] })
		expect(admission.repairs.map((fault) => fault.path)).toEqual([['items', '0', 'n']])
	})
})

describe('SubjectDoor — total', () => {
	it('refuses a malformed shape without throwing', () => {
		const admission = invokeUnchecked<ReturnType<typeof door.admit>>(door, door.admit, [
			{},
			{ category: 'nope' },
		])
		expect(admission.subject).toBeUndefined()
		const error = captureError(() =>
			invokeUnchecked<unknown>(undefined, createContract, [{ category: 'nope' }]),
		)
		expect(admission.faults).toEqual([])
		expect(admission.refusals).toEqual([{ cause: 'thrown', message: errorToMessage(error) }])
	})

	it('refuses a shape that describes no record as a malformed definition', () => {
		const admission = invokeUnchecked<ReturnType<typeof door.admit>>(door, door.admit, [
			'text',
			stringShape(),
		])
		expect(admission.subject).toBeUndefined()
		expect(admission.faults).toEqual([])
		expect(admission.refusals).toEqual([{ cause: 'definition' }])
	})

	it('preserves shared sub-objects on a subject without unfolding', () => {
		const shape = objectShape({ blob: jsonShape() })
		const blob = buildSharedNest(14)
		expect(door.admit({ blob }, shape).defaulted).toEqual([])
	})

	it('reuses one contract across many subjects by shape identity', () => {
		const own = createSubjectDoor()
		expect(own.admit({ age: 1 }, age).subject).toEqual({ age: 1 })
		expect(own.admit({ age: 2 }, age).subject).toEqual({ age: 2 })
	})

	it('recompiles a non-frozen shape when mutated in place while caching frozen shapes', () => {
		const own = createSubjectDoor()
		const properties: Record<string, ContractShape> = { age: numberShape() }
		const mutableShape: ContractShape = {
			category: 'object',
			properties,
			additionalProperties: false,
		}
		expect(own.admit({ age: 1 }, mutableShape).subject).toEqual({ age: 1 })
		// Mutating a non-frozen shape recompiles the updated properties rather than keeping a stale contract.
		properties.age = booleanShape()
		expect(own.admit({ age: 2 }, mutableShape).subject).toBeUndefined()
		expect(own.admit({ age: true }, mutableShape).subject).toEqual({ age: true })
		expect(own.admit({ age: 2 }, age).subject).toEqual({ age: 2 })
	})
})

describe('the door comes first in every reasoner', () => {
	const refused = [{ reason: 'missing', path: ['x'], expected: 'number' }]
	const shape = objectShape({ x: numberShape() })

	it('admits and refuses subjects for a logical definition', () => {
		const rule = createRule('r', [createAtom('x', 'above', 1)], createAtom('ok', 'equals', true))
		const definition = createLogicalDefinition('d', 'd', [rule], { shape })
		const reasoner = createLogicalReasoner()
		const result = expectLogical(reasoner.reason({}, definition))
		expect(result.conclusion).toBe('unread')
		expect(result.refusals).toEqual([])
		expect(result.faults).toEqual(refused)
		const admitted = expectLogical(reasoner.reason({ x: '5' }, definition))
		expect(admitted.conclusion).toBe('met')
		expect(admitted.repairs.map((fault) => fault.path)).toEqual([['x']])
	})

	it('admits and refuses subjects for a quantitative definition', () => {
		const definition = createQuantitativeDefinition(
			'd',
			'd',
			[createFactorGroup('g', 'sum', [createFieldFactor('f', 'x')])],
			{ shape },
		)
		const reasoner = createQuantitativeReasoner()
		expect(reasoner.reason({}, definition)).toMatchObject({ refusals: [], faults: refused })
		const admitted = reasoner.reason({ x: '5' }, definition)
		expect(admitted.success).toBe(true)
		expect(admitted.repairs.map((fault) => fault.path)).toEqual([['x']])
	})

	it('admits and refuses subjects for a symbolic definition', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e', createVariable('y'), createVariable('x'), 'y')],
			{ shape },
		)
		const reasoner = createSymbolicReasoner()
		expect(reasoner.reason({}, definition)).toMatchObject({ refusals: [], faults: refused })
		expect(reasoner.reason({ x: '5' }, definition).success).toBe(true)
	})

	it('admits and refuses subjects for a deductive definition', () => {
		const definition = createDeductiveDefinition('d', 'd', [createFact('f', 'p', ['a'])], [], {
			shape,
		})
		const reasoner = createDeductiveReasoner()
		expect(reasoner.reason({}, definition)).toMatchObject({ refusals: [], faults: refused })
		expect(reasoner.reason({ x: 5 }, definition).success).toBe(true)
	})

	it('still admits through the door for a symbolic equation with no fields', () => {
		const definition = createSymbolicDefinition(
			'd',
			'd',
			[createEquation('e', createVariable('y'), createConstant(1), 'y')],
			{ shape },
		)
		expect(createSymbolicReasoner().reason({}, definition).success).toBe(false)
	})
})
