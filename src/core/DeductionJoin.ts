import type { Fact } from './types.js'
import { factToArityKey, matchFacts } from './helpers.js'

/**
 * Joins premise bindings against a predicate-and-arity fact index.
 *
 * @remarks
 * Each premise is matched under the bindings the premises before it made, and never instantiated
 * first, so a `?` string a fact holds stays a constant after a variable binds it.
 */
export class DeductionJoin {
	readonly #index: ReadonlyMap<string, readonly Fact[]>
	#bindings: ReadonlyArray<Record<string, unknown>> = [{}]

	constructor(index: ReadonlyMap<string, readonly Fact[]>) {
		this.#index = index
	}

	resolve(premises: readonly Fact[]): ReadonlyArray<Record<string, unknown>> {
		this.#bindings = [{}]
		if (premises.length === 0) return this.#bindings
		for (const premise of premises) {
			const candidates = this.#index.get(factToArityKey(premise)) ?? []
			this.#bindings = this.#bindings.flatMap((existing) =>
				Iterator.from(candidates)
					.flatMap((fact) => {
						const match = matchFacts(premise, fact, existing)
						return match ? [match] : []
					})
					.toArray(),
			)
			if (this.#bindings.length === 0) break
		}
		return this.#bindings
	}
}
