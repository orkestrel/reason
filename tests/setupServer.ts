import { readFileSync } from 'node:fs'
import type {
	Matrix,
	MatrixCase,
	MatrixReasonEngine,
	MatrixRow,
	MatrixSubject,
	MatrixValue,
	StateScenario,
} from '@orkestrel/test'
import type {
	Definition,
	ReasonEventMap,
	ReasonInterface,
	Reasoning,
	ReasonResult,
	ReasonerInterface,
	Subject,
} from '@src/core'
import {
	captureError,
	createRecorders,
	filterMatrixDistinct,
	invokeUnchecked,
	parseMatrix,
	resolveRoot,
} from '@orkestrel/test'
import { attempt, isSuccess, numberShape, objectShape, optionalShape } from '@orkestrel/contract'
import {
	createAtom,
	createCheck,
	createConstant,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createEquation,
	createFact,
	createFactorGroup,
	createFieldFactor,
	createLogicalDefinition,
	createLogicalReasoner,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createRule,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createVariable,
	Evaluator,
	isReasonError,
	REASONINGS,
	SubjectDoor,
} from '@src/core'
import { SymbolicState } from '../src/core/SymbolicState.js'

/** Names the observable lifecycle states of a `Reason` instance in `reason.md`. */
export type ReasonLifecycleState = 'active' | 'destroyed'

/** Names the public `Reason` operations evaluated in `reason.md`. */
export type ReasonMatrixEvent = 'register' | 'validate' | 'reason' | 'destroy'

/** Names whether a reasoner slot is populated for the requested reasoning. */
export type ReasonPresence = 'absent' | 'present'

/** Names structural and runtime definition categories in `reason.md`. */
export type ReasonDefinitionKind = 'valid' | 'invalid' | 'throwing'

/** Names subject input dispositions across `SubjectDoor`, `Evaluator`, and `SymbolicState`. */
export type ReasonAdmissionKind = 'met' | 'repaired' | 'unmet' | 'missing' | 'refusedDoor'

/** Represents one strongly typed subject evaluated against `tests/fixtures/matrices/reason.md`. */
export interface ReasonMatrixSubject {
	readonly from: ReasonLifecycleState
	readonly event: ReasonMatrixEvent
	readonly reasoning: Reasoning
	readonly registered: ReasonPresence
	readonly definition: ReasonDefinitionKind
	readonly bail: boolean
	readonly validate: boolean
	readonly admission: ReasonAdmissionKind
}

/** Holds the live `Reason` instance and event recorders for sequential `StateScenario` runs. */
export interface ReasonScenarioContext {
	readonly engine: ReasonInterface
	readonly events: ReturnType<
		typeof createRecorders<ReasonEventMap, 'register' | 'reason' | 'error' | 'destroy'>
	>
}

/** Resolves the workspace root URL from this setup module. */
export const WORKSPACE_ROOT: URL = resolveRoot(import.meta)

/** Resolves the matrix fixture directory URL anchored to the workspace root. */
export const MATRIX_DIRECTORY: URL = new URL('tests/fixtures/matrices/', WORKSPACE_ROOT)

/** Lists the declared `Reason` lifecycle states. */
export const REASON_STATES: readonly ReasonLifecycleState[] = Object.freeze(['active', 'destroyed'])

/** Lists the declared `Reason` matrix events. */
export const REASON_EVENTS_LIST: readonly ReasonMatrixEvent[] = Object.freeze([
	'register',
	'validate',
	'reason',
	'destroy',
])

/** Lists the declared registry occupancy values. */
export const REASON_PRESENCE: readonly ReasonPresence[] = Object.freeze(['absent', 'present'])

/** Lists the declared definition kinds. */
export const REASON_DEFINITIONS: readonly ReasonDefinitionKind[] = Object.freeze([
	'valid',
	'invalid',
	'throwing',
])

/** Lists the declared boolean flags for `bail` and `validate`. */
export const REASON_BOOLEANS: readonly boolean[] = Object.freeze([true, false])

/** Lists the declared subject admission dispositions. */
export const REASON_ADMISSIONS: readonly ReasonAdmissionKind[] = Object.freeze([
	'met',
	'repaired',
	'unmet',
	'missing',
	'refusedDoor',
])

