import {
	RISK_DEFINITION,
	ELIGIBILITY_DEFINITION,
	RATE_DEFINITION,
	readApplied,
	runReasonScenarios,
	runScalePipeline,
	SCORE_DEFINITION,
	TIER_DEFINITION,
	RATE_CHAIN,
	CLASSIFY,
	createAdultDefinition,
	createFamilyDefinition,
	createThrowingReasoner,
	deepFreeze,
	expectDeductive,
	expectLogical,
	expectQuantitative,
	expectSymbolic,
	CAUSED_RUNS,
	PASSED_RUNS,
	REFUSED_RUNS,
	scanOwnedTexts,
	scanProof,
	sequence,
	SWEPT_RUNS,
	sweepMembers,
} from '../../setup.js'
import * as barrel from '@src/core'
import type { Definition, Subject } from '@src/core'
import {
	createAggregator,
	createAtom,
	createBounds,
	createCheck,
	createCompound,
	createConstant,
	createEquation,
	createEvaluator,
	createFact,
	createFactorGroup,
	createFieldFactor,
	createFieldSource,
	createDeduction,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createLogicalDefinition,
	createLogicalReasoner,
	createLookupSource,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createRangeSource,
	createReason,
	createRule,
	createStaticFactor,
	createStaticSource,
	createSymbolicDefinition,
	createSymbolicReasoner,
	createTransform,
	createCalculator,
	createVariable,
	isBounds,
	isCheck,
	isDefinition,
	isExpression,
	isFact,
	isReasonError,
	isReasonRefusal,
	isReasonResult,
	isSource,
	isSymbolicExpression,
	isTransform,
	projectRefusal,
	projectResult,
	REASON_REFUSAL_CAUSES,
	ReasonError,
	reasonRefusalContract,
	resultContract,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, requireValue } from '@orkestrel/test'

// Cross-module composition of the reasons layer (a cross-cutting
// "integration" test, exempt from the 1:1 source mirror): the
// PUBLIC builder vocabulary assembling real definitions, one orchestrator
// routing a quantitative → logical → symbolic underwriting pipeline (each
// stage's output feeding the next stage's subject), ordered batch dispatch,
// deductive forward + backward derivation with proof trees, the builder ↔
// guard round trip (every builder output satisfies its guard — the exact-record
// contract), factory-created operator INJECTION into a reasoner, and the
// orchestrator error surface (bail conversion, `isReasonError`, DESTROYED).

// The underwriting fixtures, built exclusively with the public builders.

describe('reasons — quantitative → logical → symbolic pipeline', () => {
	it('threads one applicant through risk scoring, eligibility, and rate solving', () => {
		const reason = createReason({
			reasoners: [createQuantitativeReasoner(), createLogicalReasoner(), createSymbolicReasoner()],
		})
		const subject = { id: 'applicant-1', age: 32, income: 68000, state: 'CA' }

		// Stage 1 — risk: age band 15 + income 68 clamped to 40 + state 5 + base 10.
		const risk = expectQuantitative(reason.reason(subject, RISK_DEFINITION))
		expect(risk.success).toBe(true)
		expect(risk.value).toBe(70)

		// Stage 2 — the risk value feeds the next stage's subject.
		const eligibility = expectLogical(
			reason.reason({ ...subject, riskScore: risk.value }, ELIGIBILITY_DEFINITION),
		)
		expect(eligibility.success).toBe(true)
		expect(eligibility.conclusion).toBe('met')

		// Stage 3 — the rate solves from the same risk value (15 − 70/10 = 8 ≥ the 3 floor).
		const rate = expectSymbolic(reason.reason({ riskScore: risk.value }, RATE_DEFINITION))
		expect(rate.success).toBe(true)
		expect(rate.solutions.finalRate).toBe(8)
		expect(rate.solutions.finalRate).toBeGreaterThanOrEqual(3)

		reason.destroy()
	})

	it('batches three applicants in order through the orchestrator', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		const results = reason.reason(
			[
				{ age: 20, income: 20000, state: 'CA' },
				{ age: 40, income: 90000, state: 'TX' },
				{ age: 70, income: 40000, state: 'NY' },
			],
			RISK_DEFINITION,
		)
		expect(results).toHaveLength(3)
		expect(results.map((result) => expectQuantitative(result).value)).toEqual([65, 67, 68])
		for (const result of results) expect(expectQuantitative(result).value).toBeGreaterThan(0)
		reason.destroy()
	})
})

