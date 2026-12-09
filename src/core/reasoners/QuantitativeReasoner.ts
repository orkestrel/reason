import type { AuditFault, OptionFieldsFor } from '@orkestrel/contract'
import type {
	AggregatorInterface,
	CalculatorInterface,
	Check,
	CheckResult,
	CheckState,
	Definition,
	EvaluatorInterface,
	Factor,
	FactorGroup,
	FactorResult,
	GroupResult,
	QuantitativeDefinition,
	QuantitativeReasonerOptions,
	Reasoning,
	ReasonRefusal,
	ReasonResult,
	ReasonValidationResult,
	ReasonerInterface,
	Subject,
} from '../types.js'
import {
	attempt,
	defaultOption,
	errorToMessage,
	isArray,
	isBoolean,
	isFiniteNumber,
	isNumber,
	isObject,
	isString,
	isSuccess,
	optionalOption,
	resolveOptions,
} from '@orkestrel/contract'
import {
	buildRefusedResult,
	clamp,
	combineStates,
	describeMismatch,
	filterUniqueFaults,
	findDuplicates,
	matchesFrozenTree,
	readExpectedKind,
	resolveSource,
	roundTo,
	scanCheck,
	scanFactor,
	scanShape,
	scanShapeReads,
	valueToFault,
} from '../helpers.js'
import {
	DEFAULT_BASE,
	DEFAULT_PRECISION,
	DEFAULT_PRIORITY,
	DEFAULT_TRACE,
	DEFAULT_WEIGHT,
	QUANTITATIVE_ID,
} from '../constants.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { Evaluator } from '../operators/Evaluator.js'
import { Calculator } from '../operators/Calculator.js'
import { Aggregator } from '../operators/Aggregator.js'
import {
	isAggregation,
	isAggregator,
	isCalculator,
	isCheckState,
	isComparison,
	isEvaluator,
	isFactorGroup,
	isLookupKey,
	isMathOperation,
	isQuantitativeDefinition,
	isRunnableDefinition,
	isRunnableFactor,
	isRunnableFactorGroup,
} from '../validators.js'

/**
 * Performs factor-based numeric scoring.
 *
 * @remarks
 * Each factor runs a fixed pipeline: checks gate (an unmet check leaves it unapplied,
 * otherwise an unread check refuses) → source resolve (an unread source refuses) →
 * finite check → transforms chain → bounds clamp → finite recheck. Factors evaluate in stable ascending `priority`
 * order; a `strict` group is all-or-nothing; a group's value is its `base` plus
 * the weighted aggregation of its applied factors, clamped (never rounded); the
 * definition's value is its `base` plus the unweighted aggregation of the
 * applied groups' values, clamped, then rounded to `precision`. An unmet check on a
 * `required` factor, a non-finite value, a part the engine cannot run, or an evaluator
 * that contradicts its contract joins `refusals`, and an unread field joins `faults`. Either
 * makes `success` false without aborting — the numeric `value` is still computed, and
 * is no answer then. The definition-level value is finite-checked after rounding: a
 * non-finite aggregate (a `minimum` / `maximum` over zero applied groups) refuses while the
 * `NaN` stays visible in `value`. A field or range source reads a finite number and nothing
 * else. Lookup sources read only the table's own keys. A definition with a `shape` admits
 * its subject through the door first. Nothing mutates its inputs; fully deterministic.
 *
 * @example
 * ```ts
 * import {
 * 	createFactorGroup,
 * 	createQuantitativeDefinition,
 * 	createQuantitativeReasoner,
 * 	createStaticFactor,
 * } from '@orkestrel/reason'
 *
 * const reasoner = createQuantitativeReasoner()
 * const definition = createQuantitativeDefinition('risk', 'Risk', [
 * 	createFactorGroup('drivers', 'sum', [createStaticFactor('floor', 10)]),
 * ])
 * reasoner.supports(definition) // true
 * reasoner.validate(definition).valid // true
 * const result = reasoner.reason({}, definition)
 * if (result.reasoning === 'quantitative') result.value // 10
 * ```
 */
