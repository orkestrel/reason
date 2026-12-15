import {
	AGE_DEFINITION,
	LOGICAL_DEFINITION,
	REASON_EVENTS,
	type ReasonEvent,
	createStringThrower,
	createMismatchedReasoner,
	conditional,
	REAL_FAILURE_REASONER,
	createRecordedReasoner,
	createReasonDestroyedCalls as createDestroyedCalls,
	runDefinitionScale,
	runSubjectScale,
	buildStaticDefinition,
	createThrowingReasoner,
	deepFreeze,
	expectLogical,
	expectQuantitative,
	sequence,
} from '../../setup.js'
import type { Definition, ReasonEventMap, Reasoning, ReasonValidationResult } from '@src/core'
import { attempt, isContractError } from '@orkestrel/contract'
import {
	createDefinitionBuilder,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createLogicalDefinition,
	createLogicalReasoner,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createSubjectBuilder,
	createSymbolicDefinition,
	createSymbolicReasoner,
	isReasonError,
	Reason,
	ReasonError,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	captureError,
	createRecorder,
	createRecorders,
	invokeUnchecked,
	roundTripJSON,
} from '@orkestrel/test'

// `Reason` orchestrator behavior — the registry (one reasoner per reasoning,
// re-registration replaces, fresh-array snapshots), dispatch by
// `definition.reasoning` with the four coded `ReasonError`s (MISSING / INVALID
// bypass bail and emit nothing; MISMATCH surfaces from a reasoner; DESTROYED
// gates every method after destroy), the `bail` / `validate` policies, ordered
// batch dispatch, and the emitter surface (register / reason / error / destroy
// plus the `on` hooks and the `error` listener-error handler).
// `isReasonError` narrowing is pinned here (errors.ts carries no test file of
// its own). Real reasoners plus the shared scripted throwing reasoner — no
// mocks.

// A quantitative definition reading the subject's age on top of base 100.

// A one-rule forward chain: active === true concludes result === true.

// The ReasonEventMap names recorded across the emitter tests. `createRecorders` takes
// its event union as an explicit type argument, so the list carries a matching alias.

describe('Reason — constructor', () => {
	it('starts empty with no options', () => {
		expect(new Reason().reasoners()).toEqual([])
	})

	it('seeds the registry from options.reasoners', () => {
		const reason = new Reason({
			reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
		})
		expect(reason.reasoners()).toHaveLength(2)
		expect(reason.supports('quantitative')).toBe(true)
		expect(reason.supports('logical')).toBe(true)
	})

	it('prefers a later same-reasoning entry in constructor options', () => {
		const first = createQuantitativeReasoner({ id: 'first' })
		const second = createQuantitativeReasoner({ id: 'second' })
		const reason = new Reason({ reasoners: [first, second] })
		expect(reason.reasoners()).toHaveLength(1)
		expect(reason.reasoner('quantitative')).toBe(second)
	})

	it('rejects unknown and malformed options through resolveOptions', () => {
		expect(() => new Reason(undefined)).not.toThrow()

		for (const badOptions of [
			null,
			{ trace: false },
			{ bogus: true },
			{ bail: 'yes' },
			{ validate: 0 },
			{ reasoners: [{}] },
			{ reasoners: 'quantitative' },
			{ on: 'bad' },
			{ on: [] },
			{ error: 'bad' },
		]) {
			const error = captureError(() =>
				invokeUnchecked<Reason>(Reason, (input: unknown) => Reflect.construct(Reason, [input]), [
					badOptions,
				]),
			)
			expect(isContractError(error)).toBe(true)
		}
	})
})

describe('Reason — registry', () => {
	it('replaces the earlier reasoner when registering a duplicate reasoning', () => {
		const reason = createReason()
		const first = createQuantitativeReasoner({ id: 'first' })
		const second = createQuantitativeReasoner({ id: 'second' })
		reason.register(first)
		reason.register(second)
		expect(reason.reasoners()).toHaveLength(1)
		expect(reason.reasoner('quantitative')).toBe(second)
	})

	it('returns undefined from reasoner() when unregistered', () => {
		expect(createReason().reasoner('quantitative')).toBeUndefined()
	})

	it('returns a fresh array snapshot from reasoners() on each call', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const first = reason.reasoners()
		const second = reason.reasoners()
		expect(first).not.toBe(second)
		expect(first).toEqual(second)
	})
})