describe('reasons — deductive forward + backward through the orchestrator', () => {
	const baseFacts = [
		createFact('f1', 'hasFeathers', ['tweety'], 1),
		createFact('f2', 'laysEggs', ['tweety'], 0.9),
	]
	const birdRule = createDeduction(
		'bird-rule',
		[createFact('p1', 'hasFeathers', ['?x']), createFact('p2', 'laysEggs', ['?x'])],
		createFact('c1', 'isBird', ['?x']),
		{ confidence: 0.8 },
	)

	it('derives transitively forward (isBird, then canFly)', () => {
		const reason = createReason({ reasoners: [createDeductiveReasoner()] })
		const definition = createDeductiveDefinition(
			'birds',
			'Birds',
			baseFacts,
			[
				birdRule,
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
		const result = expectDeductive(reason.reason({}, definition))
		expect(result.success).toBe(true)
		const predicates = result.derived.map((derived) => derived.predicate)
		expect(predicates).toContain('isBird')
		expect(predicates).toContain('canFly')
		reason.destroy()
	})

	it('proves backward with a step naming the deduction and the fact it derived', () => {
		const reason = createReason({ reasoners: [createDeductiveReasoner()] })
		const definition = createDeductiveDefinition('birds', 'Birds', baseFacts, [birdRule], {
			strategy: 'backward',
			depth: 5,
		})
		const result = expectDeductive(reason.reason({}, definition))
		expect(result.proof).toEqual([
			{ fact: result.derived[0], deduction: 'bird-rule', premises: baseFacts },
		])
		reason.destroy()
	})
})

describe('reasons — builders round-trip their guards', () => {
	it('satisfies the exact-record contract for every builder output', () => {
		expect(isCheck(createCheck('age', 'from', 18))).toBe(true)
		expect(isTransform(createTransform('multiply', 2))).toBe(true)
		expect(isBounds(createBounds(0, 100))).toBe(true)
		expect(isSource(createStaticSource(42))).toBe(true)
		expect(isSource(createFieldSource(['profile', 'score']))).toBe(true)
		expect(isSource(createLookupSource('state', { CA: 5 }))).toBe(true)
		expect(
			isSource(createRangeSource('age', [{ bounds: createBounds(undefined, 25), value: 10 }])),
		).toBe(true)
		expect(isExpression(createCompound('and', [createAtom('age', 'from', 18)]))).toBe(true)
		expect(
			isSymbolicExpression(createOperation('add', createVariable('x'), createConstant(1))),
		).toBe(true)
		expect(isFact(createFact('f1', 'has', ['state', 'CA']))).toBe(true)
	})

	it('satisfies isDefinition across every full definition fixture', () => {
		expect(isDefinition(RISK_DEFINITION)).toBe(true)
		expect(isDefinition(ELIGIBILITY_DEFINITION)).toBe(true)
		expect(isDefinition(RATE_DEFINITION)).toBe(true)
		expect(
			isDefinition(
				createLogicalDefinition(
					'backward',
					'Backward',
					[createRule('r', [createAtom('a', 'equals', 1)], createAtom('b', 'equals', 1))],
					{ strategy: 'backward' },
				),
			),
		).toBe(true)
		expect(
			isDefinition(
				createDeductiveDefinition(
					'birds',
					'Birds',
					[createFact('f1', 'hasFeathers', ['tweety'])],
					[
						createDeduction(
							'i1',
							[createFact('p1', 'hasFeathers', ['?x'])],
							createFact('c1', 'isBird', ['?x']),
						),
					],
				),
			),
		).toBe(true)
	})
})

describe('reasons — factory-created operator injection', () => {
	it('runs injected operators through the pipeline and keeps their ids', () => {
		const evaluator = createEvaluator({ id: 'test-evaluator' })
		const calculator = createCalculator({ id: 'test-calculator' })
		const aggregator = createAggregator({ id: 'test-aggregator' })
		const reasoner = createQuantitativeReasoner({ evaluator, calculator, aggregator })

		const definition = createQuantitativeDefinition('injected', 'Injected', [
			createFactorGroup('g1', 'sum', [
				createFieldFactor('score', 'score', {
					checks: [createCheck('score', 'above', 0)],
					transforms: [createTransform('multiply', 3)],
				}),
			]),
		])
		const result = expectQuantitative(reasoner.reason({ score: 10 }, definition))
		expect(result.success).toBe(true)
		expect(result.value).toBe(30)

		expect(evaluator.id).toBe('test-evaluator')
		expect(calculator.id).toBe('test-calculator')
		expect(aggregator.id).toBe('test-aggregator')
	})
})

describe('reasons — every refused run names a cause (B3, B4)', () => {
	it('names the emitter of every cause', () => {
		const emitted = CAUSED_RUNS.map(([cause]) => cause)
		expect(Object.keys(REFUSED_RUNS)).toEqual([...REASON_REFUSAL_CAUSES])
		expect(REASON_REFUSAL_CAUSES.filter((cause) => !emitted.includes(cause))).toEqual([
			'unread',
			'silent',
		])
	})

	it.each(CAUSED_RUNS)('refuses with cause %s across all reasoners', (cause, run) => {
		const { result } = run()
		expect(result.success).toBe(false)
		expect(result.refusals.map((refusal) => refusal.cause)).toContain(cause)
		expect(isReasonResult(result)).toBe(true)
		expect(resultContract.is(projectResult(result))).toBe(true)
		for (const refusal of result.refusals) {
			expect(reasonRefusalContract.is(projectRefusal(refusal))).toBe(true)
		}
	})

	it('refuses a non-finite depth as a definition so no refusal holds one', () => {
		const family = createFamilyDefinition('backward', Number.NaN)
		const tier = { ...createAdultDefinition('equals', true), depth: Number.NEGATIVE_INFINITY }
		const runs = [
			createDeductiveReasoner().reason({ rank: 'first' }, family),
			createLogicalReasoner().reason({ age: 30 }, tier),
		]
		for (const { refusals } of runs) expect(refusals).toEqual([{ cause: 'definition' }])
	})

	it('matches the guard, the shape, and the projection of a refusal', () => {
		const finite = { cause: 'depth', depth: 10, index: 0, actual: Number.NaN } as const
		expect(isReasonRefusal(finite)).toBe(true)
		expect(isReasonRefusal(projectRefusal(finite))).toBe(true)
		expect(reasonRefusalContract.is(projectRefusal(finite))).toBe(true)
		for (const member of ['depth', 'index']) {
			for (const count of [Number.NaN, Number.POSITIVE_INFINITY, null]) {
				const refusal = { ...finite, actual: null, [member]: count }
				expect(isReasonRefusal(refusal)).toBe(false)
				expect(reasonRefusalContract.is(refusal)).toBe(false)
			}
		}
	})

	it('avoids giving a cause twice for one part or repeating a fault', () => {
		for (const { result } of CAUSED_RUNS.map(([, run]) => run())) {
			const texts = result.refusals.map((refusal) => JSON.stringify(refusal))
			expect(new Set(texts).size).toBe(texts.length)
			for (const fault of result.faults) {
				expect(result.refusals.map((refusal) => refusal.field)).not.toContain(fault.path)
			}
		}
	})
})

describe('reasons — a member its type does not allow never runs', () => {
	// The accepted and the refused of each definition, so a member the sweep stops reaching is seen.
	const counts = [
		['quantitative', 115, 597],
		['logical, forward', 78, 458],
		['logical, backward', 78, 458],
		['symbolic', 27, 333],
		['deductive, forward', 44, 284],
		['deductive, backward', 44, 284],
	]

	it.each(SWEPT_RUNS)('holds for $name across every replaced member', (run) => {
		expect(run.reasoner.validate(run.definition)).toEqual({
			valid: true,
			errors: [],
			warnings: [],
		})
		expect(run.reasoner.reason(run.subject, run.definition).success).toBe(true)
		const swept = sweepMembers(run)
		expect(swept.filter((member) => member.outcome === 'ran')).toEqual([])
		expect(swept.filter((member) => member.outcome === 'unnamed')).toEqual([])
		const accepted = swept.filter((member) => member.outcome === 'accepted').length
		expect(counts).toContainEqual([run.name, accepted, swept.length - accepted])
	})

	it('agrees between validate() and reason() across every swept member', () => {
		const disputed = SWEPT_RUNS.flatMap((run) =>
			sweepMembers(run).filter((member) => member.disputed),
		)
		expect(disputed).toEqual([])
	})
})

describe('reasons — the ownership proof: a result holds no sentence of this package', () => {
	it('confirms every text of a passing run was read', () => {
		for (const run of PASSED_RUNS) {
			const passed = run()
			expect(passed.result.success).toBe(true)
			expect(scanOwnedTexts(passed)).toEqual([])
		}
	})

	it.each(CAUSED_RUNS)('confirms every text of a run refused as %s was read', (_cause, run) => {
		const refused = run()
		expect(scanOwnedTexts(refused)).toEqual([])
		const messages = refused.result.refusals.flatMap((refusal) => refusal.message ?? [])
		expect(new Set(messages)).toEqual(new Set(refused.thrown === undefined ? [] : [refused.thrown]))
	})

	it('catches a pushed sentence when scanning texts', () => {
		const run = requireValue(PASSED_RUNS[0])()
		const refusals = [{ cause: 'definition', message: 'Group "drivers" has no factors' }] as const
		expect(scanOwnedTexts({ ...run, result: { ...run.result, refusals } })).toEqual([
			'Group "drivers" has no factors',
		])
	})

	it('exposes no rendering or interpolating name on the barrel', () => {
		const names = Object.keys(barrel)
		expect(names).toContain('createReason')
		expect(names.filter((name) => /^(?:render|interpolate)/.test(name))).toEqual([])
	})
})

describe('reasons — error surface', () => {
	it('converts a reasoner throw into a refused result when bail is false', () => {
		const reason = createReason({ reasoners: [createThrowingReasoner('boom')], bail: false })
		const result = expectQuantitative(
			reason.reason({}, createQuantitativeDefinition('any', 'Any', [])),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'thrown', message: 'boom' }])
		reason.destroy()
	})

	it('brands ReasonErrors and rejects plain Errors with isReasonError', () => {
		expect(isReasonError(new ReasonError('DESTROYED', 'destroyed'))).toBe(true)
		expect(isReasonError(new Error('destroyed'))).toBe(false)
	})

	it('surfaces the DESTROYED code from a destroyed orchestrator through isReasonError', () => {
		const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
		reason.destroy()
		const error = captureError(() =>
			reason.reason({}, createQuantitativeDefinition('late', 'Late', [])),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('DESTROYED')
	})
})

// A genuinely hard end-to-end scenario: a multi-group weighted quantitative
// score → a 11-rule interdependent forward chain → a symbolic equation chain
// seeded by both prior stages → a deductive derivation over the result. Every
// stage consumes the previous stage's output and every final number is computed
// by hand from the reasoner semantics (confirmed by running).

// Stage A — weighted quantitative: risk (weighted sum 46) + loyalty (weighted
// average 6.5) + bonus (5) + base 10 = 67.5.

// Stage B — 11 interdependent forward rules; derivations cascade preferred →
// premium → { discountEligible, vip } → tier, so 9 of 11 rules apply.

// Stage C — a three-equation chain: premium = score / 10 = 6.75; adjusted =
// premium + rules = 15.75; final = adjusted × 2 = 31.5.

// Stage D — derive classified(final) then reviewed(final) from the injected fact.

describe('reasons — complex multi-step end-to-end problem', () => {
	it('threads a weighted score through a 11-rule chain, an equation chain, and a derivation', () => {
		const reason = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
		})
		const applicant = { id: 'app', age: 40, region: 'west', claims: 2, tenure: 8, income: 60000 }

		// Stage A — quantitative score.
		const score = expectQuantitative(reason.reason(applicant, SCORE_DEFINITION))
		expect(score.success).toBe(true)
		expect(score.count).toBe(3)
		expect(score.value).toBe(67.5)

		// Stage B — the score + subject facts drive the interdependent rule chain.
		const tier = expectLogical(
			reason.reason(
				{
					score: score.value,
					age: applicant.age,
					claims: applicant.claims,
					tenure: applicant.tenure,
				},
				TIER_DEFINITION,
			),
		)
		expect(tier.success).toBe(true)
		expect(tier.conclusion).toBe('met')
		expect(tier.count).toBe(9)
		expect(readApplied(tier, 'senior')).toBe('unmet')
		expect(readApplied(tier, 'scoreMid')).toBe('unmet')
		expect(readApplied(tier, 'preferred')).toBe('met')
		expect(readApplied(tier, 'vip')).toBe('met')
		expect(readApplied(tier, 'finalTier')).toBe('met')

		// Stage C — the equation chain seeds from the score and the applied-rule count.
		const rate = expectSymbolic(
			reason.reason({ score: score.value, rules: tier.count }, RATE_CHAIN),
		)
		expect(rate.success).toBe(true)
		expect(rate.solutions.premium).toBe(6.75)
		expect(rate.solutions.adjusted).toBe(15.75)
		expect(rate.solutions.final).toBe(31.5)

		// Stage D — a two-hop derivation over the final rate.
		const proof = expectDeductive(reason.reason({ final: rate.solutions.final }, CLASSIFY))
		expect(proof.success).toBe(true)
		expect(proof.derived.find((derived) => derived.predicate === 'classified')?.terms).toEqual([
			31.5,
		])
		expect(proof.derived.find((derived) => derived.predicate === 'reviewed')?.terms).toEqual([31.5])

		reason.destroy()
	})
})

