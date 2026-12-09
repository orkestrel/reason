import type {
	Definition,
	Fact,
	Deduction,
	DeductiveChainResult,
	DeductiveDefinition,
	DeductiveReasonerOptions,
	DeductiveStep,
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
	isObject,
	isString,
	isSuccess,
	iterateIndices,
	resolveOptions,
} from '@orkestrel/contract'
import {
	buildRefusedResult,
	collectProofSteps,
	computePremiseConfidence,
	describeMismatch,
	describeTerms,
	factToKey,
	findDuplicates,
	findUnboundVariables,
	instantiateFact,
	matchesFrozenTree,
	roundTo,
	scanShape,
	subjectToFacts,
} from '../helpers.js'
import {
	CONFIDENCE_PRECISION,
	DEFAULT_CONFIDENCE,
	DEFAULT_DEPTH,
	DEFAULT_TRACE,
	DEDUCTIVE_ID,
} from '../constants.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { DeductionJoin } from '../DeductionJoin.js'
import {
	isFact,
	isDeduction,
	isDeductiveDefinition,
	isResultFact,
	isRunnableDeduction,
	isRunnableDefinition,
} from '../validators.js'

/**
 * Derives facts with pattern variables and proofs.
 *
 * @remarks
 * In a premise or a conclusion, a string term starting with `?` is a variable. Matching is
 * positional and one way: the variable is read in the pattern alone, and the same string in a
 * stated, subject, or derived fact is a constant. Each premise is matched under the bindings the
 * premises before it made. Scalar subject fields (except `id`;
 * `null` / `undefined` / objects / arrays skipped) inject as
 * `has(key, value)` facts. The derivation is a semi-naive fixpoint capped at
 * `depth` iterations: every consistent premise match derives the
 * instantiated conclusion, with confidence = Π matched premise-fact confidences
 * × the deduction's own `confidence`, rounded to four decimal places, and
 * duplicate facts (same predicate, arity, and SameValueZero-equal terms — a
 * NaN term derives once and converges) are never re-derived. Forward gives every derived
 * fact. Backward answers from the same derivation: the one fact is the earliest step of the
 * earliest declared deduction that derived one, and `proof` is that step and each
 * {@link DeductiveStep} it rests on. Deriving nothing is still success. A part the engine cannot
 * run refuses before any deduction runs, and one that throws refuses alone. Nothing mutates its
 * inputs; fully deterministic.
 *
 * @example
 * ```ts
 * import {
 * 	createFact,
 * 	createDeduction,
 * 	createDeductiveDefinition,
 * 	createDeductiveReasoner,
 * } from '@orkestrel/reason'
 *
 * const reasoner = createDeductiveReasoner()
 * const definition = createDeductiveDefinition(
 * 	'mortality',
 * 	'Mortality',
 * 	[createFact('f1', 'human', ['socrates'])],
 * 	[
 * 		createDeduction(
 * 			'mortal',
 * 			[createFact('p1', 'human', ['?x'])],
 * 			createFact('c1', 'mortal', ['?x']),
 * 		),
 * 	],
 * )
 * reasoner.supports(definition) // true
 * reasoner.validate(definition).valid // true
 * const result = reasoner.reason({}, definition)
 * if (result.reasoning === 'deductive') result.derived[0]?.terms // ['socrates']
 * ```
 */
export class DeductiveReasoner implements ReasonerInterface {
	readonly #id: string
	readonly #trace: boolean
	readonly #validations = new WeakMap<object, ReasonValidationResult>()
	readonly #door = new SubjectDoor()

	constructor(options?: DeductiveReasonerOptions) {
		const resolved = resolveOptions(
			options,
			{
				id: defaultOption(isString, DEDUCTIVE_ID),
				trace: defaultOption(isBoolean, DEFAULT_TRACE),
			},
			{ door: 'DeductiveReasoner' },
		)
		this.#id = resolved.id
		this.#trace = resolved.trace
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'deductive'
	}

	/** Reports whether the definition's `reasoning` equals `deductive`. */
	supports(definition: Definition): boolean {
		return definition.reasoning === 'deductive'
	}

