import { describe, expect, it } from 'vitest'
import { buildMatrixDefinition } from '@orkestrel/test'
import { REASONINGS } from '@src/core'
import {
	appendMatrixConflict,
	assertReasonState,
	buildAdmissionSubject,
	buildMatrixSubjects,
	buildMatrixSubjectDefinition,
	buildReasonScenarios,
	cloneMatrix,
	collectReasonCases,
	createMatrixModeReasoner,
	createRealMatrixReasonEngine,
	createReasonScenarioContext,
	driveReasonCase,
	dropMatrixRow,
	mapMatrixRow,
	probeCorePrimitives,
	readReasonMatrix,
	REASON_ADMISSIONS,
	REASON_BOOLEANS,
	REASON_DEFINITIONS,
	REASON_EVENTS_LIST,
	REASON_GUARDS,
	REASON_PRESENCE,
	REASON_STATES,
	REASON_SUBJECTS,
	replaceMatrixIdle,
	replaceMatrixOwed,
	replaceMatrixSilent,
	replaceMatrixSpoken,
	replaceMatrixTarget,
	toFlatReasonSubject,
} from './setupServer.js'

describe('reason matrix helpers', () => {
	it('reads the reason decision matrix with zero parse findings', () => {
		const matrix = readReasonMatrix()

		expect(matrix.scope).toBe('reason')
		expect(matrix.findings).toEqual([])
		expect(matrix.rows).toHaveLength(29)
	})

	it('builds complete Cartesian guard and subject tables across all axes', () => {
		const subjects = buildMatrixSubjects({ from: ['active', 'destroyed'], bail: [true, false] })

		expect(subjects).toEqual([
			{ from: 'active', bail: true },
			{ from: 'active', bail: false },
			{ from: 'destroyed', bail: true },
			{ from: 'destroyed', bail: false },
		])
		expect(REASON_STATES).toHaveLength(2)
		expect(REASON_EVENTS_LIST).toHaveLength(4)
		expect(REASON_PRESENCE).toHaveLength(2)
		expect(REASON_DEFINITIONS).toHaveLength(3)
		expect(REASON_BOOLEANS).toHaveLength(2)
		expect(REASON_ADMISSIONS).toHaveLength(5)
		expect(REASON_GUARDS).toHaveLength(480)
		expect(REASON_SUBJECTS).toHaveLength(3840)
	})

	it('converts typed subjects into flat MatrixSubject records', () => {
		const [first] = REASON_SUBJECTS
		if (first === undefined) throw new Error('Expected at least one subject')

		expect(toFlatReasonSubject(first)).toEqual({
			from: first.from,
			event: first.event,
			reasoning: first.reasoning,
			registered: first.registered,
			definition: first.definition,
			bail: first.bail,
			validate: first.validate,
			admission: first.admission,
		})
	})

	it('builds shaped valid and malformed definitions and admission subjects across all reasonings', () => {
		for (const reasoning of REASONINGS) {
			const valid = buildMatrixSubjectDefinition(reasoning, 'valid')
			const invalid = buildMatrixSubjectDefinition(reasoning, 'invalid')
			const real = createMatrixModeReasoner(reasoning, false)
			const throwing = createMatrixModeReasoner(reasoning, true)

			expect(valid.reasoning).toBe(reasoning)
			expect(real.validate(valid).valid).toBe(true)
			expect(real.validate(invalid).valid).toBe(false)
			expect(throwing.validate(valid).valid).toBe(true)
			expect(() => throwing.reason({}, valid)).toThrow(`boom-${reasoning}`)
		}

		expect(buildAdmissionSubject('met')).toEqual({ x: 10 })
		expect(buildAdmissionSubject('repaired')).toEqual({ x: '10' })
		expect(buildAdmissionSubject('unmet')).toEqual({ x: 1 })
		expect(buildAdmissionSubject('missing')).toEqual({})
		expect(buildAdmissionSubject('refusedDoor')).toEqual({ x: '10.0' })
	})

	it('exposes a MatrixReasonEngine backed by real createReason', () => {
		const engine = createRealMatrixReasonEngine()
		const definition = buildMatrixDefinition(readReasonMatrix())

		expect(
			engine.validate({ reasoning: 'logical', id: 'd', name: 'D', strategy: 'forward', rules: [] })
				.valid,
		).toBe(false)
		expect(engine.validate(definition).valid).toBe(true)
		const result = engine.reason(
			{
				from: 'active',
				event: 'register',
				reasoning: 'quantitative',
				registered: 'absent',
				definition: 'valid',
				bail: true,
				validate: true,
				admission: 'met',
			},
			definition,
		)
		expect(result.reasoning).toBe('logical')
		expect(result.rules?.find((rule) => rule.id === 'reason-1')?.state).toBe('met')
		engine.destroy()
	})

	it('drives SubjectDoor, Evaluator, and SymbolicState directly across admissions', () => {
		expect(probeCorePrimitives('met')).toEqual({ door: 'passed', state: 'met', bound: true })
		expect(probeCorePrimitives('repaired')).toEqual({ door: 'repaired', state: 'met', bound: true })
		expect(probeCorePrimitives('unmet')).toEqual({ door: 'passed', state: 'unmet', bound: true })
		expect(probeCorePrimitives('missing')).toEqual({
			door: 'passed',
			state: 'unread',
			bound: false,
		})
		expect(probeCorePrimitives('refusedDoor')).toEqual({
			door: 'blocked',
			state: 'none',
			bound: false,
		})
	})

	it('drives real Reason cases and collects distinct observations', () => {
		const [first] = REASON_SUBJECTS
		if (first === undefined) throw new Error('Expected at least one subject')
		const observed = driveReasonCase(first)

		expect(observed.subject).toEqual(toFlatReasonSubject(first))
		expect(observed.observed.to).toBe('active')
		expect(collectReasonCases()).toHaveLength(3840)
	})

	it('clones and mutates matrices without altering the source matrix', () => {
		const matrix = readReasonMatrix()
		const cloned = cloneMatrix(matrix, { question: 'Mutated question' })
		const dropped = dropMatrixRow(matrix, 'reason-1')
		const mapped = mapMatrixRow(matrix, 'reason-1', (row) => ({ ...row, why: 'Updated' }))
		const conflicted = appendMatrixConflict(matrix, 'reason-1', 'to', 'destroyed')
		const owed = replaceMatrixOwed(matrix, 'reason-1', 'unit-a', 'active')
		const silent = replaceMatrixSilent(matrix, 'reason-1', 'verdict')
		const idle = replaceMatrixIdle(matrix, 'reason-1', 'reasoning', 'unreachable')
		const spoken = replaceMatrixSpoken(matrix, 'reason-1', 'Mentions bail without checking it.')
		const exited = replaceMatrixTarget(matrix, 'reason-7', 'active')

		expect(cloned.question).toBe('Mutated question')
		expect(dropped.rows).toHaveLength(matrix.rows.length - 1)
		expect(mapped.rows[0]?.why).toBe('Updated')
		expect(conflicted.rows).toHaveLength(matrix.rows.length + 1)
		expect(owed.rows[0]?.state).toBe('owed')
		expect(owed.rows[0]?.unit).toBe('unit-a')
		expect(owed.rows[0]?.today).toBe('active')
		expect(silent.rows[0]?.outcomes.some((outcome) => outcome.key === 'verdict')).toBe(false)
		expect(idle.rows[0]?.checks.some((check) => check.value === 'unreachable')).toBe(true)
		expect(spoken.rows[0]?.why).toContain('bail')
		expect(exited.rows.find((row) => row.id === 'reason-7')?.outcomes[0]?.value).toBe('active')
		expect(() => appendMatrixConflict(matrix, 'reason-9999', 'to', 'active')).toThrow(
			'Missing matrix row: reason-9999',
		)
	})

	it('constructs valid ReasonScenarioContext and StateScenario definitions', () => {
		const context = createReasonScenarioContext()

		assertReasonState(context, 'active')
		context.engine.destroy()
		assertReasonState(context, 'destroyed')
		expect(() => assertReasonState(context, 'active')).toThrow(
			'Expected Reason state active, observed destroyed',
		)
		expect(buildReasonScenarios()).toHaveLength(3)
	})
})
