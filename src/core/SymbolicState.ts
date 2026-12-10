import type { SymbolicStateInterface } from './types.js'

/**
 * Stores numeric bindings for one symbolic reasoning call.
 *
 * @remarks
 * The store has a null prototype, so a variable named `__proto__` lands as own data and a
 * name such as `toString` reads `undefined` until it is bound, never an inherited member.
 */
export class SymbolicState implements SymbolicStateInterface {
	// Null-prototype, so a variable literally named `__proto__` lands as own data.
	readonly #values: Record<string, number> = Object.create(null)

	constructor(values?: Readonly<Record<string, number>>) {
		if (values !== undefined) {
			for (const name of Object.keys(values)) {
				const value = values[name]
				if (value !== undefined) this.#values[name] = value
			}
		}
	}

	get values(): Readonly<Record<string, number>> {
		return this.#values
	}

	set(name: string, value: number): void {
		this.#values[name] = value
	}
}