describe('Reason — validate', () => {
	it.each<[string, unknown]>([
		['null', null],
		['undefined', undefined],
		['a symbol', Symbol('definition')],
		['a symbol reasoning', { reasoning: Symbol('x') }],
		['a null-prototype record', Object.create(null)],
	])('refuses %s without throwing on unchecked access or coercion', (_label, definition) => {
		const reason = createReason({ reasoners: [createLogicalReasoner()] })
		const validation = invokeUnchecked<ReasonValidationResult>(reason, reason.validate, [
			definition,
		])
		expect(validation.valid).toBe(false)
		expect(validation.errors.length).toBeGreaterThan(0)
		expect(validation.warnings).toEqual([])
		reason.destroy()
	})

	it('delegates to the registered reasoner', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const validation = reason.validate(buildStaticDefinition())
		expect(validation.valid).toBe(true)
		expect(validation.errors).toEqual([])
	})

	it('reports a missing reasoner as an invalid result rather than throwing', () => {
		const validation = createReason().validate(buildStaticDefinition())
		expect(validation.valid).toBe(false)
		expect(validation.errors).toContain('No reasoner registered for reasoning "quantitative"')
	})

	it('delegates validate directly without caching stateful custom reasoners or mangling custom results', () => {
		const calls = createRecorder<[Definition]>()
		const gate = { allow: false }
		const reason = createReason({
			reasoners: [
				{
					id: 'stateful-custom',
					reasoning: 'quantitative',
					supports: (definition) => definition.reasoning === 'quantitative',
					validate: (definition) => {
						calls.handler(definition)
						return {
							valid: gate.allow,
							errors: gate.allow ? [] : ['blocked until allowed'],
							warnings: [],
						}
					},
					reason: () => ({
						reasoning: 'quantitative',
						value: 1,
						groups: [],
						count: 0,
						success: true,
						trace: [],
						refusals: [],
						faults: [],
						repairs: [],
						defaulted: [],
					}),
				},
			],
		})
		const frozenDef = deepFreeze(buildStaticDefinition('stateful-def', 5))

		expect(reason.validate(frozenDef)).toEqual({
			valid: false,
			errors: ['blocked until allowed'],
			warnings: [],
		})
		gate.allow = true
		expect(reason.validate(frozenDef)).toEqual({
			valid: true,
			errors: [],
			warnings: [],
		})
		expect(calls.count).toBe(2)

		const baseCustom: ReasonValidationResult = {
			valid: false,
			errors: [],
			warnings: [],
		}
		const customResult = Object.freeze(
			Object.defineProperties(baseCustom, {
				errors: { value: 42, enumerable: true },
				source: { value: 'foreign-custom', enumerable: true },
			}),
		)
		const foreignReason = createReason({
			reasoners: [
				{
					id: 'foreign-custom',
					reasoning: 'quantitative',
					supports: (definition) => definition.reasoning === 'quantitative',
					validate: () => customResult,
					reason: () => ({
						reasoning: 'quantitative',
						value: 0,
						groups: [],
						count: 0,
						success: false,
						trace: [],
						refusals: [],
						faults: [],
						repairs: [],
						defaulted: [],
					}),
				},
			],
		})
		expect(foreignReason.validate(frozenDef)).toBe(customResult)
	})

	it('isolates validated identity tracking per reasoner and invalidates on register', () => {
		const firstValidations = createRecorder<[Definition]>()
		const secondValidations = createRecorder<[Definition]>()
		const firstReasoner = createRecordedReasoner(firstValidations)
		const reason = createReason({ reasoners: [firstReasoner], validate: true })
		const frozenDef = deepFreeze(buildStaticDefinition('cached-def', 5))

		const batch = reason.reason([{}, {}], frozenDef)
		const firstBatch = batch[0]
		if (firstBatch === undefined) throw new Error('expected first batch result')
		expect(expectQuantitative(firstBatch).success).toBe(true)
		expect(firstValidations.count).toBe(1)

		reason.register({
			id: 'strict-custom',
			reasoning: 'quantitative',
			supports: (definition) => definition.reasoning === 'quantitative',
			validate: (definition) => {
				secondValidations.handler(definition)
				return { valid: false, errors: ['rejected by replacement reasoner'], warnings: [] }
			},
			reason: () => ({
				reasoning: 'quantitative',
				value: 0,
				groups: [],
				count: 0,
				success: false,
				trace: [],
				refusals: [],
				faults: [],
				repairs: [],
				defaulted: [],
			}),
		})

		const error = captureError(() => reason.reason({}, frozenDef))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('INVALID')
		expect(error.message).toContain('rejected by replacement reasoner')
		expect(secondValidations.count).toBe(1)

		reason.register(firstReasoner)
		expect(expectQuantitative(reason.reason({}, frozenDef)).success).toBe(true)
		expect(firstValidations.count).toBe(1)
	})
})

