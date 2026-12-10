import type { OptionFieldsFor } from '@orkestrel/contract'
import type { EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type {
	Deduction,
	DeductionManagerEventMap,
	DeductionManagerInterface,
	DeductionManagerOptions,
} from '../../types.js'
import { Emitter } from '@orkestrel/emitter'
import {
	defaultOption,
	isArray,
	isFunction,
	isRecord,
	optionalOption,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import { BuilderCollection } from './BuilderCollection.js'

/**
 * Implements the {@link DeductionManagerInterface} — a self-owning,
 * kind-free manager over a deductive definition's `deductions`.
 *
 * @remarks
 * Owns its `deductions` as a private {@link BuilderCollection} — copy-on-write state
 * shared by composition with the other list managers — plus its own
 * {@link Emitter} over {@link DeductionManagerEventMap}. Deduction order is
 * load-bearing — backward proving iterates in declaration order and returns on
 * first success. `remove` is the batch family (array form declared first): no
 * argument removes every deduction, one id removes that deduction, an id list
 * removes those deductions and returns true only when every named id existed.
 * It emits one `remove` per deduction actually removed.
 * `seat` is the owning builder's silent bulk re-seat channel
 * (used by `merge`). `destroy()` is idempotent and tears the emitter down last;
 * any other call after it throws `ReasonError('DESTROYED', …)`.
 *
 * @example
 * ```ts
 * import { createFact, createDeduction, createDeductionManager } from '@orkestrel/reason'
 *
 * const deductions = createDeductionManager()
 * deductions.append(
 * 	createDeduction(
 * 		'mortal',
 * 		[createFact('p1', 'human', ['?x'])],
 * 		createFact('c1', 'mortal', ['?x']),
 * 	),
 * )
 * deductions.prepend(
 * 	createDeduction('wise', [createFact('p2', 'human', ['?x'])], createFact('c2', 'wise', ['?x'])),
 * )
 * deductions.replace(
 * 	createDeduction('wise', [createFact('p2', 'human', ['?x'])], createFact('c2', 'sage', ['?x'])),
 * )
 * deductions.deduction('mortal')?.name // 'mortal'
 * deductions.deductions().map((deduction) => deduction.id) // ['wise', 'mortal']
 * deductions.remove('wise') // true — it was there
 * deductions.seat([]) // silent bulk re-seat
 * deductions.destroy()
 * ```
 */
export class DeductionManager implements DeductionManagerInterface {
	readonly #deductions: BuilderCollection<Deduction>
	readonly #emitter: Emitter<DeductionManagerEventMap>

	constructor(options?: DeductionManagerOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				deductions: defaultOption(
					(value): value is readonly Deduction[] => isArray<Deduction>(value),
					[],
				),
				on: optionalOption((value): value is EmitterHooks<DeductionManagerEventMap> =>
					isRecord(value),
				),
				error: optionalOption(isFunction),
			} satisfies OptionFieldsFor<DeductionManagerOptions>,
			{ door: 'DeductionManager' },
		)
		this.#deductions = new BuilderCollection('DeductionManager')
		this.#deductions.seat(resolved.deductions)
		this.#emitter = new Emitter<DeductionManagerEventMap>(
			pickDefined({ on: resolved.on, error: resolved.error }),
		)
	}

	get emitter(): EmitterInterface<DeductionManagerEventMap> {
		return this.#emitter
	}

	deduction(id: string): Deduction | undefined {
		return this.#deductions.entry(id)
	}

	deductions(): readonly Deduction[] {
		return this.#deductions.entries()
	}

	append(deduction: Deduction, target?: string): void {
		this.#deductions.append(deduction, target)
		this.#emitter.emit('append', deduction.id)
	}

	prepend(deduction: Deduction, target?: string): void {
		this.#deductions.prepend(deduction, target)
		this.#emitter.emit('prepend', deduction.id)
	}

	replace(deduction: Deduction): void {
		this.#deductions.replace(deduction)
		this.#emitter.emit('replace', deduction.id)
	}

	// Array overload first so a list resolves to the batch form.
	remove(ids: readonly string[]): boolean
	remove(id: string): boolean
	remove(): void
	remove(idOrIds?: readonly string[] | string): boolean | void {
		if (idOrIds === undefined) {
			// The snapshot is taken before the first removal, so the loop walks the
			// collection as it stood when the call began.
			for (const deduction of this.#deductions.entries()) this.#removeOne(deduction.id)
			return
		}
		if (isArray<string>(idOrIds)) {
			return Iterator.from(idOrIds).reduce((all, id) => this.#removeOne(id) && all, true)
		}
		return this.#removeOne(idOrIds)
	}

	// The owning builder's bulk re-seat channel — replaces the whole collection
	// in one silent call (no per-element events); used by `merge`.
	seat(deductions: readonly Deduction[]): void {
		this.#deductions.seat(deductions)
	}

	destroy(): void {
		// Idempotent: a second call re-flags an already-destroyed collection and
		// emits into an already-destroyed emitter (a no-op).
		this.#deductions.destroy()
		this.#emitter.emit('destroy')
		this.#emitter.destroy()
	}

	// One removal, reported: a deduction that was never there is neither removed
	// nor announced, so each batch form emits exactly what it changed.
	#removeOne(id: string): boolean {
		if (!this.#deductions.remove(id)) return false
		this.#emitter.emit('remove', id)
		return true
	}
}
