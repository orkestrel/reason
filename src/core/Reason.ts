import type { EmitterInterface } from '@orkestrel/emitter'
import type {
	Definition,
	ReasonEventMap,
	ReasonInterface,
	ReasonOptions,
	Reasoning,
	ReasonResult,
	ReasonValidationResult,
	ReasonerInterface,
	Subject,
} from './types.js'
import { Emitter } from '@orkestrel/emitter'
import { errorToMessage, isArray, isObject, preview } from '@orkestrel/contract'
import { buildRefusedResult } from './helpers.js'
import { DEFAULT_REASON_BAIL, DEFAULT_VALIDATE } from './constants.js'
import { ReasonError } from './errors.js'

/**
 * Implements the reasoning orchestrator — a thin router over registered
 * {@link ReasonerInterface}s.
 *
 * @remarks
 * Holds no strategy-specific logic: dispatch is purely a registry lookup by
 * `definition.reasoning` (one reasoner per reasoning; re-registration
 * replaces). A missing reasoner throws `MISSING` and a pre-run validation
 * failure (when the `validate` option is on) throws `INVALID` — each bypasses
 * `bail` and emits nothing. A reasoner throw emits `error` with the raw thrown
 * value, then rethrows under `bail: true` (the default) or converts to a
 * type-shaped failure result under `bail: false`; only a successful result emits
 * `reason` (synchronously, before returning). The batch overload maps subjects
 * in order (when `validate` is on, a valid definition is validated once and
 * remembered by identity across calls and subjects). `destroy()` clears the
 * registry, emits `destroy`, then destroys the emitter last and is
 * idempotent; every other method afterwards throws `DESTROYED` — only the
 * {@link emitter} getter keeps working.
 *
 * @example
 * ```ts
 * import {
 * 	createFactorGroup,
 * 	createFieldFactor,
 * 	createQuantitativeDefinition,
 * 	createQuantitativeReasoner,
 * 	createReason,
 * 	createStaticFactor,
 * } from '@orkestrel/reason'
 *
 * const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
 * const definition = createQuantitativeDefinition('risk', 'Risk score', [
 * 	createFactorGroup('drivers', 'sum', [
 * 		createFieldFactor('age', 'age'),
 * 		createStaticFactor('floor', 10),
 * 	]),
 * ])
 * reason.supports('quantitative') // true
 * const result = reason.reason({ age: 25 }, definition)
 * if (result.reasoning === 'quantitative') result.value // 35
 * reason.register(createQuantitativeReasoner()) // same reasoning replaces
 * reason.reasoner('quantitative')?.id // 'quantitative'
 * reason.reasoners().length // 1
 * reason.validate(definition).valid // true
 * reason.destroy()
 * ```
 */
export class Reason implements ReasonInterface {
	readonly #reasoners = new Map<Reasoning, ReasonerInterface>()
	readonly #bail: boolean
	readonly #validate: boolean
	readonly #valid = new WeakSet<Definition>()
	readonly #emitter: Emitter<ReasonEventMap>
	#destroyed = false

	constructor(options?: ReasonOptions) {
		this.#bail = options?.bail ?? DEFAULT_REASON_BAIL
		this.#validate = options?.validate ?? DEFAULT_VALIDATE
		this.#emitter = new Emitter<ReasonEventMap>(options)
		// A later entry of the same reasoning replaces an earlier one.
		for (const reasoner of options?.reasoners ?? []) {
			this.#reasoners.set(reasoner.reasoning, reasoner)
		}
	}

	get emitter(): EmitterInterface<ReasonEventMap> {
		return this.#emitter
	}

	// Array overload first so a list resolves to the batch form.
	reason(subjects: readonly Subject[], definition: Definition): readonly ReasonResult[]
	reason(subject: Subject, definition: Definition): ReasonResult
	reason(
		subject: Subject | readonly Subject[],
		definition: Definition,
	): ReasonResult | readonly ReasonResult[] {
		this.#ensureAlive()
		if (isArray<Subject>(subject)) {
			return subject.map((entry) => this.#reasonOne(entry, definition))
		}
		return this.#reasonOne(subject, definition)
	}

	register(reasoner: ReasonerInterface): void {
		this.#ensureAlive()
		this.#reasoners.set(reasoner.reasoning, reasoner)
		this.#emitter.emit('register', reasoner.reasoning)
	}

	reasoner(reasoning: Reasoning): ReasonerInterface | undefined {
		this.#ensureAlive()
		return this.#reasoners.get(reasoning)
	}

	reasoners(): readonly ReasonerInterface[] {
		this.#ensureAlive()
		return [...this.#reasoners.values()]
	}

	supports(reasoning: Reasoning): boolean {
		this.#ensureAlive()
		return this.#reasoners.has(reasoning)
	}

	validate(definition: Definition): ReasonValidationResult {
		this.#ensureAlive()
		// A definition reaching here is unchecked, so nothing about it may throw.
		const reasoning: unknown = isObject(definition) ? definition.reasoning : definition
		const reasoner = isObject(definition) ? this.#reasoners.get(definition.reasoning) : undefined
		// A missing reasoner is an invalid result here (reason() is where it throws).
		if (!reasoner) {
			return {
				valid: false,
				errors: [`No reasoner registered for reasoning ${preview(reasoning)}`],
				warnings: [],
			}
		}
		return reasoner.validate(definition)
	}

	destroy(): void {
		// Idempotent by construction: a second call clears an empty registry and
		// emits into an already-destroyed emitter (a no-op).
		this.#reasoners.clear()
		this.#destroyed = true
		this.#emitter.emit('destroy')
		this.#emitter.destroy()
	}

	// Dispatch one subject: registry lookup → optional validation → run, with
	// the bail policy deciding whether a reasoner throw escapes.
	#reasonOne(subject: Subject, definition: Definition): ReasonResult {
		const reasoner = this.#reasoners.get(definition.reasoning)
		if (!reasoner) {
			// Bypasses bail and emits nothing — a registry miss is caller misuse.
			throw new ReasonError(
				'MISSING',
				`No reasoner registered for reasoning "${definition.reasoning}"`,
				{ definition: definition.id, reasoning: definition.reasoning },
			)
		}

		if (this.#validate && !this.#valid.has(definition)) {
			const validation = reasoner.validate(definition)
			if (!validation.valid) {
				// Also bypasses bail and emits nothing — pre-run, not a reasoner fault.
				throw new ReasonError('INVALID', `Validation failed: ${validation.errors.join(', ')}`, {
					definition: definition.id,
					reasoning: definition.reasoning,
				})
			}
			this.#valid.add(definition)
		}

		try {
			const result = reasoner.reason(subject, definition)
			this.#emitter.emit('reason', result)
			return result
		} catch (error) {
			this.#emitter.emit('error', error)
			if (this.#bail) throw error
			// bail: false converts the throw into a type-shaped failure result —
			// which emits no 'reason'.
			return buildRefusedResult(definition, {
				refusals: [{ cause: 'thrown', message: errorToMessage(error) }],
				faults: [],
			})
		}
	}

	#ensureAlive(): void {
		if (this.#destroyed) {
			throw new ReasonError('DESTROYED', 'Reason has been destroyed')
		}
	}
}