describe('reasons — mixed pipeline failure-recovery', () => {
	it('continues downstream stages after a mid-stage failure for partial-output recovery', () => {
		const reason = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
		})

		// Stage 1 — quantitative deliberately produces a non-finite (NaN) value: a
		// gated-out factor leaves its only group unapplied, so a definition-level
		// `minimum` over zero applied groups is NaN (success false).
		const broken = createQuantitativeDefinition(
			'broken',
			'Broken',
			[
				createFactorGroup('g', 'sum', [
					createFieldFactor('f', 'missing', { checks: [createCheck('gate', 'equals', true)] }),
				]),
			],
			{ aggregation: 'minimum' },
		)
		const quantitative = expectQuantitative(reason.reason({ id: 'p' }, broken))
		expect(quantitative.success).toBe(false)
		expect(Number.isNaN(quantitative.value)).toBe(true)
		expect(quantitative.count).toBe(0)

		// Stage 2 — logical still runs on the failed NaN value without crashing, and refuses it.
		const gate = createLogicalDefinition('gate', 'Gate', [
			createRule('ok', [createAtom('risk', 'above', 0)], createAtom('ok', 'equals', true)),
		])
		const logical = expectLogical(reason.reason({ risk: quantitative.value }, gate))
		expect(logical.reasoning).toBe('logical')
		expect(logical.success).toBe(false)
		expect(logical.conclusion).toBe('unread')
		expect(logical.faults.map((fault) => fault.path)).toEqual(['risk'])

		// Stage 3 — symbolic binds no NaN from the subject and solves from its own seed: y = x × 2 = 10.
		const rate = createSymbolicDefinition(
			'rate',
			'Rate',
			[
				createEquation(
					'e',
					createVariable('y'),
					createOperation('multiply', createVariable('x'), createConstant(2)),
					'y',
				),
			],
			{ variables: { x: 5 }, precision: 2 },
		)
		const symbolic = expectSymbolic(reason.reason({ risk: quantitative.value }, rate))
		expect(symbolic.success).toBe(true)
		expect(symbolic.solutions.y).toBe(10)

		// Stage 4 — deductive derives from the recovered symbolic solution.
		const derive = createDeductiveDefinition(
			'derive',
			'Derive',
			[],
			[
				createDeduction(
					'd',
					[createFact('p', 'has', ['y', '?v'])],
					createFact('c', 'doubled', ['?v']),
				),
			],
		)
		const deductive = expectDeductive(reason.reason({ y: symbolic.solutions.y }, derive))
		expect(deductive.success).toBe(true)
		expect(deductive.derived.find((derived) => derived.predicate === 'doubled')?.terms).toEqual([
			10,
		])

		reason.destroy()
	})
})