	/** Reports a definition's structural errors and soft warnings, evaluating nothing. */
	validate(definition: Definition): ReasonValidationResult {
		if (isObject(definition)) {
			const cached = this.#validations.get(definition)
			if (cached !== undefined) return cached
		}
		const result = this.#validate(definition)
		if (isObject(definition) && matchesFrozenTree(definition)) {
			const frozen: ReasonValidationResult = Object.freeze({
				valid: result.valid,
				errors: Object.freeze([...result.errors]),
				warnings: Object.freeze([...result.warnings]),
			})
			this.#validations.set(definition, frozen)
			return frozen
		}
		return result
	}

	/**
	 * Evaluates one subject against a definition, throwing only `MISMATCH` for a wrong reasoning — a
	 * malformed definition yields a failure result.
	 */
	reason(subject: Subject, definition: Definition): ReasonResult {
		if (definition.reasoning !== 'deductive') {
			throw new ReasonError(
				'MISMATCH',
				`Expected deductive definition, got "${definition.reasoning}"`,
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
		const injected = attempt(() => subjectToFacts(admitted))
		if (isSuccess(injected)) {
			if (this.#trace) trace.push(...injected.value.trace)
		} else {
			refusals.push({ cause: 'thrown', message: errorToMessage(injected.error) })
		}

		const identities = new Map<object, number>()
		const seen = new Set<string>()
		const join = new DeductionJoin(new Map(), { identities })
		this.#selectFacts(definition.facts, identities, seen, join, refusals)
		if (isSuccess(injected)) {
			for (let index = 0; index < injected.value.facts.length; index += 1) {
				const fact = injected.value.facts[index]
				if (fact === undefined) continue
				seen.add(factToKey(fact, identities))
				join.add(fact)
			}
		}
		const deductions = this.#selectDeductions(definition.deductions, refusals)
		if (this.#trace && definition.deductions.length === 0) trace.push('No deduction rules defined')
		const collectProof = definition.strategy === 'backward'
		const { derived: derivedFacts, log } = this.#derive(
			definition,
			deductions,
			join,
			seen,
			identities,
			collectProof,
			trace,
			refusals,
		)
		const { derived, proof } = collectProof
			? this.#prove(deductions, log, identities, trace)
			: { derived: derivedFacts, proof: undefined }

		return {
			reasoning: 'deductive',
			derived,
			...(proof === undefined ? {} : { proof }),
			success: refusals.length === 0,
			trace,
			refusals,
			faults: [],
			repairs: admission.repairs,
			defaulted: admission.defaulted,
		}
	}

	#validate(definition: Definition): ReasonValidationResult {
		if (!isObject(definition) || definition.reasoning !== 'deductive') {
			return { valid: false, errors: [describeMismatch('deductive', definition)], warnings: [] }
		}
		const facts: unknown = definition.facts
		const deductions: unknown = definition.deductions
		if (!isDeductiveDefinition(definition)) {
			const factEntries: readonly unknown[] = isArray(facts) ? facts : []
			const deductionEntries: readonly unknown[] = isArray(deductions) ? deductions : []
			return {
				valid: false,
				errors: [
					'Definition does not match the deductive definition shape',
					...factEntries.flatMap((fact, index) =>
						isFact(fact) ? [] : [`Fact at index ${String(index)} is malformed`],
					),
					...deductionEntries.flatMap((deduction, index) =>
						isDeduction(deduction) ? [] : [`Deduction at index ${String(index)} is malformed`],
					),
				],
				warnings: [],
			}
		}
		const errors = [
			...(definition.id ? [] : ['Definition must have an id']),
			...(definition.name ? [] : ['Definition must have a name']),
			...findDuplicates(definition.deductions).map((id) => `Duplicate deduction id "${id}"`),
			...findDuplicates(definition.facts).map((id) => `Duplicate fact id "${id}"`),
			// Confidence is a 0–1 multiplicative weight; a value outside it means nothing.
			...definition.facts.flatMap((fact) =>
				fact.confidence !== undefined && !(fact.confidence >= 0 && fact.confidence <= 1)
					? [`Fact "${fact.id}" confidence outside [0, 1]`]
					: [],
			),
			...definition.deductions.flatMap((deduction) => [
				...(deduction.id ? [] : ['Deduction must have an id']),
				...(deduction.premises.length === 0 ? [`Deduction "${deduction.id}" has no premises`] : []),
				...(deduction.confidence !== undefined &&
				!(deduction.confidence >= 0 && deduction.confidence <= 1)
					? [`Deduction "${deduction.id}" confidence outside [0, 1]`]
					: []),
			]),
			...(definition.shape === undefined ? [] : scanShape(definition.shape)),
		]
		const warnings = [
			// An empty deduction set is suspicious but runnable, and deriving nothing claims nothing.
			...(definition.deductions.length === 0 ? ['Definition has no deduction rules'] : []),
			...definition.facts.flatMap((fact) =>
				fact.terms.flatMap((term) =>
					isString(term) && term.startsWith('?')
						? [`Fact "${fact.id}" states "${term}", which is a constant and no variable`]
						: [],
				),
			),
			...definition.deductions.flatMap((deduction) => [
				// Unbound-variable footgun: only meaningful for an enabled deduction.
				...(deduction.enabled === false
					? []
					: findUnboundVariables(deduction).map(
							(name) =>
								`Deduction "${deduction.id}" conclusion variable "${name}" is unbound by all premises`,
						)),
			]),
		]
		return { valid: errors.length === 0, errors, warnings }
	}

	// Keeps the stated facts that can run in one pass, seeding both `seen` and `join`. A malformed
	// one refuses the run instead of quietly dropping what it states.
	#selectFacts(
		facts: readonly Fact[],
		identities: Map<object, number>,
		seen: Set<string>,
		join: DeductionJoin,
		refusals: ReasonRefusal[],
	): void {
		for (let index = 0; index < facts.length; index += 1) {
			const fact = facts[index]
			try {
				if (!isResultFact(fact)) {
					refusals.push({ cause: 'definition', index })
					continue
				}
				seen.add(factToKey(fact, identities))
				join.add(fact)
			} catch (error) {
				refusals.push({ cause: 'thrown', index, message: errorToMessage(error) })
			}
		}
	}

	// Keeps the deductions that can run, in declaration order: a disabled one is skipped silently,
	// and a malformed one refuses the run.
	#selectDeductions(
		deductions: readonly Deduction[],
		refusals: ReasonRefusal[],
	): readonly Deduction[] {
		return Array.from(deductions).flatMap((deduction, index) => {
			const selected = attempt(() => this.#selectDeduction(deduction, index, refusals))
			if (isSuccess(selected)) return selected.value
			refusals.push({ cause: 'thrown', index, message: errorToMessage(selected.error) })
			return []
		})
	}

	#selectDeduction(
		deduction: Deduction,
		index: number,
		refusals: ReasonRefusal[],
	): readonly Deduction[] {
		if (isObject(deduction) && deduction.enabled === false) return []
		if (!isObject(deduction) || !isString(deduction.id)) {
			refusals.push({ cause: 'definition', index })
			return []
		}
		if (isRunnableDeduction(deduction)) return [deduction]
		refusals.push({ cause: 'definition', deduction: deduction.id })
		return []
	}

