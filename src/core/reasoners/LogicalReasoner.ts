import type { AuditFault, LiteralValue, OptionFieldsFor } from '@orkestrel/contract'
import type {
	Check,
	CheckResult,
	CheckState,
	Definition,
	EvaluatorInterface,
	Expression,
	LogicalDefinition,
	LogicalReasonerOptions,
	LogicalStateInterface,
	Reasoning,
	ReasonRefusal,
	ReasonResult,
	ReasonValidationResult,
	ReasonerInterface,
	Rule,
	RuleResult,
	Subject,
	SubjectAdmission,
} from '../types.js'
import {
	attempt,
	defaultOption,
	errorToMessage,
	isArray,
	isBoolean,
	isObject,
	isString,
	isSuccess,
	optionalOption,
	resolveOptions,
} from '@orkestrel/contract'
import {
	buildRefusedResult,
	collectConcluders,
	collectReachable,
	combineStates,
	describeMismatch,
	equalValues,
	extractAtoms,
	extractConclusions,
	filterUniqueFaults,
	findDuplicates,
	findNegativeCycles,
	formatField,
	matchesFrozenTree,
	readClosedState,
	readExpectedKind,
	scanConclusion,
	scanConclusionValues,
	scanExpression,
	scanShape,
	scanShapeConclusions,
	scanShapeReads,
	valueToFault,
} from '../helpers.js'
import { DEFAULT_DEPTH, DEFAULT_TRACE, LOGICAL_ID } from '../constants.js'
import { LogicalState } from '../LogicalState.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { Evaluator } from '../operators/Evaluator.js'
import {
	isCheckState,
	isComparable,
	isComparison,
	isEvaluator,
	isFieldPath,
	isLogicalDefinition,
	isRule,
	isRunnableCheck,
	isRunnableDefinition,
	isRunnableExpression,
	isRunnableTree,
} from '../validators.js'

/**
 * Deduces states from rules with forward or backward chaining, refusing what it cannot read.
 *
 * @remarks
 * An atom on an input field reads through the evaluator, and a field it cannot read is
 * `unread`. A connective combines its operands in strong Kleene logic, so `unread` survives
 * only where the answer could still change. Closed-world covers one thing: a key an enabled
 * rule of the same definition concludes.
 *
 * Forward chaining runs in two phases. An atom on a conclusion key no rule has derived reads
 * `unread`, so a rule reading it holds, and rules fire to convergence. Then every such key whose
 * concluding rules have all settled unmet closes without writing `false` (`equals` and `any` read
 * `unmet`, `not` and `none` read `met` — write `not true` rather than `equals false` — and
 * ordering or range comparisons read `unread`), and held rules run again. A key no rule can
 * settle because it only waits on itself closes too, so a positive cycle is unmet rather than stuck.
 * Rules fire from one snapshot per pass, in ascending `priority` order. Deriving a key a fired rule
 * read as closed refuses as unstratified, and hitting `depth` refuses.
 *
 * Backward chaining answers from that same loop, so both strategies reach one model and refuse
 * the same runs, and `depth` counts the same passes in each. What differs is the trace: after the
 * answer, backward also proves each rule goal-first on its own state, to say why. An atom on an underived
 * conclusion key tries the rules concluding that key, matched by field alone, and re-reads the
 * overlay once one fires, so `score above 5` never proves through `score equals 5`. Those proofs
 * answer nothing: each trace line opens `Proof:` and states an attempt, not a rule's state, a proof
 * past `depth` stops and says so, and a proof that fails outright stops and leaves the answer alone.
 *
 * A subject may not supply a conclusion key, because that would assert what a rule has to derive.
 * Any rule left `unread` refuses the run: `success` is false and `faults` lists the input fields
 * that were not read. A derived value a rule's read cannot use, a string under `above` for one,
 * refuses too, as a refusal and not a fault, because no input is missing. A rule the engine
 * cannot run refuses before any rule runs, and one that throws refuses alone. A definition with a
 * `shape` admits its subject through the door first. Nothing mutates its inputs; fully
 * deterministic.
 *
 * @example
 * ```ts
 * import {
 * 	createAtom,
 * 	createLogicalDefinition,
 * 	createLogicalReasoner,
 * 	createRule,
 * } from '@orkestrel/reason'
 *
 * const reasoner = createLogicalReasoner()
 * const definition = createLogicalDefinition('e', 'Eligibility', [
 * 	createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
 * ])
 * reasoner.supports(definition) // true
 * reasoner.validate(definition).valid // true
 * const result = reasoner.reason({ age: 25 }, definition)
 * if (result.reasoning === 'logical') result.conclusion // 'met'
 * ```
 */
export class LogicalReasoner implements ReasonerInterface {
	readonly #id: string
	readonly #evaluator: EvaluatorInterface
	readonly #trace: boolean
	readonly #door = new SubjectDoor()
	readonly #frozen = new WeakSet<object>()
	readonly #validations = new WeakMap<Definition, ReasonValidationResult>()
	readonly #plans = new WeakMap<LogicalDefinition, LogicalStateInterface | false>()

