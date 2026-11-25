import {
	deductiveReasoner as reasoner,
	createMortality as mortality,
	hasDerivedPair,
	readConfidence,
	createMixedArity,
	createDeductionChain,
	createAncestry as ancestry,
	createFamilyDefinition,
	createGrantDefinition,
	ADVERSARIAL_VALUE_SUBJECT,
	deriveReference,
	EXTREME_NUMBERS,
	expectDeductive,
	generateDeductiveRun,
	HOSTILE_VALUE,
	INTEGER_KEY_SUBJECT,
	scanProof,
	sequence,
	sparse,
	TRICKY_KEYS,
} from '../../../setup.js'
import type { ReasonResult, ReasonValidationResult } from '@src/core'
import { seededRandom } from '@orkestrel/contract'
import {
	createDefinitionBuilder,
	createFact,
	createDeduction,
	createDeductiveDefinition,
	createQuantitativeDefinition,
	createSubjectBuilder,
	deductiveResultContract,
	DeductiveReasoner,
	isDeductiveResult,
	isReasonError,
	projectResult,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorder, invokeUnchecked, requireValue } from '@orkestrel/test'

// `DeductiveReasoner` behavior — one-way positional matching (a `?`-prefixed
// string term is a variable in a PATTERN and a constant in a fact, consistent
// within a match and joined across premises), the derivation as a deduped fixpoint
// (confidence = Π premise-fact confidences × the deduction's own, rounded to 4
// decimal places; SameValueZero dedupe so a NaN term derives once; the index
// grows LIVE within an iteration, so a depth cap interacts with declaration
// order; deriving nothing is still success), scalar subject fields injected as
// `has(key, value)` facts (`id` / null / undefined / objects / arrays skipped),
// the backward strategy answering from that same derivation with the earliest
// declared deduction's first fact and the steps it rests on, and
// validate()'s duplicate-id + confidence-range warnings.

// The canonical mortality scenario: human(socrates) and human(?x) → mortal(?x).

describe('DeductiveReasoner — identity', () => {
	it('defaults its id to "deductive" and reports its reasoning', () => {
		expect(reasoner.id).toBe('deductive')
		expect(reasoner.reasoning).toBe('deductive')
		expect(new DeductiveReasoner().id).toBe('deductive')
	})

	it('takes a custom id through the options object', () => {
		expect(new DeductiveReasoner({ id: 'custom' }).id).toBe('custom')
	})
})

describe('DeductiveReasoner — supports', () => {
	it('supports deductive definitions only', () => {
		expect(reasoner.supports(createDeductiveDefinition('d', 'd', [], []))).toBe(true)
		expect(reasoner.supports(createQuantitativeDefinition('d', 'd', []))).toBe(false)
	})
})

describe('DeductiveReasoner — validate', () => {
	it('accepts a well-formed definition', () => {
		const validation = reasoner.validate(mortality())
		expect(validation.valid).toBe(true)
		expect(validation.errors).toEqual([])
	})

	it('rejects the wrong reasoning with the renamed message', () => {
		const validation = reasoner.validate(createQuantitativeDefinition('d', 'd', []))
		expect(validation.errors[0]).toBe('Expected reasoning "deductive", got "quantitative"')
	})

	it('demands an id and a name', () => {
		const validation = reasoner.validate(createDeductiveDefinition('', '', [], []))
		expect(validation.errors).toContain('Definition must have an id')
		expect(validation.errors).toContain('Definition must have a name')
	})

	it('an empty deduction set is a WARNING, not an error', () => {
		const validation = reasoner.validate(createDeductiveDefinition('d', 'd', [], []))
		expect(validation.valid).toBe(true)
		expect(validation.warnings).toContain('Definition has no deduction rules')
	})

	it('a premise-less deduction is a WARNING; a conclusion-less one is malformed', () => {
		const warned = reasoner.validate(
			createDeductiveDefinition(
				'd',
				'd',
				[],
				[createDeduction('i1', [], createFact('c1', 'p', []))],
			),
		)
		expect(warned.valid).toBe(true)
		expect(warned.warnings).toContain('Deduction "i1" has no premises')

		const errored = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [
			{
				reasoning: 'deductive',
				id: 'd',
				name: 'd',
				facts: [],
				strategy: 'forward',
				deductions: [{ id: 'i1', name: 'i1', premises: [createFact('p1', 'p', [])] }],
			},
		])
		expect(errored.valid).toBe(false)
		expect(errored.errors).toEqual([
			'Definition does not match the deductive definition shape',
			'Deduction at index 0 is malformed',
		])
	})

	it('duplicate deduction ids are an ERROR, once per duplicated id', () => {
		const validation = reasoner.validate(
			createDeductiveDefinition(
				'd',
				'd',
				[],
				[
					createDeduction('dup', [createFact('p1', 'a', [])], createFact('c1', 'b', [])),
					createDeduction('dup', [createFact('p2', 'c', [])], createFact('c2', 'd', [])),
					createDeduction('dup', [createFact('p3', 'e', [])], createFact('c3', 'f', [])),
				],
			),
		)
		expect(validation.valid).toBe(false)
		expect(
			validation.errors.filter((error) => error === 'Duplicate deduction id "dup"'),
		).toHaveLength(1)
	})

	it('a confidence outside [0, 1] is an ERROR — on facts and deductions alike', () => {
		const validation = reasoner.validate(
			createDeductiveDefinition(
				'd',
				'd',
				[createFact('f1', 'p', [], 1.5), createFact('f2', 'q', [], 0.5)],
				[
					createDeduction('i1', [createFact('p1', 'p', [])], createFact('c1', 'r', []), {
						confidence: -0.2,
					}),
					createDeduction('i2', [createFact('p2', 'q', [])], createFact('c2', 's', []), {
						confidence: 1,
					}),
				],
			),
		)
		expect(validation.valid).toBe(false)
		expect(validation.errors).toContain('Fact "f1" confidence outside [0, 1]')
		expect(validation.errors).toContain('Deduction "i1" confidence outside [0, 1]')
		// The in-range fact and deduction stay silent.
		expect(validation.errors.some((error) => error.includes('"f2"'))).toBe(false)
		expect(validation.errors.some((error) => error.includes('"i2"'))).toBe(false)
	})

	it('a NaN confidence is refused by the shape, before any range check', () => {
		const validation = reasoner.validate(
			createDeductiveDefinition(
				'd',
				'd',
				[createFact('f1', 'p', [], Number.NaN)],
				[
					createDeduction('i1', [createFact('p1', 'p', [])], createFact('c1', 'r', []), {
						confidence: Number.NaN,
					}),
				],
			),
		)
		expect(validation.valid).toBe(false)
		expect(validation.errors).toEqual([
			'Definition does not match the deductive definition shape',
			'Fact at index 0 is malformed',
			'Deduction at index 0 is malformed',
		])
	})

	it('a conclusion variable unbound by all premises is a WARNING (runnable)', () => {
		const footgun = createDeductiveDefinition(
			'd',
			'd',
			[],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x', '?y']),
				),
			],
		)
		const validation = reasoner.validate(footgun)
		expect(validation.valid).toBe(true)
		expect(validation.warnings).toContain(
			'Deduction "i1" conclusion variable "?y" is unbound by all premises',
		)
	})

	it('stays silent on the unbound-variable warning when every conclusion variable is premise-bound', () => {
		const clean = mortality()
		const validation = reasoner.validate(clean)
		expect(validation.warnings.filter((warning) => warning.includes('is unbound by'))).toEqual([])
	})

	it('stays silent on the unbound-variable warning for a fully ground conclusion', () => {
		const ground = createDeductiveDefinition(
			'd',
			'd',
			[],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['socrates']),
				),
			],
		)
		const validation = reasoner.validate(ground)
		expect(validation.warnings.filter((warning) => warning.includes('is unbound by'))).toEqual([])
	})

	it('skips a disabled deduction and a conclusion-less deduction for the unbound-variable check', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x', '?y']),
					{
						enabled: false,
					},
				),
			],
		)
		const validation = reasoner.validate(definition)
		expect(validation.warnings.filter((warning) => warning.includes('is unbound by'))).toEqual([])

		const errored = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [
			{
				reasoning: 'deductive',
				id: 'd',
				name: 'd',
				facts: [],
				strategy: 'forward',
				deductions: [{ id: 'i1', name: 'i1', premises: [createFact('p1', 'human', ['?x'])] }],
			},
		])
		expect(errored.warnings.filter((warning) => warning.includes('is unbound by'))).toEqual([])
	})

	it('duplicate-id and confidence errors stand beside the unbound-variable warning', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[],
			[
				createDeduction(
					'dup',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x', '?y']),
					{
						confidence: -0.2,
					},
				),
				createDeduction(
					'dup',
					[createFact('p2', 'human', ['?x'])],
					createFact('c2', 'mortal', ['?x']),
				),
			],
		)
		const validation = reasoner.validate(definition)
		expect(validation.errors).toContain('Duplicate deduction id "dup"')
		expect(validation.errors).toContain('Deduction "dup" confidence outside [0, 1]')
		expect(validation.warnings).toContain(
			'Deduction "dup" conclusion variable "?y" is unbound by all premises',
		)
	})
})

