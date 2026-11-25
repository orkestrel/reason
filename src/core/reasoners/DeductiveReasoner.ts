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
	errorToMessage,
	isArray,
	isFiniteNumber,
	isNumber,
	isObject,
	isString,
	isSuccess,
	iterateIndices,
} from '@orkestrel/contract'
import {
	buildRefusedResult,
	collectProofSteps,
	computePremiseConfidence,
	describeMismatch,
	describeTerms,
	factToArityKey,
	factToKey,
	findDuplicates,
	findPremiseFacts,
	findUnboundVariables,
	indexByArity,
	instantiateFact,
	roundTo,
	scanShape,
	subjectToFacts,
} from '../helpers.js'
import {
	CONFIDENCE_PRECISION,
	DEFAULT_CONFIDENCE,
	DEFAULT_DEPTH,
	DEDUCTIVE_ID,
} from '../constants.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { DeductionJoin } from '../DeductionJoin.js'
import { isFact, isDeduction, isDeductiveDefinition, isResultFact } from '../validators.js'

/**
 * Derives facts with pattern variables and proofs.
 *
 * @remarks
 * In a premise or a conclusion, a string term starting with `?` is a variable. Matching is
 * positional and one way: the variable is read in the pattern alone, and the same string in a
 * stated, subject, or derived fact is a constant. Each premise is matched under the bindings the
 * premises before it made. Scalar subject fields (except `id`;
 * `null` / `undefined` / objects / arrays skipped) inject as
 * `has(key, value)` facts. The derivation is a naive fixpoint capped at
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

	readonly #door = new SubjectDoor()

	constructor(options?: DeductiveReasonerOptions) {
		this.#id = options?.id ?? DEDUCTIVE_ID
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'deductive'
	}

	supports(definition: Definition): boolean {
		return definition.reasoning === 'deductive'
	}

	validate(definition: Definition): ReasonValidationResult {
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
				...(deduction.premises.length === 0 ? [`Deduction "${deduction.id}" has no premises`] : []),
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

	reason(subject: Subject, definition: Definition): ReasonResult {
		if (definition.reasoning !== 'deductive') {
			throw new ReasonError(
				'MISMATCH',
				`Expected deductive definition, got "${definition.reasoning}"`,
				{ definition: definition.id, reasoning: this.reasoning },
			)
		}

		// Runtime never assumes validate() ran — a malformed shape is a failure
		// result, not a throw.
		if (!isArray(definition.facts) || !isArray(definition.deductions)) {
			return buildRefusedResult(definition, { refusals: [{ cause: 'definition' }], faults: [] })
		}

		const admission = this.#door.admit(subject, definition.shape)
		const admitted = admission.subject
		if (admitted === undefined) return buildRefusedResult(definition, admission)

		const trace: string[] = []
		const refusals: ReasonRefusal[] = []
		const injected = attempt(() => subjectToFacts(admitted))
		if (isSuccess(injected)) trace.push(...injected.value.trace)
		else refusals.push({ cause: 'thrown', message: errorToMessage(injected.error) })

		const identities = new Map<object, number>()
		const facts = [
			...this.#selectFacts(definition.facts, identities, refusals),
			...(isSuccess(injected) ? injected.value.facts : []),
		]
		const deductions = this.#selectDeductions(definition.deductions, refusals)
		if (definition.deductions.length === 0) trace.push('No deduction rules defined')
		const log = this.#derive(definition, facts, deductions, identities, trace, refusals)
		const { derived, proof } =
			definition.strategy === 'backward'
				? this.#prove(deductions, log, identities, trace)
				: { derived: log.map((step) => step.fact), proof: undefined }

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

	// Keeps the stated facts that can run. A malformed one refuses the run instead of quietly
	// dropping what it states.
	#selectFacts(
		facts: readonly Fact[],
		identities: Map<object, number>,
		refusals: ReasonRefusal[],
	): readonly Fact[] {
		return Array.from(facts).flatMap((fact, index) => {
			const key = attempt(() => (isResultFact(fact) ? factToKey(fact, identities) : undefined))
			if (isSuccess(key) && key.value !== undefined) return [fact]
			refusals.push(
				isSuccess(key)
					? { cause: 'definition', index }
					: { cause: 'thrown', index, message: errorToMessage(key.error) },
			)
			return []
		})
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
		const runnable =
			isArray(deduction.premises) &&
			deduction.premises.length > 0 &&
			Iterator.from(deduction.premises).every((premise) => isResultFact(premise)) &&
			isResultFact(deduction.conclusion) &&
			(deduction.confidence === undefined || isNumber(deduction.confidence))
		if (runnable) return [deduction]
		refusals.push({ cause: 'definition', deduction: deduction.id })
		return []
	}

	// The one derivation both strategies answer from: a data-driven fixpoint that derives every
	// consistent match per iteration, dedupes against known facts, and stops on convergence or the
	// depth cap. It logs one step for each fact it derives.
	#derive(
		definition: DeductiveDefinition,
		facts: readonly Fact[],
		deductions: readonly Deduction[],
		identities: Map<object, number>,
		trace: string[],
		refusals: ReasonRefusal[],
	): readonly DeductiveStep[] {
		const log: DeductiveStep[] = []
		if (definition.deductions.length === 0) return log
		const depth = definition.depth ?? DEFAULT_DEPTH
		const name = definition.strategy === 'backward' ? 'Backward' : 'Forward'
		// Dedup through a Set of canonical fact keys, so membership is O(1) instead of a full
		// linear rescan per candidate. `identities` keys object/function terms by reference
		// (mirroring equalValues' `===`) so distinct objects never collide; primitives collapse
		// under SameValueZero.
		const seen = new Set(facts.map((fact) => factToKey(fact, identities)))
		// A predicate+arity index maintained incrementally alongside `seen`, so the same-predicate
		// join scans never rebuild it per premise. It reflects every fact known so far, including
		// ones derived earlier in this pass (an early derivation feeds a later deduction in the
		// same pass). `indexByArity` publishes a readonly index, so the pass copies each bucket
		// into state it owns before appending to it.
		const index = new Map<string, Fact[]>()
		for (const [key, bucket] of indexByArity(facts)) index.set(key, [...bucket])

		for (const iteration of iterateIndices(() => depth)) {
			const place = `iteration ${iteration + 1}`
			const active = deductions.filter(
				(deduction) =>
					!refusals.some(
						(refusal) => refusal.cause === 'thrown' && refusal.deduction === deduction.id,
					),
			)
			const grown = active.filter((deduction) => {
				// The backstop: a deduction that passed its guard and still threw refuses alone.
				const applied = attempt(() =>
					this.#applyDeduction(deduction, index, seen, identities, log, trace, place),
				)
				if (isSuccess(applied)) return applied.value
				const message = errorToMessage(applied.error)
				refusals.push({ cause: 'thrown', deduction: deduction.id, message })
				return false
			})
			if (grown.length === 0) {
				trace.push(`${name} chaining converged at ${place}`)
				return log
			}
		}

		// A depth that is no finite number bounds nothing, so it is the definition that is malformed.
		refusals.push(isFiniteNumber(depth) ? { cause: 'depth', depth } : { cause: 'definition' })
		return log
	}

	// Derives every fact one deduction concludes from what is known, appending one step for each.
	// True if it derived one.
	#applyDeduction(
		deduction: Deduction,
		index: Map<string, Fact[]>,
		seen: Set<string>,
		identities: Map<object, number>,
		log: DeductiveStep[],
		trace: string[],
		place: string,
	): boolean {
		const joined = new DeductionJoin(index).resolve(deduction.premises)
		const fresh = joined.filter((bindings) => {
			const conclusion = instantiateFact(deduction.conclusion, bindings)
			const key = factToKey(conclusion, identities)
			if (seen.has(key)) return false
			const premises = findPremiseFacts(deduction.premises, index, bindings)
			const confidence = roundTo(
				computePremiseConfidence(premises) * (deduction.confidence ?? DEFAULT_CONFIDENCE),
				CONFIDENCE_PRECISION,
			)
			const fact: Fact = { ...conclusion, confidence }
			// Mirrored into the live index, so later premises in this very pass can join against it.
			const arity = factToArityKey(fact)
			const bucket = index.get(arity)
			if (bucket) bucket.push(fact)
			else index.set(arity, [fact])
			seen.add(key)
			log.push({ fact, deduction: deduction.id, premises })
			trace.push(
				`Derived ${fact.predicate}(${describeTerms(fact.terms)}) ` +
					`through "${deduction.id}" [confidence: ${confidence}] (${place})`,
			)
			return true
		})
		return fresh.length > 0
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
		trace.push(`Proved ${fact.predicate}(${describeTerms(fact.terms)})`)
		return { derived: [fact], proof: collectProofSteps(goal, log, identities) }
	}
}
