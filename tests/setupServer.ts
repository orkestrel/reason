import { readFileSync } from 'node:fs'
import type {
	Matrix,
	MatrixCase,
	MatrixReasonEngine,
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
	buildMatrixSubjects,
	captureError,
	createRecorders,
	filterMatrixDistinct,
	invokeUnchecked,
	parseMatrix,
	resolveRoot,
} from '@orkestrel/test'
import { attempt, isSuccess, numberShape, objectShape, optionalShape } from '@orkestrel/contract'
import {
	computeConformalCeiling,
	createAtom,
	createCheck,
	createConstant,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createDriftMonitor,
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
	scanOutliers,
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

/** Names the observable phase of a `DriftMonitor` in `driftMonitor.md`. */
export type DriftMonitorMatrixPhase = 'warmup' | 'stable' | 'shifted'

/** Names the `DriftMonitor` operation evaluated in `driftMonitor.md`. */
export type DriftMonitorMatrixEvent = 'observe' | 'clear'

/** Names the input class supplied to `DriftMonitor.observe` or `clear`. */
export type DriftMonitorMatrixInput = 'valid' | 'negativeZero' | 'nonFinite' | 'none'

/** Names the warmup/CUSUM excursion class in `driftMonitor.md`. */
export type DriftMonitorMatrixExcursion = 'none' | 'warmupEnd' | 'within' | 'above' | 'below'

/** Holds one flat subject evaluated against `tests/fixtures/matrices/driftMonitor.md`. */
export interface DriftMonitorMatrixSubject {
	readonly phase: DriftMonitorMatrixPhase
	readonly event: DriftMonitorMatrixEvent
	readonly input: DriftMonitorMatrixInput
	readonly excursion: DriftMonitorMatrixExcursion
}

/** Lists every `DriftMonitor` phase covered by `driftMonitor.md`. */
export const DRIFT_MONITOR_PHASES: readonly DriftMonitorMatrixPhase[] = Object.freeze([
	'warmup',
	'stable',
	'shifted',
])

/** Lists every `DriftMonitor` event covered by `driftMonitor.md`. */
export const DRIFT_MONITOR_EVENTS: readonly DriftMonitorMatrixEvent[] = Object.freeze([
	'observe',
	'clear',
])

/** Lists every `DriftMonitor` input class covered by `driftMonitor.md`. */
export const DRIFT_MONITOR_INPUTS: readonly DriftMonitorMatrixInput[] = Object.freeze([
	'valid',
	'negativeZero',
	'nonFinite',
])

/** Lists every `DriftMonitor` excursion class covered by `driftMonitor.md`. */
export const DRIFT_MONITOR_EXCURSIONS: readonly DriftMonitorMatrixExcursion[] = Object.freeze([
	'none',
	'warmupEnd',
	'within',
	'above',
	'below',
])

/** Lists prose-grounding patterns verified by `scanMatrixSpoken` over `driftMonitor.md`. */
export const DRIFT_MONITOR_SPOKEN: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[/\bwarmupEnd\b/i, ['excursion']],
	[/\bnonFinite\b/i, ['input']],
	[/\bnegativeZero\b/i, ['input']],
	[/\bthreshold\b|\babove\b|\bbelow\b|\bwithin\b/i, ['excursion']],
	[/\bclearing\b/i, ['event']],
	[/\bwarmup\b|\bstable\b|\bshifted\b/i, ['phase']],
])

/** Lists the live `DriftMonitor` subjects reaching every active row of `driftMonitor.md`. */
export const DRIFT_MONITOR_SUBJECTS: readonly DriftMonitorMatrixSubject[] = Object.freeze([
	{ phase: 'warmup', event: 'observe', input: 'valid', excursion: 'none' },
	{ phase: 'warmup', event: 'observe', input: 'negativeZero', excursion: 'none' },
	{ phase: 'warmup', event: 'observe', input: 'valid', excursion: 'warmupEnd' },
	{ phase: 'warmup', event: 'observe', input: 'negativeZero', excursion: 'warmupEnd' },
	{ phase: 'warmup', event: 'observe', input: 'nonFinite', excursion: 'none' },
	{ phase: 'stable', event: 'observe', input: 'valid', excursion: 'within' },
	{ phase: 'stable', event: 'observe', input: 'negativeZero', excursion: 'within' },
	{ phase: 'stable', event: 'observe', input: 'valid', excursion: 'above' },
	{ phase: 'stable', event: 'observe', input: 'valid', excursion: 'below' },
	{ phase: 'stable', event: 'observe', input: 'nonFinite', excursion: 'none' },
	{ phase: 'shifted', event: 'observe', input: 'valid', excursion: 'above' },
	{ phase: 'shifted', event: 'observe', input: 'nonFinite', excursion: 'none' },
	{ phase: 'warmup', event: 'clear', input: 'none', excursion: 'none' },
	{ phase: 'stable', event: 'clear', input: 'none', excursion: 'none' },
	{ phase: 'shifted', event: 'clear', input: 'none', excursion: 'none' },
])