export class QuantitativeReasoner implements ReasonerInterface {
	readonly #id: string
	readonly #evaluator: EvaluatorInterface
	readonly #calculator: CalculatorInterface
	readonly #aggregator: AggregatorInterface
	readonly #trace: boolean
	readonly #door = new SubjectDoor()
	readonly #validations = new WeakMap<Definition, ReasonValidationResult>()

	constructor(options?: QuantitativeReasonerOptions) {
		const resolved = resolveOptions(
			options,
			{
				id: defaultOption(isString, QUANTITATIVE_ID),
				evaluator: optionalOption(isEvaluator),
				calculator: optionalOption(isCalculator),
				aggregator: optionalOption(isAggregator),
				trace: defaultOption(isBoolean, DEFAULT_TRACE),
			} satisfies OptionFieldsFor<QuantitativeReasonerOptions>,
			{ door: 'QuantitativeReasoner' },
		)
		this.#id = resolved.id
		this.#evaluator = resolved.evaluator ?? new Evaluator()
		this.#calculator = resolved.calculator ?? new Calculator()
		this.#aggregator = resolved.aggregator ?? new Aggregator()
		this.#trace = resolved.trace
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'quantitative'
	}

	/** Reports whether the definition's `reasoning` equals `quantitative`. */
	supports(definition: Definition): boolean {
		return definition.reasoning === 'quantitative'
	}