describe('reasons — deep transitive deductive proof', () => {
	it('proves a 5-hop backward chain, one step each, the goal last', () => {
		const reason = createReason({ reasoners: [createDeductiveReasoner()] })
		// f ⇐ e ⇐ d ⇐ c ⇐ b ⇐ a(socrates): the top goal is declared first.
		const definition = createDeductiveDefinition(
			'chain',
			'Chain',
			[createFact('fa', 'a', ['socrates'])],
			[
				createDeduction('i_top', [createFact('pe', 'e', ['?x'])], createFact('cf', 'f', ['?x'])),
				createDeduction('i2', [createFact('pd', 'd', ['?x'])], createFact('ce', 'e', ['?x'])),
				createDeduction('i3', [createFact('pc', 'c', ['?x'])], createFact('cd', 'd', ['?x'])),
				createDeduction('i4', [createFact('pb', 'b', ['?x'])], createFact('cc', 'c', ['?x'])),
				createDeduction('i5', [createFact('pa', 'a', ['?x'])], createFact('cb', 'b', ['?x'])),
			],
			{ strategy: 'backward' },
		)
		const result = expectDeductive(reason.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.derived).toHaveLength(1)
		expect(result.derived[0]?.predicate).toBe('f')

		expect(result.proof?.map((step) => step.deduction)).toEqual(['i5', 'i4', 'i3', 'i2', 'i_top'])
		expect(result.proof?.[0]?.premises).toEqual(definition.facts)
		expect(scanProof(definition, {}, result)).toEqual([])

		reason.destroy()
	})
})