/** Reads `tests/fixtures/matrices/driftMonitor.md` through `parseMatrix`. */
export function readDriftMonitorMatrix(): Matrix {
	return parseMatrix(
		'driftMonitor',
		readFileSync(new URL('driftMonitor.md', MATRIX_DIRECTORY), 'utf8'),
	)
}

/** Projects one typed `DriftMonitorMatrixSubject` into a flat `MatrixSubject`. */
export function toFlatDriftMonitorSubject(subject: DriftMonitorMatrixSubject): MatrixSubject {
	return {
		phase: subject.phase,
		event: subject.event,
		input: subject.input,
		excursion: subject.excursion,
	}
}

/** Drives a real `DriftMonitor` instance for one `DriftMonitorMatrixSubject`. */
export function driveDriftMonitorCase(subject: DriftMonitorMatrixSubject): MatrixCase {
	const monitor = createDriftMonitor({ warmup: 2, threshold: 3, allowance: 0.5 })
	if (subject.phase === 'warmup') {
		if (subject.excursion === 'warmupEnd') monitor.observe(1)
	} else {
		monitor.observe(0)
		monitor.observe(2)
		if (subject.phase === 'shifted') monitor.observe(100)
	}
	const result = attempt(() => {
		if (subject.event === 'clear') {
			monitor.clear()
			return
		}
		if (subject.input === 'nonFinite') {
			monitor.observe(Number.NaN)
			return
		}
		if (subject.input === 'negativeZero') {
			monitor.observe(-0)
			return
		}
		if (subject.excursion === 'above') {
			monitor.observe(100)
			return
		}
		if (subject.excursion === 'below') {
			monitor.observe(-100)
			return
		}
		monitor.observe(1)
	})
	const errorCode = isSuccess(result)
		? 'ok'
		: isReasonError(result.error)
			? result.error.code
			: 'unknown'
	const count = monitor.count
	const baseline = count >= 2 ? 'locked' : 'open'
	const status = monitor.status
	const to: DriftMonitorMatrixPhase =
		baseline === 'open' ? 'warmup' : status === 'shifted' ? 'shifted' : 'stable'
	return {
		subject: toFlatDriftMonitorSubject(subject),
		observed: { to, baseline, status, errorCode },
	}
}

/** Collects all live `DriftMonitor` matrix cases for `driftMonitor.md`. */
export function collectDriftMonitorCases(): readonly MatrixCase[] {
	return filterMatrixDistinct(DRIFT_MONITOR_SUBJECTS.map(driveDriftMonitorCase))
}

/** Names the input element class in `robustStats.md`. */
export type RobustStatsInput = 'valid' | 'negativeZero' | 'nonFinite'

/** Names the option validity class in `robustStats.md`. */
export type RobustStatsOptionState = 'valid' | 'invalid'

/** Names the sample length class in `robustStats.md`. */
export type RobustStatsLength = 'underThree' | 'atLeastThree'

/** Names the MAD dispersion class in `robustStats.md`. */
export type RobustStatsMad = 'zero' | 'positive'

/** Names the explicit floor option class in `robustStats.md`. */
export type RobustStatsFloor = 'zero' | 'positive'

/** Names the largest modified-z excursion class in `robustStats.md`. */
export type RobustStatsExcursion = 'none' | 'within' | 'above'

/** Holds one flat subject evaluated against `tests/fixtures/matrices/robustStats.md`. */
export interface RobustStatsMatrixSubject {
	readonly input: RobustStatsInput
	readonly options: RobustStatsOptionState
	readonly length: RobustStatsLength
	readonly mad: RobustStatsMad
	readonly floor: RobustStatsFloor
	readonly excursion: RobustStatsExcursion
}

/** Lists every `input` class covered by `robustStats.md`. */
export const ROBUST_STATS_INPUTS: readonly RobustStatsInput[] = Object.freeze([
	'valid',
	'negativeZero',
	'nonFinite',
])

