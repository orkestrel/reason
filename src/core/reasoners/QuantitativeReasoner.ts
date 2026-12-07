import type { AuditFault } from '@orkestrel/contract'
import type {
	AggregatorInterface,
	CheckResult,
	Definition,
	EvaluatorInterface,
	Factor,
	FactorGroup,
	FactorResult,
	GroupResult,
	QuantitativeReasonerOptions,
	Reasoning,
	ReasonRefusal,
	ReasonResult,
	ReasonValidationResult,
	ReasonerInterface,
	Subject,
	CalculatorInterface,
} from '../types.js'
import {
	attempt,
	errorToMessage,
	isArray,
	isFiniteNumber,
	isNumber,
	isObject,
	isString,
	isSuccess,
} from '@orkestrel/contract'
import {
	buildRefusedResult,
	clamp,
	combineStates,
	describeMismatch,
	filterUniqueFaults,
	findDuplicates,
	readExpectedKind,
	resolveSource,
	roundTo,
	scanCheck,
	scanFactor,
	scanShape,
	scanShapeReads,
	sortByPriority,
	valueToFault,
} from '../helpers.js'
import { DEFAULT_BASE, DEFAULT_PRECISION, DEFAULT_WEIGHT, QUANTITATIVE_ID } from '../constants.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { Evaluator } from '../operators/Evaluator.js'
import { Calculator } from '../operators/Calculator.js'
import { Aggregator } from '../operators/Aggregator.js'
import {
	isAggregation,
	isCheckState,
	isComparison,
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
	readonly #door = new SubjectDoor()

	constructor(options?: QuantitativeReasonerOptions) {
		this.#id = options?.id ?? QUANTITATIVE_ID
		this.#evaluator = options?.evaluator ?? new Evaluator()
		this.#calculator = options?.calculator ?? new Calculator()
		this.#aggregator = options?.aggregator ?? new Aggregator()
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'quantitative'
	}

	supports(definition: Definition): boolean {
		return definition.reasoning === 'quantitative'
	}

	validate(definition: Definition): ReasonValidationResult {
		if (!isObject(definition) || definition.reasoning !== 'quantitative') {
			return { valid: false, errors: [describeMismatch('quantitative', definition)], warnings: [] }
		}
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
		if (definition.groups.length === 0) refusals.push({ cause: 'definition' })
		const groupResults = Array.from(definition.groups).flatMap((group, index) => {
			// The backstop: a group that throws refuses alone.
			const ran = attempt(() =>
				this.#selectGroup(group, index, trace, refusals).map((entry) =>
					this.#evaluateGroup(entry, admitted, trace, refusals, leaves),
				),
			)
			if (isSuccess(ran)) return ran.value
			refusals.push({ cause: 'thrown', index, message: errorToMessage(ran.error) })
			return []
		})

		const groupValues = groupResults.filter((group) => group.applied).map((group) => group.value)

		const base = definition.base ?? DEFAULT_BASE
		const aggregated = attempt(() =>
			this.#aggregator.aggregate(groupValues, definition.aggregation),
		)
		if (!isSuccess(aggregated)) {
			refusals.push({ cause: 'thrown', message: errorToMessage(aggregated.error) })
		}
		const raw = base + (isSuccess(aggregated) ? aggregated.value : 0)
		trace.push(
			`Aggregated ${groupValues.length} groups with "${definition.aggregation}": base=${base}, raw=${raw}`,
		)

		const bounded = clamp(raw, definition.bounds)
		const rounded: unknown = roundTo(bounded, definition.precision ?? DEFAULT_PRECISION)
		const value = isNumber(rounded) ? rounded : Number.NaN

		// Definition-level finite check: a minimum / maximum over zero applied groups
		// aggregates to NaN — that is the aggregator's deliberate "no data" signal, refused
		// here while the non-finite value stays visible.
		if (!isFiniteNumber(value)) {
			trace.push(`Definition "${definition.id}": produced non-finite value (${String(value)})`)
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

	// Keeps a group that can run: a disabled one is skipped and traced, and a malformed one
	// refuses the run instead of quietly dropping what it would have scored.
	#selectGroup(
		group: FactorGroup,
		index: number,
		trace: string[],
		refusals: ReasonRefusal[],
	): readonly FactorGroup[] {
		if (isObject(group) && group.enabled === false) {
			trace.push(`Skipped group "${group.id}" (disabled)`)
			return []
		}
		if (isObject(group) && isString(group.id)) return [group]
		refusals.push({ cause: 'definition', index })
		return []
	}

	// Group pipeline: stable priority sort → skip disabled → strict all-or-nothing
	// → weighted aggregation of applied values → base → clamp (never rounded).
	#evaluateGroup(
		group: FactorGroup,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): GroupResult {
		if (!isRunnableFactorGroup(group)) {
			refusals.push({ cause: 'definition', group: group.id })
			return { id: group.id, applied: false, value: 0, factors: [] }
		}
		if (group.factors.length === 0) {
			trace.push(`Group "${group.id}": no factors defined`)
			refusals.push({ cause: 'definition', group: group.id })
			return { id: group.id, applied: false, value: group.base ?? DEFAULT_BASE, factors: [] }
		}

		const named = Iterator.from(group.factors.entries())
			.flatMap(([index, factor]) => {
				if (isObject(factor) && isString(factor.id)) return [factor]
				refusals.push({ cause: 'definition', group: group.id, index })
				return []
			})
			.toArray()
		const factorResults = Iterator.from(sortByPriority(named))
			.flatMap((factor) => {
				if (factor.enabled === false) {
					trace.push(`Skipped factor "${factor.id}" (disabled)`)
					return []
				}
				return [this.#containFactor(factor, group.id, subject, trace, refusals, leaves)]
			})
			.toArray()

		const appliedFactors = factorResults.filter((factor) => factor.applied)

		if (group.strict && appliedFactors.length !== factorResults.length) {
			trace.push(`Group "${group.id}" strict mode: not all factors applied`)
			return {
				id: group.id,
				applied: false,
				value: group.base ?? DEFAULT_BASE,
				factors: factorResults,
			}
		}

		const factorValues = appliedFactors.map((factor) => factor.value)
		// Weights come from the original factor list by id, not the priority-sorted
		// copy — hoisted to one id→weight Map (the first same-id twin wins, matching
		// the old `.find`) so the per-applied-factor lookup is O(1) instead of
		// O(factors).
		const weightById = new Map<string, number>()
		for (const original of named) {
			if (!weightById.has(original.id))
				weightById.set(original.id, original.weight ?? DEFAULT_WEIGHT)
		}
		const weights = appliedFactors.map((factor) => weightById.get(factor.id) ?? DEFAULT_WEIGHT)

		const base = group.base ?? DEFAULT_BASE
		const aggregated = attempt(() =>
			this.#aggregator.aggregate(factorValues, group.aggregation, weights),
		)
		if (!isSuccess(aggregated)) {
			const message = errorToMessage(aggregated.error)
			refusals.push({ cause: 'thrown', group: group.id, message })
			return { id: group.id, applied: false, value: base, factors: factorResults }
		}
		const clamped: unknown = clamp(base + aggregated.value, group.bounds)
		const value = isNumber(clamped) ? clamped : Number.NaN
		const applied = appliedFactors.length > 0
		if (applied && !isFiniteNumber(value) && !isAggregation(group.aggregation)) {
			const operator: string = group.aggregation
			refusals.push({ cause: 'operator', group: group.id, operator, actual: value })
		}

		trace.push(
			`Group "${group.id}": ${appliedFactors.length}/${factorResults.length} factors applied, value=${value}`,
		)

		return { id: group.id, applied, value, factors: factorResults }
	}

	// The backstop: a factor that passed its guard and still threw refuses alone.
	#containFactor(
		factor: Factor,
		group: string,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): FactorResult {
		const ran = attempt(() => this.#evaluateFactor(factor, group, subject, trace, refusals, leaves))
		if (isSuccess(ran)) return ran.value
		const message = errorToMessage(ran.error)
		refusals.push({ cause: 'thrown', group, factor: factor.id, message })
		return { id: factor.id, applied: false, value: 0, fallback: false }
	}

	// Factor pipeline: checks gate → source resolve → finite check → transforms
	// → bounds clamp → finite recheck. Weight is not applied here — it feeds the
	// group aggregation. An unmet check settles the factor as unapplied, so a sibling
	// check it could not read does not refuse; only an unread gate with no unmet check
	// and an unread source refuse.
	#evaluateFactor(
		factor: Factor,
		group: string,
		subject: Subject,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): FactorResult {
		const place = { group, factor: factor.id }
		const unapplied = { id: factor.id, applied: false, value: 0, fallback: false }
		if (
			!isRunnableFactor(factor) ||
			(factor.fallback !== undefined &&
				factor.source.origin !== 'lookup' &&
				factor.source.origin !== 'range')
		) {
			refusals.push({ cause: 'definition', ...place })
			return unapplied
		}

		const checks = this.#readChecks(factor, subject)
		if (checks === undefined) {
			refusals.push({ cause: 'malformed', ...place })
			return unapplied
		}
		const checked = checks.length === 0 ? {} : { checks }
		const gate =
			checks.length === 0
				? 'met'
				: combineStates(
						'and',
						checks.map((result) => result.state),
					)
		if (gate !== 'met') {
			trace.push(`Factor "${factor.id}": checks not met`)
			if (gate === 'unmet' && factor.required) refusals.push({ cause: 'required', ...place })
			if (checks.some(({ check }) => isComparison(check.operator) && scanCheck(check).length > 0)) {
				refusals.push({ cause: 'definition', ...place })
			}
			for (const { check, state, actual } of checks) {
				if (isComparison(check.operator)) {
					if (gate === 'unread' && state === 'unread' && scanCheck(check).length === 0) {
						leaves.push(valueToFault(check.field, readExpectedKind(check), actual))
					}
				} else if (state === 'unread' || gate === 'unmet') {
					const operator: string = check.operator
					refusals.push({ cause: 'operator', ...place, operator, field: check.field })
				}
			}
			return { ...unapplied, ...checked }
		}

		const resolved = resolveSource(factor.source, subject, factor.fallback)
		const read = factor.source.origin === 'static' ? {} : { actual: resolved.actual }
		const raw = resolved.value
		if (raw === undefined) {
			trace.push(`Factor "${factor.id}": could not resolve source`)
			if (factor.source.origin !== 'static') {
				const { origin, field } = factor.source
				const { actual } = resolved
				// A readable value the table or bands miss, with no `fallback`, is no fault of the input.
				if (origin === 'lookup' ? isLookupKey(actual) : isFiniteNumber(actual)) {
					refusals.push({ cause: 'source', ...place, field, actual })
				} else leaves.push(valueToFault(field, origin === 'lookup' ? 'union' : 'number', actual))
			}
			// `raw` is documented as absent when the source never resolved.
			return { ...unapplied, ...read, ...checked }
		}
		const { fallback } = resolved
		if (fallback) trace.push(`Factor "${factor.id}": took its fallback, ${raw}`)

		if (!isFiniteNumber(raw)) {
			trace.push(`Factor "${factor.id}": source produced non-finite value (${String(raw)})`)
			refusals.push({ cause: 'value', ...place, actual: raw })
			const held = isNumber(raw) ? { raw } : {}
			return { ...unapplied, ...held, ...read, fallback, ...checked }
		}

		const transforms = factor.transforms ?? []
		const transformed = transforms.length > 0 ? this.#calculator.chain(raw, transforms) : raw
		const value = clamp(transformed, factor.bounds)

		if (!isFiniteNumber(value)) {
			trace.push(`Factor "${factor.id}": produced non-finite value (${String(value)})`)
			const unknown = transforms.find((step) => !isMathOperation(step.operation))
			refusals.push(
				unknown === undefined
					? { cause: 'value', ...place, actual: value }
					: { cause: 'operator', ...place, operator: unknown.operation, actual: value },
			)
			return { ...unapplied, raw, ...read, fallback, ...checked }
		}

		trace.push(`Factor "${factor.id}": raw=${raw}, value=${value}`)
		return { id: factor.id, applied: true, value, raw, ...read, fallback, ...checked }
	}

	// Reads the factor's checks as results this package owns, or `undefined` when the evaluator
	// answered another count of results, or one with no state.
	#readChecks(factor: Factor, subject: Subject): readonly CheckResult[] | undefined {
		const checks = factor.checks ?? []
		if (checks.length === 0) return []
		const answers: unknown = this.#evaluator.batch(checks, subject)
		if (!isArray<unknown>(answers) || answers.length !== checks.length) return undefined
		const results = checks.flatMap((check, index): readonly CheckResult[] => {
			const answer = answers[index]
			if (!isObject(answer)) return []
			const state = Reflect.get(answer, 'state')
			return isCheckState(state) ? [{ check, state, actual: Reflect.get(answer, 'actual') }] : []
		})
		return results.length === checks.length ? results : undefined
	}
}