/** Lists all 480 guard combinations passed to `scanMatrixTransitions`. */
export const REASON_GUARDS: readonly MatrixSubject[] = Object.freeze(
	buildMatrixSubjects({
		reasoning: REASONINGS,
		registered: REASON_PRESENCE,
		definition: REASON_DEFINITIONS,
		bail: REASON_BOOLEANS,
		validate: REASON_BOOLEANS,
		admission: REASON_ADMISSIONS,
	}),
)

/** Lists all 3,840 typed matrix subjects across every `(from, event, guard)` combination. */
export const REASON_SUBJECTS: readonly ReasonMatrixSubject[] = Object.freeze(
	REASON_STATES.flatMap((from) =>
		REASON_EVENTS_LIST.flatMap((event) =>
			REASONINGS.flatMap((reasoning) =>
				REASON_PRESENCE.flatMap((registered) =>
					REASON_DEFINITIONS.flatMap((definition) =>
						REASON_BOOLEANS.flatMap((bail) =>
							REASON_BOOLEANS.flatMap((validate) =>
								REASON_ADMISSIONS.map((admission) => ({
									from,
									event,
									reasoning,
									registered,
									definition,
									bail,
									validate,
									admission,
								})),
							),
						),
					),
				),
			),
		),
	),
)

/** Lists domain concepts in `why` prose paired with their grounding condition columns. */
export const REASON_SPOKEN: ReadonlyArray<readonly [pattern: RegExp, fields: readonly string[]]> =
	Object.freeze([
		[/\bdestroyed\b/iu, ['from']],
		[/\babsent\b/iu, ['registered']],
		[/\bbail\b/iu, ['bail']],
		[/\bvalidate\b/iu, ['validate', 'event']],
		[/\bthrowing\b/iu, ['definition']],
		[/\binvalid\b/iu, ['definition']],
		[/\bquantitative\b/iu, ['reasoning']],
		[/\blogical\b/iu, ['reasoning']],
		[/\bsymbolic\b/iu, ['reasoning']],
		[/\bdeductive\b/iu, ['reasoning']],
		[/\brefusedDoor\b/iu, ['admission']],
		[/\brepaired\b/iu, ['admission']],
		[/\bunmet\b/iu, ['admission']],
		[/\bmissing\b/u, ['admission']],
	])

/** Builds the Cartesian product of named scalar catalogs into flat `MatrixSubject` records. */
export function buildMatrixSubjects(
	axes: Readonly<Record<string, readonly MatrixValue[]>>,
): readonly MatrixSubject[] {
	return Object.entries(axes).reduce<readonly MatrixSubject[]>(
		(rows, [key, values]) =>
			rows.flatMap((row) => values.map((value) => ({ ...row, [key]: value }))),
		[{}],
	)
}

/** Reads and parses the tracked `reason` Markdown matrix fixture. */
export function readReasonMatrix(): Matrix {
	return parseMatrix('reason', readFileSync(new URL('reason.md', MATRIX_DIRECTORY), 'utf8'))
}

/** Converts a typed `ReasonMatrixSubject` into a flat `MatrixSubject` record. */
export function toFlatReasonSubject(subject: ReasonMatrixSubject): MatrixSubject {
	return {
		from: subject.from,
		event: subject.event,
		reasoning: subject.reasoning,
		registered: subject.registered,
		definition: subject.definition,
		bail: subject.bail,
		validate: subject.validate,
		admission: subject.admission,
	}
}

