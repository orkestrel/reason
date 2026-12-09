import type { FieldPath, OptionFieldsFor } from '@orkestrel/contract'
import type {
	Atom,
	CheckState,
	Expression,
	LogicalStateInterface,
	LogicalStateOptions,
	ReasonRefusal,
	Rule,
	Subject,
} from './types.js'
import {
	arrayOf,
	defaultOption,
	isBoolean,
	isObject,
	isString,
	optionalOption,
	resolveField,
	resolveOptionFields,
} from '@orkestrel/contract'
import { DEFAULT_PRIORITY } from './constants.js'
import {
	extractAtoms,
	extractConclusions,
	formatField,
	scanCheck,
	sortByPriority,
} from './helpers.js'
import { isComparable, isComparison, isLogicalOperator, isReasonRefusal } from './validators.js'

/**
 * Stores the static rule topology, derived fields, closed keys, and dirty-rule
 * wakeup state of one logical reasoning call.
 *
 * @remarks
 * A conclusion key is one an enabled rule of the definition concludes. It holds a derived
 * value, or it is closed once every rule that could have concluded it settled without
 * firing, or it is still pending and reads `unread`. A closed key a fired rule read is marked:
 * deriving it afterwards would retract what that rule stood on. A rule that threw holds its
 * refusal, so it reads `unread` for the rest of the call and runs no further.
 *
 * Static topology (`ordered`, `atoms`, `conclusions`, `reads`, `subscribers`, `concluders`,
 * `keys`, concluded-key atom paths, and premise defects) can be shared from an immutable
 * `template` across calls, while per-call state (`fields`, pending keys, `closed`, `marked`,
 * `refusals`, `outcomes`, and `dirty` rules) starts fresh for every evaluation. Only a
 * `LogicalState` holds that private topology, so a `template` of any other kind is refused
 * at construction.
 */
export class LogicalState implements LogicalStateInterface {
	// Null-prototype, so a conclusion key literally named `__proto__` lands as own data.
	readonly #fields: Record<string, unknown> = Object.create(null)
	readonly #emptyRefusals: readonly ReasonRefusal[] = Object.freeze([])
	readonly #emptyKeys: readonly string[] = Object.freeze([])
	readonly #emptyAtoms: readonly Atom[] = Object.freeze([])
	// Each list holds its key's concluding rules by ascending priority, authored order breaking ties.
	readonly #concluders: ReadonlyMap<string, readonly Rule[]>
	readonly #keys: readonly string[]
	readonly #rules: readonly Rule[]
	readonly #ordered: readonly Rule[]
	readonly #empty: boolean
	readonly #skipped: readonly string[]
	readonly #planRefusals: readonly ReasonRefusal[]
	#positions: ReadonlyMap<Rule, number> | undefined
	readonly #atoms: ReadonlyMap<Rule, readonly Atom[]>
	readonly #conclusions: ReadonlyMap<Rule, ReadonlyArray<readonly [string, unknown]>>
	readonly #reads: ReadonlyMap<Rule, readonly string[]>
	readonly #subscribers: ReadonlyMap<string, readonly Rule[]>
	readonly #concludedAtoms: ReadonlyArray<readonly [string, FieldPath]>
	readonly #cachedDefects: ReadonlyMap<Rule, readonly ReasonRefusal[]> | undefined
	readonly #defects = new Map<Rule, readonly ReasonRefusal[]>()
	readonly #pending: Set<string>
	readonly #closed = new Set<string>()
	readonly #marked = new Set<string>()
	readonly #refusals = new Map<Rule, ReasonRefusal>()
	readonly #outcomes = new Map<Rule, CheckState>()
	readonly #dirty: Set<Rule>

	constructor(rules: readonly Rule[], options?: LogicalStateOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				// The brand check admits only a `LogicalState`, the one kind that holds the private topology.
				template: optionalOption(
					(value): value is LogicalStateInterface => isObject(value) && #rules in value,
				),
				empty: defaultOption(isBoolean, false),
				skipped: defaultOption(arrayOf(isString), []),
				refusals: defaultOption(arrayOf(isReasonRefusal), this.#emptyRefusals),
			} satisfies OptionFieldsFor<LogicalStateOptions>,
			{ door: 'LogicalState' },
		)
		const template = resolved.template
		if (template !== undefined && #rules in template) {
			this.#rules = template.#rules
			this.#ordered = template.#ordered
			this.#empty = template.#empty
			this.#skipped = template.#skipped
			this.#planRefusals = template.#planRefusals
			this.#positions = template.#positions
			this.#concluders = template.#concluders
			this.#keys = template.#keys
			this.#atoms = template.#atoms
			this.#conclusions = template.#conclusions
			this.#reads = template.#reads
			this.#subscribers = template.#subscribers
			this.#concludedAtoms = template.#concludedAtoms
			this.#cachedDefects = template.#cachedDefects ?? template.#defects
			this.#pending = new Set(this.#keys)
			this.#dirty = new Set(this.#ordered)
			return
		}