/** Lists every `options` class covered by `robustStats.md`. */
export const ROBUST_STATS_OPTIONS: readonly RobustStatsOptionState[] = Object.freeze([
	'valid',
	'invalid',
])

/** Lists every `length` class covered by `robustStats.md`. */
export const ROBUST_STATS_LENGTHS: readonly RobustStatsLength[] = Object.freeze([
	'underThree',
	'atLeastThree',
])

/** Lists every `mad` class covered by `robustStats.md`. */
export const ROBUST_STATS_MADS: readonly RobustStatsMad[] = Object.freeze(['zero', 'positive'])

/** Lists every `floor` class covered by `robustStats.md`. */
export const ROBUST_STATS_FLOORS: readonly RobustStatsFloor[] = Object.freeze(['zero', 'positive'])

/** Lists every `excursion` class covered by `robustStats.md`. */
export const ROBUST_STATS_EXCURSIONS: readonly RobustStatsExcursion[] = Object.freeze([
	'none',
	'within',
	'above',
])

/** Lists prose-grounding patterns verified by `scanMatrixSpoken` over `robustStats.md`. */
export const ROBUST_STATS_SPOKEN: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[/\bnonFinite\b/i, ['input']],
	[/\bnegativeZero\b/i, ['input']],
	[/\bcutoff\b|\binvalid\b/i, ['options']],
	[/\bunderThree\b|\batLeastThree\b/i, ['length']],
	[/\bmad\b/i, ['mad']],
	[/\bfloor\b/i, ['floor']],
	[/\bexcursion\b|\bwithin\b|\babove\b/i, ['excursion']],
])

/** Lists live `scanOutliers` subjects reaching every active row of `robustStats.md`. */
export const ROBUST_STATS_SUBJECTS: readonly RobustStatsMatrixSubject[] = Object.freeze([
	{
		input: 'valid',
		options: 'invalid',
		length: 'atLeastThree',
		mad: 'positive',
		floor: 'zero',
		excursion: 'none',
	},
	{
		input: 'nonFinite',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'positive',
		floor: 'zero',
		excursion: 'none',
	},
	{
		input: 'valid',
		options: 'valid',
		length: 'underThree',
		mad: 'zero',
		floor: 'zero',
		excursion: 'none',
	},
	{
		input: 'negativeZero',
		options: 'valid',
		length: 'underThree',
		mad: 'zero',
		floor: 'zero',
		excursion: 'none',
	},
	{
		input: 'valid',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'zero',
		floor: 'zero',
		excursion: 'none',
	},
	{
		input: 'negativeZero',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'zero',
		floor: 'zero',
		excursion: 'none',
	},
	{
		input: 'valid',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'zero',
		floor: 'positive',
		excursion: 'within',
	},
	{
		input: 'negativeZero',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'zero',
		floor: 'positive',
		excursion: 'within',
	},
	{
		input: 'valid',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'zero',
		floor: 'positive',
		excursion: 'above',
	},
	{
		input: 'valid',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'positive',
		floor: 'zero',
		excursion: 'within',
	},
	{
		input: 'negativeZero',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'positive',
		floor: 'zero',
		excursion: 'within',
	},
	{
		input: 'valid',
		options: 'valid',
		length: 'atLeastThree',
		mad: 'positive',
		floor: 'zero',
		excursion: 'above',
	},
])

/** Reads `tests/fixtures/matrices/robustStats.md` through `parseMatrix`. */
export function readRobustStatsMatrix(): Matrix {
	return parseMatrix(
		'robustStats',
		readFileSync(new URL('robustStats.md', MATRIX_DIRECTORY), 'utf8'),
	)
}

/** Projects one typed `RobustStatsMatrixSubject` into a flat `MatrixSubject`. */
export function toFlatRobustStatsSubject(subject: RobustStatsMatrixSubject): MatrixSubject {
	return {
		input: subject.input,
		options: subject.options,
		length: subject.length,
		mad: subject.mad,
		floor: subject.floor,
		excursion: subject.excursion,
	}
}