/** Builds a real shaped `Definition` for `reasoning`, or a non-runnable invalid shape. */
export function buildMatrixSubjectDefinition(
	reasoning: Reasoning,
	kind: ReasonDefinitionKind,
): Definition {
	if (kind === 'invalid') {
		return invokeUnchecked<Definition>(Object, Object.assign, [
			{},
			{ reasoning, id: 'bad', name: 'Bad' },
		])
	}
	const shape = objectShape({ x: optionalShape(numberShape()) })
	if (reasoning === 'quantitative') {
		return createQuantitativeDefinition(
			'matrix-quant',
			'Matrix Quantitative',
			[
				createFactorGroup('drivers', 'sum', [
					createFieldFactor('field-x', 'x', { checks: [createCheck('x', 'from', 5)] }),
				]),
			],
			{ shape },
		)
	}
	if (reasoning === 'logical') {
		return createLogicalDefinition(
			'matrix-logical',
			'Matrix Logical',
			[createRule('rule-x', [createAtom('x', 'from', 5)], createAtom('ok', 'equals', true))],
			{ shape },
		)
	}
	if (reasoning === 'symbolic') {
		return createSymbolicDefinition(
			'matrix-symbolic',
			'Matrix Symbolic',
			[
				createEquation(
					'eq-y',
					createVariable('y'),
					createOperation('add', createVariable('x'), createConstant(1)),
					'y',
				),
			],
			{ shape },
		)
	}
	return createDeductiveDefinition(
		'matrix-deductive',
		'Matrix Deductive',
		[],
		[
			createDeduction(
				'see-x',
				[createFact('p-has', 'has', ['x', '?v'])],
				createFact('c-seen', 'seen', ['?v']),
			),
		],
		{ shape },
	)
}

/** Builds a concrete `Subject` payload exercising `SubjectDoor`, `Evaluator`, and `SymbolicState`. */
export function buildAdmissionSubject(admission: ReasonAdmissionKind): Subject {
	if (admission === 'met') return { x: 10 }
	if (admission === 'repaired') return { x: '10' }
	if (admission === 'unmet') return { x: 1 }
	if (admission === 'missing') return {}
	return { x: '10.0' }
}

/** Creates the real or intentionally throwing `ReasonerInterface` for a matrix cell. */
export function createMatrixModeReasoner(
	reasoning: Reasoning,
	throwing: boolean,
): ReasonerInterface {
	if (throwing) {
		return {
			id: `throwing-${reasoning}`,
			reasoning,
			supports: (definition) => definition.reasoning === reasoning,
			validate: () => ({ valid: true, errors: [], warnings: [] }),
			reason: () => {
				throw new Error(`boom-${reasoning}`)
			},
		}
	}
	if (reasoning === 'quantitative') return createQuantitativeReasoner()
	if (reasoning === 'logical') return createLogicalReasoner()
	if (reasoning === 'symbolic') return createSymbolicReasoner()
	return createDeductiveReasoner()
}

/** Creates a real `Reason` instance implementing `@orkestrel/test`'s `MatrixReasonEngine`. */
export function createRealMatrixReasonEngine(): MatrixReasonEngine & { destroy(): void } {
	const logical = createLogicalReasoner()
	const engine = createReason({ reasoners: [logical] })
	return {
		destroy: () => engine.destroy(),
		validate: (definition) =>
			invokeUnchecked<ReturnType<ReasonInterface['validate']>>(engine, engine.validate, [
				definition,
			]),
		reason: (subject, definition) =>
			invokeUnchecked<ReasonResult>(engine, engine.reason, [subject, definition]),
	}
}

/** Drives `SubjectDoor`, `Evaluator`, and `SymbolicState` directly for core unit checks. */
export function probeCorePrimitives(admission: ReasonAdmissionKind): {
	readonly door: 'passed' | 'repaired' | 'blocked'
	readonly state: 'met' | 'unmet' | 'unread' | 'none'
	readonly bound: boolean
} {
	const door = new SubjectDoor()
	const evaluator = new Evaluator()
	const shape = objectShape({ x: optionalShape(numberShape()) })
	const input = buildAdmissionSubject(admission)
	const admitted = door.admit(input, shape)
	if (admitted.subject === undefined) {
		return { door: 'blocked', state: 'none', bound: false }
	}
	const check = evaluator.evaluate(createCheck('x', 'from', 5), admitted.subject)
	const symbolic = new SymbolicState()
	const xValue = admitted.subject.x
	if (typeof xValue === 'number' && Number.isFinite(xValue)) {
		symbolic.set('x', xValue)
	}
	return {
		door: admitted.repairs.length > 0 ? 'repaired' : 'passed',
		state: check.state,
		bound: Object.hasOwn(symbolic.values, 'x'),
	}
}