	/** Reports a definition's structural errors and soft warnings, evaluating nothing. */
	validate(definition: Definition): ReasonValidationResult {
		if (!isObject(definition) || definition.reasoning !== 'quantitative') {
			return { valid: false, errors: [describeMismatch('quantitative', definition)], warnings: [] }
		}
		const cached = this.#validations.get(definition)
		if (cached !== undefined) return cached
		const frozen = matchesFrozenTree(definition)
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

	/**
	 * Evaluates one subject against a definition, throwing only `MISMATCH` for a wrong reasoning — a
	 * malformed definition yields a failure result.
	 */
	reason(subject: Subject, definition: Definition): ReasonResult {
		if (definition.reasoning !== 'quantitative') {
			throw new ReasonError(
				'MISMATCH',
				`Expected quantitative definition, got "${definition.reasoning}"`,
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
		const leaves: AuditFault[] = []
		const groups = definition.groups
		if (groups.length === 0) refusals.push({ cause: 'definition' })

		const groupResults: GroupResult[] = []
		const groupValues: number[] = []
		for (let index = 0; index < groups.length; index += 1) {
			const group = groups[index]
			// The backstop: a group that throws refuses alone.
			const ran = attempt(() => this.#runGroup(group, index, admitted, trace, refusals, leaves))
			if (!isSuccess(ran)) {
				refusals.push({ cause: 'thrown', index, message: errorToMessage(ran.error) })
				continue
			}
			if (ran.value !== undefined) {
				groupResults.push(ran.value)
				if (ran.value.applied) groupValues.push(ran.value.value)
			}
		}

		const base = definition.base ?? DEFAULT_BASE
		const aggregated = attempt(() =>
			this.#aggregator.aggregate(groupValues, definition.aggregation),
		)
		if (!isSuccess(aggregated)) {
			refusals.push({ cause: 'thrown', message: errorToMessage(aggregated.error) })
		}
		const raw = base + (isSuccess(aggregated) ? aggregated.value : 0)
		if (this.#trace) {
			trace.push(
				`Aggregated ${groupValues.length} groups with "${definition.aggregation}": base=${base}, raw=${raw}`,
			)
		}

		const bounded = clamp(raw, definition.bounds)
		const rounded: unknown = roundTo(bounded, definition.precision ?? DEFAULT_PRECISION)
		const value = isNumber(rounded) ? rounded : Number.NaN

		// Definition-level finite check: a minimum / maximum over zero applied groups
		// aggregates to NaN — that is the aggregator's deliberate "no data" signal, refused
		// here while the non-finite value stays visible.
		if (!isFiniteNumber(value)) {
			if (this.#trace) {
				trace.push(`Definition "${definition.id}": produced non-finite value (${String(value)})`)
			}
			refusals.push(
				isAggregation(definition.aggregation)
					? { cause: 'value', actual: value }
					: { cause: 'operator', operator: definition.aggregation, actual: value },
			)
		}

		const faults = filterUniqueFaults(leaves)
		return {
			reasoning: 'quantitative',
			value,
			groups: groupResults,
			count: groupValues.length,
			success: refusals.length === 0 && faults.length === 0,
			trace,
			refusals,
			faults,
			repairs: admission.repairs,
			defaulted: admission.defaulted,
		}
	}

	#validateDefinition(definition: QuantitativeDefinition): ReasonValidationResult {
		const groups: unknown = definition.groups
		if (!isQuantitativeDefinition(definition)) {
			const entries: readonly unknown[] = isArray(groups) ? groups : []
			return {
				valid: false,
				errors: [
					'Definition does not match the quantitative definition shape',
					...entries.flatMap((group, index) =>
						isFactorGroup(group) ? [] : [`Group at index ${String(index)} is malformed`],
					),
				],
				warnings: [],
			}
		}
		const shape = definition.shape
		const factors = definition.groups.flatMap((group) => group.factors)
		const scan =
			shape === undefined
				? { errors: [], warnings: [] }
				: scanShapeReads(
						shape,
						factors.flatMap((factor) => factor.checks ?? []),
						factors.flatMap((factor) =>
							factor.source.origin === 'static' ? [] : [factor.source.field],
						),
						new Set(),
					)
		const errors = [
			...(definition.id ? [] : ['Definition must have an id']),
			...(definition.name ? [] : ['Definition must have a name']),
			...(definition.groups.length === 0 ? ['Definition must have at least one group'] : []),
			...findDuplicates(definition.groups).map((id) => `Duplicate group id "${id}"`),
			...definition.groups.flatMap((group) => [
				...(group.id ? [] : ['Group must have an id']),
				...(group.factors.length === 0 ? [`Group "${group.id}" has no factors`] : []),
				...findDuplicates(group.factors).map((id) => `Duplicate factor id "${id}"`),
				...group.factors.flatMap((factor) => [
					...(factor.id ? [] : ['Factor must have an id']),
					...scanFactor(factor),
				]),
			]),
			...(shape === undefined ? [] : scanShape(shape)),
			...scan.errors,
		]
		return { valid: errors.length === 0, errors, warnings: scan.warnings }
	}

	// Keeps a group that can run: a disabled one is skipped and traced, and a malformed one
	// refuses the run instead of quietly dropping what it would have scored.
	#runGroup(
		group: FactorGroup | undefined,
		index: number,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): GroupResult | undefined {
		if (isObject(group) && group.enabled === false) {
			const id: unknown = group.id
			if (this.#trace) {
				trace.push(`Skipped group "${id}" (disabled)`)
			} else if (!isString(id) && `${id}`.length >= 0) {
				return undefined
			}
			return undefined
		}
		if (isObject(group)) {
			const id: unknown = group.id
			if (isString(id)) {
				return this.#evaluateGroup(group, id, subject, trace, refusals, leaves)
			}
		}
		refusals.push({ cause: 'definition', index })
		return undefined
	}

	// Group pipeline: stable priority sort → skip disabled → strict all-or-nothing
	// → weighted aggregation of applied values → base → clamp (never rounded).
	#evaluateGroup(
		group: FactorGroup,
		groupId: string,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): GroupResult {
		if (!isRunnableFactorGroup(group)) {
			refusals.push({ cause: 'definition', group: groupId })
			return { id: groupId, applied: false, value: 0, factors: [] }
		}
		const rawFactors = group.factors
		if (rawFactors.length === 0) {
			if (this.#trace) trace.push(`Group "${groupId}": no factors defined`)
			refusals.push({ cause: 'definition', group: groupId })
			return { id: groupId, applied: false, value: group.base ?? DEFAULT_BASE, factors: [] }
		}

		const named: Factor[] = []
		const ids: string[] = []
		let hasCustomWeight = false
		for (let index = 0; index < rawFactors.length; index += 1) {
			const factor = rawFactors[index]
			if (isObject(factor)) {
				const factorId: unknown = factor.id
				if (isString(factorId)) {
					named.push(factor)
					ids.push(factorId)
					if (factor.weight !== undefined) hasCustomWeight = true
					continue
				}
			}
			refusals.push({ cause: 'definition', group: groupId, index })
		}

		const positions = this.#orderPositions(named)
		const weightById = hasCustomWeight ? new Map<string, number>() : undefined
		if (weightById !== undefined) {
			for (let index = 0; index < named.length; index += 1) {
				const original = named[index]
				const id = ids[index]
				if (original !== undefined && id !== undefined && !weightById.has(id)) {
					weightById.set(id, original.weight ?? DEFAULT_WEIGHT)
				}
			}
		}

		const factorResults: FactorResult[] = []
		const factorValues: number[] = []
		const weights: number[] = []
		const count = positions === undefined ? named.length : positions.length
		for (let index = 0; index < count; index += 1) {
			const slot = positions === undefined ? index : positions[index]
			if (slot === undefined) continue
			const factor = named[slot]
			const factorId = ids[slot]
			if (factor === undefined || factorId === undefined) continue
			if (factor.enabled === false) {
				if (this.#trace) trace.push(`Skipped factor "${factorId}" (disabled)`)
				continue
			}
			const factorResult = this.#containFactor(
				factor,
				factorId,
				groupId,
				subject,
				trace,
				refusals,
				leaves,
			)
			factorResults.push(factorResult)
			if (factorResult.applied) {
				factorValues.push(factorResult.value)
				weights.push(
					weightById === undefined ? DEFAULT_WEIGHT : (weightById.get(factorId) ?? DEFAULT_WEIGHT),
				)
			}
		}

		if (group.strict && factorValues.length !== factorResults.length) {
			if (this.#trace) trace.push(`Group "${groupId}" strict mode: not all factors applied`)
			return {
				id: groupId,
				applied: false,
				value: group.base ?? DEFAULT_BASE,
				factors: factorResults,
			}
		}

		const base = group.base ?? DEFAULT_BASE
		const aggregated = attempt(() =>
			this.#aggregator.aggregate(factorValues, group.aggregation, weights),
		)
		if (!isSuccess(aggregated)) {
			const message = errorToMessage(aggregated.error)
			refusals.push({ cause: 'thrown', group: groupId, message })
			return { id: groupId, applied: false, value: base, factors: factorResults }
		}
		const clamped: unknown = clamp(base + aggregated.value, group.bounds)
		const value = isNumber(clamped) ? clamped : Number.NaN
		const applied = factorValues.length > 0
		if (applied && !isFiniteNumber(value) && !isAggregation(group.aggregation)) {
			const operator: string = group.aggregation
			refusals.push({ cause: 'operator', group: groupId, operator, actual: value })
		}

		if (this.#trace) {
			trace.push(
				`Group "${groupId}": ${factorValues.length}/${factorResults.length} factors applied, value=${value}`,
			)
		}

		return { id: groupId, applied, value, factors: factorResults }
	}

	// Returns `undefined` when factors are already in ascending finite priority order to avoid copying and sorting.
	#orderPositions(factors: readonly Factor[]): readonly number[] | undefined {
		if (factors.length <= 1) return undefined
		let previous = Number.NEGATIVE_INFINITY
		for (let index = 0; index < factors.length; index += 1) {
			const factor = factors[index]
			if (factor === undefined) continue
			const priority = factor.priority ?? DEFAULT_PRIORITY
			if (!isFiniteNumber(priority) || priority < previous) {
				const priorities: number[] = []
				const positions: number[] = []
				for (let inner = 0; inner < factors.length; inner += 1) {
					const entry = factors[inner]
					if (entry !== undefined) {
						priorities.push(entry.priority ?? DEFAULT_PRIORITY)
						positions.push(inner)
					}
				}
				positions.sort(
					(left, right) =>
						(priorities[left] ?? DEFAULT_PRIORITY) - (priorities[right] ?? DEFAULT_PRIORITY),
				)
				return positions
			}
			previous = priority
		}
		return undefined
	}

	// The backstop: a factor that passed its guard and still threw refuses alone.
	#containFactor(
		factor: Factor,
		factorId: string,
		group: string,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): FactorResult {
		const ran = attempt(() =>
			this.#evaluateFactor(factor, factorId, group, subject, trace, refusals, leaves),
		)
		if (isSuccess(ran)) return ran.value
		const message = errorToMessage(ran.error)
		refusals.push({ cause: 'thrown', group, factor: factorId, message })
		return { id: factorId, applied: false, value: 0, fallback: false }
	}

	// Factor pipeline: checks gate → source resolve → finite check → transforms
	// → bounds clamp → finite recheck. Weight is not applied here — it feeds the
	// group aggregation. An unmet check settles the factor as unapplied, so a sibling
	// check it could not read does not refuse; only an unread gate with no unmet check
	// and an unread source refuse.
	#evaluateFactor(
		factor: Factor,
		factorId: string,
		group: string,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): FactorResult {
		if (
			!isRunnableFactor(factor) ||
			(factor.fallback !== undefined &&
				factor.source.origin !== 'lookup' &&
				factor.source.origin !== 'range')
		) {
			refusals.push({ cause: 'definition', group, factor: factorId })
			return { id: factorId, applied: false, value: 0, fallback: false }
		}

		const rawChecks = factor.checks
		const hasChecks = rawChecks !== undefined && rawChecks.length > 0
		const checks = hasChecks ? this.#readChecks(rawChecks, subject) : undefined
		if (hasChecks && checks === undefined) {
			refusals.push({ cause: 'malformed', group, factor: factorId })
			return { id: factorId, applied: false, value: 0, fallback: false }
		}
		if (checks !== undefined) {
			const firstCheck = checks[0]
			const gate =
				checks.length === 1 && firstCheck !== undefined
					? firstCheck.state
					: combineStates('and', this.#collectStates(checks))
			if (gate !== 'met') {
				if (this.#trace) trace.push(`Factor "${factorId}": checks not met`)
				if (gate === 'unmet' && factor.required) {
					refusals.push({ cause: 'required', group, factor: factorId })
				}
				if (
					checks.some(({ check }) => isComparison(check.operator) && scanCheck(check).length > 0)
				) {
					refusals.push({ cause: 'definition', group, factor: factorId })
				}
				for (const { check, state, actual } of checks) {
					if (isComparison(check.operator)) {
						if (gate === 'unread' && state === 'unread' && scanCheck(check).length === 0) {
							leaves.push(valueToFault(check.field, readExpectedKind(check), actual))
						}
					} else if (state === 'unread' || gate === 'unmet') {
						const operator: string = check.operator
						refusals.push({
							cause: 'operator',
							group,
							factor: factorId,
							operator,
							field: check.field,
						})
					}
				}
				return { id: factorId, applied: false, value: 0, fallback: false, checks }
			}
		}

		const source = factor.source
		const resolved = resolveSource(source, subject, factor.fallback)
		const isStatic = source.origin === 'static'
		const raw = resolved.value
		if (raw === undefined) {
			if (this.#trace) trace.push(`Factor "${factorId}": could not resolve source`)
			if (source.origin !== 'static') {
				const { origin, field } = source
				const { actual } = resolved
				// A readable value the table or bands miss, with no `fallback`, is no fault of the input.
				if (origin === 'lookup' ? isLookupKey(actual) : isFiniteNumber(actual)) {
					refusals.push({ cause: 'source', group, factor: factorId, field, actual })
				} else leaves.push(valueToFault(field, origin === 'lookup' ? 'union' : 'number', actual))
			}
			// `raw` is documented as absent when the source never resolved.
			return {
				id: factorId,
				applied: false,
				value: 0,
				fallback: false,
				...(isStatic ? {} : { actual: resolved.actual }),
				...(checks === undefined ? {} : { checks }),
			}
		}
		const { fallback } = resolved
		if (fallback && this.#trace) trace.push(`Factor "${factorId}": took its fallback, ${raw}`)

		if (!isFiniteNumber(raw)) {
			if (this.#trace) {
				trace.push(`Factor "${factorId}": source produced non-finite value (${String(raw)})`)
			}
			refusals.push({ cause: 'value', group, factor: factorId, actual: raw })
			return {
				id: factorId,
				applied: false,
				value: 0,
				...(isNumber(raw) ? { raw } : {}),
				...(isStatic ? {} : { actual: resolved.actual }),
				fallback,
				...(checks === undefined ? {} : { checks }),
			}
		}

		const transforms = factor.transforms
		const transformed =
			transforms !== undefined && transforms.length > 0
				? this.#calculator.chain(raw, transforms)
				: raw
		const value = clamp(transformed, factor.bounds)

		if (!isFiniteNumber(value)) {
			if (this.#trace) {
				trace.push(`Factor "${factorId}": produced non-finite value (${String(value)})`)
			}
			const unknown = transforms?.find((step) => !isMathOperation(step.operation))
			refusals.push(
				unknown === undefined
					? { cause: 'value', group, factor: factorId, actual: value }
					: {
							cause: 'operator',
							group,
							factor: factorId,
							operator: unknown.operation,
							actual: value,
						},
			)
			return {
				id: factorId,
				applied: false,
				value: 0,
				raw,
				...(isStatic ? {} : { actual: resolved.actual }),
				fallback,
				...(checks === undefined ? {} : { checks }),
			}
		}

		if (this.#trace) trace.push(`Factor "${factorId}": raw=${raw}, value=${value}`)
		if (isStatic) {
			return checks === undefined
				? { id: factorId, applied: true, value, raw, fallback }
				: { id: factorId, applied: true, value, raw, fallback, checks }
		}
		return checks === undefined
			? { id: factorId, applied: true, value, raw, actual: resolved.actual, fallback }
			: { id: factorId, applied: true, value, raw, actual: resolved.actual, fallback, checks }
	}

	// Reads the factor's checks as results this package owns, or `undefined` when the evaluator
	// answered another count of results, or one with no state.
	#readChecks(checks: readonly Check[], subject: Subject): readonly CheckResult[] | undefined {
		const answers: unknown = this.#evaluator.batch(checks, subject)
		if (!isArray<unknown>(answers) || answers.length !== checks.length) return undefined
		const results: CheckResult[] = []
		for (let index = 0; index < checks.length; index += 1) {
			const check = checks[index]
			const answer = answers[index]
			if (check === undefined || !isObject(answer)) return undefined
			const state = Reflect.get(answer, 'state')
			if (!isCheckState(state)) return undefined
			results.push({ check, state, actual: Reflect.get(answer, 'actual') })
		}
		return results
	}

	#collectStates(checks: readonly CheckResult[]): readonly CheckState[] {
		const states: CheckState[] = []
		for (let index = 0; index < checks.length; index += 1) {
			const entry = checks[index]
			if (entry !== undefined) states.push(entry.state)
		}
		return states
	}
}