describe('reasons — broad-definition breadth stress', () => {
	it('dispatches a 20-group quantitative and a 15-rule logical through one orchestrator', () => {
		const reason = createReason({
			reasoners: [createQuantitativeReasoner(), createLogicalReasoner()],
		})

		// 20 groups, each one static factor value i + 1 → definition sum = 1..20 = 210.
		const broad = createQuantitativeDefinition(
			'broad',
			'Broad',
			sequence(20).map((index) =>
				createFactorGroup(`g${index}`, 'sum', [createStaticFactor(`f${index}`, index + 1)]),
			),
		)
		const quantitative = expectQuantitative(reason.reason({}, broad))
		expect(quantitative.success).toBe(true)
		expect(quantitative.count).toBe(20)
		expect(quantitative.value).toBe(210)

		// 15 threshold rules, all met at n = 100 → all apply, the last concludes true.
		const wide = createLogicalDefinition(
			'wide',
			'Wide',
			sequence(15).map((index) =>
				createRule(
					`r${index}`,
					[createAtom('n', 'from', index)],
					createAtom(`c${index}`, 'equals', true),
				),
			),
		)
		const logical = expectLogical(reason.reason({ n: 100 }, wide))
		expect(logical.success).toBe(true)
		expect(logical.count).toBe(15)
		expect(logical.conclusion).toBe('met')

		reason.destroy()
	})
})