	constructor(options?: LogicalReasonerOptions) {
		const resolved = resolveOptions(
			options,
			{
				id: defaultOption(isString, LOGICAL_ID),
				evaluator: optionalOption(isEvaluator),
				trace: defaultOption(isBoolean, DEFAULT_TRACE),
			} satisfies OptionFieldsFor<LogicalReasonerOptions>,
			{ door: 'LogicalReasoner' },
		)
		this.#id = resolved.id
		this.#evaluator = resolved.evaluator ?? new Evaluator()
		this.#trace = resolved.trace
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'logical'
	}

	/** Reports whether the definition's `reasoning` equals `logical`. */
	supports(definition: Definition): boolean {
		return definition.reasoning === 'logical'
	}

	/** Reports a definition's structural errors and soft warnings, evaluating nothing. */
	validate(definition: Definition): ReasonValidationResult {
		if (!isObject(definition) || definition.reasoning !== 'logical') {
			return { valid: false, errors: [describeMismatch('logical', definition)], warnings: [] }
		}
		const cached = this.#validations.get(definition)
		if (cached !== undefined) return cached
		const frozen = this.#isFrozen(definition)
		const result = this.#validateDefinition(definition)
		if (!frozen) return result
		const snapshot: ReasonValidationResult = Object.freeze({
			valid: result.valid,
			errors: Object.freeze([...result.errors]),
			warnings: Object.freeze([...result.warnings]),
		})
		this.#validations.set(definition, snapshot)
		return snapshot
	}

