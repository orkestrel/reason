import type {
	Definition,
	Fact,
	Deduction,
	DeductiveChainResult,
	DeductiveDefinition,
	DeductiveReasonerOptions,
	ProofNode,
	Reasoning,
	ReasonResult,
	ReasonValidationResult,
	ReasonerInterface,
	Subject,
} from '../types.js'
import { isArray, isObject, iterateIndices } from '@orkestrel/contract'
import {
	buildRefusedResult,
	computePremiseConfidence,
	describeMismatch,
	describeTerms,
	factToArityKey,
	factToKey,
	findDuplicates,
	findUnboundVariables,
	indexByArity,
	instantiateFact,
	matchFacts,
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
import { isFact, isDeduction, isDeductiveDefinition } from '../validators.js'

/**
 * Derives facts with unification variables and proof trees.
 *
 * @remarks
 * A string term starting with `?` is a unification variable — matching is
 * positional and bidirectional (variables may sit in facts as well as
 * patterns), with binding consistency enforced within one match and across
 * premises through pre-instantiation. Scalar subject fields (except `id`;
 * `null` / `undefined` / objects / arrays skipped) inject as
 * `has(key, value)` facts. Forward chaining is a naive fixpoint capped at
 * `depth` iterations: every consistent premise unification derives the
 * instantiated conclusion, with confidence = Π matched premise-fact confidences
 * × the deduction's own `confidence`, rounded to four decimal places, and
 * duplicate facts (same predicate, arity, and SameValueZero-equal terms — a
 * NaN term derives once and converges) are never re-derived. Backward chaining
 * proves each deduction's conclusion in
 * declaration order and returns on the first success with one derived fact
 * (confidence = the deduction's own — premise confidences are not propagated)
 * plus its {@link ProofNode} tree; recursion is guarded only by the depth cap.
 * Deriving nothing is still success. Nothing mutates its inputs; fully
 * deterministic.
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
		if (
			!definition.facts ||
			!isArray(definition.facts) ||
			!definition.deductions ||
			!isArray(definition.deductions)
		) {
			return {
				reasoning: 'deductive',
				derived: [],
				success: false,
				trace: [],
				errors: ['Definition must have "facts" and "deductions" arrays'],
				faults: [],
				repairs: [],
				defaulted: [],
			}
		}

		const admission = this.#door.admit(subject, definition.shape)
		const admitted = admission.subject
		if (admitted === undefined) return buildRefusedResult(definition, admission)

		const trace: string[] = []
		const errors: string[] = []
		const injected = subjectToFacts(admitted)
		trace.push(...injected.trace)

		const result =
			definition.strategy === 'backward'
				? this.#backward(definition, injected.facts, trace, errors)
				: this.#forward(definition, injected.facts, trace, errors)

		return {
			reasoning: 'deductive',
			derived: result.derived,
			...(result.proof === undefined ? {} : { proof: result.proof }),
			success: errors.length === 0,
			trace,
			errors,
			faults: [],
			repairs: admission.repairs,
			defaulted: admission.defaulted,
		}
	}

	// Data-driven fixpoint: derive every consistent unification per iteration,
	// dedupe against known facts, and stop on convergence or the depth cap.
	#forward(
		definition: DeductiveDefinition,
		subjectFacts: readonly Fact[],
		trace: string[],
		errors: string[],
	): DeductiveChainResult {
		const maxDepth = definition.depth ?? DEFAULT_DEPTH
		const knownFacts: Fact[] = []
		for (const [index, known] of [...definition.facts, ...subjectFacts].entries()) {
			if (!isObject(known)) {
				errors.push(`Fact at index ${String(index)} is malformed`)
				continue
			}
			knownFacts.push(known)
		}
		const derived: Fact[] = []
		// Dedup through a Set of canonical fact keys maintained alongside
		// knownFacts, so membership is O(1) instead of a full linear rescan per
		// candidate. `identities` keys object/function terms by reference (mirroring
		// equalValues' `===`) so distinct objects never collide; primitives collapse
		// under SameValueZero.
		const identities = new Map<object, number>()
		const seen = new Set<string>()
		for (const known of knownFacts) seen.add(factToKey(known, identities))
		// A predicate+arity index maintained incrementally alongside `seen` (seeded
		// from the base facts, appended at every derivation) so the same-predicate
		// join scans never rebuild it per premise. It reflects every fact known so
		// far — including ones derived earlier in this pass — preserving the live
		// intra-iteration growth (an early derivation feeds a later deduction in the
		// same pass). Arity-refinement only narrows each bucket to facts matchFacts
		// would have accepted anyway, so the surviving matches and their append
		// order are identical to a predicate-only index. `indexByArity` publishes a
		// readonly index, so the pass copies each bucket into state it owns before
		// appending to it.
		const byArity = new Map<string, Fact[]>()
		for (const [key, bucket] of indexByArity(knownFacts)) byArity.set(key, [...bucket])

		if (definition.deductions.length === 0) {
			trace.push('No deduction rules defined')
			return { derived }
		}

		// Pre-filter: disabled deductions skip silently; a premise-less or
		// conclusion-less deduction errors once and is excluded.
		const validDeductions: Deduction[] = []
		for (const [index, deduction] of definition.deductions.entries()) {
			if (!isObject(deduction)) {
				errors.push(`Deduction at index ${String(index)} is malformed`)
				continue
			}
			if (deduction.enabled === false) continue
			if (!deduction.premises || deduction.premises.length === 0) {
				errors.push(`Deduction "${deduction.id}" has no premises — skipped`)
				continue
			}
			if (!deduction.conclusion) {
				errors.push(`Deduction "${deduction.id}" has no conclusion — skipped`)
				continue
			}
			validDeductions.push(deduction)
		}

		for (const iteration of iterateIndices(() => maxDepth)) {
			const changed = validDeductions.reduce((previous, deduction) => {
				const allBindings = new DeductionJoin(byArity).resolve(deduction.premises)

				return allBindings.reduce((updated, bindings) => {
					const conclusion = instantiateFact(deduction.conclusion, bindings)
					const premiseConfidence = computePremiseConfidence(deduction.premises, byArity, bindings)
					const deductionConfidence = deduction.confidence ?? DEFAULT_CONFIDENCE
					const finalConfidence = premiseConfidence * deductionConfidence

					const derivedFact: Fact = {
						...conclusion,
						confidence: roundTo(finalConfidence, CONFIDENCE_PRECISION),
					}

					const key = factToKey(derivedFact, identities)
					if (!seen.has(key)) {
						knownFacts.push(derivedFact)
						// Mirror the push into the live index (same order) so later premises
						// in this very pass can join against the freshly derived fact.
						const arityKey = factToArityKey(derivedFact)
						const bucket = byArity.get(arityKey)
						if (bucket) bucket.push(derivedFact)
						else byArity.set(arityKey, [derivedFact])
						seen.add(key)
						derived.push(derivedFact)
						trace.push(
							`Derived ${derivedFact.predicate}(${describeTerms(derivedFact.terms)}) ` +
								`through "${deduction.id}" [confidence: ${derivedFact.confidence}] (iteration ${iteration + 1})`,
						)
						return true
					}
					return updated
				}, previous)
			}, false)

			if (!changed) {
				trace.push(`Forward chaining converged at iteration ${iteration + 1}`)
				return { derived }
			}
		}

		errors.push(`Forward chaining did not settle within depth ${String(maxDepth)}`)
		return { derived }
	}

	// Goal-driven: prove each deduction's conclusion in declaration order and
	// return on the first success with its proof tree.
	#backward(
		definition: DeductiveDefinition,
		subjectFacts: readonly Fact[],
		trace: string[],
		errors: string[],
	): DeductiveChainResult {
		const maxDepth = definition.depth ?? DEFAULT_DEPTH
		const derived: Fact[] = []
		const capped: string[] = []
		const allBaseFacts: Fact[] = []
		for (const [index, known] of [...definition.facts, ...subjectFacts].entries()) {
			if (!isObject(known)) {
				errors.push(`Fact at index ${String(index)} is malformed`)
				continue
			}
			allBaseFacts.push(known)
		}

		if (definition.deductions.length === 0) {
			trace.push('No deduction rules defined')
			return { derived }
		}

		for (const [index, deduction] of definition.deductions.entries()) {
			if (!isObject(deduction)) {
				errors.push(`Deduction at index ${String(index)} is malformed`)
				continue
			}
			if (deduction.enabled === false) continue

			if (!deduction.conclusion) {
				errors.push(`Deduction "${deduction.id}" has no conclusion — skipped`)
				continue
			}

			const proof = this.#prove(
				deduction.conclusion,
				definition.deductions,
				allBaseFacts,
				0,
				maxDepth,
				capped,
			)

			if (proof) {
				// Backward confidence is the deduction's own — premise confidences
				// are not propagated here.
				const derivedFact: Fact = {
					...deduction.conclusion,
					confidence: deduction.confidence ?? DEFAULT_CONFIDENCE,
				}
				derived.push(derivedFact)
				trace.push(
					`Proved ${deduction.conclusion.predicate}(${describeTerms(deduction.conclusion.terms)})`,
				)
				return { derived, proof }
			}
		}

		// A search the cap cut short has no answer, unless another path already proved the goal.
		errors.push(...capped)
		return { derived }
	}

	// A goal proves as a base-fact leaf, or through a deduction whose conclusion
	// unifies and whose premises all prove at depth + 1. No memoization; the
	// depth cap is the only recursion guard.
	#prove(
		goal: Fact,
		deductions: readonly Deduction[],
		baseFacts: readonly Fact[],
		depth: number,
		maxDepth: number,
		capped: string[],
	): ProofNode | undefined {
		if (depth > maxDepth) {
			const message = `Backward proving hit depth ${String(maxDepth)}`
			if (!capped.includes(message)) capped.push(message)
			return undefined
		}

		for (const fact of baseFacts) {
			if (matchFacts(goal, fact)) {
				return { fact: fact.id, depth }
			}
		}

		for (const deduction of deductions) {
			if (!isObject(deduction)) continue
			if (deduction.enabled === false) continue
			// A candidate whose premises are missing / not an array cannot be
			// walked — skipped silently (backward's error posture reports only
			// missing conclusions; the forward pre-filter is where premises error).
			if (!isArray(deduction.premises)) continue
			// A conclusion-less candidate has nothing to unify the goal against.
			if (!deduction.conclusion) continue

			const conclusionBindings = matchFacts(goal, deduction.conclusion)
			if (!conclusionBindings) continue

			const children: ProofNode[] = []
			const allProved = Iterator.from(deduction.premises).every((premise) => {
				const instantiated = instantiateFact(premise, conclusionBindings)
				const child = this.#prove(instantiated, deductions, baseFacts, depth + 1, maxDepth, capped)
				if (child) {
					children.push(child)
					return true
				}
				return false
			})

			if (allProved) {
				return { fact: goal.id, deduction: deduction.id, children, depth }
			}
		}

		return undefined
	}
}