describe('reasons — cross-reasoner determinism through the orchestrator', () => {
	it('runs one scenario per reasoner kind twice and gets deep-equal full results', () => {
		const reason = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
		})

		const quantitativeSubject = { id: 'det-q', age: 32, income: 68000, state: 'CA' }
		const logicalSubject = { age: 20, riskScore: 10 }
		const symbolicSubject = { riskScore: 20 }
		const deductiveFacts = [
			createFact('f1', 'hasFeathers', ['tweety'], 1),
			createFact('f2', 'laysEggs', ['tweety'], 0.9),
		]
		const detDeductiveDefinition = createDeductiveDefinition(
			'det-birds',
			'Det Birds',
			deductiveFacts,
			[
				createDeduction(
					'bird-rule',
					[createFact('p1', 'hasFeathers', ['?x']), createFact('p2', 'laysEggs', ['?x'])],
					createFact('c1', 'isBird', ['?x']),
					{ confidence: 0.8 },
				),
			],
			{ depth: 5 },
		)

		const first = runReasonScenarios(
			reason,
			quantitativeSubject,
			logicalSubject,
			symbolicSubject,
			detDeductiveDefinition,
		)
		const second = runReasonScenarios(
			reason,
			quantitativeSubject,
			logicalSubject,
			symbolicSubject,
			detDeductiveDefinition,
		)
		expect(second).toEqual(first)

		expect(expectQuantitative(first.quantitative).success).toBe(true)
		expect(expectLogical(first.logical).success).toBe(true)
		expect(expectSymbolic(first.symbolic).success).toBe(true)
		expect(expectDeductive(first.deductive).success).toBe(true)

		reason.destroy()
	})
})