describe('DeductiveReasoner — forward chaining', () => {
	it('derives mortal(socrates) from human(socrates)', () => {
		const result = expectDeductive(reasoner.reason({}, mortality()))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.predicate).toBe('mortal')
		expect(result.derived[0]?.terms).toEqual(['socrates'])
		expect(result.trace.length).toBeGreaterThan(0)
	})

	it('derives one fact per matching entity', () => {
		const result = expectDeductive(
			reasoner.reason({}, mortality(['socrates', 'plato', 'aristotle'])),
		)
		expect(result.derived).toHaveLength(3)
		expect(result.derived.every((derived) => derived.predicate === 'mortal')).toBe(true)
	})

	it('a join with only one supporting fact succeeds with nothing derived', () => {
		const definition = createDeductiveDefinition(
			'family',
			'Family',
			[createFact('f1', 'parent', ['alice', 'bob'])],
			[
				createDeduction(
					'grandparent',
					[createFact('p1', 'parent', ['?x', '?y']), createFact('p2', 'parent', ['?y', '?z'])],
					createFact('c1', 'grandparent', ['?x', '?z']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(0)
	})

	it('binds variables CONSISTENTLY across premises (relational join)', () => {
		const definition = createDeductiveDefinition(
			'family',
			'Family',
			[createFact('f1', 'parent', ['alice', 'bob']), createFact('f2', 'parent', ['bob', 'carol'])],
			[
				createDeduction(
					'grandparent',
					[createFact('p1', 'parent', ['?x', '?y']), createFact('p2', 'parent', ['?y', '?z'])],
					createFact('c1', 'grandparent', ['?x', '?z']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms).toEqual(['alice', 'carol'])
	})

	it('chains transitively within the fixpoint (mortal → needsInsurance)', () => {
		const definition = createDeductiveDefinition(
			'chain',
			'Chain',
			[createFact('f1', 'human', ['socrates'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
				createDeduction(
					'i2',
					[createFact('p2', 'mortal', ['?x'])],
					createFact('c2', 'needsInsurance', ['?x']),
				),
			],
			{ depth: 5 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(2)
		expect(result.derived.map((derived) => derived.predicate)).toEqual(['mortal', 'needsInsurance'])
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(true)
	})

	it('never re-derives an already-known fact (dedup by predicate + arity + terms)', () => {
		const definition = createDeductiveDefinition(
			'mortality',
			'Mortality',
			[createFact('f1', 'human', ['socrates']), createFact('f2', 'mortal', ['socrates'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			],
		)
		expect(expectDeductive(reasoner.reason({}, definition)).derived).toHaveLength(0)
	})

	it('a NaN-termed fact derives ONCE and the fixpoint converges (SameValueZero dedupe)', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'value', [Number.NaN])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'value', ['?x'])],
					createFact('c1', 'double', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(Number.isNaN(result.derived[0]?.terms[0])).toBe(true)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(true)
		expect(result.success).toBe(true)
	})

	it('pins the exact forward Derived trace format', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'human', ['socrates'], 0.8)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						confidence: 0.5,
					},
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.trace).toContain(
			'Derived mortal(socrates) through "i1" [confidence: 0.4] (iteration 1)',
		)
	})

	it('a ? string in a STATED FACT is a constant, so a constant premise does not match it', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'human', ['?anyone'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['socrates'])],
					createFact('c1', 'mortal', ['socrates']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toEqual([])
		expect(reasoner.validate(definition).warnings).toEqual([
			'Fact "f1" states "?anyone", which is a constant and no variable',
		])
	})

	it('a NaN term joins across premises, and its confidence counts', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'p', [Number.NaN], 0.5), createFact('f2', 'q', [Number.NaN], 0.5)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'p', ['?x']), createFact('p2', 'q', ['?x'])],
					createFact('c1', 'r', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toEqual([
			{ id: 'c1', predicate: 'r', terms: [Number.NaN], confidence: 0.25 },
		])
	})

	it('the SAME variable twice in one premise enforces within-match consistency', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'pair', ['a', 'b']), createFact('f2', 'pair', ['c', 'c'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'pair', ['?x', '?x'])],
					createFact('c1', 'twin', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms).toEqual(['c'])
	})

	it('the depth cap truncates by DECLARATION ORDER — knownFacts grows live within a pass', () => {
		const dependencyOrder = [
			createDeduction(
				'i1',
				[createFact('p1', 'human', ['?x'])],
				createFact('c1', 'mortal', ['?x']),
			),
			createDeduction(
				'i2',
				[createFact('p2', 'mortal', ['?x'])],
				createFact('c2', 'insured', ['?x']),
			),
		]
		const base = [createFact('f1', 'human', ['socrates'])]

		// In dependency order, ONE pass derives both — mortal lands in knownFacts
		// mid-pass and immediately feeds i2 (unlike the logical snapshot).
		const forward = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', base, dependencyOrder, { depth: 1 })),
		)
		expect(forward.derived.map((derived) => derived.predicate)).toEqual(['mortal', 'insured'])
		expect(forward.trace.some((entry) => entry.includes('converged'))).toBe(false)

		// Reversed, the same pass sees no mortal yet — depth 1 truncates the chain.
		const reversed = expectDeductive(
			reasoner.reason(
				{},
				createDeductiveDefinition('d', 'd', base, [...dependencyOrder].reverse(), { depth: 1 }),
			),
		)
		expect(reversed.derived.map((derived) => derived.predicate)).toEqual(['mortal'])
		expect(reversed.trace.some((entry) => entry.includes('converged'))).toBe(false)
	})

	it('skips a disabled deduction silently', () => {
		const definition = createDeductiveDefinition(
			'mortality',
			'Mortality',
			[createFact('f1', 'human', ['socrates'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						enabled: false,
					},
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(0)
	})

	it('unmatched premises and empty fact sets are success with nothing derived', () => {
		const unmatched = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'dog', ['rex'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			],
		)
		const unmatchedResult = expectDeductive(reasoner.reason({}, unmatched))
		expect(unmatchedResult.success).toBe(true)
		expect(unmatchedResult.derived).toHaveLength(0)

		const empty = createDeductiveDefinition(
			'd',
			'd',
			[],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			],
		)
		expect(expectDeductive(reasoner.reason({}, empty)).success).toBe(true)
	})

	it('an empty deduction set traces "No deduction rules defined"', () => {
		const result = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', [createFact('f1', 'p', [])], [])),
		)
		expect(result.success).toBe(true)
		expect(result.trace).toContain('No deduction rules defined')
	})

	it('a premise-less deduction errors once and is excluded (forward)', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[],
			[createDeduction('i1', [], createFact('c1', 'p', []))],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', deduction: 'i1' }])
		expect(result.derived).toHaveLength(0)
	})
})

