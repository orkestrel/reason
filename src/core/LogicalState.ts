import type { Atom, ReasonRefusal, Rule, Subject } from './types.js'
import { extractAtoms, extractConclusions, formatField, sortByPriority } from './helpers.js'

/**
 * Stores the conclusion keys, derived fields, closed keys, and pre-extracted
 * evaluation plan of one logical reasoning call.
 *
 * @remarks
 * A conclusion key is one an enabled rule of the definition concludes. It holds a derived
 * value, or it is closed once every rule that could have concluded it settled without
 * firing, or it is still open and reads `unread`. A closed key a fired rule read is marked:
 * deriving it afterwards would retract what that rule stood on. A rule that threw holds its
 * refusal, so it reads `unread` for the rest of the call and runs no further.
 *
 * Per-call plans (`ordered`, `atoms`, `conclusions`, `reads`, `sorted`, and `keys`) are
 * extracted once per `LogicalState` instance so `#settle` and `#close` do not re-walk
 * static rule trees or re-sort priorities on every pass.
 */
export class LogicalState {
	// Null-prototype, so a conclusion key literally named `__proto__` lands as own data.
	readonly #fields: Record<string, unknown> = Object.create(null)
	readonly #concluders = new Map<string, Rule[]>()
	readonly #sortedConcluders = new Map<string, readonly Rule[]>()
	readonly #keys: readonly string[]
	readonly #ordered: readonly Rule[]
	readonly #atoms = new Map<Rule, readonly Atom[]>()
	readonly #conclusions = new Map<Rule, ReadonlyArray<readonly [string, unknown]>>()
	readonly #reads = new Map<Rule, readonly string[]>()
	readonly #closed = new Set<string>()
	readonly #marked = new Set<string>()
	readonly #refusals = new Map<Rule, ReasonRefusal>()

	constructor(rules: readonly Rule[]) {
		this.#ordered = sortByPriority(rules)
		for (const rule of rules) {
			const entries = Object.entries(extractConclusions(rule.conclusion))
			this.#conclusions.set(rule, entries)
			for (const [key] of entries) {
				const known = this.#concluders.get(key)
				if (known === undefined) this.#concluders.set(key, [rule])
				else known.push(rule)
			}
			this.#atoms.set(
				rule,
				rule.premises.flatMap((premise) => extractAtoms(premise)),
			)
		}
		for (const [key, list] of this.#concluders) {
			this.#sortedConcluders.set(key, sortByPriority(list))
		}
		this.#keys = [...this.#concluders.keys()]
		for (const rule of rules) {
			const seen = new Set<string>()
			const keys: string[] = []
			for (const atom of this.#atoms.get(rule) ?? []) {
				const key = formatField(atom.check.field)
				if (this.#concluders.has(key) && !seen.has(key)) {
					seen.add(key)
					keys.push(key)
				}
			}
			this.#reads.set(rule, keys)
		}
	}

	get fields(): Subject {
		return this.#fields
	}

	get keys(): readonly string[] {
		return this.#keys
	}

	get ordered(): readonly Rule[] {
		return this.#ordered
	}

	atoms(rule: Rule): readonly Atom[] {
		return this.#atoms.get(rule) ?? []
	}

	conclusions(rule: Rule): ReadonlyArray<readonly [string, unknown]> {
		return this.#conclusions.get(rule) ?? []
	}

	reads(rule: Rule): readonly string[] {
		return this.#reads.get(rule) ?? []
	}

	sorted(key: string): readonly Rule[] {
		return this.#sortedConcluders.get(key) ?? []
	}

	concluders(key: string): readonly Rule[] {
		return this.#concluders.get(key) ?? []
	}

	concludes(key: string): boolean {
		return this.#concluders.has(key)
	}

	has(key: string): boolean {
		return Object.hasOwn(this.#fields, key)
	}

	field(key: string): unknown {
		return this.#fields[key]
	}

	set(key: string, value: unknown): void {
		this.#closed.delete(key)
		this.#fields[key] = value
	}

	closed(key: string): boolean {
		return this.#closed.has(key)
	}

	close(key: string): void {
		this.#closed.add(key)
	}

	marked(key: string): boolean {
		return this.#marked.has(key)
	}

	mark(key: string): void {
		this.#marked.add(key)
	}

	refusal(rule: Rule): ReasonRefusal | undefined {
		return this.#refusals.get(rule)
	}

	refuse(rule: Rule, refusal: ReasonRefusal): void {
		this.#refusals.set(rule, refusal)
	}
}