/** Drives one real `Reason` operation and observes every matrix outcome column. */
export function driveReasonCase(subject: ReasonMatrixSubject): MatrixCase {
	const reasoner = createMatrixModeReasoner(subject.reasoning, subject.definition === 'throwing')
	const engine = createReason({
		bail: subject.bail,
		validate: subject.validate,
		...(subject.registered === 'present' ? { reasoners: [reasoner] } : {}),
	})
	if (subject.from === 'destroyed') {
		engine.destroy()
	}

	const emittedList: string[] = []
	engine.emitter.on('register', () => emittedList.push('register'))
	engine.emitter.on('reason', () => emittedList.push('reason'))
	engine.emitter.on('error', () => emittedList.push('error'))
	engine.emitter.on('destroy', () => emittedList.push('destroy'))

	const def = buildMatrixSubjectDefinition(subject.reasoning, subject.definition)
	const input = buildAdmissionSubject(subject.admission)

	const observed = applyReasonEvent(engine, reasoner, subject, def, input, emittedList)
	engine.destroy()

	return {
		label: JSON.stringify(subject),
		subject: toFlatReasonSubject(subject),
		observed,
	}
}

function applyReasonEvent(
	engine: ReasonInterface,
	reasoner: ReasonerInterface,
	subject: ReasonMatrixSubject,
	def: Definition,
	input: Subject,
	emittedList: readonly string[],
): Readonly<Record<string, MatrixValue>> {
	if (subject.event === 'register') {
		const thrown = captureError(() => engine.register(reasoner))
		return {
			to: engine.emitter.destroyed ? 'destroyed' : 'active',
			registry: thrown === undefined ? 'registered' : 'unchanged',
			emitted: emittedList.at(-1) ?? 'none',
			verdict: thrown === undefined ? 'unused' : 'throws',
			evaluation: 'none',
			door: 'none',
			symbolicState: 'none',
			errorCode: isReasonError(thrown) ? thrown.code : 'none',
		}
	}

	if (subject.event === 'destroy') {
		engine.destroy()
		return {
			to: engine.emitter.destroyed ? 'destroyed' : 'active',
			registry: 'cleared',
			emitted: emittedList.at(-1) ?? 'none',
			verdict: 'unused',
			evaluation: 'none',
			door: 'none',
			symbolicState: 'none',
			errorCode: 'none',
		}
	}

	if (subject.event === 'validate') {
		const outcome = attempt(() => engine.validate(def))
		return {
			to: engine.emitter.destroyed ? 'destroyed' : 'active',
			registry: 'unchanged',
			emitted: emittedList.at(-1) ?? 'none',
			verdict: isSuccess(outcome) ? (outcome.value.valid ? 'ok' : 'refused') : 'throws',
			evaluation: 'none',
			door: 'none',
			symbolicState: 'none',
			errorCode: !isSuccess(outcome) && isReasonError(outcome.error) ? outcome.error.code : 'none',
		}
	}

	return applyReasonRun(engine, subject, def, input, emittedList)
}

function applyReasonRun(
	engine: ReasonInterface,
	subject: ReasonMatrixSubject,
	def: Definition,
	input: Subject,
	emittedList: readonly string[],
): Readonly<Record<string, MatrixValue>> {
	const outcome = attempt(() => engine.reason(input, def))
	const to = engine.emitter.destroyed ? 'destroyed' : 'active'
	const emitted = emittedList.at(-1) ?? 'none'

	if (!isSuccess(outcome)) {
		return {
			to,
			registry: 'unchanged',
			emitted,
			verdict: 'throws',
			evaluation: 'none',
			door: 'none',
			symbolicState: 'none',
			errorCode: isReasonError(outcome.error) ? outcome.error.code : 'REASONER_THROW',
		}
	}

	const result = outcome.value

	return {
		to,
		registry: 'unchanged',
		emitted,
		verdict: result.success ? 'ok' : 'refused',
		evaluation: observeEvaluation(result),
		door: observeDoor(result, subject),
		symbolicState: observeSymbolicState(result, subject),
		errorCode: 'none',
	}
}