describe('Reason — reason (dispatch)', () => {
	it('dispatches a quantitative definition (base 100 + age 25 = 125)', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const result = expectQuantitative(reason.reason({ age: 25 }, AGE_DEFINITION))
		expect(result.success).toBe(true)
		expect(result.value).toBe(125)
	})

	it('dispatches a logical definition', () => {
		const reason = createReason({ reasoners: [createLogicalReasoner()] })
		const result = expectLogical(reason.reason({ active: true }, LOGICAL_DEFINITION))
		expect(result.success).toBe(true)
		expect(result.conclusion).toBe('met')
	})

	it('maps a batch subject array to an order-preserving result array', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const results = reason.reason([{ age: 10 }, { age: 20 }, { age: 30 }], AGE_DEFINITION)
		expect(results).toHaveLength(3)
		expect(results.map((result) => expectQuantitative(result).value)).toEqual([110, 120, 130])
	})

	it('returns [] for an empty batch while bypassing MISSING and events', () => {
		const reason = createReason() // empty registry — a single dispatch would throw MISSING
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const results = reason.reason([], buildStaticDefinition())
		expect(results).toEqual([])
		expect(events.reason.count).toBe(0)
		expect(events.error.count).toBe(0)
	})

	it('throws MISSING ReasonError with context when no reasoner is registered', () => {
		const error = captureError(() => createReason().reason({}, buildStaticDefinition('orphan')))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.name).toBe('ReasonError')
		expect(error.code).toBe('MISSING')
		expect(error.message).toBe('No reasoner registered for reasoning "quantitative"')
		expect(error.context).toEqual({ definition: 'orphan', reasoning: 'quantitative' })
	})
})

describe('Reason — options (validate / bail)', () => {
	// A shape-valid definition the quantitative reasoner's validate() rejects.
	const invalid = createQuantitativeDefinition('invalid', 'Invalid', [])

	it('throws INVALID ReasonError pre-run with context when validate is true', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()], validate: true })
		const error = captureError(() => reason.reason({}, invalid))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('INVALID')
		expect(error.message).toContain('Validation failed')
		expect(error.message).toContain('Definition must have at least one group')
		expect(error.context).toEqual({ definition: 'invalid', reasoning: 'quantitative' })
	})

	it('defaults validate to true and refuses an invalid definition', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const error = captureError(() => reason.reason({}, invalid))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('INVALID')
	})

	it('runs with validate false and still refuses the invalid definition inside the reasoner', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()], validate: false })
		const result = expectQuantitative(reason.reason({}, invalid))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})

	it('refuses a definition with a null rule as INVALID rather than a TypeError', () => {
		const reason = createReason({ reasoners: [createLogicalReasoner()] })
		const error = captureError(() =>
			invokeUnchecked<unknown>(reason, reason.reason, [
				{},
				{ reasoning: 'logical', id: 'd', name: 'd', strategy: 'forward', rules: [null] },
			]),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('INVALID')
		expect(error.message).toContain('Rule at index 0 is malformed')
	})

	it('rethrows reasoner throws untouched under default bail true', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner('boom')] })
		const error = captureError(() => reason.reason({}, buildStaticDefinition()))
		expect(error).toBeInstanceOf(Error)
		expect(isReasonError(error)).toBe(false)
		if (!(error instanceof Error)) throw new Error('expected an Error')
		expect(error.message).toBe('boom')
	})

	it('converts a reasoner throw into a typed failure result when bail is false', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner('boom')], bail: false })
		const result = expectQuantitative(reason.reason({}, buildStaticDefinition()))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'boom' }])
		expect(result.value).toBe(0)
		expect(result.groups).toEqual([])
		expect(result.count).toBe(0)
		expect(result.trace).toEqual([])
	})

	it('shapes failure results per reasoning for logical, symbolic, and deductive when bail is false', () => {
		const logical = createReason({
			reasoners: [createThrowingReasoner('boom', 'logical')],
			bail: false,
		})
		expect(logical.reason({}, createLogicalDefinition('d', 'd', []))).toEqual({
			reasoning: 'logical',
			conclusion: 'unread',
			rules: [],
			count: 0,
			derived: {},
			success: false,
			trace: [],
			refusals: [{ cause: 'thrown', message: 'boom' }],
			faults: [],
			repairs: [],
			defaulted: [],
		})

		const symbolic = createReason({
			reasoners: [createThrowingReasoner('boom', 'symbolic')],
			bail: false,
		})
		expect(symbolic.reason({}, createSymbolicDefinition('d', 'd', []))).toEqual({
			reasoning: 'symbolic',
			solutions: {},
			bindings: {},
			success: false,
			trace: [],
			refusals: [{ cause: 'thrown', message: 'boom' }],
			faults: [],
			repairs: [],
			defaulted: [],
		})

		const deductive = createReason({
			reasoners: [createThrowingReasoner('boom', 'deductive')],
			bail: false,
		})
		const result = deductive.reason({}, createDeductiveDefinition('d', 'd', [], []))
		expect(result).toEqual({
			reasoning: 'deductive',
			derived: [],
			success: false,
			trace: [],
			refusals: [{ cause: 'thrown', message: 'boom' }],
			faults: [],
			repairs: [],
			defaulted: [],
		})
		// The proof key is genuinely ABSENT, not undefined.
		expect('proof' in result).toBe(false)
	})

	it('stringifies a non-Error throw into the failure result while emitting the raw value', () => {
		const thrower = createStringThrower()
		const reason = createReason({ reasoners: [thrower], bail: false })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const result = expectQuantitative(reason.reason({}, buildStaticDefinition()))
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'string-throw' }])
		expect(events.error.calls[0]?.[0]).toBe('string-throw')
	})

	it('validates one frozen definition once per identity when validate is true', () => {
		const validations = createRecorder<[Definition]>()
		// A REAL counting reasoner (recorder-style, not a mock) — its validate
		// tallies calls, its reason returns a fixed real result.
		const counting = createRecordedReasoner(validations)
		const reason = createReason({ reasoners: [counting], validate: true })
		const definition = deepFreeze(buildStaticDefinition())
		reason.reason([{}, {}, {}], definition)
		reason.reason({}, definition)
		expect(validations.count).toBe(1)
		expect(validations.calls).toEqual([[definition]])
		// An equal definition that is another object is another definition.
		reason.reason({}, deepFreeze({ ...definition }))
		expect(validations.count).toBe(2)
	})

	it('caches validation per engine and never caches an invalid definition', () => {
		const validations = createRecorder<[Definition]>()
		const definition = buildStaticDefinition()
		const first = createReason({ reasoners: [createRecordedReasoner(validations)] })
		const second = createReason({ reasoners: [createRecordedReasoner(validations)] })
		first.reason({}, definition)
		second.reason({}, definition)
		expect(validations.count).toBe(2)

		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const broken = createQuantitativeDefinition('invalid', 'Invalid', [])
		expect(captureError(() => reason.reason({}, broken))).toBeDefined()
		expect(captureError(() => reason.reason({}, broken))).toBeDefined()
	})
})