		this.#rules = rules
		this.#ordered = this.#orderRules(rules)
		this.#empty = resolved.empty
		this.#skipped = resolved.skipped
		this.#planRefusals = resolved.refusals
		this.#positions = undefined
		const concluders = new Map<string, Rule[]>()
		const atoms = new Map<Rule, readonly Atom[]>()
		const conclusions = new Map<Rule, ReadonlyArray<readonly [string, unknown]>>()
		for (let index = 0; index < rules.length; index += 1) {
			const rule = rules[index]
			if (rule === undefined) continue
			const { conclusion, premises } = rule
			const entries: ReadonlyArray<readonly [string, unknown]> =
				conclusion.form === 'atom'
					? [
							[
								typeof conclusion.check.field === 'string'
									? conclusion.check.field
									: formatField(conclusion.check.field),
								conclusion.check.value,
							],
						]
					: Object.entries(extractConclusions(conclusion))
			conclusions.set(rule, entries)
			for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
				const entry = entries[entryIndex]
				if (entry === undefined) continue
				const key = entry[0]
				const known = concluders.get(key)
				if (known === undefined) concluders.set(key, [rule])
				else known.push(rule)
			}
			atoms.set(
				rule,
				premises.length === 1 && premises[0]?.form === 'atom'
					? [premises[0]]
					: this.#collectAtoms(premises),
			)
		}
		const ranked = new Map<string, readonly Rule[]>()
		const keys: string[] = []
		for (const [key, list] of concluders) {
			keys.push(key)
			ranked.set(key, list.length <= 1 ? list : this.#orderRules(list))
		}
		const reads = new Map<Rule, readonly string[]>()
		const subscribers = new Map<string, Rule[]>()
		for (let index = 0; index < this.#ordered.length; index += 1) {
			const rule = this.#ordered[index]
			if (rule === undefined) continue
			const ruleAtoms = atoms.get(rule) ?? this.#emptyAtoms
			if (ruleAtoms.length === 1) {
				const only = ruleAtoms[0]
				if (only === undefined) {
					reads.set(rule, this.#emptyKeys)
					continue
				}
				const field = only.check.field
				const key = typeof field === 'string' ? field : formatField(field)
				if (concluders.has(key)) {
					reads.set(rule, [key])
					const readers = subscribers.get(key)
					if (readers === undefined) subscribers.set(key, [rule])
					else readers.push(rule)
				} else {
					reads.set(rule, this.#emptyKeys)
				}
				continue
			}
			const seen = new Set<string>()
			const readKeys: string[] = []
			for (let atomIndex = 0; atomIndex < ruleAtoms.length; atomIndex += 1) {
				const atom = ruleAtoms[atomIndex]
				if (atom === undefined) continue
				const field = atom.check.field
				const key = typeof field === 'string' ? field : formatField(field)
				if (concluders.has(key) && !seen.has(key)) {
					seen.add(key)
					readKeys.push(key)
					const readers = subscribers.get(key)
					if (readers === undefined) subscribers.set(key, [rule])
					else readers.push(rule)
				}
			}
			reads.set(rule, readKeys.length === 0 ? this.#emptyKeys : readKeys)
		}
		this.#concluders = ranked
		this.#keys = keys
		this.#atoms = atoms
		this.#conclusions = conclusions
		this.#reads = reads
		this.#subscribers = subscribers
		this.#concludedAtoms = this.#indexConcludedAtoms(rules, atoms, concluders)
		this.#cachedDefects = undefined
		this.#pending = new Set(this.#keys)
		this.#dirty = new Set(this.#ordered)
	}

	get fields(): Subject {
		return this.#fields
	}

	get keys(): readonly string[] {
		return this.#keys
	}

	get rules(): readonly Rule[] {
		return this.#rules
	}

	get ordered(): readonly Rule[] {
		return this.#ordered
	}

	get empty(): boolean {
		return this.#empty
	}

	get skipped(): readonly string[] {
		return this.#skipped
	}

	get refusals(): readonly ReasonRefusal[] {
		return this.#planRefusals
	}

	atoms(rule: Rule): readonly Atom[] {
		return this.#atoms.get(rule) ?? this.#emptyAtoms
	}

	conclusions(rule: Rule): ReadonlyArray<readonly [string, unknown]> {
		return this.#conclusions.get(rule) ?? []
	}

	reads(rule: Rule): readonly string[] {
		return this.#reads.get(rule) ?? []
	}

	subscribers(key: string): readonly Rule[] {
		return this.#subscribers.get(key) ?? []
	}

	concluders(key: string): readonly Rule[] {
		return this.#concluders.get(key) ?? []
	}

	concludes(key: string): boolean {
		return this.#concluders.has(key)
	}

	pending(): readonly string[] {
		return [...this.#pending]
	}

	has(key: string): boolean {
		return Object.hasOwn(this.#fields, key)
	}

	field(key: string): unknown {
		return this.#fields[key]
	}

	set(key: string, value: unknown): void {
		this.#closed.delete(key)
		this.#pending.delete(key)
		this.#fields[key] = value
		this.#wake(key)
	}

	closed(key: string): boolean {
		return this.#closed.has(key)
	}

	close(key: string): void {
		if (this.#closed.has(key)) return
		this.#pending.delete(key)
		this.#closed.add(key)
		this.#wake(key)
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

	outcome(rule: Rule): CheckState | undefined {
		return this.#outcomes.get(rule)
	}

	record(rule: Rule, state: CheckState): CheckState {
		this.#outcomes.set(rule, state)
		this.#dirty.delete(rule)
		return state
	}

	dirty(rule: Rule): boolean {
		return this.#dirty.has(rule)
	}

	drain(): readonly Rule[] {
		if (this.#dirty.size === 0) return []
		if (this.#dirty.size === this.#ordered.length) {
			this.#dirty.clear()
			return this.#ordered
		}
		if (this.#dirty.size === 1) {
			const [only] = this.#dirty
			this.#dirty.clear()
			return only === undefined ? [] : [only]
		}
		const batch = [...this.#dirty]
		this.#dirty.clear()
		const positions = this.#positionsMap()
		batch.sort((left, right) => (positions.get(left) ?? 0) - (positions.get(right) ?? 0))
		return batch
	}

	defects(rule: Rule): readonly ReasonRefusal[] {
		const cached = this.#cachedDefects?.get(rule)
		if (cached !== undefined) return cached
		const known = this.#defects.get(rule)
		if (known !== undefined) return known
		const collected = this.#collectDefects(rule)
		const stored = collected.length === 0 ? this.#emptyRefusals : collected
		this.#defects.set(rule, stored)
		return stored
	}

	supplied(subject: Subject): readonly string[] {
		const seen = new Set<string>()
		for (let index = 0; index < this.#concludedAtoms.length; index += 1) {
			const pair = this.#concludedAtoms[index]
			if (pair === undefined) continue
			const [key, field] = pair
			if (seen.has(key)) continue
			const held =
				typeof field === 'string'
					? Object.hasOwn(subject, key)
					: Object.hasOwn(subject, key) || resolveField(subject, field) !== undefined
			if (held) seen.add(key)
		}
		return [...seen]
	}

	#wake(key: string): void {
		const readers = this.#subscribers.get(key)
		if (readers === undefined) return
		for (let index = 0; index < readers.length; index += 1) {
			const reader = readers[index]
			if (reader !== undefined) this.#dirty.add(reader)
		}
	}

	#orderRules(rules: readonly Rule[]): readonly Rule[] {
		const ordered: Rule[] = []
		for (let index = 0; index < rules.length; index += 1) {
			const rule = rules[index]
			if (isObject(rule)) ordered.push(rule)
		}
		if (ordered.length <= 1) return ordered
		for (let index = 1; index < ordered.length; index += 1) {
			const previous = ordered[index - 1]
			const current = ordered[index]
			if (
				previous !== undefined &&
				current !== undefined &&
				!((previous.priority ?? DEFAULT_PRIORITY) <= (current.priority ?? DEFAULT_PRIORITY))
			) {
				return sortByPriority(ordered)
			}
		}
		return ordered
	}

	#collectAtoms(premises: readonly Expression[]): readonly Atom[] {
		const collected: Atom[] = []
		for (let index = 0; index < premises.length; index += 1) {
			const premise = premises[index]
			if (premise === undefined) continue
			if (premise.form === 'atom') {
				collected.push(premise)
				continue
			}
			const nested = extractAtoms(premise)
			for (let nestedIndex = 0; nestedIndex < nested.length; nestedIndex += 1) {
				const atom = nested[nestedIndex]
				if (atom !== undefined) collected.push(atom)
			}
		}
		return collected
	}

	#positionsMap(): ReadonlyMap<Rule, number> {
		if (this.#positions !== undefined) return this.#positions
		const positions = new Map<Rule, number>()
		for (let index = 0; index < this.#ordered.length; index += 1) {
			const rule = this.#ordered[index]
			if (rule !== undefined) positions.set(rule, index)
		}
		this.#positions = positions
		return positions
	}

	#indexConcludedAtoms(
		rules: readonly Rule[],
		atoms: ReadonlyMap<Rule, readonly Atom[]>,
		concluders: ReadonlyMap<string, readonly Rule[]>,
	): ReadonlyArray<readonly [string, FieldPath]> {
		const concludedAtoms: Array<readonly [string, FieldPath]> = []
		const seenStrings = new Set<string>()
		const seenArrays = new Set<string>()
		for (let index = 0; index < rules.length; index += 1) {
			const rule = rules[index]
			if (rule === undefined) continue
			const conclusion = rule.conclusion
			if (conclusion.form === 'atom') {
				this.#recordConcludedField(
					conclusion.check.field,
					concluders,
					seenStrings,
					seenArrays,
					concludedAtoms,
				)
			} else {
				const extra = extractAtoms(conclusion)
				for (let extraIndex = 0; extraIndex < extra.length; extraIndex += 1) {
					const atom = extra[extraIndex]
					if (atom !== undefined) {
						this.#recordConcludedField(
							atom.check.field,
							concluders,
							seenStrings,
							seenArrays,
							concludedAtoms,
						)
					}
				}
			}
			const ruleAtoms = atoms.get(rule) ?? this.#emptyAtoms
			for (let atomIndex = 0; atomIndex < ruleAtoms.length; atomIndex += 1) {
				const atom = ruleAtoms[atomIndex]
				if (atom !== undefined) {
					this.#recordConcludedField(
						atom.check.field,
						concluders,
						seenStrings,
						seenArrays,
						concludedAtoms,
					)
				}
			}
		}
		return concludedAtoms
	}

	#recordConcludedField(
		field: FieldPath,
		concluders: ReadonlyMap<string, readonly Rule[]>,
		seenStrings: Set<string>,
		seenArrays: Set<string>,
		concludedAtoms: Array<readonly [string, FieldPath]>,
	): void {
		if (typeof field === 'string') {
			if (seenStrings.has(field) || !concluders.has(field)) return
			seenStrings.add(field)
			concludedAtoms.push([field, field])
			return
		}
		const key = formatField(field)
		if (!concluders.has(key)) return
		const pathKey = JSON.stringify(field)
		if (seenArrays.has(pathKey)) return
		seenArrays.add(pathKey)
		concludedAtoms.push([key, field])
	}

	// Inspects a rule's premise tree iteratively so malformed parts hidden behind short-circuited
	// connectives refuse the run as `validate()` refuses them.
	#collectDefects(rule: Rule): readonly ReasonRefusal[] {
		if (rule.premises.length === 1) {
			const only = rule.premises[0]
			if (only !== undefined && only.form === 'atom') {
				const { check } = only
				const operator: string = check.operator
				if (!isComparison(operator)) return [{ cause: 'operator', rule: rule.id, operator }]
				if ((operator === 'equals' || operator === 'not') && isComparable(check.value)) {
					return this.#emptyRefusals
				}
				return scanCheck(check).length > 0
					? [{ cause: 'definition', rule: rule.id }]
					: this.#emptyRefusals
			}
		}
		const stack: Expression[] = []
		for (let index = rule.premises.length - 1; index >= 0; index -= 1) {
			const premise = rule.premises[index]
			if (premise !== undefined) stack.push(premise)
		}
		const visited: Expression[] = []
		while (stack.length > 0) {
			const node = stack.pop()
			if (node === undefined) continue
			visited.push(node)
			if (node.form === 'compound') {
				for (let index = node.operands.length - 1; index >= 0; index -= 1) {
					const operand = node.operands[index]
					if (operand !== undefined) stack.push(operand)
				}
			}
		}
		const collected: ReasonRefusal[] = []
		const hasDefinitionFault = visited.some((node) => {
			if (node.form === 'atom') {
				return isComparison(node.check.operator) && scanCheck(node.check).length > 0
			}
			const { operator, operands } = node
			const validArity =
				operator === 'not'
					? operands.length === 1
					: operator === 'implies' || operator === 'xor'
						? operands.length === 2
						: operands.length > 0
			return !isLogicalOperator(operator) || !validArity
		})
		if (hasDefinitionFault) collected.push({ cause: 'definition', rule: rule.id })
		const unknownOperators = new Set(
			visited.flatMap((node): readonly string[] => {
				if (node.form !== 'atom') return []
				const operator: string = node.check.operator
				return isComparison(operator) ? [] : [operator]
			}),
		)
		for (const operator of unknownOperators) {
			collected.push({ cause: 'operator', rule: rule.id, operator })
		}
		return collected.length === 0 ? this.#emptyRefusals : collected
	}
}