describe('reasons — deep-frozen inputs across all four reasoner kinds', () => {
	it('accepts deeply frozen subjects and definitions for every kind without throwing', () => {
		const reason = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				createSymbolicReasoner(),
				createDeductiveReasoner(),
			],
		})

		const frozenQuantitativeSubject = deepFreeze({
			id: 'frozen-q',
			age: 40,
			income: 20000,
			state: 'TX',
		})
		const frozenQuantitativeDefinition = deepFreeze(
			createQuantitativeDefinition('frozen-score', 'Frozen Score', [
				createFactorGroup('g', 'sum', [createStaticFactor('flat', 12)]),
			]),
		)
		const frozenLogicalSubject = deepFreeze({ age: 30 })
		const frozenLogicalDefinition = deepFreeze(
			createLogicalDefinition('frozen-adult', 'Frozen Adult', [
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			]),
		)
		const frozenSymbolicSubject = deepFreeze({ x: 4 })
		const frozenSymbolicDefinition = deepFreeze(
			createSymbolicDefinition(
				'frozen-double',
				'Frozen Double',
				[
					createEquation(
						'e',
						createVariable('y'),
						createOperation('multiply', createVariable('x'), createConstant(2)),
						'y',
					),
				],
				{ precision: 2 },
			),
		)
		const frozenDeductiveSubject = deepFreeze({})
		const frozenDeductiveDefinition = deepFreeze(
			createDeductiveDefinition(
				'frozen-derive',
				'Frozen Derive',
				[createFact('f1', 'hasFeathers', ['tweety'], 1)],
				[
					createDeduction(
						'i1',
						[createFact('p1', 'hasFeathers', ['?x'])],
						createFact('c1', 'isBird', ['?x']),
					),
				],
			),
		)

		const quantitative = expectQuantitative(
			reason.reason(frozenQuantitativeSubject, frozenQuantitativeDefinition),
		)
		expect(quantitative.success).toBe(true)
		expect(quantitative.value).toBe(12)

		const logical = expectLogical(reason.reason(frozenLogicalSubject, frozenLogicalDefinition))
		expect(logical.success).toBe(true)
		expect(logical.conclusion).toBe('met')

		const symbolic = expectSymbolic(reason.reason(frozenSymbolicSubject, frozenSymbolicDefinition))
		expect(symbolic.success).toBe(true)
		expect(symbolic.solutions.y).toBe(8)

		const deductive = expectDeductive(
			reason.reason(frozenDeductiveSubject, frozenDeductiveDefinition),
		)
		expect(deductive.success).toBe(true)
		expect(deductive.derived.map((derived) => derived.predicate)).toContain('isBird')

		reason.destroy()
	})
})

describe('reasons — mixed pipeline at scale (5000 subjects, quantitative feeding logical)', () => {
	it('scores 5000 subjects then decides a threshold rule, pinning exact aggregate counts and spot values', () => {
		const SCALE_SCORE_DEFINITION = createQuantitativeDefinition('scale-score', 'Scale Score', [
			createFactorGroup('g', 'sum', [createFieldFactor('score', 'value')]),
		])
		const THRESHOLD = 2500
		const SCALE_THRESHOLD_DEFINITION = createLogicalDefinition(
			'scale-threshold',
			'Scale Threshold',
			[
				createRule(
					'pass',
					[createAtom('score', 'above', THRESHOLD)],
					createAtom('pass', 'equals', true),
				),
			],
		)

		const first = runScalePipeline(SCALE_SCORE_DEFINITION, SCALE_THRESHOLD_DEFINITION)
		const second = runScalePipeline(SCALE_SCORE_DEFINITION, SCALE_THRESHOLD_DEFINITION)
		expect(second).toEqual(first)

		expect(first.scores).toHaveLength(5000)
		expect(first.scores[0]).toBe(0)
		expect(first.scores[4999]).toBe(4999)

		// Exact aggregate formula: values 0..4999 score identically (identity
		// field factor), so `pass` (score > THRESHOLD) holds for values
		// THRESHOLD+1..4999 — computed here, not hard-coded.
		const expectedPassCount = 4999 - THRESHOLD
		const expectedFailCount = 5000 - expectedPassCount
		const passCount = first.conclusions.filter((conclusion) => conclusion === 'met').length
		const failCount = first.conclusions.filter((conclusion) => conclusion === 'unmet').length
		expect(passCount).toBe(expectedPassCount)
		expect(failCount).toBe(expectedFailCount)
		expect(first.conclusions[0]).toBe('unmet')
		expect(first.conclusions[4999]).toBe('met')
	})
})