describe('Reason — destroy', () => {
	it('throws DESTROYED ReasonError on every method after destroy', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		reason.destroy()
		for (const call of createDestroyedCalls(reason)) {
			const error = captureError(call)
			if (!isReasonError(error)) throw new Error('expected a ReasonError')
			expect(error.code).toBe('DESTROYED')
			expect(error.message).toBe('Reason has been destroyed')
			expect(error.context).toBeUndefined()
		}
	})

	it('keeps destroy idempotent across repeated calls', () => {
		const reason = createReason()
		reason.destroy()
		expect(() => reason.destroy()).not.toThrow()
	})

	it('keeps the emitter getter working after destroy and reports destroyed', () => {
		const reason = createReason()
		reason.destroy()
		expect(reason.emitter.destroyed).toBe(true)
	})
})

describe('Reason — errors (isReasonError narrowing)', () => {
	it('accepts ReasonError and rejects plain Error or junk in isReasonError', () => {
		expect(isReasonError(new ReasonError('DESTROYED', 'gone'))).toBe(true)
		expect(isReasonError(new Error('gone'))).toBe(false)
		expect(isReasonError({ code: 'DESTROYED', message: 'gone' })).toBe(false)
		expect(isReasonError(undefined)).toBe(false)
	})

	it('carries code, optional context, and ReasonError name on a ReasonError', () => {
		const error = new ReasonError('MISMATCH', 'wrong shape', { definition: 'd1' })
		expect(error.code).toBe('MISMATCH')
		expect(error.context).toEqual({ definition: 'd1' })
		expect(error.name).toBe('ReasonError')
		expect(error.message).toBe('wrong shape')
		expect(error).toBeInstanceOf(Error)
	})
})