describe('DeductiveReasoner — confidence', () => {
	it('multiplies the premise-fact confidence with the deduction confidence', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'human', ['socrates'], 0.8)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						confidence: 0.5,
					},
				),
			],
		)
		expect(expectDeductive(reasoner.reason({}, definition)).derived[0]?.confidence).toBe(0.4)
	})

	it('propagates multiplicatively through a transitive chain', () => {
		const definition = createDeductiveDefinition(
			'birds',
			'Birds',
			[
				createFact('f1', 'hasFeathers', ['tweety'], 1),
				createFact('f2', 'laysEggs', ['tweety'], 0.9),
			],
			[
				createDeduction(
					'bird-rule',
					[createFact('p1', 'hasFeathers', ['?x']), createFact('p2', 'laysEggs', ['?x'])],
					createFact('c1', 'isBird', ['?x']),
					{ confidence: 0.8 },
				),
				createDeduction(
					'fly-rule',
					[createFact('p3', 'isBird', ['?x'])],
					createFact('c2', 'canFly', ['?x']),
					{
						confidence: 0.5,
					},
				),
			],
			{ depth: 5 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		const bird = result.derived.find((derived) => derived.predicate === 'isBird')
		const flight = result.derived.find((derived) => derived.predicate === 'canFly')
		expect(bird?.confidence).toBe(0.72)
		expect(flight?.confidence).toBe(0.36)
	})

	it('rounds the derived confidence to 4 decimal places', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'human', ['socrates'], 0.1111)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						confidence: 0.1111,
					},
				),
			],
		)
		// 0.1111 × 0.1111 = 0.01234321 → rounded to 0.0123.
		expect(expectDeductive(reasoner.reason({}, definition)).derived[0]?.confidence).toBe(0.0123)
	})
})

describe('DeductiveReasoner — subject facts', () => {
	it('scalar subject fields become has(key, value) facts that feed premises', () => {
		const definition = createDeductiveDefinition(
			'residency',
			'Residency',
			[],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'has', ['state', 'CA'])],
					createFact('c1', 'californiaResident', []),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({ state: 'CA' }, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.predicate).toBe('californiaResident')
		expect(result.trace).toContain('Subject field "state" → has(state, CA)')
		expect(result.trace).toContain('Injected 1 fact(s) from subject')
	})

	it('skips id, null, undefined, objects, and arrays — scalars only', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'has', ['age', 30])],
					createFact('c1', 'adultish', []),
				),
			],
		)
		const result = expectDeductive(
			reasoner.reason(
				{ id: 'skip-me', a: null, b: undefined, c: { k: 1 }, d: [1], e: 1, age: 30 },
				definition,
			),
		)
		expect(result.trace).toContain('Subject field "age" → has(age, 30)')
		expect(result.trace).toContain('Subject field "e" → has(e, 1)')
		expect(result.trace).toContain('Injected 2 fact(s) from subject')
		for (const skipped of ['has(id', 'has(a,', 'has(b,', 'has(c,', 'has(d,']) {
			expect(result.trace.some((entry) => entry.includes(skipped))).toBe(false)
		}
	})

	it('subject facts combine with definition facts inside multi-premise deductions', () => {
		const definition = createDeductiveDefinition(
			'beach',
			'Beach',
			[createFact('f1', 'likesSun', ['alice'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'has', ['state', 'CA']), createFact('p2', 'likesSun', ['?x'])],
					createFact('c1', 'beachDay', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({ state: 'CA' }, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms).toEqual(['alice'])
	})
})

describe('DeductiveReasoner — the backward strategy', () => {
	const birds = createDeductiveDefinition(
		'birds',
		'Birds',
		[createFact('f1', 'hasFeathers', ['tweety'], 1), createFact('f2', 'laysEggs', ['tweety'], 0.9)],
		[
			createDeduction(
				'bird-rule',
				[createFact('p1', 'hasFeathers', ['?x']), createFact('p2', 'laysEggs', ['?x'])],
				createFact('c1', 'isBird', ['?x']),
				{ confidence: 0.8 },
			),
		],
		{ strategy: 'backward', depth: 5 },
	)

	it('returns the step that derived the goal, with the fact each premise matched', () => {
		const result = expectDeductive(reasoner.reason({}, birds))
		expect(result.success).toBe(true)
		expect(result.proof).toEqual([
			{
				fact: { id: 'c1', predicate: 'isBird', terms: ['tweety'], confidence: 0.72 },
				deduction: 'bird-rule',
				premises: birds.facts,
			},
		])
		expect(result.trace).toContain('Proved isBird(tweety)')
		expect(result.trace).toContain('Backward chaining converged at iteration 2')
	})

	it('the backward derived fact is forward’s, with its terms and its confidence', () => {
		const result = expectDeductive(reasoner.reason({}, birds))
		const forward = expectDeductive(reasoner.reason({}, { ...birds, strategy: 'forward' }))
		expect(result.derived).toEqual(forward.derived)
		expect(forward.proof).toBeUndefined()
	})

	it('a SELF-RECURSIVE deduction over no facts derives nothing, and succeeds', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[],
			[createDeduction('i1', [createFact('p1', 'p', ['?x'])], createFact('c1', 'p', ['?x']))],
			{ strategy: 'backward', depth: 5 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toEqual([])
		expect(result.proof).toBeUndefined()
		expect(result.success).toBe(true)
	})

	it('a conclusion a stated fact holds derives nothing, and gives no proof', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'sunny', []), createFact('f2', 'warm', [])],
			[
				createDeduction('i1', [createFact('p1', 'warm', [])], createFact('c1', 'sunny', []), {
					confidence: 0.7,
				}),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toEqual([])
		expect(Object.keys(result)).not.toContain('proof')
	})

	it('a deduction with MISSING premises refuses, and a valid sibling still proves', () => {
		const result = expectDeductive(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{
					reasoning: 'deductive',
					id: 'd',
					name: 'd',
					facts: [createFact('f1', 'p', ['a'])],
					strategy: 'backward',
					deductions: [
						{ id: 'i1', name: 'i1', conclusion: createFact('c1', 'goal', []) },
						createDeduction('i2', [createFact('p2', 'p', ['?x'])], createFact('c2', 'q', ['?x'])),
					],
				},
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', deduction: 'i1' }])
		expect(result.proof?.map((step) => step.deduction)).toEqual(['i2'])
		expect(result.derived).toHaveLength(1)
	})

	it('a missing base fact leaves the proof undefined (still success)', () => {
		const definition = createDeductiveDefinition(
			'birds',
			'Birds',
			[createFact('f1', 'hasFeathers', ['tweety'])],
			[
				createDeduction(
					'bird-rule',
					[createFact('p1', 'hasFeathers', ['?x']), createFact('p2', 'laysEggs', ['?x'])],
					createFact('c1', 'isBird', ['?x']),
				),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.proof).toBeUndefined()
		expect(result.derived).toHaveLength(0)
	})

	it('returns on the FIRST provable deduction in declaration order', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'p', ['a'])],
			[
				createDeduction('i-fail', [createFact('p1', 'q', ['?x'])], createFact('c1', 'r', ['?x'])),
				createDeduction('i-pass', [createFact('p2', 'p', ['?x'])], createFact('c2', 's', ['?x'])),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.proof?.map((step) => step.deduction)).toEqual(['i-pass'])
	})

	it('proves through a deduction chain, the step it rests on before the goal', () => {
		const definition = createDeductiveDefinition(
			'birds',
			'Birds',
			[createFact('f1', 'hasFeathers', ['tweety']), createFact('f2', 'laysEggs', ['tweety'])],
			[
				createDeduction(
					'fly-rule',
					[createFact('p3', 'isBird', ['?x'])],
					createFact('c2', 'canFly', ['?x']),
				),
				createDeduction(
					'bird-rule',
					[createFact('p1', 'hasFeathers', ['?x']), createFact('p2', 'laysEggs', ['?x'])],
					createFact('c1', 'isBird', ['?x']),
				),
			],
			{ strategy: 'backward', depth: 5 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.proof?.map((step) => step.deduction)).toEqual(['bird-rule', 'fly-rule'])
		expect(result.proof?.[1]?.premises).toEqual([result.proof?.[0]?.fact])
	})

	it('a conclusion-less deduction errors and is skipped (backward)', () => {
		const result = expectDeductive(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{
					reasoning: 'deductive',
					id: 'd',
					name: 'd',
					facts: [],
					strategy: 'backward',
					deductions: [{ id: 'i1', name: 'i1', premises: [createFact('p1', 'p', [])] }],
				},
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', deduction: 'i1' }])
	})

	it('a conclusion-less deduction declared first refuses, and the next one still answers', () => {
		const result = expectDeductive(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{
					reasoning: 'deductive',
					id: 'd',
					name: 'd',
					facts: [createFact('f1', 'q', [1])],
					strategy: 'backward',
					deductions: [
						{ id: 'broken', name: 'broken', premises: [createFact('p0', 'p', [])] },
						createDeduction('i1', [createFact('p1', 'q', [1])], createFact('c1', 's', [1])),
					],
				},
			]),
		)
		expect(result.derived.map((derived) => derived.predicate)).toEqual(['s'])
		expect(result.proof?.map((step) => step.deduction)).toEqual(['i1'])
		expect(result.refusals).toEqual([{ cause: 'definition', deduction: 'broken' }])
	})
})