/** Builds concrete sample values and options driving real `scanOutliers`. */
export function driveRobustStatsCase(subject: RobustStatsMatrixSubject): MatrixCase {
	const values: number[] =
		subject.length === 'underThree'
			? subject.input === 'nonFinite'
				? [Number.NaN, 1]
				: subject.input === 'negativeZero'
					? [-0, 1]
					: [1, 2]
			: subject.input === 'nonFinite'
				? [1, Number.POSITIVE_INFINITY, 3]
				: subject.mad === 'zero'
					? subject.excursion === 'above'
						? [5, 5, 5, 5, 20]
						: subject.input === 'negativeZero'
							? [-0, -0, -0, -0, -0]
							: [5, 5, 5, 5, 5]
					: subject.excursion === 'above'
						? [1, 2, 3, 4, 100]
						: subject.input === 'negativeZero'
							? [-1, -0, 1, 2, -2]
							: [1, 2, 3, 4, 5]
	const options =
		subject.options === 'invalid'
			? { cutoff: 0 }
			: subject.floor === 'positive'
				? { cutoff: 3.5, floor: 1 }
				: { cutoff: 3.5, floor: 0 }
	const call = attempt(() => scanOutliers(values, options))
	if (!isSuccess(call)) {
		const errorCode = isReasonError(call.error) ? call.error.code : 'unknown'
		return {
			subject: toFlatRobustStatsSubject(subject),
			observed: { outcome: 'threw', spread: 'none', flagged: 'none', errorCode },
		}
	}
	const scan = call.value
	if (scan === undefined) {
		return {
			subject: toFlatRobustStatsSubject(subject),
			observed: { outcome: 'undefined', spread: 'none', flagged: 'none', errorCode: 'ok' },
		}
	}
	const outcome = scan.spread === 0 ? 'degenerate' : 'scored'
	const spread = scan.spread === 0 ? 'zero' : 'positive'
	const flagged = scan.indices.length === 0 ? 'empty' : 'present'
	return {
		subject: toFlatRobustStatsSubject(subject),
		observed: { outcome, spread, flagged, errorCode: 'ok' },
	}
}

/** Collects all live `scanOutliers` matrix cases for `robustStats.md`. */
export function collectRobustStatsCases(): readonly MatrixCase[] {
	return filterMatrixDistinct(ROBUST_STATS_SUBJECTS.map(driveRobustStatsCase))
}

/** Names the points array validity class in `conformalCeiling.md`. */
export type ConformalCeilingPoints = 'valid' | 'invalid'

/** Names the alpha validity class in `conformalCeiling.md`. */
export type ConformalCeilingAlpha = 'valid' | 'invalid'

/** Names the negative count class in `conformalCeiling.md`. */
export type ConformalCeilingNegatives = 'empty' | 'insufficient' | 'sufficient'

/** Names the tie class in `conformalCeiling.md`. */
export type ConformalCeilingTies = 'none' | 'atCeiling'

/** Names the score-to-ceiling relation in `conformalCeiling.md`. */
export type ConformalCeilingRelation = 'none' | 'belowOrEqual' | 'above'

/** Holds one flat subject evaluated against `tests/fixtures/matrices/conformalCeiling.md`. */
export interface ConformalCeilingMatrixSubject {
	readonly points: ConformalCeilingPoints
	readonly alpha: ConformalCeilingAlpha
	readonly negatives: ConformalCeilingNegatives
	readonly ties: ConformalCeilingTies
	readonly relation: ConformalCeilingRelation
}

/** Lists every `points` class covered by `conformalCeiling.md`. */
export const CONFORMAL_CEILING_POINTS: readonly ConformalCeilingPoints[] = Object.freeze([
	'valid',
	'invalid',
])

/** Lists every `alpha` class covered by `conformalCeiling.md`. */
export const CONFORMAL_CEILING_ALPHAS: readonly ConformalCeilingAlpha[] = Object.freeze([
	'valid',
	'invalid',
])

/** Lists every `negatives` class covered by `conformalCeiling.md`. */
export const CONFORMAL_CEILING_NEGATIVES: readonly ConformalCeilingNegatives[] = Object.freeze([
	'empty',
	'insufficient',
	'sufficient',
])

/** Lists every `ties` class covered by `conformalCeiling.md`. */
export const CONFORMAL_CEILING_TIES: readonly ConformalCeilingTies[] = Object.freeze([
	'none',
	'atCeiling',
])

/** Lists every `relation` class covered by `conformalCeiling.md`. */
export const CONFORMAL_CEILING_RELATIONS: readonly ConformalCeilingRelation[] = Object.freeze([
	'none',
	'belowOrEqual',
	'above',
])