describe('Reason — emitter (push observation surface)', () => {
	it('emits register with the reasoner reasoning', () => {
		const reason = createReason()
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		reason.register(createQuantitativeReasoner())
		expect(events.register.calls).toEqual([['quantitative']])
	})

	it('suppresses register events during constructor seeding', () => {
		const register = createRecorder<readonly [Reasoning]>()
		createReason({
			reasoners: [createQuantitativeReasoner()],
			on: { register: register.handler },
		})
		expect(register.count).toBe(0)
	})

	it('emits reason once with the exact produced result', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const result = reason.reason({}, buildStaticDefinition())
		expect(events.reason.count).toBe(1)
		expect(events.reason.calls[0]?.[0]).toBe(result)
	})

	it('emits reason once per batch subject in order with exact result identity', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const results = reason.reason([{}, {}, {}], buildStaticDefinition())
		expect(events.reason.count).toBe(3)
		expect(events.reason.calls.map((call) => call[0])).toEqual([...results])
		expect(events.reason.calls[0]?.[0]).toBe(results[0])
		expect(events.reason.calls[2]?.[0]).toBe(results[2])
	})

	it('emits register again when replacing an existing reasoning', () => {
		const reason = createReason()
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		reason.register(createQuantitativeReasoner({ id: 'first' }))
		reason.register(createQuantitativeReasoner({ id: 'second' }))
		expect(events.register.calls).toEqual([['quantitative'], ['quantitative']])
	})

	it('emits error once under bail false without emitting reason for the failure result', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner()], bail: false })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		reason.reason({}, buildStaticDefinition())
		expect(events.error.count).toBe(1)
		expect(events.error.calls[0]?.[0]).toBeInstanceOf(Error)
		expect(events.reason.count).toBe(0)
	})

	it('emits error before rethrowing under default bail', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner()] })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		expect(captureError(() => reason.reason({}, buildStaticDefinition()))).toBeInstanceOf(Error)
		expect(events.error.count).toBe(1)
	})

	it('bypasses bail and emits nothing for MISSING and INVALID', () => {
		const missing = createReason({ bail: false })
		const missingEvents = createRecorders<ReasonEventMap, ReasonEvent>(
			missing.emitter,
			REASON_EVENTS,
		)
		expect(captureError(() => missing.reason({}, buildStaticDefinition()))).toBeInstanceOf(Error)
		expect(missingEvents.error.count).toBe(0)
		expect(missingEvents.reason.count).toBe(0)

		const invalid = createReason({
			reasoners: [createQuantitativeReasoner()],
			validate: true,
			bail: false,
		})
		const invalidEvents = createRecorders<ReasonEventMap, ReasonEvent>(
			invalid.emitter,
			REASON_EVENTS,
		)
		expect(
			captureError(() => invalid.reason({}, createQuantitativeDefinition('bad', 'Bad', []))),
		).toBeInstanceOf(Error)
		expect(invalidEvents.error.count).toBe(0)
		expect(invalidEvents.reason.count).toBe(0)
	})

	it('emits destroy exactly once across repeated destroy calls', () => {
		const reason = createReason()
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		reason.destroy()
		reason.destroy()
		expect(events.destroy.count).toBe(1)
	})

	it('detaches a listener when off unsubscribes it', () => {
		const reason = createReason()
		const register = createRecorder<readonly [Reasoning]>()
		reason.emitter.on('register', register.handler)
		reason.emitter.off('register', register.handler)
		reason.register(createQuantitativeReasoner())
		expect(register.count).toBe(0)
	})

	it('wires initial listeners through the on option', () => {
		const register = createRecorder<readonly [Reasoning]>()
		const reason = createReason({ on: { register: register.handler } })
		reason.register(createLogicalReasoner())
		expect(register.calls).toEqual([['logical']])
	})

	it('isolates a throwing listener and routes it to the error option', () => {
		const listenerErrors = createRecorder<readonly [error: unknown, event: string]>()
		const reason = createReason({ error: listenerErrors.handler })
		const sibling = createRecorder<readonly [Reasoning]>()
		reason.emitter.on('register', () => {
			throw new Error('register observer blew up')
		})
		reason.emitter.on('register', sibling.handler)
		// The register still completes, the sibling still fires, the throw lands
		// in the listener-error handler with the offending event name.
		reason.register(createQuantitativeReasoner())
		expect(reason.supports('quantitative')).toBe(true)
		expect(sibling.count).toBe(1)
		expect(listenerErrors.count).toBe(1)
		expect(listenerErrors.calls[0]?.[1]).toBe('register')
	})
})