	// The one derivation both strategies answer from: an incremental watermark semi-naive
	// fixpoint that derives every consistent match per iteration, dedupes against known facts,
	// and stops on convergence or the depth cap. It logs steps only when backward proof needs them.
	#derive(
		definition: DeductiveDefinition,
		deductions: readonly Deduction[],
		join: DeductionJoin,
		seen: Set<string>,
		identities: Map<object, number>,
		collectProof: boolean,
		trace: string[],
		refusals: ReasonRefusal[],
	): { readonly derived: readonly Fact[]; readonly log: readonly DeductiveStep[] } {
		const derived: Fact[] = []
		const log: DeductiveStep[] = []
		if (definition.deductions.length === 0) return { derived, log }
		const depth = definition.depth ?? DEFAULT_DEPTH
		const name = collectProof ? 'Backward' : 'Forward'
		const watermarks = deductions.map(() => -1)
		const thrownIds = new Set<string>()

		for (const iteration of iterateIndices(() => depth)) {
			const place = `iteration ${iteration + 1}`
			let anyGrown = false
			for (let slot = 0; slot < deductions.length; slot += 1) {
				const deduction = deductions[slot]
				if (deduction === undefined || thrownIds.has(deduction.id)) continue
				const prevWatermark = watermarks[slot] ?? -1
				const preRunFactCount = join.count
				if (prevWatermark >= 0 && preRunFactCount <= prevWatermark) continue
				// The backstop: a deduction that passed its guard and still threw refuses alone.
				const applied = attempt(() =>
					this.#applyDeduction(
						deduction,
						slot,
						prevWatermark,
						preRunFactCount,
						watermarks,
						join,
						seen,
						identities,
						collectProof,
						derived,
						log,
						trace,
						place,
					),
				)
				if (isSuccess(applied)) {
					if (applied.value) anyGrown = true
					continue
				}
				const message = errorToMessage(applied.error)
				thrownIds.add(deduction.id)
				refusals.push({ cause: 'thrown', deduction: deduction.id, message })
			}
			if (!anyGrown) {
				if (this.#trace) trace.push(`${name} chaining converged at ${place}`)
				return { derived, log }
			}
		}

		refusals.push({ cause: 'depth', depth })
		return { derived, log }
	}

	// Derives every fresh fact one deduction concludes from its delta against preRunFactCount,
	// recording watermark = preRunFactCount before adding newly derived facts so intra-pass
	// derivations feed later deductions and self-derivations still fire in pass t+1.
	#applyDeduction(
		deduction: Deduction,
		slot: number,
		prevWatermark: number,
		preRunFactCount: number,
		watermarks: number[],
		join: DeductionJoin,
		seen: Set<string>,
		identities: Map<object, number>,
		collectProof: boolean,
		derived: Fact[],
		log: DeductiveStep[],
		trace: string[],
		place: string,
	): boolean {
		const matched = join.match(deduction.premises, prevWatermark, preRunFactCount)
		watermarks[slot] = preRunFactCount
		if (matched.length === 0) return false
		const conclusionTemplate = deduction.conclusion
		const ruleConfidence = deduction.confidence ?? DEFAULT_CONFIDENCE
		const traceEnabled = this.#trace
		const traceHead = traceEnabled ? `Derived ${conclusionTemplate.predicate}(` : ''
		const traceTail = traceEnabled ? `) through "${deduction.id}" [confidence: ` : ''
		let derivedAny = false
		for (let index = 0; index < matched.length; index += 1) {
			const entry = matched[index]
			if (entry === undefined) continue
			const conclusion = instantiateFact(conclusionTemplate, entry.bindings)
			const key = factToKey(conclusion, identities)
			if (seen.has(key)) continue
			const confidence = roundTo(
				computePremiseConfidence(entry.facts) * ruleConfidence,
				CONFIDENCE_PRECISION,
			)
			const fact: Fact = { ...conclusion, confidence }
			join.add(fact)
			seen.add(key)
			derived.push(fact)
			if (collectProof) log.push({ fact, deduction: deduction.id, premises: entry.facts })
			if (traceEnabled) {
				trace.push(`${traceHead}${describeTerms(fact.terms)}${traceTail}${confidence}] (${place})`)
			}
			derivedAny = true
		}
		return derivedAny
	}

	// The goal is the earliest step of the earliest declared deduction that has one, and its proof
	// is the steps it rests on, so backward answers only what the derivation derived.
	#prove(
		deductions: readonly Deduction[],
		log: readonly DeductiveStep[],
		identities: Map<object, number>,
		trace: string[],
	): DeductiveChainResult {
		const goal = Iterator.from(deductions)
			.map((deduction) => log.find((step) => step.deduction === deduction.id))
			.find((step) => step !== undefined)
		if (goal === undefined) return { derived: [] }
		const { fact } = goal
		if (this.#trace) trace.push(`Proved ${fact.predicate}(${describeTerms(fact.terms)})`)
		return { derived: [fact], proof: collectProofSteps(goal, log, identities) }
	}
}
