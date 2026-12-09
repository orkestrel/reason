import type { BuilderCollectionInterface } from '../../types.js'
import { appendById, prependById, removeById, replaceById } from '../../helpers.js'
import { ReasonError } from '../../errors.js'

/**
 * Holds the id-keyed collection state the `DefinitionBuilder`'s list managers
 * share — the array, the placement verbs, the silent re-seat, and the
 * destroyed flag.
 *
 * @remarks
 * Held by composition, never inherited: each manager keeps one in a `#` field
 * and exposes only the members its own interface declares. It owns the collection as
 * copy-on-write state — every write verb delegates to the matching collection-level pure
 * helper ({@link appendById} and its siblings) and reassigns the fresh array,
 * emitting nothing (the owning manager emits, after the mutation). `remove`
 * reports whether an entry with that id was there, which is what lets the
 * owning manager emit once per entry it actually removed. `seat`
 * replaces the whole collection in one silent assignment, which is the owning
 * builder's bulk re-seat channel, and the manager's way to seed it after construction.
 * `destroy()` is idempotent; every other call after it throws
 * `ReasonError('DESTROYED', …)` naming the owner.
 *
 * @typeParam T - An id-carrying entry type
 */
export class BuilderCollection<
	T extends { readonly id: string },
> implements BuilderCollectionInterface<T> {
	readonly #owner: string
	#entries: readonly T[] = []
	#destroyed = false

	constructor(owner: string) {
		this.#owner = owner
	}

	entry(id: string): T | undefined {
		this.#ensureAlive()
		return this.#entries.find((candidate) => candidate.id === id)
	}

	entries(): readonly T[] {
		this.#ensureAlive()
		return this.#entries
	}

	seat(entries: readonly T[]): void {
		this.#ensureAlive()
		this.#entries = entries
	}

	append(entry: T, target?: string): void {
		this.#ensureAlive()
		this.#entries = appendById(this.#entries, entry, target)
	}

	prepend(entry: T, target?: string): void {
		this.#ensureAlive()
		this.#entries = prependById(this.#entries, entry, target)
	}

	replace(entry: T): void {
		this.#ensureAlive()
		this.#entries = replaceById(this.#entries, entry)
	}

	remove(id: string): boolean {
		this.#ensureAlive()
		const existed = this.#entries.some((candidate) => candidate.id === id)
		this.#entries = removeById(this.#entries, id)
		return existed
	}

	destroy(): void {
		// Idempotent: a second call re-flags an already-destroyed collection.
		this.#destroyed = true
	}

	#ensureAlive(): void {
		if (this.#destroyed) {
			throw new ReasonError('DESTROYED', `${this.#owner} has been destroyed`)
		}
	}
}