describe('Reason — large-batch orchestration & event ordering at scale', () => {
	// A REAL conditional reasoner (a scripted collaborator, not a mock): it throws
	// `fail` for a flagged subject and otherwise returns a success result whose
	// value doubles the subject's numeric `n`. Drives the mixed-batch event-order
	// paths where SOME subjects succeed and SOME make the reasoner throw.

	// Scale/perf regression guard: 1500 subjects pins order preservation and
	// per-subject emission at a batch size beyond trivial fixtures.
	it('preserves order and fires one reason per subject over a 1500-subject batch', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const subjects = sequence(1500).map((n) => ({ age: n }))
		const results = reason.reason(subjects, AGE_DEFINITION)

		expect(results).toHaveLength(1500)
		// result[i] corresponds to subject[i]: base 100 + age i, in order.
		expect(results.every((result, index) => expectQuantitative(result).value === 100 + index)).toBe(
			true,
		)
		// One 'reason' per successful result, none dropped, and no 'error'.
		expect(events.reason.count).toBe(1500)
		expect(events.error.count).toBe(0)
		// The emitted payloads are the exact result objects, in subject order.
		expect(events.reason.calls[0]?.[0]).toBe(results[0])
		expect(events.reason.calls[1499]?.[0]).toBe(results[1499])
		reason.destroy()
	})

	it('interleaves reason / error emits positionally across a mixed batch (bail false)', () => {
		const reason = createReason({ reasoners: [conditional], bail: false })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		// 300 subjects; every 5th (n % 5 === 0) drives the reasoner to throw → 60
		// failures, 240 successes.
		const subjects = sequence(300).map((n) => ({ n, fail: n % 5 === 0 }))
		const results = reason.reason(subjects, buildStaticDefinition())

		expect(results).toHaveLength(300)
		// Positional correctness at scale: a failing slot is the type-shaped empty
		// failure (value 0, thrown 'fail'); a passing slot doubles its `n`.
		expect(
			results.every((result, n) => {
				const quantitative = expectQuantitative(result)
				return n % 5 === 0
					? !quantitative.success &&
							quantitative.value === 0 &&
							quantitative.count === 0 &&
							quantitative.groups.length === 0 &&
							quantitative.refusals[0]?.message === 'fail'
					: quantitative.success && quantitative.value === n * 2
			}),
		).toBe(true)
		// bail false: every failure emits 'error' (never 'reason'); every success
		// emits exactly one 'reason'.
		expect(events.reason.count).toBe(240)
		expect(events.error.count).toBe(60)
	})

	it('rethrows on the first failing batch subject under bail true after prior emissions', () => {
		const reason = createReason({ reasoners: [conditional], bail: true })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		// 50 successes, then a failing subject, then a trailing subject that is
		// never reached because the throw escapes the batch map.
		const subjects = [
			...sequence(50).map((n) => ({ n, fail: false })),
			{ n: 50, fail: true },
			{ n: 51, fail: false },
		]
		const error = captureError(() => reason.reason(subjects, buildStaticDefinition()))

		expect(error).toBeInstanceOf(Error)
		if (!(error instanceof Error)) throw new Error('expected an Error')
		expect(error.message).toBe('fail')
		// The 50 prior successes emitted 'reason'; the failing subject emitted
		// 'error' then rethrew; the trailing subject was never dispatched.
		expect(events.reason.count).toBe(50)
		expect(events.error.count).toBe(1)
	})
})

describe('Reason — event semantics (post-guide-correction pins)', () => {
	// A REAL minimal reasoner (createThrowingReasoner's style) whose `reason`
	// RETURNS a success:false failure result without throwing.

	it('emits reason once and never error when a reasoner returns success false', () => {
		const reason = createReason({ reasoners: [REAL_FAILURE_REASONER] })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const result = expectQuantitative(reason.reason({}, buildStaticDefinition()))
		expect(result.success).toBe(false)
		expect(events.reason.count).toBe(1)
		expect(events.reason.calls[0]?.[0]).toBe(result)
		expect(events.error.count).toBe(0)
	})

	it('emits error once and returns a failure result without emitting reason when throwing under bail false', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner('boom')], bail: false })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const result = expectQuantitative(reason.reason({}, buildStaticDefinition()))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'boom' }])
		expect(events.error.count).toBe(1)
		expect(events.error.calls[0]?.[0]).toBeInstanceOf(Error)
		expect(events.reason.count).toBe(0)
	})

	it('emits error before propagating the throw when throwing under bail true', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner('boom')], bail: true })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const error = captureError(() => reason.reason({}, buildStaticDefinition()))
		expect(error).toBeInstanceOf(Error)
		if (!(error instanceof Error)) throw new Error('expected an Error')
		expect(error.message).toBe('boom')
		expect(events.error.count).toBe(1)
		expect(events.reason.count).toBe(0)
	})
})