describe('DeductiveReasoner — mismatch vs malformed shape', () => {
	it('MISMATCH: the wrong reasoning THROWS a coded ReasonError with context', () => {
		const error = captureError(() =>
			reasoner.reason({}, createQuantitativeDefinition('other', 'Other', [])),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(error.message).toBe('Expected deductive definition, got "quantitative"')
		expect(error.context).toEqual({ definition: 'other', reasoning: 'deductive' })
	})

	it('a malformed shape (missing facts or deductions) is a FAILURE RESULT, not a throw', () => {
		for (const malformed of [
			{ reasoning: 'deductive', id: 'd', name: 'd', deductions: [] },
			{ reasoning: 'deductive', id: 'd', name: 'd', facts: [] },
		]) {
			const result = expectDeductive(
				invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, malformed]),
			)
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([{ cause: 'definition' }])
		}
	})
})

// The transitive-closure fixture: a `parent` chain 0→1→…→5 plus a base rule
// (parent ⇒ ancestor) and a recursive rule (parent + ancestor ⇒ ancestor). With
// forward chaining's LIVE-growing knownFacts the first pass derives BOTH distance-1
// (base rule) and distance-2 (recursive rule reading the distance-1 ancestors that
// same pass added) — so completeness is reached in L-1 passes, not L, for a chain of
// L edges. The full closure is every (i, j) with i < j — C(6, 2) = 15 pairs.