	#validateDefinition(definition: LogicalDefinition | Definition): ReasonValidationResult {
		if (definition.reasoning !== 'logical') {
			return { valid: false, errors: [describeMismatch('logical', definition)], warnings: [] }
		}
		const rules: unknown = definition.rules
		if (!isLogicalDefinition(definition)) {
			const entries: readonly unknown[] = isArray(rules) ? rules : []
			return {
				valid: false,
				errors: [
					'Definition does not match the logical definition shape',
					...entries.flatMap((rule, index) =>
						isRule(rule) ? [] : [`Rule at index ${String(index)} is malformed`],
					),
				],
				warnings: [],
			}
		}
		const enabled = definition.rules.filter((rule) => rule.enabled !== false)
		const cycles = findNegativeCycles(enabled)
		const shape = definition.shape
		const concluders = collectConcluders(enabled)
		const reads = enabled.flatMap((rule) =>
			rule.premises.flatMap((premise) => extractAtoms(premise)).map((atom) => atom.check),
		)
		const scan =
			shape === undefined
				? { errors: [], warnings: [] }
				: scanShapeReads(shape, reads, [], new Set(concluders.keys()))
		const concludedWarnings = this.#scanConcludedReads(enabled, concluders)
		const errors = [
			...(definition.id ? [] : ['Definition must have an id']),
			...(definition.name ? [] : ['Definition must have a name']),
			...(definition.rules.length === 0 ? ['Definition must have at least one rule'] : []),
			...findDuplicates(definition.rules).map((id) => `Duplicate rule id "${id}"`),
			...definition.rules.flatMap((rule) => [
				...(rule.id ? [] : ['Rule must have an id']),
				...(rule.premises.length === 0 ? [`Rule "${rule.id}" has no premises`] : []),
				...rule.premises.flatMap((premise) => scanExpression(premise)),
				...scanConclusion(rule.conclusion),
				...scanConclusionValues(rule.conclusion),
			]),
			...(cycles.length === 0
				? []
				: [`Conclusions depend on their own negation: ${cycles.join(', ')}`]),
			...(shape === undefined
				? []
				: [...scanShape(shape), ...scanShapeConclusions(shape, enabled)]),
			...scan.errors,
		]
		return {
			valid: errors.length === 0,
			errors,
			warnings: [...new Set([...scan.warnings, ...concludedWarnings])],
		}
	}

	#scanConcludedReads(
		enabled: readonly Rule[],
		concluders: ReadonlyMap<string, readonly Rule[]>,
	): readonly string[] {
		const warnings: string[] = []
		const typesByKey = new Map<string, Set<string>>()
		for (const [key, rules] of concluders) {
			const types = new Set<string>()
			for (const rule of rules) {
				for (const [concludedKey, concludedValue] of Object.entries(
					extractConclusions(rule.conclusion),
				)) {
					if (concludedKey === key && concludedValue !== null) {
						types.add(typeof concludedValue)
					}
				}
			}
			typesByKey.set(key, types)
		}
		for (const rule of enabled) {
			for (const premise of rule.premises) {
				for (const atom of extractAtoms(premise)) {
					const { field, operator, value } = atom.check
					const name = formatField(field)
					const concludedTypes = typesByKey.get(name)
					if (concludedTypes === undefined) continue
					if (operator === 'equals' && value === false) {
						warnings.push(
							`Premise on concluded key "${name}" compares equals false, which no rule can conclude; use "not" with true for an underived key`,
						)
						continue
					}
					if (
						(operator === 'equals' || operator === 'not') &&
						isComparable(value) &&
						value !== null &&
						concludedTypes.size > 0 &&
						!concludedTypes.has(typeof value)
					) {
						warnings.push(
							`Premise on concluded key "${name}" compares ${typeof value} against rules that conclude ${[...concludedTypes].join(', ')}`,
						)
					}
				}
			}
		}
		return warnings
	}

	/**
	 * Evaluates one subject against a definition, throwing only `MISMATCH` for a wrong reasoning — a
	 * malformed definition yields a failure result.
	 */
	reason(subject: Subject, definition: Definition): ReasonResult {
		if (definition.reasoning !== 'logical') {
			throw new ReasonError(
				'MISMATCH',
				`Expected logical definition, got "${definition.reasoning}"`,
				{ definition: definition.id, reasoning: this.reasoning },
			)
		}

		const frozen = this.#isFrozen(definition)
		const plan = frozen ? this.#plan(definition) : undefined

		// Runtime never assumes validate() ran — a malformed definition is a failure
		// result, not a throw.
		if (plan === false || (plan === undefined && !isRunnableDefinition(definition))) {
			return buildRefusedResult(definition, { refusals: [{ cause: 'definition' }], faults: [] })
		}

		const admission = this.#door.admit(subject, definition.shape)
		const admitted = admission.subject
		if (admitted === undefined) return buildRefusedResult(definition, admission)

		const trace: string[] = []
		const refusals: ReasonRefusal[] = []
		const rules =
			plan !== undefined
				? this.#applyPlan(plan, trace, refusals)
				: this.#prepare(definition, trace, refusals)
		const template = plan

		// A chain of thousands of rules at a raised `depth` can exhaust the stack. That is a refusal
		// like any other, because a reasoner's single throw is `MISMATCH`.
		const chained = attempt(() => {
			const state = new LogicalState(rules, template === undefined ? undefined : { template })
			const supplied = state.supplied(admitted)
			refusals.push(...supplied.map((key): ReasonRefusal => ({ cause: 'supplied', key })))
			if (supplied.length > 0) return undefined
			this.#chain(definition, admitted, state, trace, refusals)
			const faults = this.#collectFaults(rules, admitted, state, refusals)
			const results = rules.map((rule) => this.#buildRuleResult(rule, admitted, state))
			return { faults, results, state }
		})
		if (!isSuccess(chained)) {
			refusals.push({ cause: 'thrown', message: errorToMessage(chained.error) })
			return this.#buildResult([], [], trace, refusals, admission)
		}
		if (chained.value === undefined) return this.#buildResult([], [], trace, refusals, admission)
		// Last, so what a proof reads cannot change what the answer read.
		if (this.#trace && definition.strategy === 'backward') {
			this.#prove(definition, rules, admitted, trace, frozen ? chained.value.state : undefined)
		}
		const { results, faults, state } = chained.value
		return this.#buildResult(results, faults, trace, refusals, admission, state)
	}

	#isFrozen(root: unknown): boolean {
		if (!isObject(root) || isArray(root)) return false
		if (this.#frozen.has(root)) return true
		const frozen = matchesFrozenTree(root)
		if (frozen) this.#frozen.add(root)
		return frozen
	}

	#plan(definition: LogicalDefinition): LogicalStateInterface | false {
		const cached = this.#plans.get(definition)
		if (cached !== undefined) return cached
		if (!isRunnableDefinition(definition)) {
			this.#plans.set(definition, false)
			return false
		}
		const skipped: string[] = []
		const refusals: ReasonRefusal[] = []
		const rules = this.#selectRules(definition.rules, this.#trace ? skipped : undefined, refusals)
		const template = new LogicalState(rules, {
			empty: definition.rules.length === 0,
			skipped,
			refusals,
		})
		for (const rule of rules) template.defects(rule)
		this.#plans.set(definition, template)
		return template
	}

	#applyPlan(
		plan: LogicalStateInterface,
		trace: string[],
		refusals: ReasonRefusal[],
	): readonly Rule[] {
		if (plan.empty) {
			if (this.#trace) trace.push('No rules defined')
			refusals.push({ cause: 'definition' })
		}
		if (this.#trace && plan.skipped.length > 0) trace.push(...plan.skipped)
		for (const refusal of plan.refusals) refusals.push({ ...refusal })
		return plan.rules
	}

	#prepare(
		definition: LogicalDefinition,
		trace: string[],
		refusals: ReasonRefusal[],
	): readonly Rule[] {
		if (definition.rules.length === 0) {
			if (this.#trace) trace.push('No rules defined')
			refusals.push({ cause: 'definition' })
		}
		return this.#selectRules(definition.rules, this.#trace ? trace : undefined, refusals)
	}

	// Keeps the rules that can run, in authored order: a disabled rule is skipped and traced, and
	// a malformed one refuses the run instead of quietly dropping what it would have decided.
	#selectRules(
		rules: readonly Rule[],
		trace: string[] | undefined,
		refusals: ReasonRefusal[],
	): readonly Rule[] {
		const selected: Rule[] = []
		for (let index = 0; index < rules.length; index += 1) {
			const rule = rules[index]
			if (!Object.hasOwn(rules, index)) {
				refusals.push({ cause: 'definition', index })
				continue
			}
			try {
				if (rule !== undefined) this.#selectRule(rule, index, trace, refusals, selected)
				else refusals.push({ cause: 'definition', index })
			} catch (error) {
				refusals.push({ cause: 'thrown', index, message: errorToMessage(error) })
			}
		}
		return selected
	}

	#selectRule(
		rule: Rule,
		index: number,
		trace: string[] | undefined,
		refusals: ReasonRefusal[],
		selected: Rule[],
	): void {
		if (isObject(rule) && !Array.isArray(rule) && rule.enabled === false) {
			const id = rule.id
			if (trace !== undefined) trace.push(`Skipped rule "${id}" (disabled)`)
			else if (!isString(id)) this.#coerce(id)
			return
		}
		if (!isObject(rule) || Array.isArray(rule) || !isString(rule.id)) {
			refusals.push({ cause: 'definition', index })
			return
		}
		const { id, conclusion } = rule
		const name: unknown = rule.name
		const description: unknown = rule.description
		const priority: unknown = rule.priority
		const enabled: unknown = rule.enabled
		const premises: unknown = rule.premises
		if (
			typeof name !== 'string' ||
			(description !== undefined && typeof description !== 'string') ||
			(priority !== undefined && typeof priority !== 'number') ||
			(enabled !== undefined && typeof enabled !== 'boolean') ||
			!Array.isArray(premises) ||
			premises.length === 0 ||
			!isObject(conclusion)
		) {
			refusals.push({ cause: 'definition', rule: id })
			return
		}
		const premisesOk =
			premises.length === 1 && Object.hasOwn(premises, 0)
				? this.#singlePremiseJoins(premises[0])
				: this.#premisesJoin(premises)
		if (!premisesOk) {
			refusals.push({ cause: 'definition', rule: id })
			return
		}
		if (this.#singleConclusionAsserts(conclusion) || this.#asserts(conclusion)) {
			selected.push(rule)
			return
		}
		if (!isRunnableExpression(conclusion)) {
			refusals.push({ cause: 'definition', rule: id })
			return
		}
		const operators = extractAtoms(conclusion).map((atom): string => atom.check.operator)
		const unknown = [...new Set(operators)].filter((operator) => !isComparison(operator))
		if (unknown.length === 0) {
			refusals.push({ cause: 'definition', rule: id })
			return
		}
		for (const operator of unknown) refusals.push({ cause: 'operator', rule: id, operator })
	}

	#coerce(value: string): string {
		return `${value}`
	}

	#singleConclusionAsserts(conclusion: object): boolean {
		if (Array.isArray(conclusion) || Reflect.get(conclusion, 'form') !== 'atom') return false
		const check: unknown = Reflect.get(conclusion, 'check')
		if (!isObject(check) || !isRunnableCheck(check)) return false
		if (Reflect.get(check, 'operator') !== 'equals') return false
		const value: unknown = Reflect.get(check, 'value')
		return value !== false && isComparable(value)
	}

	#singlePremiseJoins(premise: unknown): boolean {
		if (isObject(premise) && !Array.isArray(premise) && Reflect.get(premise, 'form') === 'atom') {
			return isRunnableCheck(Reflect.get(premise, 'check'))
		}
		return this.#joins(premise)
	}

	// True if every premise is dense, runnable, and every connective joins at least one operand.
	// Combines runnability and join checks in one pass so a premise tree is walked once.
	#premisesJoin(premises: readonly unknown[]): boolean {
		for (let index = 0; index < premises.length; index += 1) {
			if (!Object.hasOwn(premises, index) || !this.#joins(premises[index])) return false
		}
		return true
	}

	// True if every connective of a premise joins something and every node can run. A settled
	// branch is never read, so an empty one refuses here or nowhere.
	#joins(premise: unknown): boolean {
		return isRunnableTree(premise, (node) => {
			const form = Reflect.get(node, 'form')
			if (form === 'atom') return isRunnableCheck(Reflect.get(node, 'check')) ? [] : undefined
			if (form !== 'compound' || typeof Reflect.get(node, 'operator') !== 'string') {
				return undefined
			}
			const operands = Reflect.get(node, 'operands')
			return isArray<unknown>(operands) && operands.length > 0 ? operands : undefined
		})
	}

	// True if a conclusion is runnable and only asserts: `equals` atoms under `and`, at least one,
	// each asserting a comparable non-false value with at most one distinct value per key.
	#asserts(conclusion: Expression): boolean {
		const seen = new Map<string, unknown>()
		return isRunnableTree(conclusion, (node) => {
			const form = Reflect.get(node, 'form')
			if (form === 'atom') {
				const check = Reflect.get(node, 'check')
				if (!isRunnableCheck(check) || Reflect.get(check, 'operator') !== 'equals') {
					return undefined
				}
				const value = Reflect.get(check, 'value')
				if (value === false || !isComparable(value)) return undefined
				const field: unknown = Reflect.get(check, 'field')
				if (!isFieldPath(field)) return undefined
				const key = formatField(field)
				if (seen.has(key) && seen.get(key) !== value) return undefined
				seen.set(key, value)
				return []
			}
			if (form !== 'compound' || Reflect.get(node, 'operator') !== 'and') return undefined
			const operands = Reflect.get(node, 'operands')
			return isArray<unknown>(operands) && operands.length > 0 ? operands : undefined
		})
	}

	#buildResult(
		rules: readonly RuleResult[],
		faults: readonly AuditFault[],
		trace: readonly string[],
		refusals: readonly ReasonRefusal[],
		admission: SubjectAdmission,
		state?: LogicalStateInterface,
	): ReasonResult {
		const success = refusals.length === 0 && faults.length === 0
		const derived: Record<string, LiteralValue | null> = Object.create(null)
		if (success && state !== undefined) {
			for (const key of state.keys) {
				if (!state.has(key)) continue
				const value = state.field(key)
				if (isComparable(value)) {
					Reflect.defineProperty(derived, key, {
						value,
						enumerable: true,
						writable: true,
						configurable: true,
					})
				}
			}
		}
		Object.freeze(derived)
		return {
			reasoning: 'logical',
			conclusion: success ? (rules.at(-1)?.state ?? 'unmet') : 'unread',
			rules,
			count: rules.reduce((total, rule) => (rule.state === 'met' ? total + 1 : total), 0),
			derived,
			success,
			trace,
			refusals,
			faults,
			repairs: admission.repairs,
			defaulted: admission.defaulted,
		}
	}

	// The answer is the supported model, which both strategies share, so it comes from this one
	// loop: a proof's order can take another value for a key two rules conclude, and a chain counts
	// differently from the goal down. Phase A fires what the overlay supports, phase B closes what
	// has settled, and each runs until the other has nothing to add.
	#chain(
		definition: LogicalDefinition,
		subject: Subject,
		state: LogicalStateInterface,
		trace: string[],
		refusals: ReasonRefusal[],
	): void {
		const depth = definition.depth ?? DEFAULT_DEPTH
		const name = definition.strategy === 'backward' ? 'Backward' : 'Forward'
		const pass = this.#settle(subject, state, trace, refusals, 1, depth)
		if (pass === undefined) refusals.push({ cause: 'depth', depth })
		else if (refusals.length === 0 && this.#trace) {
			trace.push(`${name} chaining converged at iteration ${pass}`)
		}
	}

	// One pass evaluates only dirty rules from one snapshot, and `depth` counts the passes that
	// derive something. Closing and observing convergence cost nothing, so a chain of exactly
	// `depth` hops settles. Every pass derives a key or closes one, so the keys bound the
	// recursion. Returns the pass that found nothing left to do, or undefined when `depth` ran out
	// first; a refusal ends the walk too.
	#settle(
		subject: Subject,
		state: LogicalStateInterface,
		trace: string[],
		refusals: ReasonRefusal[],
		pass: number,
		depth: number,
	): number | undefined {
		const batch = state.drain()
		const fired: Rule[] = []
		for (let index = 0; index < batch.length; index += 1) {
			const rule = batch[index]
			if (rule !== undefined && this.#evaluateRule(rule, subject, state) === 'met') {
				fired.push(rule)
			}
		}
		for (let index = 0; index < fired.length; index += 1) {
			const rule = fired[index]
			if (rule !== undefined) this.#markClosedReads(rule, state)
		}
		const fresh: Rule[] = []
		for (let index = 0; index < fired.length; index += 1) {
			const rule = fired[index]
			if (rule === undefined) continue
			const entries = state.conclusions(rule)
			for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
				const entry = entries[entryIndex]
				if (entry === undefined) continue
				const [key, value] = entry
				if (!state.has(key) || !equalValues(state.field(key), value)) {
					fresh.push(rule)
					break
				}
			}
		}
		if (fresh.length === 0) {
			return this.#close(subject, state)
				? this.#settle(subject, state, trace, refusals, pass, depth)
				: pass
		}
		if (pass > depth) return undefined
		const target = this.#trace ? trace : undefined
		for (const rule of fresh) this.#derive(rule, state, target, refusals, `iteration ${pass}`)
		if (refusals.length > 0) return pass
		return this.#settle(subject, state, trace, refusals, pass + 1, depth)
	}

	#markClosedReads(rule: Rule, state: LogicalStateInterface): void {
		for (const key of state.reads(rule)) {
			if (state.closed(key)) state.mark(key)
		}
	}

	// Writes a met rule's conclusions. A second value for a derived key and a key a fired rule
	// read as closed both refuse, because either would retract what is already settled.
	#derive(
		rule: Rule,
		state: LogicalStateInterface,
		trace: string[] | undefined,
		refusals: ReasonRefusal[],
		place: string,
	): void {
		for (const [key, value] of state.conclusions(rule)) {
			if (state.has(key)) {
				if (!equalValues(state.field(key), value)) {
					refusals.push({ cause: 'conflict', rule: rule.id, key, actual: value })
				}
				continue
			}
			if (state.marked(key)) {
				refusals.push({ cause: 'order', rule: rule.id, key })
				continue
			}
			state.set(key, value)
			if (trace !== undefined)
				trace.push(`Rule "${rule.id}" derived: ${key}=${String(value)} (${place})`)
		}
	}

	// Closes every pending key whose concluding rules have all settled unmet. Runs only once nothing
	// fires, and the caller fires again after it, since closing a key can make a rule met. When
	// nothing settles and nothing waits on a real input, what remains only waits on itself, and
	// it closes too. True if anything closed.
	#close(subject: Subject, state: LogicalStateInterface): boolean {
		const pending = state.pending()
		if (pending.length === 0) return false
		const settled = pending.filter((key) =>
			state.concluders(key).every((rule) => state.outcome(rule) === 'unmet'),
		)
		const closing = settled.length > 0 ? settled : this.#findFreeKeys(pending, subject, state)
		for (const key of closing) state.close(key)
		return closing.length > 0
	}

	// An unread rule is blocked when it reads something no closing can supply: an input, a closed
	// key an ordering cannot use, a malformed atom. Blocking spreads to the rules that read what
	// a blocked rule concludes. A pending key no blocked rule concludes is free to close once all
	// it waits on waits on it too, so a cycle closes alone and what reads it settles afterwards.
	#findFreeKeys(
		pending: readonly string[],
		subject: Subject,
		state: LogicalStateInterface,
	): readonly string[] {
		const unread = state.ordered.filter((rule) => state.outcome(rule) === 'unread')
		const held = new Map<Rule, readonly Check[]>()
		const unreadReaders = new Map<string, Rule[]>()
		const blocked = new Set<Rule>()
		for (const rule of unread) {
			const checks =
				state.refusal(rule) === undefined
					? rule.premises.flatMap((premise) => this.#findUnreadChecks(premise, subject, state))
					: []
			held.set(rule, checks)
			if (checks.length === 0 || checks.some((check) => !this.#isPending(check, state))) {
				blocked.add(rule)
			}
			for (const check of checks) {
				const key = formatField(check.field)
				const readers = unreadReaders.get(key)
				if (readers === undefined) unreadReaders.set(key, [rule])
				else readers.push(rule)
			}
		}
		for (const rule of blocked) {
			for (const [key] of state.conclusions(rule)) {
				for (const reader of unreadReaders.get(key) ?? []) blocked.add(reader)
			}
		}
		const unblocked = pending.filter(
			(key) => !state.concluders(key).some((rule) => blocked.has(rule)),
		)
		if (unblocked.length === 0) return []
		const waits = unread.flatMap((rule) =>
			state
				.conclusions(rule)
				.flatMap(([key]) =>
					(held.get(rule) ?? []).map((check): readonly [string, string] => [
						key,
						formatField(check.field),
					]),
				),
		)
		const reach = new Map<string, ReadonlySet<string>>()
		return unblocked.filter((key) => {
			const target = reach.get(key) ?? collectReachable(key, waits)
			reach.set(key, target)
			return [...target].every((other) => {
				const back = reach.get(other) ?? collectReachable(other, waits)
				reach.set(other, back)
				return back.has(key)
			})
		})
	}

	#isPending(check: Check, state: LogicalStateInterface): boolean {
		const key = formatField(check.field)
		return state.concludes(key) && !state.has(key) && !state.closed(key)
	}

	// The proofs run on their own state and say why, each line marked as a proof. They run after
	// the answer and contain their own failure, so nothing they read, find, or fail at reaches it.
	#prove(
		definition: LogicalDefinition,
		rules: readonly Rule[],
		subject: Subject,
		trace: string[],
		template?: LogicalStateInterface,
	): void {
		const depth = definition.depth ?? DEFAULT_DEPTH
		const proved = attempt(() => {
			const proving = new LogicalState(rules, template === undefined ? undefined : { template })
			const proofs = new Map<Rule, CheckState>()
			for (const rule of proving.ordered) {
				this.#proveRule(rule, 0, proofs, subject, proving, trace, depth)
			}
		})
		if (!isSuccess(proved)) trace.push(`Proof: stopped: ${errorToMessage(proved.error)}`)
	}

	#proveRule(
		rule: Rule,
		depth: number,
		proofs: Map<Rule, CheckState>,
		subject: Subject,
		state: LogicalStateInterface,
		trace: string[],
		maxDepth: number,
	): CheckState {
		// A rule is proved once per run, which keeps a heavily cross-read definition from going
		// factorial. While its proof is open it reads unread, which breaks a cycle without answering
		// it: read as unmet it could settle an `and` over a real unread leaf, and a negation over
		// that would fire.
		const known = proofs.get(rule)
		if (known !== undefined) return known
		proofs.set(rule, 'unread')
		const outcome = combineStates(
			'and',
			rule.premises.map((premise) =>
				this.#establish(premise, depth + 1, proofs, subject, state, trace, maxDepth),
			),
		)
		proofs.set(rule, outcome)
		if (outcome === 'met') this.#derive(rule, state, undefined, [], `depth ${depth}`)
		trace.push(
			`Proof: rule "${rule.id}" ${outcome === 'met' ? 'established' : 'not established'} (depth ${depth})`,
		)
		return outcome
	}

	#establish(
		expression: Expression,
		depth: number,
		proofs: Map<Rule, CheckState>,
		subject: Subject,
		state: LogicalStateInterface,
		trace: string[],
		maxDepth: number,
	): CheckState {
		if (expression.form === 'compound') {
			return combineStates(
				expression.operator,
				expression.operands.map((operand) =>
					this.#establish(operand, depth, proofs, subject, state, trace, maxDepth),
				),
			)
		}
		const { check } = expression
		const key = formatField(check.field)
		if (!state.concludes(key) || state.has(key)) return this.#readCheck(check, subject, state).state
		if (depth > maxDepth) {
			trace.push(`Proof: stopped at "${key}", depth ${String(maxDepth)}`)
			return 'unread'
		}
		const outcomes: CheckState[] = []
		// Priority selects the first establishing candidate the proof trace records, independently of the answer.
		for (const candidate of state.concluders(key)) {
			const outcome = this.#proveRule(candidate, depth, proofs, subject, state, trace, maxDepth)
			// Matched by field alone: the goal re-reads what the candidate actually concluded.
			if (outcome === 'met') return this.#readCheck(check, subject, state).state
			outcomes.push(outcome)
		}
		return outcomes.includes('unread') ? 'unread' : readClosedState(check.operator)
	}

	#readCheck(check: Check, subject: Subject, state: LogicalStateInterface): CheckResult {
		return this.#consult(check, subject, state) ?? { check, state: 'unread', actual: undefined }
	}

	// Reads one check as a result this package owns, or `undefined` when the evaluator answered
	// one with no state.
	#consult(check: Check, subject: Subject, state: LogicalStateInterface): CheckResult | undefined {
		const key = typeof check.field === 'string' ? check.field : formatField(check.field)
		const concluded = state.concludes(key)
		if (concluded && !state.has(key)) {
			const settled = state.closed(key) ? readClosedState(check.operator) : 'unread'
			return { check, state: settled, actual: undefined }
		}
		const answer: unknown = concluded
			? this.#evaluator.evaluate(
					check.field === key ? check : { ...check, field: key },
					state.fields,
				)
			: this.#evaluator.evaluate(check, subject)
		if (!isObject(answer)) return undefined
		const read = Reflect.get(answer, 'state')
		return isCheckState(read)
			? { check, state: read, actual: Reflect.get(answer, 'actual') }
			: undefined
	}

	#consultState(check: Check, subject: Subject, state: LogicalStateInterface): CheckState {
		const key = typeof check.field === 'string' ? check.field : formatField(check.field)
		const concluded = state.concludes(key)
		if (concluded && !state.has(key)) {
			return state.closed(key) ? readClosedState(check.operator) : 'unread'
		}
		const answer: unknown = concluded
			? this.#evaluator.evaluate(
					check.field === key ? check : { ...check, field: key },
					state.fields,
				)
			: this.#evaluator.evaluate(check, subject)
		if (!isObject(answer)) return 'unread'
		const read = Reflect.get(answer, 'state')
		return isCheckState(read) ? read : 'unread'
	}

	#evaluateExpression(
		expression: Expression,
		subject: Subject,
		state: LogicalStateInterface,
	): CheckState {
		if (expression.form === 'atom') return this.#consultState(expression.check, subject, state)
		const operands = expression.operands
		const states: CheckState[] = []
		for (let index = 0; index < operands.length; index += 1) {
			const operand = operands[index]
			if (operand !== undefined) states.push(this.#evaluateExpression(operand, subject, state))
		}
		return combineStates(expression.operator, states)
	}

	// The backstop: a rule that passed its guard and still threw holds its refusal and reads
	// unread, so the rules beside it answer.
	#evaluateRule(rule: Rule, subject: Subject, state: LogicalStateInterface): CheckState {
		if (state.refusal(rule) !== undefined) {
			return state.record(rule, 'unread')
		}
		try {
			const { premises } = rule
			if (premises.length === 1 && premises[0] !== undefined) {
				return state.record(rule, this.#evaluateExpression(premises[0], subject, state))
			}
			const states: CheckState[] = []
			for (let index = 0; index < premises.length; index += 1) {
				const premise = premises[index]
				if (premise !== undefined) states.push(this.#evaluateExpression(premise, subject, state))
			}
			return state.record(rule, combineStates('and', states))
		} catch (error) {
			state.refuse(rule, { cause: 'thrown', rule: rule.id, message: errorToMessage(error) })
			return state.record(rule, 'unread')
		}
	}

	#buildRuleResult(rule: Rule, subject: Subject, state: LogicalStateInterface): RuleResult {
		if (state.refusal(rule) !== undefined) {
			const unread = rule.premises.map((): CheckState => 'unread')
			return { id: rule.id, state: 'unread', premises: unread, checks: [] }
		}
		const { premises } = rule
		const ruleAtoms = state.atoms(rule)
		if (
			premises.length === 1 &&
			premises[0] !== undefined &&
			ruleAtoms.length === 1 &&
			ruleAtoms[0] !== undefined
		) {
			const premiseState = this.#evaluateExpression(premises[0], subject, state)
			const checkResult = this.#readCheck(ruleAtoms[0].check, subject, state)
			return {
				id: rule.id,
				state: premiseState,
				premises: [premiseState],
				checks: [checkResult],
			}
		}
		const premiseStates: CheckState[] = []
		for (let index = 0; index < premises.length; index += 1) {
			const premise = premises[index]
			if (premise !== undefined)
				premiseStates.push(this.#evaluateExpression(premise, subject, state))
		}
		const checks: CheckResult[] = []
		for (let index = 0; index < ruleAtoms.length; index += 1) {
			const atom = ruleAtoms[index]
			if (atom !== undefined) checks.push(this.#readCheck(atom.check, subject, state))
		}
		return {
			id: rule.id,
			state: combineStates('and', premiseStates),
			premises: premiseStates,
			checks,
		}
	}

	// The atoms the answer still depends on. A settled branch is skipped, so a false `and` never
	// asks about its other operand and a true `or` never asks about its own.
	#findUnreadChecks(
		expression: Expression,
		subject: Subject,
		state: LogicalStateInterface,
	): readonly Check[] {
		if (this.#evaluateExpression(expression, subject, state) !== 'unread') return []
		if (expression.form === 'atom') return [expression.check]
		return expression.operands.flatMap((operand) => this.#findUnreadChecks(operand, subject, state))
	}

	// Names why each unread rule refused, and returns the input fields among those reasons. A
	// rule unread only through a pending conclusion adds nothing, because the rule concluding that
	// key names the input. A rule with no input to name still refuses, whether its key closed with
	// no value or holds one the read cannot use, so `success` cannot read true beside it. A derived
	// key is never a missing input, so it is a refusal and not a fault.
	#collectFaults(
		rules: readonly Rule[],
		subject: Subject,
		state: LogicalStateInterface,
		refusals: ReasonRefusal[],
	): readonly AuditFault[] {
		const faults: AuditFault[] = []
		for (const rule of rules) {
			const evaluated = state.dirty(rule)
				? this.#evaluateRule(rule, subject, state)
				: (state.outcome(rule) ?? this.#evaluateRule(rule, subject, state))
			const refused = state.refusal(rule)
			if (evaluated !== 'unread') {
				if (refused === undefined) {
					for (const entry of state.defects(rule)) refusals.push({ ...entry })
				}
				continue
			}
			if (refused !== undefined) {
				refusals.push(refused)
				continue
			}
			const checks = rule.premises.flatMap((premise) =>
				this.#findUnreadChecks(premise, subject, state),
			)
			const settled = state.defects(rule)
			// A connective of the wrong arity, one the engine does not know, or a malformed branch.
			if (checks.length === 0 || settled.some((entry) => entry.cause === 'definition')) {
				refusals.push({ cause: 'definition', rule: rule.id })
			}
			for (const entry of settled) {
				if (
					entry.cause === 'operator' &&
					!checks.some((check) => check.operator === entry.operator)
				) {
					refusals.push({ ...entry })
				}
			}
			for (const check of checks) {
				const key = formatField(check.field)
				const operator: string = check.operator
				const concluded = state.concludes(key)
				const place = { rule: rule.id, operator }
				const located = concluded ? { ...place, key } : { ...place, field: check.field }
				if (!isComparison(operator)) {
					refusals.push({ cause: 'operator', ...located })
					continue
				}
				const read = this.#consult(check, subject, state)
				if (read === undefined) {
					refusals.push({ cause: 'malformed', ...located })
					continue
				}
				if (!concluded) {
					faults.push(valueToFault(check.field, readExpectedKind(check), read.actual))
					continue
				}
				if (state.has(key)) refusals.push({ cause: 'comparison', ...located, actual: read.actual })
				else if (state.closed(key)) refusals.push({ cause: 'comparison', ...located })
			}
		}
		return filterUniqueFaults(faults)
	}
}