describe('Reason — error taxonomy exactness', () => {
	it('carries definition and reasoning in MISSING context while bypassing bail without emitting', () => {
		const reason = createReason({ bail: false })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const error = captureError(() => reason.reason({}, buildStaticDefinition('orphan-2')))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISSING')
		expect(error.context).toEqual({ definition: 'orphan-2', reasoning: 'quantitative' })
		expect(events.error.count).toBe(0)
		expect(events.reason.count).toBe(0)
	})

	it('carries definition and reasoning in INVALID context while bypassing bail without emitting', () => {
		const malformed = createQuantitativeDefinition('malformed-invalid', 'Malformed', [])
		const reason = createReason({
			reasoners: [createQuantitativeReasoner()],
			validate: true,
			bail: false,
		})
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const error = captureError(() => reason.reason({}, malformed))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('INVALID')
		expect(error.context).toEqual({ definition: 'malformed-invalid', reasoning: 'quantitative' })
		expect(events.error.count).toBe(0)
		expect(events.reason.count).toBe(0)
	})

	it('emits error and respects bail on MISMATCH reasoning definition', () => {
		// Registered under 'logical' (the map key), but its `reason` internally
		// validates for 'quantitative' — mirroring QuantitativeReasoner's own
		// MISMATCH guard so a definition routed to it (reasoning: 'logical')
		// trips that internal check.
		const mismatched = createMismatchedReasoner()
		const reason = createReason({ reasoners: [mismatched], bail: false })
		const events = createRecorders<ReasonEventMap, ReasonEvent>(reason.emitter, REASON_EVENTS)
		const result = reason.reason({}, createLogicalDefinition('mismatch-def', 'Mismatch', []))
		expect(result.success).toBe(false)
		expect(events.error.count).toBe(1)
		const error = events.error.calls[0]?.[0]
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(error.context).toEqual({ definition: 'mismatch-def', reasoning: 'quantitative' })
		expect(events.reason.count).toBe(0)
	})

	it('omits context from DESTROYED errors after destroy()', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		reason.destroy()
		const error = captureError(() => reason.reason({}, buildStaticDefinition()))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('DESTROYED')
		expect(error.context).toBeUndefined()
	})
})

describe('Reason — no input mutation', () => {
	it('evaluates a deep-frozen definition and subject without mutating or throwing', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const definition = deepFreeze(buildStaticDefinition('frozen-def', 7))
		const subject = deepFreeze({ age: 5, nested: { detail: { value: 1 } } })
		const definitionSnapshot = JSON.parse(JSON.stringify(definition))
		const subjectSnapshot = roundTripJSON(subject)

		const outcome = attempt(() => expectQuantitative(reason.reason(subject, definition)))
		expect(() => {
			if (!outcome.success) throw outcome.error
		}).not.toThrow()
		const result = outcome.success ? outcome.value : undefined
		expect(result?.success).toBe(true)
		expect(result?.value).toBe(7)
		expect(definition).toEqual(definitionSnapshot)
		expect(subject).toEqual(subjectSnapshot)
	})
})

describe('Reason — registry scale: several hundred distinct definitions in one instance', () => {
	it('dispatches 300 distinct static definitions — pins first/middle/last and exact count, twice', () => {
		const first = runDefinitionScale()
		const second = runDefinitionScale()

		expect(first).toHaveLength(300)
		expect(first[0]?.value).toBe(0)
		expect(first[150]?.value).toBe(150)
		expect(first[299]?.value).toBe(299)
		expect(first.every((result) => result.success)).toBe(true)
		expect(second).toEqual(first)
	})
})

describe('Reason — batch scale beyond 1500: 7500 subjects', () => {
	// Scale/perf regression guard: 7500 subjects pins order preservation and
	// per-subject emission well past the 1500-subject batch above.
	it('evaluates 7500 subjects from buildSubjects in exact count, value, and order', () => {
		const first = runSubjectScale()
		const second = runSubjectScale()

		expect(first.results).toHaveLength(7500)
		const firstResult = first.results[0]
		const lastResult = first.results[7499]
		if (firstResult === undefined || lastResult === undefined) {
			throw new Error('expected first and last batch results')
		}
		expect(expectQuantitative(firstResult).value).toBe(9)
		expect(expectQuantitative(lastResult).value).toBe(9)
		expect(first.results.every((result) => expectQuantitative(result).success)).toBe(true)
		// Order preservation: the emitted 'reason' payloads are the exact result
		// objects in subject order (identity), at the first/mid/last positions.
		expect(first.events.reason.count).toBe(7500)
		expect(first.events.reason.calls[0]?.[0]).toBe(first.results[0])
		expect(first.events.reason.calls[3750]?.[0]).toBe(first.results[3750])
		expect(first.events.reason.calls[7499]?.[0]).toBe(first.results[7499])

		expect(second.results).toEqual(first.results)
	})
})