/** Lists prose-grounding patterns verified by `scanMatrixSpoken` over `conformalCeiling.md`. */
export const CONFORMAL_CEILING_SPOKEN: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[/\binvalid\b/i, ['points', 'alpha']],
	[/\bempty\b|\binsufficient\b|\bsufficient\b/i, ['negatives']],
	[/\bnone\b|\batCeiling\b/i, ['ties']],
	[/\bbelowOrEqual\b|\babove\b/i, ['relation']],
])

/** Lists live `computeConformalCeiling` subjects reaching every active row of `conformalCeiling.md`. */
export const CONFORMAL_CEILING_SUBJECTS: readonly ConformalCeilingMatrixSubject[] = Object.freeze([
	{ points: 'invalid', alpha: 'valid', negatives: 'sufficient', ties: 'none', relation: 'none' },
	{ points: 'valid', alpha: 'invalid', negatives: 'sufficient', ties: 'none', relation: 'none' },
	{ points: 'valid', alpha: 'valid', negatives: 'empty', ties: 'none', relation: 'none' },
	{ points: 'valid', alpha: 'valid', negatives: 'insufficient', ties: 'none', relation: 'none' },
	{
		points: 'valid',
		alpha: 'valid',
		negatives: 'sufficient',
		ties: 'none',
		relation: 'belowOrEqual',
	},
	{
		points: 'valid',
		alpha: 'valid',
		negatives: 'sufficient',
		ties: 'atCeiling',
		relation: 'belowOrEqual',
	},
	{ points: 'valid', alpha: 'valid', negatives: 'sufficient', ties: 'none', relation: 'above' },
	{
		points: 'valid',
		alpha: 'valid',
		negatives: 'sufficient',
		ties: 'atCeiling',
		relation: 'above',
	},
])

/** Reads `tests/fixtures/matrices/conformalCeiling.md` through `parseMatrix`. */
export function readConformalCeilingMatrix(): Matrix {
	return parseMatrix(
		'conformalCeiling',
		readFileSync(new URL('conformalCeiling.md', MATRIX_DIRECTORY), 'utf8'),
	)
}

/** Projects one typed `ConformalCeilingMatrixSubject` into a flat `MatrixSubject`. */
export function toFlatConformalCeilingSubject(
	subject: ConformalCeilingMatrixSubject,
): MatrixSubject {
	return {
		points: subject.points,
		alpha: subject.alpha,
		negatives: subject.negatives,
		ties: subject.ties,
		relation: subject.relation,
	}
}

/** Builds concrete points and alpha driving real `computeConformalCeiling`. */
export function driveConformalCeilingCase(subject: ConformalCeilingMatrixSubject): MatrixCase {
	const points =
		subject.points === 'invalid'
			? [{ score: Number.NaN, outcome: 0 }]
			: subject.negatives === 'empty'
				? [{ score: 0.9, outcome: 1 }]
				: subject.negatives === 'insufficient'
					? [0.1, 0.2, 0.3, 0.4, 0.5].map((score) => ({ score, outcome: 0 }))
					: subject.ties === 'atCeiling'
						? [0.1, 0.2, 0.3, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5].map((score) => ({ score, outcome: 0 }))
						: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((score) => ({ score, outcome: 0 }))
	const alpha = subject.alpha === 'invalid' ? 0 : 0.1
	const call = attempt(() => invokeUnchecked(undefined, computeConformalCeiling, [points, alpha]))
	if (!isSuccess(call)) {
		const errorCode = isReasonError(call.error) ? call.error.code : 'unknown'
		return {
			subject: toFlatConformalCeilingSubject(subject),
			observed: { ceiling: 'none', decision: 'none', errorCode },
		}
	}
	const ceilingValue = typeof call.value === 'number' ? call.value : Number.POSITIVE_INFINITY
	const ceiling = Number.isFinite(ceilingValue) ? 'finite' : 'infinity'
	const probeScore =
		subject.relation === 'above'
			? ceilingValue + 0.05
			: subject.relation === 'belowOrEqual'
				? ceilingValue
				: 0.99
	const decision = probeScore > ceilingValue ? 'admit' : 'escalate'
	return {
		subject: toFlatConformalCeilingSubject(subject),
		observed: { ceiling, decision, errorCode: 'ok' },
	}
}

/** Collects all live `computeConformalCeiling` matrix cases for `conformalCeiling.md`. */
export function collectConformalCeilingCases(): readonly MatrixCase[] {
	return filterMatrixDistinct(CONFORMAL_CEILING_SUBJECTS.map(driveConformalCeilingCase))
}