function observeEvaluation(result: ReasonResult): 'met' | 'unmet' | 'unread' | 'none' {
	if (result.reasoning === 'logical') return result.conclusion
	if (result.reasoning === 'quantitative') {
		const checkState = result.groups[0]?.factors[0]?.checks?.[0]?.state
		return checkState ?? 'none'
	}
	return 'none'
}

function observeDoor(
	result: ReasonResult,
	subject: ReasonMatrixSubject,
): 'passed' | 'repaired' | 'blocked' | 'none' {
	if (subject.definition !== 'valid') return 'none'
	if (result.repairs.length > 0) return 'repaired'
	if (!result.success && result.faults.some((fault) => Array.isArray(fault.path))) {
		return 'blocked'
	}
	return 'passed'
}

function observeSymbolicState(
	result: ReasonResult,
	subject: ReasonMatrixSubject,
): 'bound' | 'unbound' | 'none' {
	if (result.reasoning !== 'symbolic' || subject.definition !== 'valid') return 'none'
	if (!result.success && result.faults.some((fault) => Array.isArray(fault.path))) return 'none'
	return Object.hasOwn(result.bindings, 'x') ? 'bound' : 'unbound'
}

/** Collects deduplicated real-`Reason` `MatrixCase` observations across all 3,840 subjects. */
export function collectReasonCases(): readonly MatrixCase[] {
	return filterMatrixDistinct(REASON_SUBJECTS.map(driveReasonCase))
}

/** Clones a `Matrix` with selected fields replaced for planted negative controls. */
export function cloneMatrix(
	matrix: Matrix,
	overrides?: Partial<Pick<Matrix, 'question' | 'reading' | 'axes' | 'rows' | 'findings'>>,
): Matrix {
	return {
		...matrix,
		...overrides,
	}
}

/** Returns a cloned `Matrix` with the named row removed. */
export function dropMatrixRow(matrix: Matrix, id: string): Matrix {
	return cloneMatrix(matrix, {
		rows: matrix.rows.filter((row) => row.id !== id),
	})
}

/** Replaces a specific row in a cloned `Matrix` using a row transform callback. */
export function mapMatrixRow(
	matrix: Matrix,
	id: string,
	transform: (row: MatrixRow) => MatrixRow,
): Matrix {
	return cloneMatrix(matrix, {
		rows: matrix.rows.map((row) => (row.id === id ? transform(row) : row)),
	})
}

/** Appends a conflicting duplicate row for `id` with a changed outcome value. */
export function appendMatrixConflict(
	matrix: Matrix,
	id: string,
	outcomeKey: string,
	value: MatrixValue,
): Matrix {
	const base = matrix.rows.find((row) => row.id === id)
	if (base === undefined) throw new Error(`Missing matrix row: ${id}`)
	const duplicate: MatrixRow = {
		...base,
		id: `${matrix.scope}-999`,
		outcomes: base.outcomes.map((outcome) =>
			outcome.key === outcomeKey ? { key: outcome.key, value } : outcome,
		),
	}
	return cloneMatrix(matrix, { rows: [...matrix.rows, duplicate] })
}

/** Marks an existing row as `owed` under `unit` with an optional `today` value. */
export function replaceMatrixOwed(
	matrix: Matrix,
	id: string,
	unit: string,
	today?: MatrixValue,
): Matrix {
	return mapMatrixRow(matrix, id, (row) => ({
		...row,
		state: 'owed',
		unit,
		...(today === undefined ? {} : { today }),
	}))
}

/** Removes an outcome key from a row so `scanMatrixSilent` detects the gap. */
export function replaceMatrixSilent(matrix: Matrix, id: string, outcomeKey: string): Matrix {
	return mapMatrixRow(matrix, id, (row) => ({
		...row,
		outcomes: row.outcomes.filter((outcome) => outcome.key !== outcomeKey),
	}))
}

/** Adds an unreached condition check to a row so `scanMatrixIdle` detects the dead row. */
export function replaceMatrixIdle(
	matrix: Matrix,
	id: string,
	field: string,
	value: MatrixValue,
): Matrix {
	return mapMatrixRow(matrix, id, (row) => ({
		...row,
		checks: [
			...row.checks.filter((check) => check.field !== field),
			{ field, comparison: 'equals', value },
		],
	}))
}