describe('Reason — registry replace & fresh-snapshot at scale', () => {
	it('swaps the reasoner mid-lifecycle on register while preserving registry size', () => {
		const reason = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
		})
		expect(reason.reasoners()).toHaveLength(4)

		const replacement = createQuantitativeReasoner({ id: 'replacement' })
		reason.register(replacement)
		// Same reasoning → replaced in place, not appended.
		expect(reason.reasoners()).toHaveLength(4)
		expect(reason.reasoner('quantitative')).toBe(replacement)
		expect(reason.reasoner('quantitative')?.id).toBe('replacement')
	})

	it('returns independent snapshots from reasoners() across replacements', () => {
		const original = createQuantitativeReasoner({ id: 'original' })
		const reason = createReason({ reasoners: [original] })

		const before = reason.reasoners()
		const replacement = createQuantitativeReasoner({ id: 'replacement' })
		reason.register(replacement)
		const after = reason.reasoners()

		expect(before).not.toBe(after)
		// The earlier snapshot still pins the original reasoner; the later one the replacement.
		expect(before[0]).toBe(original)
		expect(after[0]).toBe(replacement)

		// Snapshot at scale: 100 calls, each a distinct array, all equal in content.
		const snapshots = sequence(100).map(() => reason.reasoners())
		expect(snapshots.every((snapshot) => snapshot !== after)).toBe(true)
		expect(
			snapshots.every((snapshot) => snapshot.length === 1 && snapshot[0] === replacement),
		).toBe(true)
	})
})

describe('Reason — builder build() output passed to reason()', () => {
	it('evaluates built definitions and subjects identically to inline equivalents', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const plainSubject = { age: 25 }
		const plainDefinition = AGE_DEFINITION
		const builtSubject = createSubjectBuilder({ id: 'subject-1', age: 25 }).build()
		const builtDefinition = createDefinitionBuilder(AGE_DEFINITION).build()

		const plainResult = reason.reason(plainSubject, plainDefinition)
		const builtResult = reason.reason(builtSubject, builtDefinition)

		expect(builtResult).toEqual(plainResult)
		// Run twice — determinism.
		expect(reason.reason(builtSubject, builtDefinition)).toEqual(builtResult)
	})

	it('validates built definitions identically to inline equivalents', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const builtDefinition = createDefinitionBuilder(AGE_DEFINITION).build()

		const plainValidation = reason.validate(AGE_DEFINITION)
		const builtValidation = reason.validate(builtDefinition)

		expect(builtValidation).toEqual(plainValidation)
		expect(reason.validate(builtDefinition)).toEqual(builtValidation)
	})

	it('maps a mixed batch of plain and built subject payloads accurately', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const plainSubject = { age: 10 }
		const builtSubject = createSubjectBuilder({ id: 'subject-2', age: 20 }).build()
		const anotherBuiltSubject = createSubjectBuilder({ id: 'subject-3', age: 30 }).build()

		const results = reason.reason([plainSubject, builtSubject, anotherBuiltSubject], AGE_DEFINITION)
		const expected = reason.reason(
			[plainSubject, builtSubject, anotherBuiltSubject],
			AGE_DEFINITION,
		)

		expect(results).toEqual(expected)
		// Run twice — determinism.
		expect(
			reason.reason([plainSubject, builtSubject, anotherBuiltSubject], AGE_DEFINITION),
		).toEqual(results)
	})
})

describe('Reason — mutable definition validation cache guard', () => {
	it('re-validates mutable definitions on mutation while caching frozen ones', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const mutable = { ...AGE_DEFINITION }
		expect(reason.reason({ age: 25 }, mutable).success).toBe(true)
		mutable.id = ''
		const error = captureError(() => reason.reason({ age: 25 }, mutable))
		expect(isReasonError(error) && error.code).toBe('INVALID')

		const validations = createRecorder<[Definition]>()
		const counting = createReason({ reasoners: [createRecordedReasoner(validations)] })
		const freshMutable = { ...AGE_DEFINITION }
		const frozen = deepFreeze({ ...AGE_DEFINITION })
		counting.reason([{}, {}, {}], freshMutable)
		counting.reason({ age: 25 }, freshMutable)
		counting.reason([{}, {}], frozen)
		counting.reason({ age: 25 }, frozen)
		expect(validations.count).toBe(3)
		counting.destroy()
		reason.destroy()
	})
})
