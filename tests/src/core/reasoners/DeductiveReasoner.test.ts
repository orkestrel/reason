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
	deepFreeze,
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
import type { DeductiveDefinition, ReasonResult, ReasonValidationResult } from '@src/core'
import { objectShape, seededRandom, stringShape } from '@orkestrel/contract'
import {
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createDefinitionBuilder,
	createFact,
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

	it('warns rather than errors on an empty deduction set', () => {
		const validation = reasoner.validate(createDeductiveDefinition('d', 'd', [], []))
		expect(validation.valid).toBe(true)
		expect(validation.warnings).toContain('Definition has no deduction rules')
	})

	it('errors on premise-less deductions and rejects conclusion-less ones', () => {
		const invalidPremiseless = reasoner.validate(
			createDeductiveDefinition(
				'd',
				'd',
				[],
				[createDeduction('i1', [], createFact('c1', 'p', []))],
			),
		)
		expect(invalidPremiseless.valid).toBe(false)
		expect(invalidPremiseless.errors).toContain('Deduction "i1" has no premises')
		expect(invalidPremiseless.warnings).not.toContain('Deduction "i1" has no premises')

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

	it('errors once per duplicate deduction id', () => {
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

	it('errors on confidences outside [0, 1] for both facts and deductions', () => {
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

	it('rejects NaN confidence at shape guard before range checks', () => {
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

	it('warns on unbound conclusion variables while remaining runnable', () => {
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

	it('reports duplicate-id and confidence errors alongside unbound-variable warnings', () => {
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

	it('succeeds with empty derived facts when a join has one fact', () => {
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

	it('derives a NaN-termed fact once and converges via SameValueZero dedupe', () => {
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

	it('treats ? strings in stated facts as constants rather than wildcards', () => {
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

	it('joins NaN terms across premises while tracking confidence', () => {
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

	it('enforces consistent bindings when one premise repeats a variable', () => {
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

	it('truncates at depth cap in declaration order as knownFacts grows', () => {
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

	it('succeeds with empty derivations on unmatched premises or empty fact sets', () => {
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

	it('traces no deduction rules defined for an empty deduction set', () => {
		const result = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', [createFact('f1', 'p', [])], [])),
		)
		expect(result.success).toBe(true)
		expect(result.trace).toContain('No deduction rules defined')
	})

	it('errors once and excludes premise-less deductions in forward mode', () => {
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
	it('injects scalar subject fields as has(key, value) facts', () => {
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

	it('joins subject facts with definition facts in multi-premise deductions', () => {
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

	it('matches backward derived terms and confidence to forward chaining', () => {
		const result = expectDeductive(reasoner.reason({}, birds))
		const forward = expectDeductive(reasoner.reason({}, { ...birds, strategy: 'forward' }))
		expect(result.derived).toEqual(forward.derived)
		expect(forward.proof).toBeUndefined()
	})

	it('succeeds with no derivations for a self-recursive deduction over empty facts', () => {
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

	it('skips derivation and proof when conclusion matches a stated fact', () => {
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

	it('refuses a deduction missing premises while valid siblings still prove', () => {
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

	it('succeeds with undefined proof when base facts are missing', () => {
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

	it('errors and skips conclusion-less deductions in backward mode', () => {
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

	it('refuses a leading conclusion-less deduction while answering later valid deductions', () => {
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
	it('throws coded ReasonError with context on MISMATCH reasoning', () => {
		const error = captureError(() =>
			reasoner.reason({}, createQuantitativeDefinition('other', 'Other', [])),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(error.message).toBe('Expected deductive definition, got "quantitative"')
		expect(error.context).toEqual({ definition: 'other', reasoning: 'deductive' })
	})

	it('returns a failure result rather than throwing when facts or deductions are missing', () => {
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
	it('derives N^2 pairs deterministically on an N x N cross join', () => {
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

	it('derives 10,000 pairs via indexed join on a 100 x 100 cross join', () => {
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

	it('derives N-1 grandparent pairs along a linear parent chain', () => {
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
	it('truncates transitive closure below completion depth', () => {
		// Passes: {d1, d2} at index 0, d3 at index 1, d4 at index 2 → depth 3 stops
		// after index 2 with distances 1-4 = 14 pairs, missing only ancestor(0, 5).
		const result = expectDeductive(reasoner.reason({}, ancestry(3)))
		expect(result.derived).toHaveLength(14)
		expect(result.derived.every((derived) => derived.predicate === 'ancestor')).toBe(true)
		expect(hasDerivedPair(result, 0, 4)).toBe(true)
		expect(hasDerivedPair(result, 0, 5)).toBe(false)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
	})

	it('completes closure at exact completion depth without a convergence pass', () => {
		// Distance-5 ancestor(0, 5) lands at pass index 3, so depth 4 completes the
		// 15-pair closure — but the loop exits on the depth cap, never on convergence.
		const result = expectDeductive(reasoner.reason({}, ancestry(4)))
		expect(result.derived).toHaveLength(15)
		expect(result.derived.some((derived) => derived.terms[0] === 0 && derived.terms[1] === 5)).toBe(
			true,
		)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
	})

	it('converges cleanly past completion depth with convergence trace', () => {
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

	it('proves long recursive chains iteratively within guard limits', () => {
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

	it('shares proof steps across doubling premise chains without exponential unfolding', () => {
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
	it.each(sequence(600, 1))('runs generated definition %i', (seed) => {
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

	it('covers every claimed case across generated runs', () => {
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
		'matches premises under every binding including variables dropped by %s',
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

	it('derives nothing across disconnected premise families', () => {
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
		'keeps subject values as constants rather than variables in %s',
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

	it('retains unbound variable names as constants in derived facts', () => {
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
	])('refuses malformed deduction %s', (_label, parts, located) => {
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
	])('refuses a deductive definition whose %s is %o', (member, value) => {
		const definition = { ...createFamilyDefinition('forward'), [member]: value }
		const result = expectDeductive(reasoner.reason({ rank: 'first' }, definition))
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})

	it.each<readonly [string, unknown]>([
		['name', undefined],
		['enabled', 'no'],
		['confidence', '1'],
	])('refuses a deduction whose %s is %o', (member, value) => {
		const deduction = { ...createDeduction('i', [premise], conclusion), [member]: value }
		const result = expectDeductive(
			reasoner.reason({}, createDeductiveDefinition('d', 'd', [fact], [deduction])),
		)
		expect(result.refusals).toEqual([{ cause: 'definition', deduction: 'i' }])
	})

	it('isolates a post-guard deduction throw alongside intact siblings', () => {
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

	it('refuses as thrown when reading a subject throws', () => {
		const result = expectDeductive(
			reasoner.reason(HOSTILE_VALUE, createDeductiveDefinition('d', 'd', [fact], [])),
		)
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'boom' }])
	})
})

describe('DeductiveReasoner — recursion termination', () => {
	it('succeeds with no derivations for unseeded mutually-recursive deductions', () => {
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

	it('converges immediately on a forward self-loop via dedup', () => {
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
	it('yields zero derived confidence from a zero-confidence premise', () => {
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

	it('computes product confidences above 1 when inputs exceed [0, 1]', () => {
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

	it('preserves -0 confidence through roundTo', () => {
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

	it('rounds long confidence products to four decimal places', () => {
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

	it('underflows long fractional confidence chains to 0 at roundTo(4)', () => {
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
	it('deduplicates +0 and -0 terms under SameValueZero keeping the first', () => {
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

	it('deduplicates NaN-termed facts as self-equal', () => {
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

	it('deduplicates object and array terms by reference identity', () => {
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
	it('preserves and matches adversarial and unicode string terms', () => {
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

	it('derives EXTREME_NUMBERS terms while collapsing +0 and -0 together', () => {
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

	it('instantiates multi-variable backward conclusions from matched premise facts', () => {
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

	it('binds premise variables at array holes to undefined', () => {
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
	it('produces unclamped derived confidence above 1 from high rule confidence', () => {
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

	it('multiplies premise confidences identically across backward and forward modes', () => {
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

	it('underflows a 30-step 0.1-confidence chain to 0', () => {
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
	it('injects has() facts in Object.keys order for integer-key subjects', () => {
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

	it('ignores symbol keys and retains bigint, symbol, and function terms on adversarial subjects', () => {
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
	it('refuses with its partial proof when a 10-pass chain hits depth 10 without converging', () => {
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

	it('falls through to the next reachable deduction when an earlier goal exceeds depth', () => {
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
	it('records symbol and null-prototype terms in trace without throwing', () => {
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
	it('derives from present entries in a sparse facts list and refuses', () => {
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

	it('derives from present entries in a sparse deductions list and refuses', () => {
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

	it('evaluates built definitions and subjects identically to inline equivalents', () => {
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

	it('maps mixed plain and built payloads to positionally identical results', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's2' }).build()
		const subjects = [{}, builtSubject]
		const results = subjects.map((subject) => reasoner.reason(subject, builtDefinition))
		const expected = [reasoner.reason({}, definition), reasoner.reason(builtSubject, definition)]
		expect(results).toEqual(expected)
	})
})

describe('DeductiveReasoner — options, trace gating, and validation cache (C4)', () => {
	it('resolves trace option defaulting to true and rejects invalid option values or keys', () => {
		const quiet = createDeductiveReasoner({ id: 'quiet-deductive', trace: false })
		expect(quiet.id).toBe('quiet-deductive')
		expect(quiet.reason({}, mortality()).trace).toEqual([])

		const verbose = new DeductiveReasoner({ trace: true })
		expect(verbose.reason({}, mortality()).trace.length).toBeGreaterThan(0)
		expect(new DeductiveReasoner().reason({}, mortality()).trace.length).toBeGreaterThan(0)

		const badTypeError = captureError(() =>
			invokeUnchecked(undefined, createDeductiveReasoner, [{ trace: 'no' }]),
		)
		expect(badTypeError).toBeInstanceOf(Error)
		const badKeyError = captureError(() =>
			invokeUnchecked(undefined, createDeductiveReasoner, [{ extraOption: true }]),
		)
		expect(badKeyError).toBeInstanceOf(Error)
	})

	it('omits trace entries when trace is false without altering any other result field', () => {
		const quiet = new DeductiveReasoner({ trace: false })
		const verbose = new DeductiveReasoner({ trace: true })

		const subjectDef = createDeductiveDefinition(
			'subj-trace',
			'Subject trace parity',
			[createFact('base', 'roleRule', ['lead'])],
			[
				createDeduction(
					'd1',
					[createFact('p1', 'has', ['role', '?r']), createFact('p2', 'roleRule', ['?r'])],
					createFact('c1', 'eligible', ['?r']),
				),
				createDeduction(
					'd2',
					[createFact('p3', 'eligible', ['?r'])],
					createFact('c2', 'approved', ['?r']),
				),
			],
		)
		const subject = { role: 'lead', count: 2, empty: null }
		const forwardQuiet = expectDeductive(quiet.reason(subject, subjectDef))
		const forwardVerbose = expectDeductive(verbose.reason(subject, subjectDef))
		expect(forwardQuiet.trace).toEqual([])
		expect(forwardVerbose.trace.length).toBeGreaterThan(0)
		expect({ ...forwardQuiet, trace: [] }).toEqual({ ...forwardVerbose, trace: [] })

		const backwardDef: DeductiveDefinition = { ...subjectDef, strategy: 'backward' }
		const backwardQuiet = expectDeductive(quiet.reason(subject, backwardDef))
		const backwardVerbose = expectDeductive(verbose.reason(subject, backwardDef))
		expect(backwardQuiet.trace).toEqual([])
		expect(backwardVerbose.trace.length).toBeGreaterThan(0)
		expect({ ...backwardQuiet, trace: [] }).toEqual({ ...backwardVerbose, trace: [] })

		const emptyDef = createDeductiveDefinition('empty-trace', 'Empty', [], [])
		const emptyQuiet = expectDeductive(quiet.reason({ flag: true }, emptyDef))
		const emptyVerbose = expectDeductive(verbose.reason({ flag: true }, emptyDef))
		expect(emptyQuiet.trace).toEqual([])
		expect(emptyVerbose.trace.length).toBeGreaterThan(0)
		expect({ ...emptyQuiet, trace: [] }).toEqual({ ...emptyVerbose, trace: [] })

		const cappedDef = createDeductiveDefinition(
			'capped-trace',
			'Depth cap parity',
			[createFact('f0', 'p4', ['x'])],
			createDeductionChain(4),
			{ depth: 2 },
		)
		const cappedQuiet = expectDeductive(quiet.reason({}, cappedDef))
		const cappedVerbose = expectDeductive(verbose.reason({}, cappedDef))
		expect(cappedQuiet.trace).toEqual([])
		expect(cappedVerbose.trace.length).toBeGreaterThan(0)
		expect({ ...cappedQuiet, trace: [] }).toEqual({ ...cappedVerbose, trace: [] })
	})

	it('caches validation results only when the definition tree is deeply frozen', () => {
		const local = new DeductiveReasoner()
		const mutableFacts = [createFact('f1', 'human', ['ada'])]
		const mutableDef = createDeductiveDefinition('mut', 'Mutable', mutableFacts, [
			createDeduction(
				'd1',
				[createFact('p1', 'human', ['?x'])],
				createFact('c1', 'mortal', ['?x']),
			),
		])
		expect(local.validate(mutableDef).valid).toBe(true)
		mutableFacts.push(createFact('f2', 'human', ['grace'], 2))
		const afterFactMutation = local.validate(mutableDef)
		expect(afterFactMutation.valid).toBe(false)
		expect(afterFactMutation.errors).toContain('Fact "f2" confidence outside [0, 1]')

		const shallowFacts = [createFact('f1', 'human', ['ada'])]
		const shallowFrozen = Object.freeze({
			...createDeductiveDefinition('shallow', 'Shallow', shallowFacts, [
				createDeduction(
					'd1',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			]),
		})
		expect(local.validate(shallowFrozen).valid).toBe(true)
		shallowFacts.push(createFact('f2', 'human', ['?literal']))
		const afterShallowMutation = local.validate(shallowFrozen)
		expect(afterShallowMutation.warnings).toContain(
			'Fact "f2" states "?literal", which is a constant and no variable',
		)

		const mutableTerms: string[] = ['ada']
		const shallowTermsDef: DeductiveDefinition = Object.freeze({
			reasoning: 'deductive',
			id: 'shallow-terms',
			name: 'Shallow terms',
			strategy: 'forward',
			facts: Object.freeze([Object.freeze({ id: 'ft', predicate: 'human', terms: mutableTerms })]),
			deductions: Object.freeze([]),
		})
		expect(local.validate(shallowTermsDef).warnings).toEqual(['Definition has no deduction rules'])
		mutableTerms[0] = '?note'
		expect(local.validate(shallowTermsDef).warnings).toContain(
			'Fact "ft" states "?note", which is a constant and no variable',
		)

		const frozenDef = deepFreeze(mortality())
		const cachedFirst = local.validate(frozenDef)
		const cachedSecond = local.validate(frozenDef)
		expect(cachedSecond).toBe(cachedFirst)
		expect(Object.isFrozen(cachedFirst)).toBe(true)
		expect(Object.isFrozen(cachedFirst.errors)).toBe(true)
		expect(Object.isFrozen(cachedFirst.warnings)).toBe(true)

		const secondReasoner = new DeductiveReasoner()
		const otherFirst = secondReasoner.validate(frozenDef)
		expect(otherFirst).toEqual(cachedFirst)
		expect(otherFirst).not.toBe(cachedFirst)

		const patternDef = deepFreeze(
			createDeductiveDefinition(
				'pat',
				'Pattern',
				[createFact('f1', 'human', ['ada'])],
				[
					createDeduction(
						'd1',
						[createFact('p1', 'human', ['?x'])],
						createFact('c1', 'mortal', ['?x']),
					),
				],
				{ shape: objectShape({ tag: stringShape({ pattern: /^[a-z]+$/ }) }) },
			),
		)
		const firstPatternValidation = local.validate(patternDef)
		const secondPatternValidation = local.validate(patternDef)
		expect(firstPatternValidation.valid).toBe(false)
		expect(firstPatternValidation.errors).toContain(
			'Field "tag" carries a pattern, which does not survive JSON',
		)
		expect(secondPatternValidation).toEqual(firstPatternValidation)
		expect(secondPatternValidation).not.toBe(firstPatternValidation)
	})
})

describe('DeductiveReasoner — Wave 1 semi-naive hash join semantics (B1, B2, B5)', () => {
	it('keeps ?-prefixed strings strictly constants across subject and fact multi-premise joins', () => {
		const blockingDef = createDeductiveDefinition(
			'b5-block',
			'Question constants stay constants',
			[createFact('a1', 'allowed', ['admin'])],
			[
				createDeduction(
					'd1',
					[createFact('p1', 'has', ['role', '?r']), createFact('p2', 'allowed', ['?r'])],
					createFact('c1', 'granted', ['?r']),
				),
			],
		)
		const blockingResult = expectDeductive(reasoner.reason({ role: '?x' }, blockingDef))
		expect(blockingResult.derived).toEqual([])
		expect(blockingResult.derived).toEqual(deriveReference(blockingDef, { role: '?x' }))

		const matchingDef = createDeductiveDefinition(
			'b5-match',
			'Literal ?x matches stated ?x constant',
			[createFact('a1', 'allowed', ['?x'])],
			[
				createDeduction(
					'd1',
					[createFact('p1', 'has', ['role', '?r']), createFact('p2', 'allowed', ['?r'])],
					createFact('c1', 'granted', ['?r']),
				),
			],
		)
		const forward = expectDeductive(reasoner.reason({ role: '?x' }, matchingDef))
		expect(forward.derived).toEqual(deriveReference(matchingDef, { role: '?x' }))
		expect(forward.derived.map((fact) => [fact.predicate, ...fact.terms])).toContainEqual([
			'granted',
			'?x',
		])

		const backwardDef: DeductiveDefinition = { ...matchingDef, strategy: 'backward' }
		const backward = expectDeductive(reasoner.reason({ role: '?x' }, backwardDef))
		expect(backward.derived).toEqual(forward.derived)
		expect(scanProof(backwardDef, { role: '?x' }, backward)).toEqual([])
	})

	it('distinguishes signed zero, NaN, and string lookalikes across joins and dedupe', () => {
		const definition = createDeductiveDefinition(
			'edge-terms',
			'Edge term equality',
			[
				createFact('z-neg', 'num', [-0]),
				createFact('z-str', 'num', ['0']),
				createFact('z-tag', 'numTag', [+0, 'pos-zero']),
				createFact('z-str-tag', 'numTag', ['0', 'str-zero']),
				createFact('n-val', 'nanVal', [Number.NaN]),
				createFact('n-str', 'nanVal', ['NaN']),
				createFact('n-tag', 'nanTag', [Number.NaN, 'is-nan']),
				createFact('n-str-tag', 'nanTag', ['NaN', 'is-str']),
			],
			[
				createDeduction(
					'd-zero',
					[createFact('p1', 'num', ['?n']), createFact('p2', 'numTag', ['?n', '?label'])],
					createFact('c1', 'matchedZero', ['?n', '?label']),
				),
				createDeduction(
					'd-nan',
					[createFact('p1', 'nanVal', ['?v']), createFact('p2', 'nanTag', ['?v', '?label'])],
					createFact('c2', 'matchedNan', ['?v', '?label']),
				),
				createDeduction(
					'd-dedupe-neg',
					[createFact('p1', 'num', [-0])],
					createFact('c3', 'collapsedZero', [-0]),
				),
				createDeduction(
					'd-dedupe-pos',
					[createFact('p1', 'num', [+0])],
					createFact('c4', 'collapsedZero', [+0]),
				),
			],
		)
		const forward = expectDeductive(reasoner.reason({}, definition))
		expect(forward.derived).toEqual(deriveReference(definition, {}))
		expect(forward.derived.filter((fact) => fact.predicate === 'matchedZero')).toHaveLength(2)
		expect(forward.derived.filter((fact) => fact.predicate === 'matchedNan')).toHaveLength(2)
		expect(forward.derived.filter((fact) => fact.predicate === 'collapsedZero')).toHaveLength(1)
	})

	it('preserves deterministic order and first-hit confidence on duplicate stated facts', () => {
		const definition = createDeductiveDefinition(
			'dup-confidence',
			'Duplicate confidence determinism',
			[
				createFact('p1', 'p', ['a'], 0.3),
				createFact('p2', 'p', ['a'], 0.9),
				createFact('q1', 'q', ['a', 'v2'], 0.8),
				createFact('q2', 'q', ['a', 'v1'], 0.5),
			],
			[
				createDeduction(
					'd-first-hit',
					[createFact('a1', 'p', ['?x']), createFact('a2', 'q', ['?x', '?val'])],
					createFact('c1', 'joined', ['?x']),
				),
				createDeduction(
					'd-ordered',
					[createFact('b1', 'q', ['?x', '?val']), createFact('b2', 'p', ['a'])],
					createFact('c2', 'pair', ['?x', '?val']),
				),
			],
		)
		const forward = expectDeductive(reasoner.reason({}, definition))
		expect(forward.derived).toEqual(deriveReference(definition, {}))
		expect(readConfidence(forward, 'joined')).toBe(0.24)
		expect(forward.derived.map((fact) => [fact.predicate, ...fact.terms])).toContainEqual([
			'pair',
			'a',
			'v2',
		])
		expect(readConfidence(forward, 'pair')).toBe(0.24)

		const backwardDef: DeductiveDefinition = { ...definition, strategy: 'backward' }
		const backward = expectDeductive(reasoner.reason({}, backwardDef))
		expect(backward.derived).toEqual([requireValue(forward.derived[0])])
		expect(backward.proof?.[0]?.premises[0]?.confidence).toBe(0.3)
		expect(scanProof(backwardDef, {}, backward)).toEqual([])
	})

	it('executes 3-premise selective joins and intra-pass plus self-derivation watermarks identically to reference', () => {
		const definition = createDeductiveDefinition(
			'selective-watermark',
			'Selective join and watermark parity',
			[
				createFact('e1', 'edge', ['n1', 'n2']),
				createFact('e2', 'edge', ['n2', 'n3']),
				createFact('e3', 'edge', ['n3', 'n4']),
				createFact('e4', 'edge', ['n2', 'n5']),
				createFact('t1', 'tag', ['n4', 'gold']),
				createFact('s1', 'seed', ['n3']),
				createFact('p0', 'path', ['n1', 'n2']),
			],
			[
				createDeduction(
					'd-mark-gold',
					[createFact('m1', 'seed', ['?node'])],
					createFact('mc', 'tag', ['?node', 'gold']),
				),
				createDeduction(
					'd-three-join',
					[
						createFact('j1', 'edge', ['?a', '?b']),
						createFact('j2', 'edge', ['?b', '?c']),
						createFact('j3', 'tag', ['?c', 'gold']),
					],
					createFact('jc', 'reachGold', ['?a', '?c']),
				),
				createDeduction(
					'd-transitive',
					[createFact('r1', 'path', ['?x', '?y']), createFact('r2', 'edge', ['?y', '?z'])],
					createFact('rc', 'path', ['?x', '?z']),
				),
				createDeduction(
					'd-never-fires',
					[createFact('u1', 'missing', ['?z'])],
					createFact('uc', 'never', ['?z']),
				),
				createDeduction(
					'd-disabled',
					[createFact('s1', 'seed', ['?n'])],
					createFact('sc', 'skipped', ['?n']),
					{ enabled: false },
				),
			],
		)
		const forward = expectDeductive(reasoner.reason({}, definition))
		expect(forward.derived).toEqual(deriveReference(definition, {}))
		const forwardSignatures = forward.derived.map((fact) => [fact.predicate, ...fact.terms])
		expect(forwardSignatures).toContainEqual(['reachGold', 'n1', 'n3'])
		expect(forwardSignatures).toContainEqual(['reachGold', 'n2', 'n4'])
		expect(forwardSignatures).toContainEqual(['path', 'n1', 'n4'])

		const backwardDef: DeductiveDefinition = { ...definition, strategy: 'backward' }
		const backward = expectDeductive(reasoner.reason({}, backwardDef))
		expect(backward.derived).toEqual([requireValue(forward.derived[0])])
		expect(scanProof(backwardDef, {}, backward)).toEqual([])
	})

	it('halts at depth cap with deterministic partial derived facts and backward proof', () => {
		const chain = createDeductionChain(5)
		const forwardDef = createDeductiveDefinition(
			'depth-cap-forward',
			'Depth cap forward',
			[createFact('f0', 'p5', ['start'])],
			chain,
			{ depth: 2 },
		)
		const forward = expectDeductive(reasoner.reason({}, forwardDef))
		expect(forward.success).toBe(false)
		expect(forward.refusals).toEqual([{ cause: 'depth', depth: 2 }])
		expect(forward.derived).toEqual(deriveReference(forwardDef, {}))
		expect(forward.derived).toHaveLength(2)

		const backwardDef: DeductiveDefinition = { ...forwardDef, strategy: 'backward' }
		const backward = expectDeductive(reasoner.reason({}, backwardDef))
		expect(backward.success).toBe(false)
		expect(backward.refusals).toEqual([{ cause: 'depth', depth: 2 }])
		expect(backward.derived).toEqual([requireValue(forward.derived[1])])
		expect(backward.proof).toHaveLength(2)
		expect(scanProof(backwardDef, {}, backward)).toEqual([])

		const quiet = new DeductiveReasoner({ trace: false })
		const backwardQuiet = expectDeductive(quiet.reason({}, backwardDef))
		expect(backwardQuiet.trace).toEqual([])
		expect({ ...backwardQuiet, trace: [] }).toEqual({ ...backward, trace: [] })
	})

	it('maintains parity after unconstrained rules defer positional indexing until later multi-pass rules', () => {
		const definition = createDeductiveDefinition(
			'lazy-pos-parity',
			'Lazy positional index parity',
			[
				createFact('e1', 'edge', ['v1', 'target']),
				createFact('e2', 'edge', ['v2', 'mid']),
				createFact('n1', 'node', ['v1']),
				createFact('n2', 'node', ['v2']),
				createFact('g1', 'promote', ['v2']),
			],
			[
				createDeduction(
					'd-unconstrained',
					[createFact('p1', 'edge', ['?from', '?to'])],
					createFact('c1', 'seenEdge', ['?from', '?to']),
				),
				createDeduction(
					'd-constrained',
					[createFact('p2', 'node', ['?x']), createFact('p3', 'edge', ['?x', 'target'])],
					createFact('c2', 'directHit', ['?x']),
				),
				createDeduction(
					'd-emit-edge',
					[createFact('p4', 'promote', ['?x'])],
					createFact('c3', 'edge', ['?x', 'target']),
				),
			],
		)
		const forward = expectDeductive(reasoner.reason({}, definition))
		expect(forward.derived).toEqual(deriveReference(definition, {}))
		expect(forward.derived.map((fact) => [fact.predicate, ...fact.terms])).toContainEqual([
			'directHit',
			'v1',
		])
		expect(forward.derived.map((fact) => [fact.predicate, ...fact.terms])).toContainEqual([
			'directHit',
			'v2',
		])

		const backwardDef: DeductiveDefinition = { ...definition, strategy: 'backward' }
		const backward = expectDeductive(reasoner.reason({}, backwardDef))
		expect(backward.derived).toEqual([requireValue(forward.derived[0])])
		expect(scanProof(backwardDef, {}, backward)).toEqual([])
	})

	it('preserves first-premise negative zero sign across tightest-first and 66-premise deductions', () => {
		const normalDef = createDeductiveDefinition(
			'neg-zero-tight',
			'Negative zero tightest-first sign tie',
			[
				createFact('p-neg', 'p', [-0, 'a']),
				createFact('p-1', 'p', [1, 'a']),
				createFact('p-2', 'p', [2, 'a']),
				createFact('q-pos', 'q', [0]),
			],
			[
				createDeduction(
					'd1',
					[createFact('a1', 'p', ['?x', 'a']), createFact('a2', 'q', ['?x'])],
					createFact('c1', 'r', ['?x']),
				),
			],
		)
		const normalForward = expectDeductive(reasoner.reason({}, normalDef))
		expect(normalForward.derived).toHaveLength(1)
		expect(Object.is(normalForward.derived[0]?.terms[0], -0)).toBe(true)
		expect(Object.is(deriveReference(normalDef, {})[0]?.terms[0], -0)).toBe(true)
		const normalBackwardDef: DeductiveDefinition = { ...normalDef, strategy: 'backward' }
		const normalBackward = expectDeductive(reasoner.reason({}, normalBackwardDef))
		expect(Object.is(normalBackward.derived[0]?.terms[0], -0)).toBe(true)
		expect(scanProof(normalBackwardDef, {}, normalBackward)).toEqual([])

		const wideDef = createDeductiveDefinition(
			'neg-zero-wide',
			'Negative zero 66-premise sign tie',
			[
				createFact('w0-neg', 'p0', [-0, 'a']),
				createFact('w0-1', 'p0', [1, 'a']),
				createFact('w0-2', 'p0', [2, 'a']),
				...sequence(64).map((idx) => createFact(`w${idx + 1}`, `p${idx + 1}`, ['a'])),
				createFact('wq', 'q', [0]),
			],
			[
				createDeduction(
					'd-wide',
					[
						createFact('wp0', 'p0', ['?x', 'a']),
						...sequence(64).map((idx) => createFact(`wp${idx + 1}`, `p${idx + 1}`, ['a'])),
						createFact('wpq', 'q', ['?x']),
					],
					createFact('wc', 'wide', ['?x']),
				),
			],
		)
		const wideForward = expectDeductive(reasoner.reason({}, wideDef))
		expect(wideForward.derived).toHaveLength(1)
		expect(Object.is(wideForward.derived[0]?.terms[0], -0)).toBe(true)
		expect(Object.is(deriveReference(wideDef, {})[0]?.terms[0], -0)).toBe(true)
	})

	it('excludes frozen definitions with function-valued terms or subclassed arrays from the validation cache', () => {
		const local = new DeductiveReasoner()
		const fnTerm = Object.freeze(Boolean.bind(null))
		const fnDef = deepFreeze(
			createDeductiveDefinition(
				'fn-term',
				'Function term',
				[createFact('f1', 'human', [fnTerm])],
				[
					createDeduction(
						'd1',
						[createFact('p1', 'human', ['?x'])],
						createFact('c1', 'mortal', ['?x']),
					),
				],
			),
		)
		const fnFirst = local.validate(fnDef)
		const fnSecond = local.validate(fnDef)
		expect(fnSecond).toEqual(fnFirst)
		expect(fnSecond).not.toBe(fnFirst)

		const unfrozenFnDef = Object.freeze({
			...deepFreeze(mortality()),
			facts: Object.freeze([
				Object.freeze({ id: 'f1', predicate: 'human', terms: Object.freeze([Number]) }),
			]),
		})
		const unfrozenFnFirst = local.validate(unfrozenFnDef)
		const unfrozenFnSecond = local.validate(unfrozenFnDef)
		expect(unfrozenFnSecond).toEqual(unfrozenFnFirst)
		expect(unfrozenFnSecond).not.toBe(unfrozenFnFirst)

		const subProto = Object.assign(Object.create(Array.prototype), { customTag: true })
		const subFacts = Object.freeze(
			Object.setPrototypeOf([deepFreeze(createFact('f1', 'human', ['ada']))], subProto),
		)
		const subDef: DeductiveDefinition = Object.freeze({
			...deepFreeze(mortality()),
			facts: subFacts,
		})
		const subFirst = local.validate(subDef)
		const subSecond = local.validate(subDef)
		expect(subFirst.valid).toBe(true)
		expect(subSecond).not.toBe(subFirst)
	})
})
