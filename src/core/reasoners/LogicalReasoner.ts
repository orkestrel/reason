import type { AuditFault } from '@orkestrel/contract'
import type {
	Check,
	CheckResult,
	CheckState,
	Definition,
	EvaluatorInterface,
	Expression,
	LogicalDefinition,
	LogicalReasonerOptions,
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
	errorToMessage,
	isArray,
	isObject,
	isString,
	isSuccess,
} from '@orkestrel/contract'
import {
	buildRefusedResult,
	collectConcluders,
	collectReachable,
	combineStates,
	describeMismatch,
	equalValues,
	extractAtoms,
	filterUniqueFaults,
	findDuplicates,
	findNegativeCycles,
	findSuppliedConclusions,
	formatField,
	readClosedState,
	readExpectedKind,
	scanCheck,
	scanConclusion,
	scanConclusionValues,
	scanExpression,
	scanShape,
	scanShapeConclusions,
	scanShapeReads,
	valueToFault,
} from '../helpers.js'
import { DEFAULT_DEPTH, LOGICAL_ID } from '../constants.js'
import { LogicalState } from '../LogicalState.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { Evaluator } from '../operators/Evaluator.js'
import {
	isCheckState,
	isComparable,
	isComparison,
	isFieldPath,
	isLogicalDefinition,
	isLogicalOperator,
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
 * concluding rules have all settled unmet closes (`equals` and `any` unmet, `not` and `none` met,
 * ordering and range unread), and held rules run again. A key no rule can settle because it
 * only waits on itself closes too, so a positive cycle is unmet rather than stuck. Rules fire
 * from one snapshot per pass, in ascending `priority` order. Deriving a key a fired rule read as
 * closed refuses as unstratified, and hitting `depth` refuses.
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
	readonly #door = new SubjectDoor()

	constructor(options?: LogicalReasonerOptions) {
		this.#id = options?.id ?? LOGICAL_ID
		this.#evaluator = options?.evaluator ?? new Evaluator()
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'logical'
	}

	supports(definition: Definition): boolean {
		return definition.reasoning === 'logical'
	}

	validate(definition: Definition): ReasonValidationResult {
		if (!isObject(definition) || definition.reasoning !== 'logical') {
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
		const reads = enabled.flatMap((rule) =>
			rule.premises.flatMap((premise) => extractAtoms(premise)).map((atom) => atom.check),
		)
		const scan =
			shape === undefined
				? { errors: [], warnings: [] }
				: scanShapeReads(shape, reads, [], new Set(collectConcluders(enabled).keys()))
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
		return { valid: errors.length === 0, errors, warnings: scan.warnings }
	}

	reason(subject: Subject, definition: Definition): ReasonResult {
		if (definition.reasoning !== 'logical') {
			throw new ReasonError(
				'MISMATCH',
				`Expected logical definition, got "${definition.reasoning}"`,
				{ definition: definition.id, reasoning: this.reasoning },
			)
		}

		// Runtime never assumes validate() ran — a malformed definition is a failure
		// result, not a throw.
		if (!isRunnableDefinition(definition)) {
			return buildRefusedResult(definition, { refusals: [{ cause: 'definition' }], faults: [] })
		}

		const admission = this.#door.admit(subject, definition.shape)
		const admitted = admission.subject
		if (admitted === undefined) return buildRefusedResult(definition, admission)

		const trace: string[] = []
		const refusals: ReasonRefusal[] = []
		if (definition.rules.length === 0) {
			trace.push('No rules defined')
			refusals.push({ cause: 'definition' })
		}
		const rules = this.#selectRules(definition.rules, trace, refusals)

		// A chain of thousands of rules at a raised `depth` can exhaust the stack. That is a refusal
		// like any other, because a reasoner's single throw is `MISMATCH`.
		const chained = attempt(() => {
			const state = new LogicalState(rules)
			const supplied = findSuppliedConclusions(rules, admitted)
			refusals.push(...supplied.map((key): ReasonRefusal => ({ cause: 'supplied', key })))
			if (supplied.length > 0) return undefined
			this.#chain(definition, admitted, state, trace, refusals)
			const faults = this.#collectFaults(rules, admitted, state, refusals)
			const results = rules.map((rule) => this.#buildRuleResult(rule, admitted, state))
			return { faults, results }
		})
		if (!isSuccess(chained)) {
			refusals.push({ cause: 'thrown', message: errorToMessage(chained.error) })
			return this.#buildResult([], [], trace, refusals, admission)
		}
		if (chained.value === undefined) return this.#buildResult([], [], trace, refusals, admission)
		// Last, so what a proof reads cannot change what the answer read.
		if (definition.strategy === 'backward') this.#prove(definition, rules, admitted, trace)
		const { results, faults } = chained.value
		return this.#buildResult(results, faults, trace, refusals, admission)
	}

	// Keeps the rules that can run, in authored order: a disabled rule is skipped and traced, and
	// a malformed one refuses the run instead of quietly dropping what it would have decided.
	#selectRules(
		rules: readonly Rule[],
		trace: string[],
		refusals: ReasonRefusal[],
	): readonly Rule[] {
		return Array.from(rules).flatMap((rule, index) => {
			const selected = attempt(() => this.#selectRule(rule, index, trace, refusals))
			if (isSuccess(selected)) return selected.value
			refusals.push({ cause: 'thrown', index, message: errorToMessage(selected.error) })
			return []
		})
	}

	#selectRule(
		rule: Rule,
		index: number,
		trace: string[],
		refusals: ReasonRefusal[],
	): readonly Rule[] {
		if (isObject(rule) && !Array.isArray(rule) && rule.enabled === false) {
			trace.push(`Skipped rule "${rule.id}" (disabled)`)
			return []
		}
		if (!isObject(rule) || Array.isArray(rule) || !isString(rule.id)) {
			refusals.push({ cause: 'definition', index })
			return []
		}
		const { id, conclusion } = rule
		const description: unknown = Reflect.get(rule, 'description')
		const priority: unknown = Reflect.get(rule, 'priority')
		const enabled: unknown = Reflect.get(rule, 'enabled')
		const premises: unknown = Reflect.get(rule, 'premises')
		if (
			typeof Reflect.get(rule, 'name') !== 'string' ||
			(description !== undefined && typeof description !== 'string') ||
			(priority !== undefined && typeof priority !== 'number') ||
			(enabled !== undefined && typeof enabled !== 'boolean') ||
			!Array.isArray(premises) ||
			premises.length === 0 ||
			!isObject(conclusion) ||
			!this.#premisesJoin(premises)
		) {
			refusals.push({ cause: 'definition', rule: id })
			return []
		}
		if (this.#asserts(conclusion)) return [rule]
		if (!isRunnableExpression(conclusion)) {
			refusals.push({ cause: 'definition', rule: id })
			return []
		}
		const operators = extractAtoms(conclusion).map((atom): string => atom.check.operator)
		const unknown = [...new Set(operators)].filter((operator) => !isComparison(operator))
		refusals.push(
			...(unknown.length === 0
				? [{ cause: 'definition', rule: id } as const]
				: unknown.map((operator): ReasonRefusal => ({ cause: 'operator', rule: id, operator }))),
		)
		return []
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
	): ReasonResult {
		const success = refusals.length === 0 && faults.length === 0
		return {
			reasoning: 'logical',
			conclusion: success ? (rules.at(-1)?.state ?? 'unmet') : 'unread',
			rules,
			count: rules.filter((rule) => rule.state === 'met').length,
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
		state: LogicalState,
		trace: string[],
		refusals: ReasonRefusal[],
	): void {
		const depth = definition.depth ?? DEFAULT_DEPTH
		const name = definition.strategy === 'backward' ? 'Backward' : 'Forward'
		const pass = this.#settle(state.ordered, subject, state, trace, refusals, 1, depth)
		if (pass === undefined) refusals.push({ cause: 'depth', depth })
		else if (refusals.length === 0) trace.push(`${name} chaining converged at iteration ${pass}`)
	}

	// One pass fires from one snapshot, and `depth` counts the passes that derive something.
	// Closing and observing convergence cost nothing, so a chain of exactly `depth` hops
	// settles. Every pass derives a key or closes one, so the keys bound the recursion. Returns
	// the pass that found nothing left to do, or undefined when `depth` ran out first; a refusal
	// ends the walk too.
	#settle(
		rules: readonly Rule[],
		subject: Subject,
		state: LogicalState,
		trace: string[],
		refusals: ReasonRefusal[],
		pass: number,
		depth: number,
	): number | undefined {
		const fired = rules.filter((rule) => this.#evaluateRule(rule, subject, state) === 'met')
		for (const rule of fired) this.#markClosedReads(rule, state)
		const fresh = fired.filter((rule) =>
			state
				.conclusions(rule)
				.some(([key, value]) => !state.has(key) || !equalValues(state.field(key), value)),
		)
		if (fresh.length === 0) {
			return this.#close(rules, subject, state)
				? this.#settle(rules, subject, state, trace, refusals, pass, depth)
				: pass
		}
		if (pass > depth) return undefined
		for (const rule of fresh) this.#derive(rule, state, trace, refusals, `iteration ${pass}`)
		if (refusals.length > 0) return pass
		return this.#settle(rules, subject, state, trace, refusals, pass + 1, depth)
	}

	#markClosedReads(rule: Rule, state: LogicalState): void {
		for (const key of state.reads(rule)) {
			if (state.closed(key)) state.mark(key)
		}
	}

	// Writes a met rule's conclusions. A second value for a derived key and a key a fired rule
	// read as closed both refuse, because either would retract what is already settled.
	#derive(
		rule: Rule,
		state: LogicalState,
		trace: string[],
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
			trace.push(`Rule "${rule.id}" derived: ${key}=${String(value)} (${place})`)
		}
	}

	// Closes every open key whose concluding rules have all settled unmet. Runs only once nothing
	// fires, and the caller fires again after it, since closing a key can make a rule met. When
	// nothing settles and nothing waits on a real input, what remains only waits on itself, and
	// it closes too. True if anything closed.
	#close(rules: readonly Rule[], subject: Subject, state: LogicalState): boolean {
		const open = state.keys.filter((key) => !state.has(key) && !state.closed(key))
		const settled = open.filter((key) =>
			state.concluders(key).every((rule) => this.#evaluateRule(rule, subject, state) === 'unmet'),
		)
		const closing = settled.length > 0 ? settled : this.#findFreeKeys(rules, open, subject, state)
		for (const key of closing) state.close(key)
		return closing.length > 0
	}

	// An unread rule is blocked when it reads something no closing can supply: an input, a closed
	// key an ordering cannot use, a malformed atom. Blocking spreads to the rules that read what
	// a blocked rule concludes. An open key no blocked rule concludes is free to close once all
	// it waits on waits on it too, so a cycle closes alone and what reads it settles afterwards.
	#findFreeKeys(
		rules: readonly Rule[],
		open: readonly string[],
		subject: Subject,
		state: LogicalState,
	): readonly string[] {
		const unread = rules.filter((rule) => this.#evaluateRule(rule, subject, state) === 'unread')
		const held = new Map(
			unread.map((rule) => [
				rule,
				state.refusal(rule) === undefined
					? rule.premises.flatMap((premise) => this.#findUnreadChecks(premise, subject, state))
					: [],
			]),
		)
		const blocked = new Set(
			unread.filter((rule) => {
				const checks = held.get(rule) ?? []
				return checks.length === 0 || checks.some((check) => !this.#isOpen(check, state))
			}),
		)
		for (const rule of blocked) {
			const written = state.conclusions(rule).map(([key]) => key)
			for (const reader of unread) {
				const reads = (held.get(reader) ?? []).map((check) => formatField(check.field))
				if (reads.some((key) => written.includes(key))) blocked.add(reader)
			}
		}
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
		const reach = new Map(
			[...open, ...waits.map((edge) => edge[1])].map((key) => [key, collectReachable(key, waits)]),
		)
		return open
			.filter((key) => !state.concluders(key).some((rule) => blocked.has(rule)))
			.filter((key) =>
				[...(reach.get(key) ?? [])].every((other) => reach.get(other)?.has(key) === true),
			)
	}

	#isOpen(check: Check, state: LogicalState): boolean {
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
	): void {
		const depth = definition.depth ?? DEFAULT_DEPTH
		const proved = attempt(() => {
			const proving = new LogicalState(rules)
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
		state: LogicalState,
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
		if (outcome === 'met') this.#derive(rule, state, [], [], `depth ${depth}`)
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
		state: LogicalState,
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
		for (const candidate of state.sorted(key)) {
			const outcome = this.#proveRule(candidate, depth, proofs, subject, state, trace, maxDepth)
			// Matched by field alone: the goal re-reads what the candidate actually concluded.
			if (outcome === 'met') return this.#readCheck(check, subject, state).state
			outcomes.push(outcome)
		}
		return outcomes.includes('unread') ? 'unread' : readClosedState(check.operator)
	}

	#readCheck(check: Check, subject: Subject, state: LogicalState): CheckResult {
		return this.#consult(check, subject, state) ?? { check, state: 'unread', actual: undefined }
	}

	// Reads one check as a result this package owns, or `undefined` when the evaluator answered
	// one with no state.
	#consult(check: Check, subject: Subject, state: LogicalState): CheckResult | undefined {
		const key = formatField(check.field)
		const concluded = state.concludes(key)
		if (concluded && !state.has(key)) {
			const settled = state.closed(key) ? readClosedState(check.operator) : 'unread'
			return { check, state: settled, actual: undefined }
		}
		const answer: unknown = concluded
			? this.#evaluator.evaluate({ ...check, field: key }, state.fields)
			: this.#evaluator.evaluate(check, subject)
		if (!isObject(answer)) return undefined
		const read = Reflect.get(answer, 'state')
		return isCheckState(read)
			? { check, state: read, actual: Reflect.get(answer, 'actual') }
			: undefined
	}

	#evaluateExpression(expression: Expression, subject: Subject, state: LogicalState): CheckState {
		if (expression.form === 'atom') return this.#readCheck(expression.check, subject, state).state
		return combineStates(
			expression.operator,
			expression.operands.map((operand) => this.#evaluateExpression(operand, subject, state)),
		)
	}

	// The backstop: a rule that passed its guard and still threw holds its refusal and reads
	// unread, so the rules beside it answer.
	#evaluateRule(rule: Rule, subject: Subject, state: LogicalState): CheckState {
		if (state.refusal(rule) !== undefined) return 'unread'
		const read = attempt(() =>
			combineStates(
				'and',
				rule.premises.map((premise) => this.#evaluateExpression(premise, subject, state)),
			),
		)
		if (isSuccess(read)) return read.value
		const message = errorToMessage(read.error)
		state.refuse(rule, { cause: 'thrown', rule: rule.id, message })
		return 'unread'
	}

	#buildRuleResult(rule: Rule, subject: Subject, state: LogicalState): RuleResult {
		if (state.refusal(rule) !== undefined) {
			const unread = rule.premises.map((): CheckState => 'unread')
			return { id: rule.id, state: 'unread', premises: unread, checks: [] }
		}
		const premises = rule.premises.map((premise) =>
			this.#evaluateExpression(premise, subject, state),
		)
		return {
			id: rule.id,
			state: combineStates('and', premises),
			premises,
			checks: state.atoms(rule).map((atom) => this.#readCheck(atom.check, subject, state)),
		}
	}

	// The atoms the answer still depends on. A settled branch is skipped, so a false `and` never
	// asks about its other operand and a true `or` never asks about its own.
	#findUnreadChecks(
		expression: Expression,
		subject: Subject,
		state: LogicalState,
	): readonly Check[] {
		if (this.#evaluateExpression(expression, subject, state) !== 'unread') return []
		if (expression.form === 'atom') return [expression.check]
		return expression.operands.flatMap((operand) => this.#findUnreadChecks(operand, subject, state))
	}

	// Names why each unread rule refused, and returns the input fields among those reasons. A
	// rule unread only through an open conclusion adds nothing, because the rule concluding that
	// key names the input. A rule with no input to name still refuses, whether its key closed with
	// no value or holds one the read cannot use, so `success` cannot read true beside it. A derived
	// key is never a missing input, so it is a refusal and not a fault.
	#collectFaults(
		rules: readonly Rule[],
		subject: Subject,
		state: LogicalState,
		refusals: ReasonRefusal[],
	): readonly AuditFault[] {
		const leaves = rules.flatMap((rule) => {
			if (this.#evaluateRule(rule, subject, state) !== 'unread') {
				if (state.refusal(rule) === undefined) this.#collectSettledRefusals(rule, refusals)
				return []
			}
			const refused = state.refusal(rule)
			if (refused !== undefined) {
				refusals.push(refused)
				return []
			}
			const checks = rule.premises.flatMap((premise) =>
				this.#findUnreadChecks(premise, subject, state),
			)
			const settled: ReasonRefusal[] = []
			this.#collectSettledRefusals(rule, settled)
			// A connective of the wrong arity, one the engine does not know, or a malformed branch.
			if (checks.length === 0 || settled.some((entry) => entry.cause === 'definition')) {
				refusals.push({ cause: 'definition', rule: rule.id })
			}
			for (const entry of settled) {
				if (
					entry.cause === 'operator' &&
					!checks.some((check) => check.operator === entry.operator)
				) {
					refusals.push(entry)
				}
			}
			return checks.flatMap((check) => {
				const key = formatField(check.field)
				const operator: string = check.operator
				const concluded = state.concludes(key)
				const place = { rule: rule.id, operator }
				const located = concluded ? { ...place, key } : { ...place, field: check.field }
				if (!isComparison(operator)) {
					refusals.push({ cause: 'operator', ...located })
					return []
				}
				const read = this.#consult(check, subject, state)
				if (read === undefined) {
					refusals.push({ cause: 'malformed', ...located })
					return []
				}
				if (!concluded) return [valueToFault(check.field, readExpectedKind(check), read.actual)]
				if (state.has(key)) refusals.push({ cause: 'comparison', ...located, actual: read.actual })
				else if (state.closed(key)) refusals.push({ cause: 'comparison', ...located })
				return []
			})
		})
		return filterUniqueFaults(leaves)
	}

	// Inspects a settled rule's premise tree iteratively so malformed parts hidden behind
	// short-circuited connectives refuse the run as `validate()` refuses them.
	#collectSettledRefusals(rule: Rule, refusals: ReasonRefusal[]): void {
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
		if (hasDefinitionFault) refusals.push({ cause: 'definition', rule: rule.id })
		const unknownOperators = new Set(
			visited.flatMap((node): readonly string[] => {
				if (node.form !== 'atom') return []
				const operator: string = node.check.operator
				return isComparison(operator) ? [] : [operator]
			}),
		)
		for (const operator of unknownOperators) {
			refusals.push({ cause: 'operator', rule: rule.id, operator })
		}
	}
}