describe('DeductiveReasoner — higher-arity joins', () => {
	it('threads a middle variable through arity-3 premises into an arity-5 conclusion', () => {
		const definition = createDeductiveDefinition(
			'wide',
			'Wide',
			[createFact('e1', 'rel', ['a', 'b', 1]), createFact('e2', 'rel', ['b', 'c', 2])],
			[
				createDeduction(
					'chain-rule',
					[
						createFact('p1', 'rel', ['?x', '?y', '?p']),
						createFact('p2', 'rel', ['?y', '?z', '?q']),
					],
					createFact('c1', 'chain', ['?x', '?y', '?z', '?p', '?q']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.predicate).toBe('chain')
		expect(result.derived[0]?.terms).toHaveLength(5)
		// ?y = b is the JOIN key shared by both arity-3 premises; the walk that starts
		// at rel(b, c, 2) finds no rel(c, …) and contributes nothing.
		expect(result.derived[0]?.terms).toEqual(['a', 'b', 'c', 1, 2])
		expect(result.derived[0]?.confidence).toBe(1)
	})

	it('enforces within-match consistency of a repeated variable in an arity-3 premise', () => {
		const definition = createDeductiveDefinition(
			'triples',
			'Triples',
			[createFact('f1', 'triple', ['a', 'a', 'b']), createFact('f2', 'triple', ['a', 'c', 'b'])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'triple', ['?x', '?x', '?y'])],
					createFact('c1', 'same', ['?x', '?y']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		// Only triple(a, a, b) satisfies the doubled ?x; triple(a, c, b) fails position 1.
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms).toEqual(['a', 'b'])
	})
})

describe('DeductiveReasoner — relational join scale', () => {
	it('an N×N cross join derives exactly N² pairs (bounded, deterministic)', () => {
		const size = 50
		const definition = createDeductiveDefinition(
			'cross',
			'Cross',
			[
				...sequence(size).map((n) => createFact(`l${n}`, 'left', [n])),
				...sequence(size).map((n) => createFact(`r${n}`, 'right', [n])),
			],
			[
				createDeduction(
					'pair-rule',
					[createFact('p1', 'left', ['?x']), createFact('p2', 'right', ['?y'])],
					createFact('c1', 'pair', ['?x', '?y']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(size * size)
		expect(result.derived.every((derived) => derived.predicate === 'pair')).toBe(true)
		expect(hasDerivedPair(result, 0, 0)).toBe(true)
		expect(hasDerivedPair(result, 49, 49)).toBe(true)
		expect(hasDerivedPair(result, 7, 13)).toBe(true)
	})

	it('a 100×100 cross join derives exactly 10,000 pairs (indexed join + O(1) dedup)', () => {
		// 200 base facts → 10k derivations. Before the predicate index and the Set-based
		// dedup this was O(bindings × facts) joins plus an O(derived²) rescan; both fixes
		// keep it tractable while the derived count and predicate stay exact.
		const size = 100
		const definition = createDeductiveDefinition(
			'cross-scale',
			'Cross-scale',
			[
				...sequence(size).map((n) => createFact(`l${n}`, 'left', [n])),
				...sequence(size).map((n) => createFact(`r${n}`, 'right', [n])),
			],
			[
				createDeduction(
					'pair-rule',
					[createFact('p1', 'left', ['?x']), createFact('p2', 'right', ['?y'])],
					createFact('c1', 'pair', ['?x', '?y']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(size * size)
		expect(result.derived.every((derived) => derived.predicate === 'pair')).toBe(true)
		expect(hasDerivedPair(result, 0, 0)).toBe(true)
		expect(hasDerivedPair(result, 99, 99)).toBe(true)
		expect(hasDerivedPair(result, 42, 7)).toBe(true)
	})

	it('a linear parent chain derives exactly N−1 grandparent pairs', () => {
		const size = 50
		const definition = createDeductiveDefinition(
			'lineage',
			'Lineage',
			sequence(size).map((n) => createFact(`p${n}`, 'parent', [n, n + 1])),
			[
				createDeduction(
					'grandparent',
					[createFact('p1', 'parent', ['?x', '?y']), createFact('p2', 'parent', ['?y', '?z'])],
					createFact('c1', 'grandparent', ['?x', '?z']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(size - 1)
		expect(hasDerivedPair(result, 0, 2)).toBe(true)
		expect(hasDerivedPair(result, 48, 50)).toBe(true)
		// The last edge parent(49, 50) has no parent(50, …) to join, so no (49, 51).
		expect(hasDerivedPair(result, 49, 51)).toBe(false)
	})
})

describe('DeductiveReasoner — transitive fixpoint depth', () => {
	it('a depth below the completion count truncates the closure', () => {
		// Passes: {d1, d2} at index 0, d3 at index 1, d4 at index 2 → depth 3 stops
		// after index 2 with distances 1-4 = 14 pairs, missing only ancestor(0, 5).
		const result = expectDeductive(reasoner.reason({}, ancestry(3)))
		expect(result.derived).toHaveLength(14)
		expect(result.derived.every((derived) => derived.predicate === 'ancestor')).toBe(true)
		expect(hasDerivedPair(result, 0, 4)).toBe(true)
		expect(hasDerivedPair(result, 0, 5)).toBe(false)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
	})

	it('the exact completion depth yields the full closure WITHOUT a convergence pass', () => {
		// Distance-5 ancestor(0, 5) lands at pass index 3, so depth 4 completes the
		// 15-pair closure — but the loop exits on the depth cap, never on convergence.
		const result = expectDeductive(reasoner.reason({}, ancestry(4)))
		expect(result.derived).toHaveLength(15)
		expect(result.derived.some((derived) => derived.terms[0] === 0 && derived.terms[1] === 5)).toBe(
			true,
		)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
	})

	it('a depth past completion converges — full closure plus the convergence trace', () => {
		const result = expectDeductive(reasoner.reason({}, ancestry(6)))
		expect(result.derived).toHaveLength(15)
		expect(result.trace.some((entry) => entry.includes('converged at iteration 5'))).toBe(true)
	})
})

describe('DeductiveReasoner — a proof of many steps', () => {
	it('lists five steps in derivation order, each resting on the one before it', () => {
		const definition = createDeductiveDefinition(
			'deep',
			'Deep',
			[createFact('f-base', 'base', ['thing'])],
			[
				createDeduction(
					'i-top',
					[createFact('p-top', 'b', ['?x'])],
					createFact('c-top', 'a', ['?x']),
				),
				createDeduction('i-l4', [createFact('p-l4', 'c', ['?x'])], createFact('c-l4', 'b', ['?x'])),
				createDeduction('i-l3', [createFact('p-l3', 'd', ['?x'])], createFact('c-l3', 'c', ['?x'])),
				createDeduction('i-l2', [createFact('p-l2', 'e', ['?x'])], createFact('c-l2', 'd', ['?x'])),
				createDeduction(
					'i-l1',
					[createFact('p-l1', 'base', ['?x'])],
					createFact('c-l1', 'e', ['?x']),
				),
			],
			{ strategy: 'backward', depth: 10 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.proof?.map((step) => step.deduction)).toEqual([
			'i-l1',
			'i-l2',
			'i-l3',
			'i-l4',
			'i-top',
		])
		expect(scanProof(definition, {}, result)).toEqual([])
		expect(result.derived).toEqual([
			{ id: 'c-top', predicate: 'a', terms: ['thing'], confidence: 1 },
		])
	})

	it('gives a step two premises share once, and leaves out a step the goal does not rest on', () => {
		const definition = createDeductiveDefinition(
			'shared',
			'Shared',
			[createFact('f', 'base', ['a'])],
			[
				createDeduction(
					'top',
					[createFact('p1', 'left', ['?x']), createFact('p2', 'right', ['?x'])],
					createFact('c', 'goal', ['?x']),
				),
				createDeduction('low', [createFact('p', 'base', ['?x'])], createFact('c', 'low', ['?x'])),
				createDeduction(
					'aside',
					[createFact('p', 'low', ['?x'])],
					createFact('c', 'aside', ['?x']),
				),
				createDeduction('left', [createFact('p', 'low', ['?x'])], createFact('c', 'left', ['?x'])),
				createDeduction(
					'right',
					[createFact('p', 'low', ['?x'])],
					createFact('c', 'right', ['?x']),
				),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.proof?.map((step) => step.deduction)).toEqual(['low', 'left', 'right', 'top'])
		expect(scanProof(definition, {}, result)).toEqual([])
	})

	it('a chain longer than any guard or stack is one step each, and its own guards admit it', () => {
		const length = 20_000
		const chain = sequence(length).map((step) =>
			createDeduction(
				`i${step}`,
				[createFact('p', `p${step}`, ['?x'])],
				createFact('c', `p${step + 1}`, ['?x']),
			),
		)
		const definition = createDeductiveDefinition(
			'long',
			'Long',
			[createFact('f', 'p0', ['a'])],
			[requireValue(chain.at(-1)), ...chain.slice(0, -1)],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.proof).toHaveLength(length)
		expect(isDeductiveResult(result)).toBe(true)
		expect(deductiveResultContract.is(projectResult(result))).toBe(true)
	})

	it('doubling premises share their steps, so the proof does not unfold', () => {
		const chain = sequence(40).map((step) =>
			createDeduction(
				`i${step}`,
				[createFact('p', `p${step}`, ['?x']), createFact('q', `p${step}`, ['?x'])],
				createFact('c', `p${step + 1}`, ['?x']),
			),
		)
		const definition = createDeductiveDefinition(
			'doubled',
			'Doubled',
			[createFact('f', 'p0', ['a'])],
			[requireValue(chain.at(-1)), ...chain.slice(0, -1)],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.proof).toHaveLength(40)
		expect(scanProof(definition, {}, result)).toEqual([])
	})
})

describe('DeductiveReasoner — backward answers what forward derives (B1, B2)', () => {
	it.each(sequence(600, 1))('generated definition %i', (seed) => {
		const random = seededRandom(seed)
		const { definition, subject } = generateDeductiveRun(random)
		const forward = expectDeductive(reasoner.reason(subject, definition))
		const backward = expectDeductive(
			reasoner.reason(subject, { ...definition, strategy: 'backward' }),
		)
		expect(forward.derived).toEqual(deriveReference(definition, subject))
		expect(backward.refusals).toEqual(forward.refusals)
		expect(backward.derived).toHaveLength(forward.derived.length > 0 ? 1 : 0)
		for (const fact of backward.derived) expect(forward.derived).toContainEqual(fact)
		expect(scanProof(definition, subject, backward)).toEqual([])
	})

	it('the generated runs reach every case the claims name', () => {
		const runs = sequence(600, 1).map((seed) => generateDeductiveRun(seededRandom(seed)))
		const proofs = runs.map(({ definition, subject }) =>
			expectDeductive(reasoner.reason(subject, { ...definition, strategy: 'backward' })),
		)
		expect(proofs.filter((result) => (result.proof?.length ?? 0) > 1).length).toBeGreaterThan(25)
		expect(proofs.filter((result) => result.proof === undefined).length).toBeGreaterThan(50)
		const texts = proofs.flatMap((result) =>
			(result.proof ?? []).flatMap((step) => step.premises.flatMap((premise) => premise.terms)),
		)
		expect(texts).toContain('?x')
		expect(texts.some((term) => Number.isNaN(term))).toBe(true)
	})

	it.each(['forward', 'backward'] as const)(
		'a premise is matched under every binding, the ones the conclusion drops included (%s)',
		(strategy) => {
			const definition = createDeductiveDefinition(
				'joined',
				'Joined',
				[
					createFact('f1', 'r', ['a', 'm'], 0.5),
					createFact('f2', 's', ['k', 'c'], 0.1),
					createFact('f3', 's', ['m', 'c'], 0.9),
				],
				[
					createDeduction(
						'i',
						[createFact('p1', 'r', ['?x', '?y']), createFact('p2', 's', ['?y', '?z'])],
						createFact('c', 't', ['?x', '?z']),
					),
				],
				{ strategy },
			)
			const result = expectDeductive(reasoner.reason({}, definition))
			expect(result.derived).toEqual([
				{ id: 'c', predicate: 't', terms: ['a', 'c'], confidence: 0.45 },
			])
			expect(scanProof(definition, {}, result)).toEqual([])
		},
	)

	it('two families with no shared middle prove nothing', () => {
		const definition = createDeductiveDefinition(
			'families',
			'Families',
			[createFact('f1', 'parent', ['alice', 'bob']), createFact('f2', 'parent', ['carol', 'dave'])],
			[
				createDeduction(
					'grand',
					[createFact('p1', 'parent', ['?x', '?y']), createFact('p2', 'parent', ['?y', '?z'])],
					createFact('c1', 'grandparent', ['?x', '?z']),
				),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toEqual([])
		expect(result.proof).toBeUndefined()
	})
})

describe('DeductiveReasoner — a ? string in a fact is a constant (B5)', () => {
	const role = createFact('p1', 'has', ['role', 'admin'])

	it.each(['forward', 'backward'] as const)(
		'a subject value is never a variable, by itself or bound to one (%s)',
		(strategy) => {
			const constant = createGrantDefinition([role], strategy)
			expect(expectDeductive(reasoner.reason({ role: 'admin' }, constant)).derived).toHaveLength(1)
			expect(expectDeductive(reasoner.reason({ role: '?x' }, constant)).derived).toEqual([])

			const bound = createGrantDefinition(
				[createFact('p1', 'has', ['role', '?r']), createFact('p2', 'allowed', ['?r'])],
				strategy,
			)
			expect(expectDeductive(reasoner.reason({ role: 'admin' }, bound)).derived).toHaveLength(1)
			expect(expectDeductive(reasoner.reason({ role: '?x' }, bound)).derived).toEqual([])
			expect(expectDeductive(reasoner.reason({ role: '?r' }, bound)).derived).toEqual([])
		},
	)

	it('a derived fact whose variable no premise bound holds a constant too', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f', 'p', ['a'])],
			[
				createDeduction('i', [createFact('p', 'p', ['?x'])], createFact('c', 'q', ['?free'])),
				createDeduction('j', [createFact('p', 'q', ['a'])], createFact('c', 'r', [])),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived.map((fact) => [fact.predicate, fact.terms])).toEqual([['q', ['?free']]])
	})
})

describe('DeductiveReasoner — a part that cannot run refuses, and is never thrown or dropped', () => {
	const fact = createFact('f', 'p', ['a'])
	const premise = createFact('p', 'p', ['?x'])
	const conclusion = createFact('c', 'q', ['?x'])

	it.each<readonly [string, unknown, object]>([
		['a fact with no terms', { facts: [{ id: 'f', predicate: 'p' }] }, { index: 0 }],
		['a fact with no predicate', { facts: [{ id: 'f', terms: [] }] }, { index: 0 }],
		['a null fact', { facts: [null] }, { index: 0 }],
		[
			'a premise with no terms',
			{ deductions: [{ id: 'i', name: 'i', premises: [{ id: 'p', predicate: 'p' }], conclusion }] },
			{ deduction: 'i' },
		],
		[
			'a conclusion with no terms',
			{
				deductions: [
					{ id: 'i', name: 'i', premises: [premise], conclusion: { id: 'c', predicate: 'q' } },
				],
			},
			{ deduction: 'i' },
		],
		[
			'premises that are no list',
			{ deductions: [{ id: 'i', name: 'i', premises: 'ab', conclusion }] },
			{ deduction: 'i' },
		],
		['a deduction with no id', { deductions: [{ premises: [premise], conclusion }] }, { index: 0 }],
	])('%s', (_label, parts, located) => {
		for (const strategy of ['forward', 'backward']) {
			const definition = {
				reasoning: 'deductive',
				id: 'd',
				name: 'd',
				strategy,
				facts: [fact],
				deductions: [],
				...Object(parts),
			}
			const result = expectDeductive(
				invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, definition]),
			)
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([{ cause: 'definition', ...located }])
		}
	})

	it.each<readonly [string, unknown]>([
		['strategy', 'sideways'],
		['strategy', undefined],
		['depth', Number.NaN],
		['depth', Number.POSITIVE_INFINITY],
		['depth', '5'],
		['depth', null],
		['name', 7],
	])('a definition whose %s is %o', (member, value) => {
		const definition = { ...createFamilyDefinition('forward'), [member]: value }
		const result = expectDeductive(reasoner.reason({ rank: 'first' }, definition))
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})

	it.each<readonly [string, unknown]>([
		['name', undefined],
		['enabled', 'no'],
		['confidence', '1'],
	])('a deduction whose %s is %o', (member, value) => {
		const deduction = { ...createDeduction('i', [premise], conclusion), [member]: value }
		const result = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', [fact], [deduction])),
		)
		expect(result.refusals).toEqual([{ cause: 'definition', deduction: 'i' }])
	})

	it('a deduction that passed its guard and throws refuses once, beside the rest', () => {
		const reads = createRecorder<[]>()
		const hostile = Object.defineProperty(
			createDeduction('bad', [premise], conclusion),
			'conclusion',
			{
				get() {
					reads.handler()
					if (reads.count > 1) throw new Error('conclusion read failed')
					return conclusion
				},
			},
		)
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[fact],
			[hostile, createDeduction('good', [premise], createFact('c', 'r', ['?x']))],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived.map((entry) => entry.predicate)).toEqual(['r'])
		expect(result.refusals).toEqual([
			{ cause: 'thrown', deduction: 'bad', message: 'conclusion read failed' },
		])
	})

	it('a subject that throws on being read refuses as thrown', () => {
		const result = expectDeductive(
			reasoner.reason(HOSTILE_VALUE, createDeductiveDefinition('d', 'd', [fact], [])),
		)
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'boom' }])
	})
})

describe('DeductiveReasoner — recursion termination', () => {
	it('mutually-recursive deductions over no facts derive nothing, and succeed', () => {
		const definition = createDeductiveDefinition(
			'mutual',
			'Mutual',
			[],
			[
				createDeduction(
					'ping',
					[createFact('p1', 'pong', ['?x'])],
					createFact('c1', 'ping', ['?x']),
				),
				createDeduction(
					'pong',
					[createFact('p2', 'ping', ['?x'])],
					createFact('c2', 'pong', ['?x']),
				),
			],
			{ strategy: 'backward', depth: 5 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toEqual([])
		expect(result.proof).toBeUndefined()
	})

	it('a forward self-loop converges immediately through dedup', () => {
		const definition = createDeductiveDefinition(
			'self-loop',
			'Self-loop',
			[createFact('f1', 'num', ['a'])],
			[createDeduction('i1', [createFact('p1', 'num', ['?x'])], createFact('c1', 'num', ['?x']))],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(0)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(true)
		expect(result.success).toBe(true)
	})
})

describe('DeductiveReasoner — confidence extremes', () => {
	it('a zero-confidence premise fact yields a zero derived confidence', () => {
		const definition = createDeductiveDefinition(
			'zero',
			'Zero',
			[createFact('f1', 'human', ['s'], 0)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						confidence: 0.9,
					},
				),
			],
		)
		expect(expectDeductive(reasoner.reason({}, definition)).derived[0]?.confidence).toBe(0)
	})

	it('an out-of-[0,1] confidence still computes — the product exceeds 1', () => {
		const definition = createDeductiveDefinition(
			'over',
			'Over',
			[createFact('f1', 'human', ['s'], 1.5)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						confidence: 2,
					},
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		// validate() would WARN on both weights, but reason() never validates — 1.5 × 2 = 3.
		expect(result.success).toBe(true)
		expect(result.derived[0]?.confidence).toBe(3)
	})

	it('a -0 confidence propagates as -0 (signed-zero preserved through roundTo)', () => {
		const definition = createDeductiveDefinition(
			'neg-zero',
			'Neg-zero',
			[createFact('f1', 'human', ['s'], -0)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(Object.is(result.derived[0]?.confidence, -0)).toBe(true)
	})

	it('roundTo(4) truncates a long product to four decimal places', () => {
		const definition = createDeductiveDefinition(
			'trunc',
			'Trunc',
			[createFact('f1', 'human', ['s'], 0.3333)],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
					{
						confidence: 0.3333,
					},
				),
			],
		)
		// 0.3333 × 0.3333 = 0.11108889 → rounded to 0.1111.
		expect(expectDeductive(reasoner.reason({}, definition)).derived[0]?.confidence).toBe(0.1111)
	})

	it('a multiplicative chain underflows to 0 through the roundTo(4) truncation', () => {
		const definition = createDeductiveDefinition(
			'underflow',
			'Underflow',
			[createFact('f0', 'p0', ['x'])],
			[
				createDeduction('i1', [createFact('a1', 'p0', ['?a'])], createFact('b1', 'p1', ['?a']), {
					confidence: 0.1,
				}),
				createDeduction('i2', [createFact('a2', 'p1', ['?a'])], createFact('b2', 'p2', ['?a']), {
					confidence: 0.1,
				}),
				createDeduction('i3', [createFact('a3', 'p2', ['?a'])], createFact('b3', 'p3', ['?a']), {
					confidence: 0.1,
				}),
				createDeduction('i4', [createFact('a4', 'p3', ['?a'])], createFact('b4', 'p4', ['?a']), {
					confidence: 0.1,
				}),
				createDeduction('i5', [createFact('a5', 'p4', ['?a'])], createFact('b5', 'p5', ['?a']), {
					confidence: 0.1,
				}),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(5)
		expect(readConfidence(result, 'p1')).toBe(0.1)
		expect(readConfidence(result, 'p2')).toBe(0.01)
		expect(readConfidence(result, 'p3')).toBe(0.001)
		expect(readConfidence(result, 'p4')).toBe(0.0001)
		// 0.0001 × 0.1 = 0.00001 → roundTo(4) → 0: the derivation survives at confidence 0.
		expect(readConfidence(result, 'p5')).toBe(0)
	})
})

describe('DeductiveReasoner — dedup quirks', () => {
	it('+0 and -0 terms collapse to a single derivation (SameValueZero), keeping the first', () => {
		const definition = createDeductiveDefinition(
			'signed-zero',
			'Signed-zero',
			[createFact('f1', 'value', [-0]), createFact('f2', 'value', [0])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'value', ['?x'])],
					createFact('c1', 'marked', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		// value(-0) is declared first, so its binding wins the single slot.
		expect(Object.is(result.derived[0]?.terms[0], -0)).toBe(true)
	})

	it('two NaN-termed facts derive once (equalValues treats NaN as self-equal)', () => {
		const definition = createDeductiveDefinition(
			'nan',
			'NaN',
			[createFact('f1', 'value', [Number.NaN]), createFact('f2', 'value', [Number.NaN])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'value', ['?x'])],
					createFact('c1', 'marked', ['?x']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(Number.isNaN(result.derived[0]?.terms[0])).toBe(true)
	})

	it('object / array terms dedupe by REFERENCE — shared refs collapse, equal values do not', () => {
		const shared = { k: 1 }
		const sameRef = createDeductiveDefinition(
			'same-ref',
			'Same-ref',
			[createFact('f1', 'item', [shared]), createFact('f2', 'item', [shared])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'item', ['?x'])],
					createFact('c1', 'tagged', ['?x']),
				),
			],
		)
		// One shared reference → equalValues(shared, shared) is true → one derivation.
		expect(expectDeductive(reasoner.reason({}, sameRef)).derived).toHaveLength(1)

		const distinct = createDeductiveDefinition(
			'distinct-ref',
			'Distinct-ref',
			[createFact('f1', 'item', [{ k: 1 }]), createFact('f2', 'item', [{ k: 1 }])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'item', ['?x'])],
					createFact('c1', 'tagged', ['?x']),
				),
			],
		)
		// Two structurally-equal but distinct objects → === is false → two derivations.
		expect(expectDeductive(reasoner.reason({}, distinct)).derived).toHaveLength(2)

		const array = [1]
		const sharedArray = createDeductiveDefinition(
			'shared-array',
			'Shared-array',
			[createFact('f1', 'item', [array]), createFact('f2', 'item', [array])],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'item', ['?x'])],
					createFact('c1', 'tagged', ['?x']),
				),
			],
		)
		expect(expectDeductive(reasoner.reason({}, sharedArray)).derived).toHaveLength(1)
	})
})

describe('DeductiveReasoner — extreme & unicode terms', () => {
	it('adversarial / unicode string terms match and are preserved exactly', () => {
		const definition = createDeductiveDefinition(
			'tricky',
			'Tricky',
			TRICKY_KEYS.map((key, index) => createFact(`f${index}`, 'node', [key])),
			[createDeduction('i1', [createFact('p1', 'node', ['?x'])], createFact('c1', 'seen', ['?x']))],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		// Every TRICKY_KEYS entry is a distinct string, so each derives its own seen fact.
		expect(result.derived).toHaveLength(TRICKY_KEYS.length)
		const seenTerms = result.derived.map((derived) => derived.terms[0])
		expect(seenTerms).toEqual([...TRICKY_KEYS])
		expect(seenTerms).toContain('\u{1F600}')
		expect(seenTerms).toContain('')
	})

	it('EXTREME_NUMBERS terms derive, with +0 / -0 collapsing to one fewer', () => {
		const definition = createDeductiveDefinition(
			'extreme',
			'Extreme',
			EXTREME_NUMBERS.map((value, index) => createFact(`f${index}`, 'value', [value])),
			[createDeduction('i1', [createFact('p1', 'value', ['?x'])], createFact('c1', 'big', ['?x']))],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		// EXTREME_NUMBERS holds both +0 and -0; equalValues collapses them, so one fewer.
		expect(result.derived).toHaveLength(EXTREME_NUMBERS.length - 1)
		// The declared-first +0 is kept; the later -0 is deduped away entirely.
		expect(result.derived.some((derived) => Object.is(derived.terms[0], 0))).toBe(true)
		expect(result.derived.some((derived) => Object.is(derived.terms[0], -0))).toBe(false)
		expect(result.derived.some((derived) => derived.terms[0] === Number.MAX_VALUE)).toBe(true)
	})
})

describe('DeductiveReasoner — backward ordering & instantiated derivations', () => {
	it('returns the FIRST of two independently-provable deductions in declaration order', () => {
		const definition = createDeductiveDefinition(
			'order',
			'Order',
			[createFact('f1', 'p', ['a']), createFact('f2', 'q', ['a'])],
			[
				createDeduction('first', [createFact('p1', 'p', ['?x'])], createFact('c1', 'r', ['?x'])),
				createDeduction('second', [createFact('p2', 'q', ['?x'])], createFact('c2', 's', ['?x'])),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		// Both derive a fact; declaration order picks the first.
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.predicate).toBe('r')
		expect(result.proof?.map((step) => step.deduction)).toEqual(['first'])
	})

	it('a multi-variable backward conclusion is instantiated from the facts its premises matched', () => {
		const definition = createDeductiveDefinition(
			'relate',
			'Relate',
			[createFact('ffoo', 'foo', ['a']), createFact('fbar', 'bar', ['b'])],
			[
				createDeduction(
					'rel',
					[createFact('p1', 'foo', ['?x']), createFact('p2', 'bar', ['?y'])],
					createFact('crel', 'relate', ['?x', '?y']),
					{
						confidence: 0.9,
					},
				),
			],
			{ strategy: 'backward', depth: 5 },
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms).toEqual(['a', 'b'])
		expect(result.derived[0]?.confidence).toBe(0.9)
		expect(result.proof).toEqual([
			{ fact: result.derived[0], deduction: 'rel', premises: definition.facts },
		])
	})
})

describe('DeductiveReasoner — predicate+arity index determinism (before/after pin)', () => {
	// Mixed arities under one shared predicate ("rel" carries both arity-2 and
	// arity-3 facts) — the only case the predicate+arity index change touches.
	// Refining the index key from predicate to predicate+arity only NARROWS each
	// bucket to facts matchFacts would have accepted anyway, so derived[]/trace
	// must stay byte-identical before and after. Pinned from OBSERVED behavior
	// against the pre-change code (indexed by predicate alone).

	const PINNED_DERIVED = [
		{ id: 'c1', predicate: 'pair', terms: ['a', 'b'], confidence: 0.45 },
		{ id: 'c1', predicate: 'pair', terms: ['b', 'c'], confidence: 0.35 },
		{ id: 'c2', predicate: 'triple', terms: ['x', 'y', 'z'], confidence: 0.4 },
	]

	const PINNED_TRACE = [
		'Derived pair(a, b) through "pair-rule" [confidence: 0.45] (iteration 1)',
		'Derived pair(b, c) through "pair-rule" [confidence: 0.35] (iteration 1)',
		'Derived triple(x, y, z) through "triple-rule" [confidence: 0.4] (iteration 1)',
		'Forward chaining converged at iteration 2',
	]

	it('derives the exact pinned facts and trace, byte-identical across two runs', () => {
		const first = expectDeductive(reasoner.reason({}, createMixedArity()))
		const second = expectDeductive(reasoner.reason({}, createMixedArity()))
		expect(first).toEqual(second)
		expect(first.derived).toEqual(PINNED_DERIVED)
		expect(first.trace).toEqual(PINNED_TRACE)
		expect(first.success).toBe(true)
	})
})

describe('DeductiveReasoner — sparse fact terms (post-fix factToKey)', () => {
	it('forward-chains over a sparse fact without throwing, and dedupes it against its dense twin', () => {
		// [a, hole, c] and ['a', undefined, 'c'] densify to the same key — one known fact.
		const sparseFact = createFact(
			'f1',
			'value',
			sparse(3, [
				[0, 'a'],
				[2, 'c'],
			]),
		)
		const denseFact = createFact('f2', 'value', ['a', undefined, 'c'])
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[sparseFact, denseFact],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'value', ['?x', '?y', '?z'])],
					createFact('c1', 'seen', ['?x', '?y', '?z']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms).toEqual(['a', undefined, 'c'])
	})

	it('a premise variable at a hole position binds to undefined, not a match failure', () => {
		const sparseFact = createFact('f1', 'value', sparse(2, [[0, 'a']]))
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[sparseFact],
			[
				createDeduction(
					'i1',
					[createFact('p1', 'value', ['?x', '?y'])],
					createFact('c1', 'seen', ['?x', '?y']),
				),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.terms[0]).toBe('a')
		expect(result.derived[0]?.terms[1]).toBeUndefined()
	})
})

describe('DeductiveReasoner — confidence pins', () => {
	it('a deduction confidence above 1 produces an unclamped derived confidence above 1', () => {
		const definition = createDeductiveDefinition(
			'd',
			'd',
			[createFact('f1', 'p', ['x'], 1.5)],
			[
				createDeduction('i1', [createFact('p1', 'p', ['?x'])], createFact('c1', 'q', ['?x']), {
					confidence: 2,
				}),
			],
		)
		const result = expectDeductive(reasoner.reason({}, definition))
		// validate() would warn on both weights, but reason() never validates: 1.5 × 2 = 3.
		expect(result.derived[0]?.confidence).toBe(3)
	})

	it('backward multiplies premise confidences exactly as forward does', () => {
		const facts = [createFact('f1', 'a', ['x'], 0.5)]
		const chain = [
			createDeduction('i1', [createFact('p1', 'a', ['?x'])], createFact('c1', 'b', ['?x']), {
				confidence: 0.5,
			}),
			createDeduction('i2', [createFact('p2', 'b', ['?x'])], createFact('c2', 'c', ['?x']), {
				confidence: 0.5,
			}),
		]
		// Forward: b = 0.5(fact) × 0.5(i1) = 0.25; c = 0.25(b, now known) × 0.5(i2) = 0.125.
		const forward = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', facts, chain, { depth: 5 })),
		)
		const b = forward.derived.find((derived) => derived.predicate === 'b')
		const c = forward.derived.find((derived) => derived.predicate === 'c')
		expect(b?.confidence).toBe(0.25)
		expect(c?.confidence).toBe(0.125)

		const backward = expectDeductive(
			reasoner.reason(
				{},
				createDeductiveDefinition('d', 'd', facts, chain, { strategy: 'backward', depth: 5 }),
			),
		)
		expect(backward.derived).toEqual([b])
	})

	it('a 30-step 0.1-confidence chain underflows to exactly 0 and stays there', () => {
		const facts = [createFact('f0', 'p0', ['x'])]
		const chain = sequence(30).map((step) =>
			createDeduction(
				`i${step}`,
				[createFact(`a${step}`, `p${step}`, ['?a'])],
				createFact(`b${step}`, `p${step + 1}`, ['?a']),
				{ confidence: 0.1 },
			),
		)
		const result = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', facts, chain, { depth: 30 })),
		)
		expect(result.derived).toHaveLength(30)
		// 0.1 → 0.01 → 0.001 → 0.0001 → 0.00001 rounds to 0 at step 5 — and every
		// step after multiplies a 0 confidence, so it stays exactly 0 for the rest.
		expect(readConfidence(result, 'p1')).toBe(0.1)
		expect(readConfidence(result, 'p2')).toBe(0.01)
		expect(readConfidence(result, 'p3')).toBe(0.001)
		expect(readConfidence(result, 'p4')).toBe(0.0001)
		expect(readConfidence(result, 'p5')).toBe(0)
		expect(readConfidence(result, 'p30')).toBe(0)
	})
})

describe('DeductiveReasoner — subject injection edge fixtures', () => {
	it('INTEGER_KEY_SUBJECT injects has() facts in Object.keys enumeration order', () => {
		const definition = createDeductiveDefinition('d', 'd', [], [])
		const result = expectDeductive(reasoner.reason(INTEGER_KEY_SUBJECT, definition))
		// Integer-index keys enumerate ascending numerically first ("1", "2", "10"),
		// then the ordinary string keys in insertion order ("zeta", "alpha") — "id"
		// is skipped by subjectToFacts regardless of its enumeration position.
		expect(result.trace).toEqual([
			'Subject field "1" → has(1, 1)',
			'Subject field "2" → has(2, 2)',
			'Subject field "10" → has(10, 10)',
			'Subject field "zeta" → has(zeta, 26)',
			'Subject field "alpha" → has(alpha, 1)',
			'Injected 5 fact(s) from subject',
			'No deduction rules defined',
		])
	})

	it('ADVERSARIAL_VALUE_SUBJECT: the symbol key is invisible, bigint/symbol/function kept as terms', () => {
		const definition = createDeductiveDefinition('d', 'd', [], [])
		const result = expectDeductive(reasoner.reason(ADVERSARIAL_VALUE_SUBJECT, definition))
		// id skipped by name; the symbol-keyed property never surfaces through Object.keys —
		// only big / sym / fn become has() facts. typeof bigint/symbol/function is never
		// 'object', so subjectToFacts keeps them rather than skipping them.
		expect(result.trace).toEqual([
			'Subject field "big" → has(big, 9007199254740993)',
			'Subject field "sym" → has(sym, Symbol(value))',
			'Subject field "fn" → has(fn, () => "adversarial")',
			'Injected 3 fact(s) from subject',
			'No deduction rules defined',
		])
	})
})

describe('DeductiveReasoner — a backward run the depth stops', () => {
	it('a 10-pass chain at depth 10 does not see itself settle, so it refuses with its proof', () => {
		const definition = createDeductiveDefinition(
			'chain10',
			'Chain10',
			[createFact('fbase', 'p10', ['x'])],
			createDeductionChain(10),
			{ strategy: 'backward', depth: 10 },
		)
		const first = expectDeductive(reasoner.reason({}, definition))
		const second = expectDeductive(reasoner.reason({}, definition))
		expect(first).toEqual(second)
		expect(first.success).toBe(false)
		expect(first.refusals).toEqual([{ cause: 'depth', depth: 10 }])
		expect(first.derived).toHaveLength(1)
		expect(first.derived[0]?.predicate).toBe('p0')
		expect(first.proof).toHaveLength(10)
		expect(scanProof(definition, {}, first)).toEqual([])

		const deeper = expectDeductive(reasoner.reason({}, { ...definition, depth: 11 }))
		expect(deeper.success).toBe(true)
		expect(deeper.proof).toEqual(first.proof)
	})

	it('a goal past the depth gives way to the next declared deduction the run reached', () => {
		const definition = createDeductiveDefinition(
			'chain11',
			'Chain11',
			[createFact('fbase', 'p11', ['x'])],
			createDeductionChain(11),
			{ strategy: 'backward', depth: 10 },
		)
		const first = expectDeductive(reasoner.reason({}, definition))
		const second = expectDeductive(reasoner.reason({}, definition))
		expect(first).toEqual(second)
		expect(first.refusals).toEqual([{ cause: 'depth', depth: 10 }])
		expect(first.derived).toHaveLength(1)
		expect(first.derived[0]?.predicate).toBe('p1')
		expect(first.proof?.at(-1)?.deduction).toBe('i1')
	})
})

describe('DeductiveReasoner — a term a template would throw on', () => {
	it('a symbol and a null-prototype term reach the trace without throwing', () => {
		for (const term of [Symbol('s'), Object.create(null)]) {
			const definition = createDeductiveDefinition(
				'd',
				'd',
				[createFact('f1', 'p', [term])],
				[createDeduction('i1', [createFact('q', 'p', ['?x'])], createFact('c', 'r', ['?x']))],
			)
			expect(expectDeductive(reasoner.reason({}, definition)).success).toBe(true)
		}
	})
})

describe('DeductiveReasoner — a sparse array refuses, naming the hole', () => {
	it('a sparse facts list derives from the present facts and refuses', () => {
		const facts = sparse(3, [
			[0, createFact('f1', 'p', ['a'])],
			[2, createFact('f2', 'p', ['b'])],
		])
		const definition = {
			reasoning: 'deductive' as const,
			id: 'd',
			name: 'd',
			facts,
			strategy: 'forward',
			deductions: [
				createDeduction('i1', [createFact('p1', 'p', ['?x'])], createFact('c1', 'q', ['?x'])),
			],
		}
		const result = expectDeductive(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, definition]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 1 }])
		expect(result.derived).toEqual([
			{ id: 'c1', predicate: 'q', terms: ['a'], confidence: 1 },
			{ id: 'c1', predicate: 'q', terms: ['b'], confidence: 1 },
		])
	})

	it('a sparse deductions list derives from the present deductions and refuses', () => {
		const deductions = sparse(2, [
			[1, createDeduction('i1', [createFact('p1', 'p', ['?x'])], createFact('c1', 'q', ['?x']))],
		])
		const definition = {
			reasoning: 'deductive' as const,
			id: 'd',
			name: 'd',
			facts: [createFact('f1', 'p', ['a'])],
			strategy: 'forward',
			deductions,
		}
		const result = expectDeductive(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, definition]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 0 }])
		expect(result.derived).toEqual([{ id: 'c1', predicate: 'q', terms: ['a'], confidence: 1 }])
	})
})

describe('DeductiveReasoner — builder build() output passed to supports/validate/reason', () => {
	const definition = mortality()

	it('a built definition + built subject behave identically to the same data written inline (run twice)', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's1' }).build()

		expect(reasoner.supports(builtDefinition)).toBe(reasoner.supports(definition))
		expect(reasoner.validate(builtDefinition)).toEqual(reasoner.validate(definition))

		const plainResult = reasoner.reason({}, definition)
		const builtResult = reasoner.reason(builtSubject, builtDefinition)
		expect(builtResult).toEqual(plainResult)
		// Run twice — determinism.
		expect(reasoner.reason(builtSubject, builtDefinition)).toEqual(builtResult)
	})

	it('a mixed batch of plain and built subject payloads mapped through reason() individually produces equal-length, positionally correct results', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's2' }).build()
		const subjects = [{}, builtSubject]
		const results = subjects.map((subject) => reasoner.reason(subject, builtDefinition))
		const expected = [reasoner.reason({}, definition), reasoner.reason(builtSubject, definition)]
		expect(results).toEqual(expected)
	})
})