describe('reasons — validate() and reason() parity (Item 6)', () => {
	const parityCases: ReadonlyArray<readonly [string, Definition, Subject]> = [
		['logical empty rules', createLogicalDefinition('d', 'd', []), {}],
		[
			'logical conclusion asserting false',
			createLogicalDefinition('d', 'd', [
				createRule('r', [createAtom('age', 'from', 18)], createAtom('ok', 'equals', false)),
			]),
			{ age: 30 },
		],
		[
			'logical conclusion asserting non-comparable object',
			createLogicalDefinition('d', 'd', [
				createRule('r', [createAtom('age', 'from', 18)], createAtom('ok', 'equals', { bad: true })),
			]),
			{ age: 30 },
		],
		[
			'logical conclusion asserting two distinct values for one key',
			createLogicalDefinition('d', 'd', [
				createRule(
					'r',
					[createAtom('age', 'from', 18)],
					createCompound('and', [createAtom('k', 'equals', 1), createAtom('k', 'equals', 2)]),
				),
			]),
			{ age: 30 },
		],
		[
			'logical unread malformed branch in settled rule',
			createLogicalDefinition('d', 'd', [
				createRule(
					'r',
					[createCompound('or', [createAtom('age', 'from', 18), createAtom('tier', 'any', [])])],
					createAtom('ok', 'equals', true),
				),
			]),
			{ age: 30 },
		],
		[
			'quantitative unread malformed sibling check beside unmet check',
			createQuantitativeDefinition('d', 'd', [
				createFactorGroup('g', 'sum', [
					createStaticFactor('f', 1, {
						checks: [createCheck('age', 'from', 18), createCheck('tier', 'any', [])],
					}),
				]),
			]),
			{ age: 10, tier: 'gold' },
		],
		[
			'quantitative fallback on static/field source',
			createQuantitativeDefinition('d', 'd', [
				createFactorGroup('g', 'sum', [createFieldFactor('f', 'age', { fallback: 0 })]),
			]),
			{ age: 10 },
		],
		['symbolic empty equations', createSymbolicDefinition('d', 'd', []), {}],
		[
			'symbolic unread malformed left side when target is pre-bound',
			createSymbolicDefinition('d', 'd', [
				createEquation('e1', createOperation('add', createVariable('x')), createConstant(10), 'x'),
			]),
			{ x: 5 },
		],
		[
			'deductive zero-premises deduction',
			createDeductiveDefinition(
				'd',
				'd',
				[],
				[createDeduction('i1', [], createFact('c1', 'p', []))],
			),
			{},
		],
	]

	it.each(parityCases)(
		'agrees between validate() and unvalidated reason() for %s across single and batch subjects',
		(_label, definition, subject) => {
			const reason = createReason({
				reasoners: [
					createQuantitativeReasoner(),
					createLogicalReasoner(),
					createSymbolicReasoner(),
					createDeductiveReasoner(),
				],
				validate: false,
			})
			const validation = reason.validate(definition)
			expect(validation.valid).toBe(false)

			const single = reason.reason(subject, definition)
			expect(single.success).toBe(false)
			expect(single.refusals.length).toBeGreaterThan(0)

			const batch = reason.reason([subject, { ...subject, extra: 1 }], definition)
			expect(batch).toHaveLength(2)
			for (const entry of batch) {
				expect(entry.success).toBe(false)
				expect(entry.refusals.length).toBeGreaterThan(0)
			}

			reason.destroy()
		},
	)
})