/** Replaces a row's `why` prose so `scanMatrixSpoken` detects ungrounded concepts. */
export function replaceMatrixSpoken(matrix: Matrix, id: string, why: string): Matrix {
	return mapMatrixRow(matrix, id, (row) => ({
		...row,
		why,
	}))
}

/** Overrides the target `to` state on a row so `scanMatrixTransitions` detects illegal exits. */
export function replaceMatrixTarget(matrix: Matrix, id: string, targetState: MatrixValue): Matrix {
	return mapMatrixRow(matrix, id, (row) => ({
		...row,
		outcomes: row.outcomes.map((outcome) =>
			outcome.key === 'to' ? { key: 'to', value: targetState } : outcome,
		),
	}))
}

/** Creates a fresh `ReasonScenarioContext` for sequential `StateScenario` runs. */
export function createReasonScenarioContext(): ReasonScenarioContext {
	const engine = createReason({ reasoners: [createQuantitativeReasoner()] })
	const events = createRecorders<ReasonEventMap, 'register' | 'reason' | 'error' | 'destroy'>(
		engine.emitter,
		['register', 'reason', 'error', 'destroy'],
	)
	return { engine, events }
}

/** Asserts that `context.engine` matches `expectedState`, throwing with detail otherwise. */
export function assertReasonState(
	context: ReasonScenarioContext,
	expectedState: ReasonLifecycleState,
): void {
	const actual: ReasonLifecycleState = context.engine.emitter.destroyed ? 'destroyed' : 'active'
	if (actual !== expectedState) {
		throw new Error(`Expected Reason state ${expectedState}, observed ${actual}`)
	}
}

/** Builds typed `StateScenario` doors covering `active` and `destroyed` transitions. */
export function buildReasonScenarios(): ReadonlyArray<
	StateScenario<ReasonLifecycleState, ReasonMatrixEvent, ReasonScenarioContext>
> {
	return [
		{
			transition: {
				name: 'active registers logical reasoner, validates, and reasons ok while staying active',
				from: 'active',
				event: 'register',
				to: 'active',
			},
			arrange: (context, state) => assertReasonState(context, state),
			act: (context) => {
				const logical = createLogicalReasoner()
				context.engine.register(logical)
				const def = buildMatrixSubjectDefinition('logical', 'valid')
				if (!context.engine.validate(def).valid) {
					throw new Error('Expected logical definition to validate')
				}
				const result = context.engine.reason({ x: 10 }, def)
				if (!result.success) throw new Error('Expected logical run to succeed')
			},
			assert: (context, state) => {
				assertReasonState(context, state)
				if (context.events.register.count !== 1 || context.events.reason.count !== 1) {
					throw new Error('Expected one register and one reason event')
				}
				context.engine.destroy()
			},
		},
		{
			transition: {
				name: 'active transitions to destroyed on destroy and clears registered reasoners',
				from: 'active',
				event: 'destroy',
				to: 'destroyed',
			},
			arrange: (context, state) => assertReasonState(context, state),
			act: (context) => {
				context.engine.destroy()
			},
			assert: (context, state) => {
				assertReasonState(context, state)
				if (context.events.destroy.count !== 1) {
					throw new Error('Expected destroy event to fire once')
				}
			},
		},
		{
			transition: {
				name: 'destroyed stays destroyed and refuses register, validate, and reason with DESTROYED',
				from: 'destroyed',
				event: 'reason',
				to: 'destroyed',
			},
			arrange: (context, state) => {
				context.engine.destroy()
				assertReasonState(context, state)
			},
			act: (context) => {
				const def = buildMatrixSubjectDefinition('quantitative', 'valid')
				const err = captureError(() => context.engine.reason({ x: 10 }, def))
				if (!isReasonError(err) || err.code !== 'DESTROYED') {
					throw new Error('Expected DESTROYED error on destroyed engine')
				}
			},
			assert: (context, state) => {
				assertReasonState(context, state)
				if (context.events.destroy.count !== 1 || context.events.reason.count !== 0) {
					throw new Error('Expected destroyed state to stay closed without reason emissions')
				}
			},
		},
	]
}
