import {
	logicalReasoner as reasoner,
	createDerivationRule as derivationRule,
	createAdultDefinition,
	createCompoundDefinition,
	deepCompound,
	runAtDepth,
	computeBackwardConclusion,
	buildBackwardChain,
	readRuleApplied,
	computeDepthBoundary,
	evaluateDeepCompound,
	reasonRules,
	readRuleErrors,
	createFlagAtom,
	createFlagRule,
	createNegatedFlag,
	createScriptedEvaluator,
	createShapedDefinition,
	createOddRule,
	deepFreeze,
	SILENT_EVALUATOR,
	THROWING_EVALUATOR,
	EXTREME_NUMBERS,
	expectLogical,
	readAnswerLines,
	readFaultTexts,
	GENERATED_SUBJECTS,
	generateRuleSet,
	pickOne,
	sequence,
	sparse,
	TRICKY_KEYS,
} from '../../../setup.js'
import type {
	CheckState,
	Expression,
	ReasonRefusal,
	ReasonResult,
	ReasonValidationResult,
	Rule,
	Subject,
} from '@src/core'
import {
	booleanShape,
	isContractError,
	jsonShape,
	literalShape,
	numberShape,
	objectShape,
	stringShape,
} from '@orkestrel/contract'
import {
	createAtom,
	createCheck,
	createCompound,
	createDefinitionBuilder,
	createEvaluator,
	createLogicalDefinition,
	createLogicalReasoner,
	createQuantitativeDefinition,
	createRule,
	createSubjectBuilder,
	isLogicalResult,
	isReasonError,
	LogicalReasoner,
	logicalResultContract,
	projectResult,
} from '@src/core'
import { seededRandom } from '@orkestrel/contract'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorder, invokeUnchecked, requireValue } from '@orkestrel/test'

// `LogicalReasoner` behavior — forward chaining as a fixpoint (derived
// conclusion atoms overlay the subject on later passes, convergence traced,
// depth-cap truncation and the depth-0 no-iteration edge, ascending priority
// order incl. negative priorities, `count` = fired rules, disabled rules
// omitted from the results entirely, SameValueZero bookkeeping so a NaN
// conclusion converges), backward chaining as goal-driven sub-goal search
// (cycle-safe through the visited set, exact backward trace formats, vacuous
// empty-premises rules vs errored missing-premises rules), eager compound
// evaluation (and / or / not / implies / xor with their vacuous edges), the
// duplicate-id runtime quirks validate() now warns about, and the
// MISMATCH-throw vs malformed-shape-failure-result distinction, plus the
// formatField derived-overlay pin: an ARRAY-path
// conclusion derives the dot-joined flat key, which a dotted-STRING premise
// (one key) then reads.

// One rule: `field === value` concludes `derived === true` (overrides merged).

describe('LogicalReasoner — identity', () => {
	it('defaults its id to "logical" and reports its reasoning', () => {
		expect(reasoner.id).toBe('logical')
		expect(reasoner.reasoning).toBe('logical')
		expect(new LogicalReasoner().id).toBe('logical')
	})

	it('takes a custom id through the options object', () => {
		expect(new LogicalReasoner({ id: 'custom' }).id).toBe('custom')
	})
})

describe('LogicalReasoner — settled proof reuse', () => {
	it.each([true, false])('proves a shared rule settling on seed %s only once', (seed) => {
		const result = reasonRules(
			{ seed },
			[
				...['first', 'second'].map((id, priority) =>
					createRule(id, [createAtom('shared', 'equals', true)], createAtom(id, 'equals', true), {
						priority,
					}),
				),
				createRule(
					'shared',
					[createAtom('seed', 'equals', true)],
					createAtom('shared', 'equals', true),
					{
						priority: 2,
					},
				),
			],
			'backward',
		)
		expect(result.success).toBe(true)
		expect(result.trace.filter((entry) => entry.startsWith('Proof: rule "shared" '))).toEqual([
			`Proof: rule "shared" ${seed ? 'established' : 'not established'} (depth 1)`,
		])
	})
})

describe('LogicalReasoner — candidate proof priority', () => {
	it('traces the first establishing candidate in priority order, before authored order', () => {
		const result = reasonRules(
			{ seed: true },
			[
				createRule(
					'late',
					[createAtom('seed', 'equals', true)],
					createAtom('shared', 'equals', true),
					{
						priority: 10,
					},
				),
				createRule(
					'reader',
					[createAtom('shared', 'equals', true)],
					createAtom('done', 'equals', true),
					{
						priority: -1,
					},
				),
				createRule(
					'early',
					[createAtom('seed', 'equals', true)],
					createAtom('shared', 'equals', true),
					{
						priority: 0,
					},
				),
			],
			'backward',
		)
		expect(result.success).toBe(true)
		expect(
			result.trace.find(
				(entry) =>
					entry.startsWith('Proof: rule "early" ') || entry.startsWith('Proof: rule "late" '),
			),
		).toBe('Proof: rule "early" established (depth 1)')
	})
})

describe('LogicalReasoner — supports', () => {
	it('supports logical definitions only', () => {
		expect(reasoner.supports(createLogicalDefinition('d', 'd', []))).toBe(true)
		expect(reasoner.supports(createQuantitativeDefinition('d', 'd', []))).toBe(false)
	})
})

describe('LogicalReasoner — validate', () => {
	it('accepts a well-formed rule set', () => {
		const validation = reasoner.validate(
			createLogicalDefinition('d', 'd', [derivationRule('r1', 'a', true, 'b')]),
		)
		expect(validation.valid).toBe(true)
		expect(validation.errors).toEqual([])
	})

	it('rejects the wrong reasoning with the renamed message', () => {
		const validation = reasoner.validate(createQuantitativeDefinition('d', 'd', []))
		expect(validation.errors[0]).toBe('Expected reasoning "logical", got "quantitative"')
	})

	it('demands an id, a name, and at least one rule', () => {
		const validation = reasoner.validate(createLogicalDefinition('', '', []))
		expect(validation.errors).toContain('Definition must have an id')
		expect(validation.errors).toContain('Definition must have a name')
		expect(validation.errors).toContain('Definition must have at least one rule')
	})

	it('reports premise-less and conclusion-less rules as validation errors', () => {
		const premiseless = reasoner.validate(
			createLogicalDefinition('d', 'd', [createRule('r1', [], createAtom('x', 'equals', 1))]),
		)
		expect(premiseless.valid).toBe(false)
		expect(premiseless.errors).toContain('Rule "r1" has no premises')

		const errored = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [
			{
				reasoning: 'logical',
				id: 'd',
				name: 'd',
				strategy: 'forward',
				rules: [{ id: 'r1', name: 'r1', premises: [createAtom('a', 'equals', 1)] }],
			},
		])
		expect(errored.valid).toBe(false)
		expect(errored.errors).toEqual([
			'Definition does not match the logical definition shape',
			'Rule at index 0 is malformed',
		])
	})

	it('reports duplicate rule ids once per duplicated id', () => {
		const validation = reasoner.validate(
			createLogicalDefinition('d', 'd', [
				derivationRule('dup', 'a', true, 'x'),
				derivationRule('dup', 'b', true, 'y'),
				derivationRule('dup', 'c', true, 'z'),
			]),
		)
		expect(validation.valid).toBe(false)
		expect(validation.errors.filter((error) => error === 'Duplicate rule id "dup"')).toHaveLength(1)
	})

	it('accepts an array-path conclusion read by an array-path premise', () => {
		const footgun = createLogicalDefinition('d', 'd', [
			createRule(
				'a',
				[createAtom('go', 'equals', true)],
				createAtom(['address', 'city'], 'equals', 'NYC'),
			),
			createRule(
				'b',
				[createAtom(['address', 'city'], 'equals', 'NYC')],
				createAtom('eligible', 'equals', true),
			),
		])
		// The engine resolves the key by `formatField` on both sides, so it reads this correctly.
		expect(reasoner.validate(footgun)).toEqual({ valid: true, errors: [], warnings: [] })
	})

	it('stays silent on the overlay mismatch for a clean (dotted-string-read) definition', () => {
		const clean = createLogicalDefinition('d', 'd', [
			createRule(
				'a',
				[createAtom('go', 'equals', true)],
				createAtom(['address', 'city'], 'equals', 'NYC'),
			),
			createRule(
				'b',
				[createAtom('address.city', 'equals', 'NYC')],
				createAtom('eligible', 'equals', true),
			),
		])
		expect(reasoner.validate(clean)).toEqual({ valid: true, errors: [], warnings: [] })
	})

	it('reports empty premises directly rather than as an overlay mismatch', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r1', [], createAtom('x', 'equals', 1)),
			derivationRule('r2', 'a', true, 'b'),
		])
		expect(reasoner.validate(definition).errors).toEqual(['Rule "r1" has no premises'])
	})

	it('keeps duplicate id errors isolated beside an array-path read', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('dup', [createAtom('go', 'equals', true)], createAtom(['x', 'y'], 'equals', 1)),
			createRule(
				'dup',
				[createAtom(['x', 'y'], 'equals', 1)],
				createAtom('eligible', 'equals', true),
			),
		])
		expect(reasoner.validate(definition).errors).toEqual(['Duplicate rule id "dup"'])
	})
})

describe('LogicalReasoner — forward chaining', () => {
	it('fires rules on met premises and skips unmet ones', () => {
		const definition = createLogicalDefinition('d', 'd', [
			derivationRule('activate', 'active', true, 'result'),
		])
		const met = expectLogical(reasoner.reason({ active: true }, definition))
		expect(met.reasoning).toBe('logical')
		expect(met.success).toBe(true)
		expect(met.conclusion).toBe('met')
		expect(met.count).toBe(1)

		const unmet = expectLogical(reasoner.reason({ active: false }, definition))
		expect(unmet.conclusion).toBe('unmet')
		expect(unmet.count).toBe(0)
	})

	it('counts every fired rule', () => {
		const definition = createLogicalDefinition('d', 'd', [
			derivationRule('r1', 'a', true, 'x'),
			derivationRule('r2', 'b', true, 'y'),
		])
		expect(expectLogical(reasoner.reason({ a: true, b: true }, definition)).count).toBe(2)
	})

	it('chains derived conclusions forward across subsequent passes', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule(
				'income',
				[createAtom('annualIncome', 'from', 50000)],
				createAtom('incomeOk', 'equals', true),
			),
			createRule(
				'credit',
				[createAtom('creditScore', 'from', 700)],
				createAtom('creditOk', 'equals', true),
			),
			createRule(
				'approve',
				[createAtom('incomeOk', 'equals', true), createAtom('creditOk', 'equals', true)],
				createAtom('approved', 'equals', true),
			),
		])
		const result = expectLogical(
			reasoner.reason({ annualIncome: 75000, creditScore: 720 }, definition),
		)
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(3)
	})

	it('chains a three-hop derivation a → b → c → d', () => {
		const definition = createLogicalDefinition('d', 'd', [
			derivationRule('ra', 'a', true, 'b'),
			derivationRule('rb', 'b', true, 'c'),
			derivationRule('rc', 'c', true, 'd'),
		])
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(3)
	})

	it('refuses at the depth cap instead of returning an unfinished derivation', () => {
		// The overlay snapshots per iteration, so depth 1 derives ONLY b; the final
		// re-evaluation then sees {a, b} — ra and rb fire, rc (needing c) reads unread.
		const definition = createLogicalDefinition(
			'd',
			'd',
			[
				derivationRule('ra', 'a', true, 'b'),
				derivationRule('rb', 'b', true, 'c'),
				derivationRule('rc', 'c', true, 'd'),
			],
			{ depth: 1 },
		)
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.trace).toEqual(['Rule "ra" derived: b=true (iteration 1)'])
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
		expect(result.count).toBe(2)
		expect(result.conclusion).toBe('unread')
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'depth', depth: 1 }])
	})

	it('derives nothing at depth 0 and refuses when derivations remain', () => {
		const chain = createLogicalDefinition(
			'd',
			'd',
			[
				derivationRule('ra', 'a', true, 'b'),
				derivationRule('rb', 'b', true, 'c'),
				derivationRule('rc', 'c', true, 'd'),
			],
			{ depth: 0 },
		)
		const truncated = expectLogical(reasoner.reason({ a: true }, chain))
		expect(truncated.trace).toEqual([])
		expect(truncated.count).toBe(1)
		expect(truncated.conclusion).toBe('unread')
		expect(truncated.refusals).toEqual([{ cause: 'depth', depth: 0 }])

		// A directly-satisfied rule still reads met, and its unwritten conclusion still refuses.
		const direct = createLogicalDefinition('d', 'd', [derivationRule('ra', 'a', true, 'b')], {
			depth: 0,
		})
		const satisfied = expectLogical(reasoner.reason({ a: true }, direct))
		expect(satisfied.trace).toEqual([])
		expect(satisfied.count).toBe(1)
		expect(satisfied.conclusion).toBe('unread')
		expect(satisfied.rules[0]?.state).toBe('met')
	})

	it('refuses a NaN conclusion to match validate', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('rn', [createAtom('x', 'equals', true)], createAtom('n', 'equals', Number.NaN)),
		])
		expect(reasoner.validate(definition).valid).toBe(false)
		const result = expectLogical(reasoner.reason({ x: true }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', rule: 'rn' }])
	})

	it('combines multiple premises on one rule with conjunction', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule(
				'both',
				[createAtom('a', 'equals', true), createAtom('b', 'equals', true)],
				createAtom('ok', 'equals', true),
			),
		])
		const result = expectLogical(reasoner.reason({ a: true, b: false }, definition))
		expect(result.conclusion).toBe('unmet')
		expect(result.count).toBe(0)
	})

	it('derives a dot-joined key from an array-path conclusion for dotted premises', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule(
				'flag',
				[createAtom('go', 'equals', true)],
				createAtom(['flags', 'ok'], 'equals', true),
			),
			createRule(
				'done',
				[createAtom('flags.ok', 'equals', true)],
				createAtom('done', 'equals', true),
			),
		])
		const result = expectLogical(reasoner.reason({ go: true }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(2)
		expect(result.trace).toContain('Rule "flag" derived: flags.ok=true (iteration 1)')
	})

	it('excludes disabled rules completely from rule results', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('off', [createAtom('a', 'equals', true)], createAtom('b', 'equals', true), {
				enabled: false,
			}),
		])
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.rules).toHaveLength(0)
		expect(result.conclusion).toBe('unmet')
		expect(result.trace).toContain('Skipped rule "off" (disabled)')
	})

	it('traces convergence — after firing once and when nothing fires at all', () => {
		const oneRule = createLogicalDefinition('d', 'd', [derivationRule('r1', 'a', true, 'b')])
		const firing = expectLogical(reasoner.reason({ a: true }, oneRule))
		expect(firing.trace.some((entry) => entry.includes('converged'))).toBe(true)

		const idle = expectLogical(reasoner.reason({}, oneRule))
		expect(idle.count).toBe(0)
		expect(idle.trace.some((entry) => entry.includes('converged'))).toBe(true)
	})

	it('exposes the rule-result shape (id / state / premises / checks) and no boolean twin', () => {
		const definition = createLogicalDefinition('d', 'd', [derivationRule('r1', 'a', true, 'b')])
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.rules).toHaveLength(1)
		expect(result.rules[0]).toEqual({
			id: 'r1',
			state: 'met',
			premises: ['met'],
			checks: [{ check: createCheck('a', 'equals', true), state: 'met', actual: true }],
		})
		expect(Object.hasOwn(requireValue(result.rules[0], 'missing rule result'), 'conclusion')).toBe(
			false,
		)
	})

	it('runs rules in ascending priority order — lower number first (trace-observable)', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r-low', [createAtom('x', 'equals', true)], createAtom('low', 'equals', true), {
				priority: 10,
			}),
			createRule('r-high', [createAtom('x', 'equals', true)], createAtom('high', 'equals', true), {
				priority: 1,
			}),
		])
		const result = expectLogical(reasoner.reason({ x: true }, definition))
		expect(result.count).toBe(2)
		const highAt = result.trace.findIndex((entry) => entry.includes('"r-high"'))
		const lowAt = result.trace.findIndex((entry) => entry.includes('"r-low"'))
		expect(highAt).toBeGreaterThanOrEqual(0)
		expect(highAt).toBeLessThan(lowAt)
	})

	it('sorts negative priority rules ahead of default-0 rules', () => {
		const definition = createLogicalDefinition('d', 'd', [
			derivationRule('r-default', 'x', true, 'a'),
			derivationRule('r-negative', 'x', true, 'b', { priority: -5 }),
		])
		const result = expectLogical(reasoner.reason({ x: true }, definition))
		const negativeAt = result.trace.findIndex((entry) => entry.includes('"r-negative"'))
		const defaultAt = result.trace.findIndex((entry) => entry.includes('"r-default"'))
		expect(negativeAt).toBeGreaterThanOrEqual(0)
		expect(negativeAt).toBeLessThan(defaultAt)
	})

	it('traces no rules defined and refuses on an empty rule set', () => {
		const definition = createLogicalDefinition('d', 'd', [])
		const result = expectLogical(reasoner.reason({}, definition))
		expect(reasoner.validate(definition).valid).toBe(false)
		expect(result.trace).toContain('No rules defined')
		expect(result.conclusion).toBe('unread')
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})
})

describe('LogicalReasoner — compound operators (eager evaluation)', () => {
	// One rule whose single premise is the given compound; conclusion `ok`.

	it('resolves and / or expressions over their operands', () => {
		const both = createCompoundDefinition(
			createCompound('and', [createAtom('a', 'equals', true), createAtom('b', 'equals', true)]),
		)
		expect(expectLogical(reasoner.reason({ a: true, b: true }, both)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ a: true, b: false }, both)).conclusion).toBe('unmet')

		const either = createCompoundDefinition(
			createCompound('or', [createAtom('a', 'equals', true), createAtom('b', 'equals', true)]),
		)
		expect(expectLogical(reasoner.reason({ a: false, b: true }, either)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ a: false, b: false }, either)).conclusion).toBe('unmet')
	})

	it('negates single-operand expressions with not and reads unread on other arities', () => {
		const negated = createCompoundDefinition(
			createCompound('not', [createAtom('a', 'equals', true)]),
		)
		expect(expectLogical(reasoner.reason({ a: false }, negated)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ a: true }, negated)).conclusion).toBe('unmet')

		const empty = createCompoundDefinition(createCompound('not', []))
		expect(expectLogical(reasoner.reason({}, empty)).conclusion).toBe('unread')
		const pair = createCompoundDefinition(
			createCompound('not', [createAtom('a', 'equals', true), createAtom('b', 'equals', true)]),
		)
		expect(expectLogical(reasoner.reason({ a: false, b: true }, pair)).conclusion).toBe('unread')
	})

	it('implies follows the material-implication truth table (vacuous truth included)', () => {
		const implication = createCompoundDefinition(
			createCompound('implies', [createAtom('p', 'equals', true), createAtom('q', 'equals', true)]),
		)
		expect(expectLogical(reasoner.reason({ p: true, q: true }, implication)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ p: false, q: false }, implication)).conclusion).toBe(
			'met',
		)
		expect(expectLogical(reasoner.reason({ p: true, q: false }, implication)).conclusion).toBe(
			'unmet',
		)
	})

	it('evaluates the exclusive-or truth table with xor', () => {
		const exclusive = createCompoundDefinition(
			createCompound('xor', [createAtom('p', 'equals', true), createAtom('q', 'equals', true)]),
		)
		expect(expectLogical(reasoner.reason({ p: true, q: false }, exclusive)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ p: false, q: true }, exclusive)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ p: true, q: true }, exclusive)).conclusion).toBe('unmet')
		expect(expectLogical(reasoner.reason({ p: false, q: false }, exclusive)).conclusion).toBe(
			'unmet',
		)
	})

	it('evaluates deeply nested compounds', () => {
		const nested = createCompoundDefinition(
			createCompound('and', [
				createCompound('or', [createAtom('a', 'equals', true), createAtom('b', 'equals', true)]),
				createCompound('not', [createAtom('c', 'equals', true)]),
			]),
		)
		expect(expectLogical(reasoner.reason({ a: true, b: false, c: false }, nested)).conclusion).toBe(
			'met',
		)
		expect(
			expectLogical(reasoner.reason({ a: false, b: false, c: false }, nested)).conclusion,
		).toBe('unmet')
	})
})

describe('LogicalReasoner — backward chaining', () => {
	it('proves a goal whose premise the subject satisfies', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[
				createRule(
					'adult',
					[createAtom('age', 'equals', 25)],
					createAtom('isAdult', 'equals', true),
				),
			],
			{ strategy: 'backward' },
		)
		expect(expectLogical(reasoner.reason({ age: 25 }, definition)).conclusion).toBe('met')
		expect(expectLogical(reasoner.reason({ age: 30 }, definition)).conclusion).toBe('unmet')
	})

	it('proves multiple independent rules', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[
				derivationRule('r1', 'a', true, 'x'),
				derivationRule('r2', 'b', true, 'y'),
				derivationRule('r3', 'c', true, 'z'),
			],
			{ strategy: 'backward' },
		)
		const result = expectLogical(reasoner.reason({ a: true, b: true, c: true }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(3)
	})

	it('chains a three-hop backward derivation from a single base fact', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[
				derivationRule('ra', 'a', true, 'b'),
				derivationRule('rb', 'b', true, 'c'),
				derivationRule('rc', 'c', true, 'd'),
			],
			{ strategy: 'backward' },
		)
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(3)
	})

	it('proves sub-goals recursively through rules declared after the goal', () => {
		// rc needs b, which only rb can derive — goal-driven search finds it.
		const definition = createLogicalDefinition(
			'd',
			'd',
			[derivationRule('rc', 'b', true, 'c'), derivationRule('rb', 'a', true, 'b')],
			{ strategy: 'backward' },
		)
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(2)
	})

	it('skips disabled rules (one result of two)', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[
				derivationRule('on', 'a', true, 'x'),
				derivationRule('off', 'a', true, 'y', { enabled: false }),
			],
			{ strategy: 'backward' },
		)
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.rules).toHaveLength(1)
		expect(result.trace).toContain('Skipped rule "off" (disabled)')
	})

	it('proves compound premises during backward chaining', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[
				createRule(
					'r1',
					[
						createCompound('and', [
							createAtom('a', 'equals', true),
							createCompound('or', [
								createAtom('b', 'equals', true),
								createAtom('c', 'equals', true),
							]),
						]),
					],
					createAtom('ok', 'equals', true),
				),
			],
			{ strategy: 'backward' },
		)
		expect(
			expectLogical(reasoner.reason({ a: true, b: false, c: true }, definition)).conclusion,
		).toBe('met')
		expect(
			expectLogical(reasoner.reason({ a: true, b: false, c: false }, definition)).conclusion,
		).toBe('unmet')
	})

	it('is CYCLE-SAFE — mutually recursive rules terminate', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[derivationRule('ra', 'a', true, 'b'), derivationRule('rb', 'b', true, 'a')],
			{ strategy: 'backward' },
		)
		const result = expectLogical(reasoner.reason({}, definition))
		expect(result.success).toBe(true)
		expect(result.conclusion).toBe('unmet')
	})

	it('traces each proof as an attempt, and each derivation the answer made', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[derivationRule('r1', 'a', true, 'b'), derivationRule('r2', 'z', true, 'y')],
			{ strategy: 'backward' },
		)
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.trace).toContain('Proof: rule "r1" established (depth 0)')
		expect(result.trace).toContain('Proof: rule "r2" not established (depth 0)')
		expect(result.trace).toContain('Rule "r1" derived: b=true (iteration 1)')
		expect(result.trace).toContain('Backward chaining converged at iteration 2')
	})

	it('fires empty-premises rules vacuously backward while forward reports them', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[createRule('vac', [], createAtom('v', 'equals', true))],
			{
				strategy: 'backward',
			},
		)
		const result = expectLogical(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', rule: 'vac' }])
		expect(result.conclusion).toBe('unread')
		expect(result.rules).toEqual([])
	})

	it('reports and excludes rules missing premises during backward chaining', () => {
		const result = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{ a: true },
				{
					reasoning: 'logical',
					id: 'd',
					name: 'd',
					strategy: 'backward',
					rules: [
						{ id: 'r1', name: 'r1', conclusion: createAtom('x', 'equals', true) },
						createRule('ok', [createAtom('a', 'equals', true)], createAtom('b', 'equals', true)),
					],
				},
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r1' }])
		// The valid sibling still proves; the malformed rule is absent from results.
		expect(result.rules.map((entry) => entry.id)).toEqual(['ok'])
		expect(result.count).toBe(1)
	})
})

describe('LogicalReasoner — degenerate rules & malformed shapes', () => {
	it('reports once and excludes premise-less rules in forward mode', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r1', [], createAtom('x', 'equals', true)),
		])
		const result = expectLogical(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r1' }])
		expect(result.rules).toHaveLength(0)
	})

	it('refuses duplicate-id runs while keeping the valid twin intact', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('dup', [], createAtom('x', 'equals', true)),
			derivationRule('dup', 'a', true, 'b'),
		])
		const result = expectLogical(reasoner.reason({ a: true }, definition))
		expect(result.rules.map((entry) => entry.state)).toEqual(['met'])
		expect(result.count).toBe(1)
		expect(result.refusals).toEqual([{ cause: 'definition', rule: 'dup' }])
	})

	it('reports and excludes conclusion-less rules in both strategies', () => {
		const malformed = {
			reasoning: 'logical',
			id: 'd',
			name: 'd',
			rules: [{ id: 'r1', name: 'r1', premises: [createAtom('a', 'equals', true)] }],
		}
		const forward = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{ a: true },
				{ ...malformed, strategy: 'forward' },
			]),
		)
		expect(forward.refusals).toEqual([{ cause: 'definition', rule: 'r1' }])

		const backward = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{ a: true },
				{ ...malformed, strategy: 'backward' },
			]),
		)
		expect(backward.refusals).toEqual([{ cause: 'definition', rule: 'r1' }])
	})

	it('throws coded ReasonError with context on MISMATCH reasoning', () => {
		const error = captureError(() =>
			reasoner.reason({}, createQuantitativeDefinition('other', 'Other', [])),
		)
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(error.message).toBe('Expected logical definition, got "quantitative"')
		expect(error.context).toEqual({ definition: 'other', reasoning: 'logical' })
	})

	it('returns a failure result rather than throwing on missing rules shape', () => {
		const result = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{},
				{ reasoning: 'logical', id: 'd', name: 'd', strategy: 'forward' },
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})
})

describe('LogicalReasoner — forward depth-boundary sweep (6-hop chain)', () => {
	// k0 → k1 → … → k6: one derivation hop per iteration, so N hops need N iterations.

	it('refuses at depth N-2 with k5 and k6 left unreached', () => {
		const result = runAtDepth(4)
		expect(result.trace).toContain('Rule "r4" derived: k4=true (iteration 4)')
		expect(result.trace.some((entry) => entry.includes('k5=true'))).toBe(false)
		expect(result.trace.some((entry) => entry.includes('k6='))).toBe(false)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
		// Final overlay {k0..k4} fires r1..r5; r6 (needs k5) reads unread.
		expect(result.count).toBe(5)
		expect(result.conclusion).toBe('unread')
		expect(result.refusals).toEqual([{ cause: 'depth', depth: 4 }])
	})

	it('refuses at depth N-1 when r6 requires unreached k6', () => {
		const result = runAtDepth(5)
		expect(result.trace).toContain('Rule "r5" derived: k5=true (iteration 5)')
		// The overlay stops at k5 — k6 is never derived as a fact…
		expect(result.trace.some((entry) => entry.includes('k6='))).toBe(false)
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(false)
		// …so although the final evaluation reads k5 and r6 reads met, the run has not settled.
		expect(result.count).toBe(6)
		expect(result.conclusion).toBe('unread')
		expect(result.refusals).toEqual([{ cause: 'depth', depth: 5 }])
	})

	it('derives the full chain and settles at exact depth N', () => {
		const result = runAtDepth(6)
		expect(result.trace).toContain('Rule "r6" derived: k6=true (iteration 6)')
		expect(result.trace).toContain('Forward chaining converged at iteration 7')
		expect(result.success).toBe(true)
		expect(result.count).toBe(6)
		expect(result.conclusion).toBe('met')
	})

	it('converges early at iteration 7 even with depth 50', () => {
		const result = runAtDepth(50)
		expect(result.trace).toContain('Rule "r6" derived: k6=true (iteration 6)')
		expect(result.trace).toContain('Forward chaining converged at iteration 7')
		expect(result.count).toBe(6)
		expect(result.conclusion).toBe('met')
	})
})

describe('LogicalReasoner — two rules concluding different values', () => {
	it('refuses in the first pass rather than oscillating until the depth cap', () => {
		// setX1/setX2 fire in one pass, each asserting its own `x`: nothing can settle that.
		const oscillating = createLogicalDefinition(
			'd',
			'd',
			[
				createRule('setX1', [createAtom('flag', 'equals', true)], createAtom('x', 'equals', 1)),
				createRule('setX2', [createAtom('flag', 'equals', true)], createAtom('x', 'equals', 2)),
			],
			{ depth: 50 },
		)
		const result = expectLogical(reasoner.reason({ flag: true }, oscillating))
		expect(result.trace.filter((entry) => entry.includes('derived: x=')).length).toBe(1)
		expect(result.refusals).toEqual([{ cause: 'conflict', rule: 'setX2', key: 'x', actual: 2 }])
		expect(result.success).toBe(false)
		expect(result.count).toBe(2)
		expect(result.conclusion).toBe('unread')
	})
})

describe('LogicalReasoner — large fixpoints', () => {
	it('converges a 100-rule interdependent chain at iteration 101', () => {
		const chain = sequence(100, 1).map((index) =>
			derivationRule(`r${index}`, `k${index - 1}`, true, `k${index}`),
		)
		const result = expectLogical(
			reasoner.reason({ k0: true }, createLogicalDefinition('d', 'd', chain, { depth: 200 })),
		)
		expect(result.trace).toContain('Forward chaining converged at iteration 101')
		expect(result.count).toBe(100)
		expect(result.conclusion).toBe('met')
		expect(result.success).toBe(true)
	})

	it('fires 100 independent rules from the base subject in one hop', () => {
		const wide = sequence(100, 1).map((index) =>
			derivationRule(`w${index}`, 'base', true, `d${index}`),
		)
		const result = expectLogical(
			reasoner.reason({ base: true }, createLogicalDefinition('d', 'd', wide)),
		)
		expect(result.count).toBe(100)
		expect(result.conclusion).toBe('met')
		expect(result.trace).toContain('Forward chaining converged at iteration 2')
	})
})

describe('LogicalReasoner — deep compound nesting', () => {
	// A 500-deep single-operand `and` chain around one atom — the eager evaluator
	// recurses one frame per level and returns (no stack overflow at this depth).
	const deeplyNested = sequence(500).reduce<Expression>(
		(inner) => createCompound('and', [inner]),
		createAtom('deep', 'equals', true),
	)
	const definition = createLogicalDefinition('d', 'd', [
		createRule('nest', [deeplyNested], createAtom('ok', 'equals', true)),
	])

	it('evaluates a 500-deep compound to its innermost atom (true branch)', () => {
		const result = expectLogical(reasoner.reason({ deep: true }, definition))
		expect(result.conclusion).toBe('met')
		expect(result.count).toBe(1)
	})

	it('evaluates a 500-deep compound to its innermost atom (false branch)', () => {
		const result = expectLogical(reasoner.reason({ deep: false }, definition))
		expect(result.conclusion).toBe('unmet')
		expect(result.count).toBe(0)
	})
})

describe('LogicalReasoner — empty premises read alike in both strategies', () => {
	it('excludes the same empty-premises rule with errors in both forward and backward', () => {
		const emptyRule = createRule('vac', [], createAtom('v', 'equals', true))

		const forward = expectLogical(
			reasoner.reason({}, createLogicalDefinition('d', 'd', [emptyRule])),
		)
		expect(forward.success).toBe(false)
		expect(forward.refusals).toEqual([{ cause: 'definition', rule: 'vac' }])
		expect(forward.rules).toEqual([])
		expect(forward.conclusion).toBe('unread')

		const backward = expectLogical(
			reasoner.reason({}, createLogicalDefinition('d', 'd', [emptyRule], { strategy: 'backward' })),
		)
		expect(backward.success).toBe(false)
		expect(backward.refusals).toEqual([{ cause: 'definition', rule: 'vac' }])
		expect(backward.conclusion).toBe('unread')
		expect(backward.rules).toEqual([])
	})
})

describe('LogicalReasoner — unicode & adversarial derived keys round-trip', () => {
	// Emoji, combining-sequence, NFC-labile, and DOTTED-string keys (TRICKY_KEYS[6..]) —
	// each concluded by one rule and read by a downstream rule. Object keys are NOT
	// normalized, so the exact string round-trips through the derived overlay.
	it.each([...TRICKY_KEYS.slice(6)])(
		'round-trips the derived key %j through a downstream premise',
		(key) => {
			const definition = createLogicalDefinition('d', 'd', [
				createRule('emit', [createAtom('go', 'equals', true)], createAtom(key, 'equals', true)),
				createRule('read', [createAtom(key, 'equals', true)], createAtom('done', 'equals', true)),
			])
			const result = expectLogical(reasoner.reason({ go: true }, definition))
			expect(result.conclusion).toBe('met')
			expect(result.count).toBe(2)
			expect(result.trace).toContain(`Rule "emit" derived: ${key}=true (iteration 1)`)
		},
	)
})

describe('LogicalReasoner — SameValueZero convergence on signed zero', () => {
	it('converges without oscillation after deriving +0 then -0 to one key', () => {
		// EXTREME_NUMBERS[0] = +0, [1] = -0. equalValues(+0, -0) is true, so the second
		// rule sees no change and the fixpoint settles (contrast the 1-vs-2 oscillation).
		const definition = createLogicalDefinition('d', 'd', [
			createRule(
				'setZero',
				[createAtom('go', 'equals', true)],
				createAtom('z', 'equals', EXTREME_NUMBERS[0]),
			),
			createRule(
				'setNegZero',
				[createAtom('go', 'equals', true)],
				createAtom('z', 'equals', EXTREME_NUMBERS[1]),
			),
		])
		const result = expectLogical(reasoner.reason({ go: true }, definition))
		expect(result.trace.filter((entry) => entry.includes('derived: z='))).toEqual([
			'Rule "setZero" derived: z=0 (iteration 1)',
		])
		expect(result.trace.some((entry) => entry.includes('converged'))).toBe(true)
		expect(result.success).toBe(true)
	})
})

describe('LogicalReasoner — backward long cycle terminates', () => {
	it('settles a 20-rule unseeded cycle as unmet without deriving', () => {
		// c_i needs k_{i+1} to conclude k_i, closing k1←k2←…←k20←k1 — unprovable, must not recurse forever.
		const cycle = sequence(20, 1).map((index) => {
			const next = (index % 20) + 1
			return createRule(
				`c${index}`,
				[createAtom(`k${next}`, 'equals', true)],
				createAtom(`k${index}`, 'equals', true),
			)
		})
		const result = expectLogical(
			reasoner.reason(
				{},
				createLogicalDefinition('d', 'd', cycle, { strategy: 'backward', depth: 30 }),
			),
		)
		expect(result.success).toBe(true)
		expect(result.conclusion).toBe('unmet')
		expect(result.count).toBe(0)
		expect(result.faults.map((fault) => fault.path)).toEqual([])

		const capped = expectLogical(
			reasoner.reason({}, createLogicalDefinition('d', 'd', cycle, { strategy: 'backward' })),
		)
		expect(capped.success).toBe(true)
		expect(capped.conclusion).toBe('unmet')
	})
})

describe('LogicalReasoner — priority extremes', () => {
	it('orders forward rule firing ascending across fractional and infinite priorities', () => {
		const definition = createLogicalDefinition('d', 'd', [
			derivationRule('rPosInf', 'x', true, 'a', { priority: Number.POSITIVE_INFINITY }),
			derivationRule('rNegInf', 'x', true, 'b', { priority: Number.NEGATIVE_INFINITY }),
			derivationRule('rZero', 'x', true, 'c'),
			derivationRule('rHalf', 'x', true, 'd', { priority: 1.5 }),
			derivationRule('rNegHalf', 'x', true, 'e', { priority: -1.5 }),
			derivationRule('rTwoHalf', 'x', true, 'f', { priority: 2.5 }),
		])
		const result = expectLogical(reasoner.reason({ x: true }, definition))
		const order = ['rNegInf', 'rNegHalf', 'rZero', 'rHalf', 'rTwoHalf', 'rPosInf'].map((id) =>
			result.trace.findIndex((entry) => entry.includes(`"${id}"`)),
		)
		expect(order.every((index) => index >= 0)).toBe(true)
		expect(order).toEqual([...order].sort((left, right) => left - right))
		expect(result.count).toBe(6)
	})

	it('keeps rules with NaN priority in the firing schedule', () => {
		const definition = createLogicalDefinition('d', 'd', [
			derivationRule('rNaN', 'x', true, 'a', { priority: Number.NaN }),
			derivationRule('rB', 'x', true, 'b'),
			derivationRule('rC', 'x', true, 'c'),
		])
		const result = expectLogical(reasoner.reason({ x: true }, definition))
		expect(result.success).toBe(true)
		expect(result.count).toBe(3)
		expect(result.trace.some((entry) => entry.includes('"rNaN"'))).toBe(true)
	})

	it('takes the conclusion from the last authored rule in backward mode regardless of priority', () => {
		// `provable` holds and `unprovable` does not. Authored order decides, so priority never does.

		// provable first (1.5) → unprovable is last → unmet.
		expect(computeBackwardConclusion(1.5, 2.5)).toBe('unmet')
		// provable last (2.5) → provable is last → met.
		expect(computeBackwardConclusion(2.5, 1.5)).toBe('unmet')
	})
})

describe('LogicalReasoner — backward depth-cap enforcement (sub-goal proving)', () => {
	// A 6-hop chain declared in REVERSE order (r6 first, needing k5, down to r1 needing k0).
	// `depth` counts the passes that derive something, as forward does, so the chain's order
	// decides nothing: only the proofs in the trace stop at the cap, and they answer nothing.

	it('refuses a 5-hop goal at insufficient depth 3', () => {
		const definition = createLogicalDefinition('d', 'd', buildBackwardChain(), {
			strategy: 'backward',
			depth: 3,
		})
		const result = expectLogical(reasoner.reason({ k0: true }, definition))
		expect(result.conclusion).toBe('unread')
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'depth', depth: 3 }])
		expect(result.trace).toContain('Proof: rule "r6" not established (depth 0)')
		expect(result.trace).toContain('Proof: stopped at "k2", depth 3')
		// r5 is proved once, under r6, so its one line carries the depth that proof reached.
		expect(
			result.trace.filter((entry) => entry.startsWith('Proof: rule "r5" not established')),
		).toHaveLength(1)
	})

	it('proves the 6-hop chain once depth covers it', () => {
		expect(readRuleApplied('r6', 10)).toBe('met')
		expect(readRuleApplied('r6', undefined)).toBe('met')
	})

	it('pins the exact off-by-one boundary — 3 hops settle at depth 3, 4 hops (and beyond) refuse (run twice, deep-equal)', () => {
		const first = computeDepthBoundary()
		const second = computeDepthBoundary()
		expect(first).toEqual(second)
		expect(first).toEqual([true, true, true, false, false, false])
	})
})

describe('LogicalReasoner — sparse compound operands', () => {
	it('refuses a sparse and expression because holes are unreadable', () => {
		// sparse(3, [[1, atom]]) leaves indices 0 and 2 as real holes, which array methods step over.
		const sparseOperands = sparse<Expression>(3, [[1, createAtom('a', 'equals', true)]])
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r1', [createCompound('and', sparseOperands)], createAtom('ok', 'equals', true)),
		])

		for (const a of [true, false]) {
			const result = expectLogical(reasoner.reason({ a }, definition))
			expect(result.conclusion).toBe('unread')
			expect(result.count).toBe(0)
			expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r1' }])
		}
	})
})

describe('LogicalReasoner — a rule that cannot run refuses before any rule runs', () => {
	const ok = createAtom('ok', 'equals', true)
	const cycle: Record<string, unknown> = { form: 'compound', operator: 'and' }
	cycle.operands = [cycle]

	it.each<readonly [string, unknown, object]>([
		['a null premise', { id: 'r', name: 'r', premises: [null], conclusion: ok }, { rule: 'r' }],
		[
			'premises that are no list',
			{ id: 'r', name: 'r', premises: 'ab', conclusion: ok },
			{ rule: 'r' },
		],
		[
			'an atom with no check',
			{ id: 'r', name: 'r', premises: [{ form: 'atom' }], conclusion: ok },
			{ rule: 'r' },
		],
		[
			'an unknown form',
			{ id: 'r', name: 'r', premises: [{ form: 'odd' }], conclusion: ok },
			{ rule: 'r' },
		],
		[
			'a premise that reaches itself',
			{ id: 'r', name: 'r', premises: [cycle], conclusion: ok },
			{ rule: 'r' },
		],
		[
			'a conclusion that reaches itself',
			{ id: 'r', name: 'r', premises: [ok], conclusion: cycle },
			{ rule: 'r' },
		],
		['no name', { id: 'r', premises: [ok], conclusion: ok }, { rule: 'r' }],
		['no id', { premises: [ok], conclusion: ok }, { index: 0 }],
	])('refuses malformed rule %s', (_label, rule, located) => {
		const definition = {
			reasoning: 'logical',
			id: 'd',
			name: 'd',
			strategy: 'forward',
			rules: [rule],
		}
		const result = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{}, definition]),
		)
		expect(result.refusals).toEqual([{ cause: 'definition', ...located }])
		expect(result.rules).toEqual([])
	})

	it.each<readonly [string, unknown, object]>([
		['an unknown comparison', 'zz', { cause: 'operator', operator: 'zz' }],
		['an ordering', 'above', { cause: 'definition' }],
		['a negation', 'not', { cause: 'definition' }],
		['no operator', undefined, { cause: 'definition' }],
	])('refuses a conclusion with %s asserting nothing', (_label, operator, refusal) => {
		const odd = invokeUnchecked<Expression>(undefined, createAtom, ['ok', operator, true])
		const premise = createAtom('age', 'from', 18)
		for (const conclusion of [odd, createCompound('and', [odd, createAtom('b', 'equals', 1)])]) {
			const definition = createLogicalDefinition('d', 'd', [createRule('r', [premise], conclusion)])
			const result = expectLogical(reasoner.reason({ age: 30 }, definition))
			expect(reasoner.validate(definition).valid).toBe(false)
			expect(result.refusals).toEqual([{ ...refusal, rule: 'r' }])
			expect(result.rules).toEqual([])
		}
	})

	it.each(['or', 'not', 'implies', 'xor'] as const)(
		'refuses a conclusion under "%s" asserting nothing',
		(operator) => {
			const conclusion = createCompound(operator, [createAtom('ok', 'equals', true)])
			const result = expectLogical(
				reasoner.reason(
					{ age: 30 },
					createLogicalDefinition('d', 'd', [
						createRule('r', [createAtom('age', 'from', 18)], conclusion),
					]),
				),
			)
			expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r' }])
		},
	)

	it.each<readonly [string, Expression]>([
		['at the top', createCompound('and', [])],
		['inside an "and"', createCompound('and', [ok, createCompound('and', [])])],
		[
			'two levels down',
			createCompound('and', [ok, createCompound('and', [ok, createCompound('and', [])])]),
		],
	])('refuses a conclusion asserting nothing %s', (_label, conclusion) => {
		for (const strategy of ['forward', 'backward'] as const) {
			const rule = createRule('r', [createAtom('age', 'from', 18)], conclusion)
			const definition = createLogicalDefinition('d', 'd', [rule], { strategy })
			const result = expectLogical(reasoner.reason({ age: 30 }, definition))
			expect(reasoner.validate(definition).valid).toBe(false)
			expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r' }])
			expect(result.rules).toEqual([])
		}
	})

	it.each(['and', 'or', 'not', 'implies', 'xor'] as const)(
		'refuses or bypasses an empty "%s" premise join',
		(operator) => {
			const met = createAtom('age', 'from', 18)
			const empty = createCompound(operator, [])
			const settled = createCompound('or', [met, createCompound('and', [met, empty])])
			for (const premise of [empty, createCompound('or', [met, empty]), settled]) {
				const definition = createLogicalDefinition('d', 'd', [createRule('r', [premise], ok)])
				const result = expectLogical(reasoner.reason({ age: 30 }, definition))
				expect(reasoner.validate(definition).valid).toBe(false)
				expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r' }])
				expect(result.rules).toEqual([])
			}
		},
	)

	it('evaluates a conclusion joining thousands of atoms with and', () => {
		const conclusion = deepCompound(10_000, createAtom('ok', 'equals', true))
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r', [createAtom('age', 'from', 18)], conclusion),
		])
		expect(reasoner.reason({ age: 30 }, definition).success).toBe(true)
	})

	it.each<readonly [string, Expression]>([
		['false', createAtom('ok', 'equals', false)],
		['an object', invokeUnchecked<Expression>(undefined, createAtom, ['ok', 'equals', {}])],
		['an array', invokeUnchecked<Expression>(undefined, createAtom, ['ok', 'equals', [1]])],
		['NaN', createAtom('ok', 'equals', Number.NaN)],
		[
			'two distinct values for the same key',
			createCompound('and', [createAtom('k', 'equals', 1), createAtom('k', 'equals', 2)]),
		],
		['a deep conclusion asserting false', deepCompound(10_000, createAtom('ok', 'equals', false))],
	])('refuses a conclusion asserting %s in forward and backward modes', (_label, conclusion) => {
		for (const strategy of ['forward', 'backward'] as const) {
			const rule = createRule('r', [createAtom('age', 'from', 18)], conclusion)
			const definition = createLogicalDefinition('d', 'd', [rule], { strategy })
			const result = expectLogical(reasoner.reason({ age: 30 }, definition))
			expect(reasoner.validate(definition).valid).toBe(false)
			expect(result.success).toBe(false)
			expect(result.conclusion).toBe('unread')
			expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r' }])
			expect(result.rules).toEqual([])
		}
	})

	it('admits a conclusion asserting the same value twice for one key', () => {
		const conclusion = createCompound('and', [
			createAtom('k', 'equals', 1),
			createAtom('k', 'equals', 1),
		])
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r', [createAtom('age', 'from', 18)], conclusion),
		])
		expect(reasoner.validate(definition).valid).toBe(true)
		const result = expectLogical(reasoner.reason({ age: 30 }, definition))
		expect(result.success).toBe(true)
		expect(result.conclusion).toBe('met')
	})

	it.each<readonly [string, Expression, Subject, CheckState, ReasonRefusal]>([
		[
			'empty any in settled or',
			createCompound('or', [createAtom('age', 'from', 18), createAtom('tier', 'any', [])]),
			{ age: 30 },
			'met',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'empty none in settled or',
			createCompound('or', [createAtom('age', 'from', 18), createAtom('tier', 'none', [])]),
			{ age: 30 },
			'met',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'invalid between bounds in settled or',
			createCompound('or', [createAtom('age', 'from', 18), createAtom('age', 'between', [10, 5])]),
			{ age: 30 },
			'met',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'invalid outside bounds in settled and',
			createCompound('and', [createAtom('age', 'from', 18), createAtom('age', 'outside', [10, 5])]),
			{ age: 10 },
			'unmet',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'wrong not arity in settled or',
			createCompound('or', [
				createAtom('age', 'from', 18),
				createCompound('not', [createAtom('a', 'equals', true), createAtom('b', 'equals', true)]),
			]),
			{ age: 30 },
			'met',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'wrong implies arity in settled and',
			createCompound('and', [
				createAtom('age', 'from', 18),
				createCompound('implies', [createAtom('a', 'equals', true)]),
			]),
			{ age: 10 },
			'unmet',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'unknown connective in settled or',
			createCompound('or', [
				createAtom('age', 'from', 18),
				invokeUnchecked<Expression>(undefined, createCompound, [
					'nand',
					[createAtom('a', 'equals', true), createAtom('b', 'equals', true)],
				]),
			]),
			{ age: 30 },
			'met',
			{ cause: 'definition', rule: 'r' },
		],
		[
			'unknown atom operator in settled or',
			createCompound('or', [
				createAtom('age', 'from', 18),
				invokeUnchecked<Expression>(undefined, createAtom, ['tier', 'odd', 1]),
			]),
			{ age: 30 },
			'met',
			{ cause: 'operator', rule: 'r', operator: 'odd' },
		],
	])(
		'refuses unread malformed premise %s in a settled rule while keeping the rule result',
		(_label, premise, subject, state, refusal) => {
			for (const strategy of ['forward', 'backward'] as const) {
				const definition = createLogicalDefinition('d', 'd', [createRule('r', [premise], ok)], {
					strategy,
				})
				expect(reasoner.validate(definition).valid).toBe(false)
				const result = expectLogical(reasoner.reason(subject, definition))
				expect(result.success).toBe(false)
				expect(result.conclusion).toBe('unread')
				expect(result.refusals).toEqual([refusal])
				expect(result.rules).toHaveLength(1)
				expect(result.rules[0]?.state).toBe(state)
			}
		},
	)

	it.each<readonly [string, unknown]>([
		['strategy', 'sideways'],
		['strategy', undefined],
		['depth', Number.NaN],
		['depth', Number.POSITIVE_INFINITY],
		['depth', '5'],
		['depth', null],
		['name', 7],
	])('refuses a logical definition whose %s is %o', (member, value) => {
		const definition = { ...createAdultDefinition('equals', true), [member]: value }
		const result = expectLogical(reasoner.reason({ age: 30 }, definition))
		expect(result.refusals).toEqual([{ cause: 'definition' }])
	})
})

describe('LogicalReasoner — sparse / junk rules array', () => {
	it('chains present entries in a sparse rules array and refuses', () => {
		const sparseRules = sparse<Rule>(3, [
			[0, derivationRule('r1', 'a', true, 'x1')],
			[2, derivationRule('r2', 'b', true, 'x2')],
		])
		const definition = createLogicalDefinition('d', 'd', sparseRules)

		const result = expectLogical(reasoner.reason({ a: true, b: true }, definition))
		expect(result.count).toBe(2)
		expect(result.conclusion).toBe('unread')
		expect(result.refusals).toEqual([{ cause: 'definition', index: 1 }])
	})

	it('evaluates usable rules without throwing when rules contains null', () => {
		const rules = [
			derivationRule('r1', 'a', true, 'x1'),
			null,
			derivationRule('r2', 'b', true, 'x2'),
		]
		const definition = {
			reasoning: 'logical' as const,
			id: 'd',
			name: 'd',
			rules,
			strategy: 'forward' as const,
		}

		const result = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{ a: true, b: true }, definition]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 1 }])
		expect(result.count).toBe(2)
		expect(result.conclusion).toBe('unread')
	})

	it('refuses cleanly without throwing under backward strategy when rules contains null', () => {
		const rules = [
			derivationRule('r1', 'a', true, 'x1'),
			null,
			derivationRule('r2', 'b', true, 'x2'),
		]
		const definition = {
			reasoning: 'logical' as const,
			id: 'd',
			name: 'd',
			rules,
			strategy: 'backward' as const,
		}

		const result = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [{ a: true, b: true }, definition]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 1 }])
		expect(result.count).toBe(2)
		expect(result.conclusion).toBe('unread')
	})
})

describe('LogicalReasoner — deep-but-safe compound evaluation', () => {
	it('evaluates a deepCompound(1000, atom) expression without error (true and false leaves, run twice)', () => {
		const trueFirst = evaluateDeepCompound(true)
		const trueSecond = evaluateDeepCompound(true)
		expect(trueFirst).toEqual(trueSecond)
		expect(trueFirst.conclusion).toBe('met')
		expect(trueFirst.count).toBe(1)

		const falseFirst = evaluateDeepCompound(false)
		const falseSecond = evaluateDeepCompound(false)
		expect(falseFirst).toEqual(falseSecond)
		expect(falseFirst.conclusion).toBe('unmet')
		expect(falseFirst.count).toBe(0)
	})
})

describe('LogicalReasoner — array-path conclusion vs array-path premise mismatch', () => {
	it('resolves an array-path premise from a flat derived key "flags.ok"', () => {
		// `flag` derives the FLAT overlay key 'flags.ok'; `read` reads the same path, and the
		// overlay answers it by that flat key, whichever form the path takes.
		const definition = createLogicalDefinition('d', 'd', [
			createRule(
				'flag',
				[createAtom('go', 'equals', true)],
				createAtom(['flags', 'ok'], 'equals', true),
			),
			createRule(
				'read',
				[createAtom(['flags', 'ok'], 'equals', true)],
				createAtom('done', 'equals', true),
			),
		])
		const result = expectLogical(reasoner.reason({ go: true }, definition))
		expect(result.trace).toContain('Rule "flag" derived: flags.ok=true (iteration 1)')
		expect(result.trace.some((entry) => entry.includes('done='))).toBe(true)
		expect(result.count).toBe(2)
		expect(result.conclusion).toBe('met')
	})
})

describe('LogicalReasoner — builder build() output passed to supports/validate/reason', () => {
	const definition = createLogicalDefinition('activation', 'Activation', [
		createRule(
			'activate',
			[createAtom('active', 'equals', true)],
			createAtom('result', 'equals', true),
		),
	])

	it('evaluates built definitions and subjects identically to inline equivalents', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's1', active: true }).build()

		expect(reasoner.supports(builtDefinition)).toBe(reasoner.supports(definition))
		expect(reasoner.validate(builtDefinition)).toEqual(reasoner.validate(definition))

		const plainResult = reasoner.reason({ active: true }, definition)
		const builtResult = reasoner.reason(builtSubject, builtDefinition)
		expect(builtResult).toEqual(plainResult)
		// Run twice — determinism.
		expect(reasoner.reason(builtSubject, builtDefinition)).toEqual(builtResult)
	})

	it('maps mixed plain and built subject payloads to positionally identical results', () => {
		const builtDefinition = createDefinitionBuilder(definition).build()
		const builtSubject = createSubjectBuilder({ id: 's2', active: false }).build()
		const subjects = [{ active: true }, builtSubject]
		const results = subjects.map((subject) => reasoner.reason(subject, builtDefinition))
		const expected = [
			reasoner.reason({ active: true }, definition),
			reasoner.reason(builtSubject, definition),
		]
		expect(results).toEqual(expected)
	})
})

describe.each(['forward', 'backward'] as const)(
	'LogicalReasoner — refusing what it cannot read (%s)',
	(strategy) => {
		const okay = createAtom('ok', 'equals', true)
		const age = createAtom('age', 'above', 18)
		const credit = createAtom('credit', 'above', 600)

		it('short-circuits and on a false operand without flagging unread operands', () => {
			const rules = [createRule('r', [createCompound('and', [age, credit])], okay)]
			const result = reasonRules({ age: 15 }, rules, strategy)
			expect(result.conclusion).toBe('unmet')
			expect(result.success).toBe(true)
			expect(result.refusals).toEqual([])
			expect(result.faults.map((fault) => fault.path)).toEqual([])
		})

		it('short-circuits or on a true operand without flagging unread operands', () => {
			const rules = [createRule('r', [createCompound('or', [age, credit])], okay)]
			const result = reasonRules({ age: 20 }, rules, strategy)
			expect(result.conclusion).toBe('met')
			expect(result.success).toBe(true)
			expect(result.faults.map((fault) => fault.path)).toEqual([])
		})

		it('refuses when the answer depends on an unread operand and names its field', () => {
			const rules = [createRule('r', [createCompound('and', [age, credit])], okay)]
			const result = reasonRules({ age: 20 }, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(result.success).toBe(false)
			expect(result.count).toBe(0)
			expect(result.refusals).toEqual([])
			expect(readFaultTexts(result)).toEqual(['credit: missing; expected number'])
			expect(result.faults.map((fault) => fault.path)).toEqual(['credit'])
		})

		it('refuses credit below 600 on missing credit rather than marking low', () => {
			const rules = [createRule('r', [createAtom('credit', 'below', 600)], okay)]
			const result = reasonRules({}, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([])
			expect(readFaultTexts(result)).toEqual(['credit: missing; expected number'])
			expect(result.faults.map((fault) => fault.path)).toEqual(['credit'])
		})

		it('keeps not over an unread field unread rather than met', () => {
			const rules = [createRule('r', [createCompound('not', [credit])], okay)]
			const result = reasonRules({}, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(result.faults.map((fault) => fault.path)).toEqual(['credit'])
		})

		it('reports a doubly read missing field once', () => {
			const rules = [
				createRule('a', [credit], createAtom('x', 'equals', true)),
				createRule('b', [credit], createAtom('y', 'equals', true)),
			]
			const result = reasonRules({}, rules, strategy)
			expect(result.refusals).toEqual([])
			expect(readFaultTexts(result)).toEqual(['credit: missing; expected number'])
			expect(result.faults.map((fault) => fault.path)).toEqual(['credit'])
		})

		it('defers fault attribution to the concluding rule when awaiting an unread conclusion', () => {
			const rules = [
				createRule('adult', [age], createAtom('adult', 'equals', true)),
				createRule('r', [createAtom('adult', 'equals', true)], okay),
			]
			const result = reasonRules({}, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(readFaultTexts(result)).toEqual(['age: missing; expected number'])
			expect(result.faults.map((fault) => fault.path)).toEqual(['age'])
		})

		it('prevents a subject from supplying a rule conclusion key', () => {
			const rules = [createRule('adult', [age], createAtom('adult', 'equals', true))]
			const result = reasonRules({ age: 15, adult: true }, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(result.success).toBe(false)
			expect(result.rules).toEqual([])
			expect(result.refusals).toEqual([{ cause: 'supplied', key: 'adult' }])
		})

		it('refuses a rule containing a wrong-arity connective as malformed', () => {
			const rules = [
				createRule(
					'r',
					[
						createCompound('not', [
							createAtom('a', 'equals', true),
							createAtom('b', 'equals', true),
						]),
					],
					okay,
				),
			]
			const result = reasonRules({ a: true, b: true }, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(result.refusals).toEqual([{ cause: 'definition', rule: 'r' }])
		})
	},
)

describe.each(['forward', 'backward'] as const)(
	'LogicalReasoner — closing conclusion keys (%s)',
	(strategy) => {
		const a = createAtom('a', 'equals', true)
		const b = createAtom('b', 'equals', true)
		const nb = createAtom('nb', 'equals', true)
		const nc = createAtom('nc', 'equals', true)

		it('defers negation evaluation until deriving rules finish', () => {
			// `nb` must not fire on the empty overlay and leave `nc` standing on it.
			const rules = [
				createRule('nb', [createCompound('not', [a])], nb),
				createRule('a', [createAtom('x', 'above', 1)], a),
				createRule('nc', [nb], nc),
			]
			const result = reasonRules({ x: 5 }, rules, strategy)
			const states = Object.fromEntries(result.rules.map((rule) => [rule.id, rule.state]))
			expect(states).toEqual({ nb: 'unmet', a: 'met', nc: 'unmet' })
			expect(result.success).toBe(true)
		})

		it('closes a key whose concluding rules all settled unmet so not over it reads met', () => {
			const rules = [
				createRule('a', [createAtom('x', 'above', 1)], a),
				createRule('nb', [createCompound('not', [a])], nb),
			]
			const result = reasonRules({ x: 0 }, rules, strategy)
			const states = Object.fromEntries(result.rules.map((rule) => [rule.id, rule.state]))
			expect(states).toEqual({ a: 'unmet', nb: 'met' })
			expect(result.success).toBe(true)
			expect(result.conclusion).toBe('met')
		})

		it('keeps a key and negations over it open while its concluding rule stays unread', () => {
			const rules = [
				createRule('a', [createAtom('x', 'above', 1)], a),
				createRule('nb', [createCompound('not', [a])], nb),
			]
			const result = reasonRules({}, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(readFaultTexts(result)).toEqual(['x: missing; expected number'])
			expect(result.faults.map((fault) => fault.path)).toEqual(['x'])
		})

		it('closes a positive self-waiting cycle as unmet', () => {
			const rules = [createRule('a', [b], a), createRule('b', [a], b)]
			const result = reasonRules({}, rules, strategy)
			expect(result.conclusion).toBe('unmet')
			expect(result.success).toBe(true)
			expect(result.faults.map((fault) => fault.path)).toEqual([])
		})

		it('refuses a cycle with a real missing leaf and names the leaf', () => {
			const rules = [
				createRule('a', [createCompound('and', [b, createAtom('x', 'above', 1)])], a),
				createRule('b', [a], b),
			]
			const result = reasonRules({}, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(readFaultTexts(result)).toEqual(['x: missing; expected number'])
			expect(result.faults.map((fault) => fault.path)).toEqual(['x'])
		})

		it('refuses ordering checks against a closed non-numeric key and names the rule', () => {
			const rules = [
				createRule('score', [createAtom('x', 'above', 1)], createAtom('score', 'equals', 10)),
				createRule('r', [createAtom('score', 'above', 5)], createAtom('ok', 'equals', true)),
			]
			const result = reasonRules({ x: 0 }, rules, strategy)
			expect(result.conclusion).toBe('unread')
			expect(result.success).toBe(false)
			expect(result.faults.map((fault) => fault.path)).toEqual([])
			expect(result.refusals).toEqual([
				{ cause: 'comparison', rule: 'r', operator: 'above', key: 'score' },
			])
		})

		it('evaluates ordering checks against derived values regardless of path', () => {
			const rules = [
				createRule('r', [createAtom('score', 'above', 5)], createAtom('ok', 'equals', true)),
				createRule('score', [createAtom('x', 'above', 1)], createAtom('score', 'equals', 5)),
			]
			const held = reasonRules({ x: 2 }, rules, strategy)
			expect(held.rules.find((rule) => rule.id === 'r')?.state).toBe('unmet')
			expect(held.success).toBe(true)
			const lower = [
				createRule('r', [createAtom('score', 'above', 4)], createAtom('ok', 'equals', true)),
				createRule('score', [createAtom('x', 'above', 1)], createAtom('score', 'equals', 5)),
			]
			const met = reasonRules({ x: 2 }, lower, strategy)
			expect(met.rules.find((rule) => rule.id === 'r')?.state).toBe('met')
		})

		it('records premise checks reading derived keys from the overlay', () => {
			const rules = [
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
				createRule('ok', [createAtom('adult', 'equals', true)], createAtom('ok', 'equals', true)),
			]
			const result = reasonRules({ age: 25 }, rules, strategy)
			expect(result.rules.map((rule) => rule.checks)).toEqual([
				[{ check: createCheck('age', 'from', 18), state: 'met', actual: 25 }],
				[{ check: createCheck('adult', 'equals', true), state: 'met', actual: true }],
			])
		})
	},
)

describe('LogicalReasoner — a cycle through negation', () => {
	const a = createAtom('a', 'equals', true)
	const b = createAtom('b', 'equals', true)
	const rules = [
		createRule('ra', [createCompound('not', [b])], a),
		createRule('rb', [createCompound('not', [a])], b),
	]

	it('names every key in a negative cycle during validation', () => {
		const validation = reasoner.validate(createLogicalDefinition('d', 'd', rules))
		expect(validation.valid).toBe(false)
		expect(validation.errors).toEqual(['Conclusions depend on their own negation: a, b'])
	})

	it('refuses a negative cycle in forward mode when validation was skipped', () => {
		const result = reasonRules({}, rules, 'forward')
		expect(result.conclusion).toBe('unread')
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([
			{ cause: 'order', rule: 'ra', key: 'a' },
			{ cause: 'order', rule: 'rb', key: 'b' },
		])
	})

	it('refuses a negative cycle in backward mode when validation was skipped', () => {
		const result = reasonRules({}, rules, 'backward')
		expect(result.conclusion).toBe('unread')
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual(reasonRules({}, rules, 'forward').refusals)
	})

	it('permits positive cycles and non-cyclic negations during validation', () => {
		const positive = [createRule('ra', [b], a), createRule('rb', [a], b)]
		const offCycle = [
			createRule('ra', [createAtom('x', 'above', 1)], a),
			createRule('rb', [createCompound('not', [a])], b),
		]
		expect(reasoner.validate(createLogicalDefinition('d', 'd', positive)).errors).toEqual([])
		expect(reasoner.validate(createLogicalDefinition('d', 'd', offCycle)).errors).toEqual([])
	})

	it('breaks a negative cycle when the participating rule is disabled', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('ra', [createCompound('not', [b])], a),
			createRule('rb', [createCompound('not', [a])], b, { enabled: false }),
		])
		expect(reasoner.validate(definition).valid).toBe(true)
	})
})

describe('LogicalReasoner — validate reads the expressions', () => {
	const premise = createAtom('a', 'equals', true)
	const okay = createAtom('ok', 'equals', true)
	const errorsOf = readRuleErrors

	it('permits only asserting expressions in rule conclusions', () => {
		expect(errorsOf(okay)).toEqual([])
		expect(errorsOf(createCompound('and', [okay, createAtom('x', 'equals', 1)]))).toEqual([])
		expect(errorsOf(createCompound('not', [okay]))).toEqual([
			'A conclusion may only join atoms with "and", not "not"',
		])
		expect(errorsOf(createCompound('or', [okay]))).toEqual([
			'A conclusion may only join atoms with "and", not "or"',
		])
		expect(errorsOf(createAtom('ok', 'equals', false))).toEqual([
			'Conclusion on "ok" may not assert false',
		])
		expect(errorsOf(createAtom('ok', 'above', 1))).toEqual([
			'Conclusion on "ok" must use "equals", not "above"',
		])
	})

	it('enforces connective arity in both directions', () => {
		expect(errorsOf(okay, [createCompound('and', [])])).toEqual(['Connective "and" has 0 operands'])
		expect(errorsOf(okay, [createCompound('not', [premise, premise])])).toEqual([
			'Connective "not" has 2 operands',
		])
		expect(errorsOf(okay, [createCompound('implies', [premise])])).toEqual([
			'Connective "implies" has 1 operands',
		])
	})

	it('requires check values compatible with the comparison operator', () => {
		expect(errorsOf(okay, [createAtom('a', 'above', '18')])).toEqual([
			'Check on "a": "above" needs a finite number',
		])
	})
})

describe('LogicalReasoner — both strategies compute one supported model', () => {
	const flag = createFlagAtom
	const not = createNegatedFlag
	const x = createAtom('x', 'above', 1)
	const y = createAtom('y', 'above', 1)
	const DEFINITIONS: ReadonlyArray<readonly [string, readonly Rule[]]> = [
		['one rule', [createFlagRule('a', 'a', [x])]],
		['a chain', [createFlagRule('a', 'a', [x]), createFlagRule('b', 'b', [flag('a')])]],
		[
			'a chain authored backwards',
			[createFlagRule('b', 'b', [flag('a')]), createFlagRule('a', 'a', [x])],
		],
		[
			'a negation read before its key derives',
			[
				createFlagRule('nb', 'nb', [not('a')]),
				createFlagRule('a', 'a', [x]),
				createFlagRule('nc', 'nc', [flag('nb')]),
			],
		],
		[
			'a positive cycle',
			[createFlagRule('a', 'a', [flag('b')]), createFlagRule('b', 'b', [flag('a')])],
		],
		[
			'a positive cycle with a real leaf',
			[
				createFlagRule('a', 'a', [createCompound('and', [flag('b'), x])]),
				createFlagRule('b', 'b', [flag('a')]),
			],
		],
		[
			'a negation over a positive cycle with a real leaf',
			[
				createFlagRule('a', 'a', [createCompound('and', [flag('b'), x])]),
				createFlagRule('b', 'b', [flag('a')]),
				createFlagRule('c', 'c', [not('a')]),
			],
		],
		[
			'a negation over a free positive cycle',
			[
				createFlagRule('a', 'a', [flag('b')]),
				createFlagRule('b', 'b', [flag('a')]),
				createFlagRule('c', 'c', [not('a')]),
			],
		],
		[
			'a rule standing on a negation over a cycle with a real leaf',
			[
				createFlagRule('a', 'a', [createCompound('and', [flag('b'), x])]),
				createFlagRule('b', 'b', [flag('a')]),
				createFlagRule('c', 'c', [not('a')]),
				createFlagRule('d', 'd', [flag('c')]),
			],
		],
		[
			'negations stacked on a free positive cycle',
			[
				createFlagRule('a', 'a', [flag('b')]),
				createFlagRule('b', 'b', [flag('a')]),
				createFlagRule('c', 'c', [not('a')]),
				createFlagRule('e', 'e', [not('c')]),
			],
		],
		[
			'an "or" over a cycle and a leaf',
			[
				createFlagRule('a', 'a', [createCompound('or', [flag('b'), x])]),
				createFlagRule('b', 'b', [flag('a')]),
			],
		],
		['two concluders, one key', [createFlagRule('a1', 'a', [x]), createFlagRule('a2', 'a', [y])]],
		[
			'two concluders read through a negation',
			[
				createFlagRule('a1', 'a', [x]),
				createFlagRule('a2', 'a', [y]),
				createFlagRule('b', 'b', [not('a')]),
			],
		],
		[
			'priorities against the authored order',
			[
				createRule('b', [flag('a')], flag('b'), { priority: 5 }),
				createRule('a', [x], flag('a'), { priority: 9 }),
				createRule('c', [not('b')], flag('c'), { priority: 1 }),
			],
		],
		[
			'an ordering on a derived value',
			[
				createRule('r', [createAtom('score', 'above', 5)], flag('ok')),
				createRule('score', [x], createAtom('score', 'equals', 5)),
			],
		],
		[
			'two concluders with different values, against the authored order',
			[
				createRule('ra', [x], createAtom('k', 'equals', 1), { priority: 1 }),
				createRule('rb', [y], createAtom('k', 'equals', 2), { priority: 0 }),
				createRule('rc', [createAtom('k', 'equals', 2)], flag('out'), { priority: -1 }),
			],
		],
		[
			'an implication over a conclusion',
			[
				createFlagRule('a', 'a', [x]),
				createFlagRule('b', 'b', [createCompound('implies', [flag('a'), y])]),
			],
		],
		[
			'a disabled concluder',
			[createRule('a', [x], flag('a'), { enabled: false }), createFlagRule('b', 'b', [not('a')])],
		],
		[
			'a key concluded twice, and read between the two',
			[
				createRule('ok', [createAtom('score', 'equals', 1)], flag('ok'), { priority: -10 }),
				createRule('low', [flag('bridge')], createAtom('score', 'equals', 1), { priority: 0 }),
				createRule('high', [x], createAtom('score', 'equals', 2), { priority: 1 }),
				createRule('bridge', [x], flag('bridge'), { priority: 2 }),
			],
		],
		[
			'a derived value an ordering cannot read',
			[
				createRule('score', [x], createAtom('score', 'equals', '30')),
				createRule('ok', [createAtom('score', 'above', 18)], flag('ok')),
				createRule('done', [x], flag('done')),
			],
		],
	]
	const SUBJECTS = [
		{},
		{ x: 5 },
		{ x: 0 },
		{ y: 5 },
		{ y: 0 },
		{ x: 5, y: 5 },
		{ x: 0, y: 0 },
		{ x: 'old' },
	]

	it.each(DEFINITIONS)('agrees on rules, conclusion, and faults for %s', (_name, rules) => {
		expect(reasoner.validate(createLogicalDefinition('d', 'd', rules)).valid).toBe(true)
		for (const subject of SUBJECTS) {
			const forward = reasonRules(subject, rules, 'forward')
			const backward = reasonRules(subject, rules, 'backward')
			expect(backward.rules).toEqual(forward.rules)
			expect(backward.conclusion).toBe(forward.conclusion)
			expect(backward.faults).toEqual(forward.faults)
			expect(backward.success).toBe(forward.success)
		}
	})
})

describe.each(['forward', 'backward'] as const)(
	'LogicalReasoner — a cycle closes first, and what reads it settles after (%s)',
	(strategy) => {
		const flag = createFlagAtom
		const not = createNegatedFlag

		it('closes a free cycle and evaluates stacked negations in order', () => {
			const rules = [
				createFlagRule('a', 'a', [flag('b')]),
				createFlagRule('b', 'b', [flag('a')]),
				createFlagRule('c', 'c', [not('a')]),
				createFlagRule('e', 'e', [not('c')]),
			]
			const result = reasonRules({}, rules, strategy)
			const states = Object.fromEntries(result.rules.map((rule) => [rule.id, rule.state]))
			expect(states).toEqual({ a: 'unmet', b: 'unmet', c: 'met', e: 'unmet' })
			expect(result.refusals).toEqual([])
		})

		it('blocks on a missing cycle leaf without deriving', () => {
			const rules = [
				createFlagRule('a', 'a', [createCompound('and', [flag('b'), createAtom('x', 'above', 1)])]),
				createFlagRule('b', 'b', [flag('a')]),
				createFlagRule('c', 'c', [not('a')]),
				createFlagRule('d', 'd', [flag('c')]),
			]
			const result = reasonRules({}, rules, strategy)
			expect(result.rules.map((rule) => rule.state)).toEqual([
				'unread',
				'unread',
				'unread',
				'unread',
			])
			expect(result.count).toBe(0)
			expect(readFaultTexts(result)).toEqual(['x: missing; expected number'])
		})
	},
)

describe.each(['forward', 'backward'] as const)(
	'LogicalReasoner — a key stays open while any rule concluding it could still fire (%s)',
	(strategy) => {
		const rules = [
			createFlagRule('a1', 'a', [createAtom('x', 'above', 1)]),
			createFlagRule('a2', 'a', [createAtom('y', 'above', 1)]),
			createFlagRule('b', 'b', [createNegatedFlag('a')]),
		]

		it('keeps negation unread when one concluder is unmet and another is unread', () => {
			const result = reasonRules({ x: 0 }, rules, strategy)
			expect(result.rules.map((rule) => rule.state)).toEqual(['unmet', 'unread', 'unread'])
			expect(result.count).toBe(0)
			expect(readFaultTexts(result)).toEqual(['y: missing; expected number'])
		})

		it('evaluates negation as met once both concluders settle unmet', () => {
			const result = reasonRules({ x: 0, y: 0 }, rules, strategy)
			expect(result.rules.map((rule) => rule.state)).toEqual(['unmet', 'unmet', 'met'])
			expect(result.success).toBe(true)
		})

		it('evaluates negation as unmet once either concluder derives', () => {
			const result = reasonRules({ x: 5 }, rules, strategy)
			expect(result.rules.map((rule) => rule.state)).toEqual(['met', 'unread', 'unmet'])
		})
	},
)

describe('LogicalReasoner — a heavily cross-read definition', () => {
	it('memoizes backward proofs per rule with many concluders on one key', () => {
		const rules = sequence(40).map((index) =>
			createFlagRule(`r${String(index)}`, 'k', [
				createFlagAtom('k'),
				createAtom(`x${String(index)}`, 'above', 1),
			]),
		)
		const backward = reasonRules({}, rules, 'backward')
		expect(backward.success).toBe(false)
		expect(backward.faults).toHaveLength(40)
		expect(backward.rules).toEqual(reasonRules({}, rules, 'forward').rules)
	})
})

describe('LogicalReasoner — an evaluator it was handed', () => {
	const rule = createFlagRule('r', 'ok', [createAtom('a', 'above', 1)])
	const definition = createLogicalDefinition('d', 'd', [rule])

	it('reads custom evaluators returning no state as unread', () => {
		const custom = invokeUnchecked<LogicalReasoner>(undefined, createLogicalReasoner, [
			{ evaluator: SILENT_EVALUATOR },
		])
		const result = expectLogical(custom.reason({ a: 5 }, definition))
		expect(result.conclusion).toBe('unread')
		expect(result.success).toBe(false)
		expect(result.count).toBe(0)
	})

	it('propagates unexpected throws from custom evaluators as refusals', () => {
		const custom = invokeUnchecked<LogicalReasoner>(undefined, createLogicalReasoner, [
			{ evaluator: THROWING_EVALUATOR },
		])
		const result = expectLogical(custom.reason({ a: 5 }, definition))
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'thrown', rule: 'r', message: 'boom' }])
		expect(result.rules).toEqual([{ id: 'r', state: 'unread', premises: ['unread'], checks: [] }])
	})

	it('refuses non-state evaluator answers without attributing input faults', () => {
		const custom = invokeUnchecked<LogicalReasoner>(undefined, createLogicalReasoner, [
			{ evaluator: SILENT_EVALUATOR },
		])
		const result = expectLogical(custom.reason({ a: 5 }, definition))
		expect(result.faults).toEqual([])
		expect(result.refusals).toEqual([
			{ cause: 'malformed', rule: 'r', operator: 'above', field: 'a' },
		])
	})

	it('isolates a throwing rule refusal while sibling rules still answer', () => {
		const custom = createLogicalReasoner({
			evaluator: {
				id: 'half',
				evaluate(check, subject) {
					if (check.field === 'a') throw new Error('boom')
					return createEvaluator().evaluate(check, subject)
				},
				batch: () => [],
			},
		})
		const both = createLogicalDefinition('d', 'd', [
			...definition.rules,
			createRule('s', [createAtom('b', 'above', 1)], createAtom('done', 'equals', true)),
		])
		const result = expectLogical(custom.reason({ a: 5, b: 5 }, both))
		expect(result.rules.map((entry) => entry.state)).toEqual(['unread', 'met'])
		expect(result.refusals).toEqual([{ cause: 'thrown', rule: 'r', message: 'boom' }])
		expect(result.conclusion).toBe('unread')
	})
})

describe('LogicalReasoner — a conclusion key named __proto__', () => {
	it('derives and reads as any other key', () => {
		const rules = [
			createFlagRule('w', '__proto__', [createAtom('x', 'above', 1)]),
			createFlagRule('r', 'ok', [createFlagAtom('__proto__')]),
		]
		const result = reasonRules({ x: 5 }, rules)
		expect(result.refusals).toEqual([])
		expect(result.conclusion).toBe('met')
	})
})

describe('LogicalReasoner — one key spelled two ways', () => {
	it('reads a dotted conclusion key from a nested subject object', () => {
		const rules = [
			createFlagRule('w', 'a.b', [createAtom('x', 'above', 1)]),
			createFlagRule('r', 'ok', [createFlagAtom(['a', 'b'])]),
		]
		const result = reasonRules({ x: 0, a: { b: true } }, rules)
		expect(result.refusals).toEqual([{ cause: 'supplied', key: 'a.b' }])
	})
})

describe('LogicalReasoner — validate takes anything', () => {
	it('never throws on what reaches it unchecked', () => {
		for (const junk of [null, undefined, 1, 'x', { reasoning: Symbol('s') }, Object.create(null)]) {
			const validation = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [
				junk,
			])
			expect(validation.valid).toBe(false)
			expect(validation.errors).toHaveLength(1)
		}
	})

	it('refuses a conclusion asserting the same key twice', () => {
		const twice = createCompound('and', [
			createAtom('k', 'equals', 1),
			createAtom('k', 'equals', 2),
		])
		expect(readRuleErrors(twice)).toEqual(['Conclusion asserts two values for "k"'])
	})

	it('warns when premises read raw or json fields at any depth', () => {
		const shape = objectShape({ loose: jsonShape() })
		const validation = reasoner.validate(
			createShapedDefinition(createAtom(['loose', 'x'], 'above', 1), shape),
		)
		expect(validation.valid).toBe(true)
		expect(validation.warnings).toEqual([
			'Field "loose.x" is read through a shape that types nothing',
		])
	})
})

describe('LogicalReasoner — the fault channel', () => {
	const rule = createRule(
		'r',
		[createAtom('credit', 'above', 600)],
		createAtom('ok', 'equals', true),
	)

	it('reports an absent field as a missing fault named by operator', () => {
		expect(reasonRules({}, [rule]).faults).toEqual([
			{ reason: 'missing', path: 'credit', expected: 'number' },
		])
	})

	it('reports a mismatched field type with a preview of the received value', () => {
		const result = reasonRules({ credit: '700' }, [rule])
		expect(result.faults).toEqual([
			{ reason: 'type', path: 'credit', expected: 'number', received: '"700"' },
		])
		expect(result.refusals).toEqual([])
		expect(readFaultTexts(result)).toEqual(['credit: type; expected number; received "700"'])
	})

	it('names the kind the expected value needs', () => {
		const word = createRule('r', [createAtom('a', 'equals', 'x')], createAtom('ok', 'equals', true))
		expect(reasonRules({}, [word]).faults).toEqual([
			{ reason: 'missing', path: 'a', expected: 'string' },
		])
		const mixed = createRule(
			'r',
			[createAtom('a', 'any', ['x', 1])],
			createAtom('ok', 'equals', true),
		)
		expect(reasonRules({}, [mixed]).faults).toEqual([
			{ reason: 'missing', path: 'a', expected: 'union' },
		])
	})

	it('carries input leaves only, transitively, and never a conclusion key', () => {
		const rules = [
			createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			createRule('r', [createAtom('adult', 'equals', true)], createAtom('ok', 'equals', true)),
		]
		expect(reasonRules({}, rules).faults).toEqual([
			{ reason: 'missing', path: 'age', expected: 'number' },
		])
	})

	it('leaves settled runs with empty refusals and faults', () => {
		const result = reasonRules({ credit: 700 }, [rule])
		expect(result).toMatchObject({ refusals: [], faults: [], repairs: [], defaulted: [] })
	})

	it('preserves the authored array path on fault records', () => {
		const nested = createRule(
			'r',
			[createAtom(['a', 'b'], 'above', 1)],
			createAtom('ok', 'equals', true),
		)
		expect(reasonRules({ a: {} }, [nested]).faults).toEqual([
			{ reason: 'missing', path: ['a', 'b'], expected: 'number' },
		])
	})
})

describe('LogicalReasoner — null is what says a thing does not apply', () => {
	const rules = [
		createRule(
			'r',
			[
				createCompound('and', [
					createAtom('spouse', 'not', null),
					createAtom('spouse', 'above', 0),
				]),
			],
			createAtom('ok', 'equals', true),
		),
	]

	it('settles on null without an invented default', () => {
		const result = reasonRules({ spouse: null }, rules)
		expect(result.conclusion).toBe('unmet')
		expect(result.success).toBe(true)
	})

	it('reads the number when there is one', () => {
		expect(reasonRules({ spouse: 5 }, rules).conclusion).toBe('met')
	})

	it('refuses an absent field rather than treating it as null', () => {
		expect(reasonRules({}, rules).conclusion).toBe('unread')
	})
})

describe('LogicalReasoner — validate reads the shape', () => {
	const okay = createAtom('ok', 'equals', true)
	const define = createShapedDefinition
	const shape = objectShape({
		age: numberShape(),
		state: literalShape(['FL', 'CA']),
		name: stringShape(),
		loose: jsonShape(),
	})

	it('accepts reads declared in shape with compatible expected values', () => {
		expect(reasoner.validate(define(createAtom('age', 'above', 18), shape))).toEqual({
			valid: true,
			errors: [],
			warnings: [],
		})
	})

	it('refuses undeclared typo fields during static validation', () => {
		expect(reasoner.validate(define(createAtom('agee', 'above', 18), shape)).errors).toEqual([
			'Field "agee" is read, and the shape does not declare it',
		])
	})

	it('allows undeclared conclusion keys and rejects declared duplicates', () => {
		const chain = createLogicalDefinition(
			'd',
			'd',
			[
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
				createRule('r', [createAtom('adult', 'equals', true)], okay),
			],
			{ shape },
		)
		expect(reasoner.validate(chain).errors).toEqual([])
		const declared = objectShape({ age: numberShape(), ok: booleanShape() })
		expect(reasoner.validate(define(createAtom('age', 'above', 18), declared)).errors).toEqual([
			'Shape declares conclusion "ok"',
		])
	})

	it('refuses expected values incompatible with the field shape', () => {
		expect(reasoner.validate(define(createAtom('age', 'equals', '18'), shape)).errors).toEqual([
			'Check on "age": "18" is not a value of this field',
		])
	})

	it('skips equality value checking for free text fields', () => {
		expect(reasoner.validate(define(createAtom('name', 'equals', 'Ann'), shape)).errors).toEqual([
			'Check on "name": a string compares only against a field that declares it as a literal',
		])
	})

	it('warns on json field reads while remaining valid', () => {
		const validation = reasoner.validate(define(createAtom('loose', 'above', 1), shape))
		expect(validation.valid).toBe(true)
		expect(validation.warnings).toEqual([
			'Field "loose" is read through a shape that types nothing',
		])
	})

	it('refuses regex patterns that fail JSON round-trip', () => {
		const patterned = objectShape({ age: numberShape(), code: stringShape({ pattern: /x/ }) })
		expect(reasoner.validate(define(createAtom('age', 'above', 1), patterned)).errors).toEqual([
			'Field "code" carries a pattern, which does not survive JSON',
		])
	})

	it('refuses invalid shape objects through the exact guard', () => {
		const definition = createLogicalDefinition('d', 'd', [createRule('r', [okay], okay)])
		const validation = invokeUnchecked<ReasonValidationResult>(reasoner, reasoner.validate, [
			{ ...definition, shape: { category: 'nope' } },
		])
		expect(validation.errors).toEqual(['Definition does not match the logical definition shape'])
	})
})

describe.each(['forward', 'backward'] as const)(
	'LogicalReasoner — a derived value a read cannot use (%s)',
	(strategy) => {
		const seed = createAtom('seed', 'equals', true)
		const score = createRule('score', [seed], createAtom('score', 'equals', '30'))
		const ok = createRule(
			'ok',
			[createAtom('score', 'above', 18)],
			createAtom('ok', 'equals', true),
		)
		const refusal = {
			cause: 'comparison',
			rule: 'ok',
			operator: 'above',
			key: 'score',
			actual: '30',
		}

		it('refuses, even with a later rule met', () => {
			const done = createRule('done', [seed], createAtom('done', 'equals', true))
			const result = reasonRules({ seed: true }, [score, ok, done], strategy)
			expect(result.rules.map((rule) => rule.state)).toEqual(['met', 'unread', 'met'])
			expect(result.success).toBe(false)
			expect(result.conclusion).toBe('unread')
			expect(result.refusals).toEqual([refusal])
		})

		it('refuses when the unread rule is the last', () => {
			const result = reasonRules({ seed: true }, [score, ok], strategy)
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([refusal])
		})

		it('names no input, because none is missing', () => {
			expect(reasonRules({ seed: true }, [score, ok], strategy).faults).toEqual([])
		})

		it('says a key that closed with no value apart from one that holds an unusable value', () => {
			const result = reasonRules({ seed: false }, [score, ok], strategy)
			expect(result.success).toBe(false)
			expect(result.rules.map((rule) => rule.state)).toEqual(['unmet', 'unread'])
			expect(result.refusals).toEqual([
				{ cause: 'comparison', rule: 'ok', operator: 'above', key: 'score' },
			])
		})

		it('reports unknown operators on both premises and conclusions as operator cause', () => {
			const input = reasonRules({ seed: true, a: 1 }, [score, createOddRule('a')], strategy)
			expect(input.faults).toEqual([])
			expect(input.refusals).toEqual([
				{ cause: 'operator', rule: 'odd', operator: 'odd', field: 'a' },
			])
			const derived = reasonRules({ seed: true }, [score, createOddRule('score')], strategy)
			expect(derived.refusals).toEqual([
				{ cause: 'operator', rule: 'odd', operator: 'odd', key: 'score' },
			])
		})
	},
)

describe('LogicalReasoner — one answer from either strategy', () => {
	it('refuses at the depth cap in both forward and backward modes', () => {
		const rules = [
			createRule('a', [createAtom('seed', 'equals', true)], createAtom('a', 'equals', true)),
			createRule('b', [createAtom('a', 'equals', true)], createAtom('b', 'equals', true)),
		]
		for (const order of [rules, [...rules].reverse()]) {
			for (const depth of [0, 1, 2, 3]) {
				const forward = expectLogical(
					reasoner.reason({ seed: true }, createLogicalDefinition('d', 'd', order, { depth })),
				)
				const backward = expectLogical(
					reasoner.reason(
						{ seed: true },
						createLogicalDefinition('d', 'd', order, { depth, strategy: 'backward' }),
					),
				)
				expect(backward.success).toBe(forward.success)
				expect(backward.success).toBe(depth >= 2)
				expect(backward.rules).toEqual(forward.rules)
				expect(backward.conclusion).toBe(forward.conclusion)
			}
		}
	})

	it('uses no more depth backward than forward when a long concluder precedes a short one', () => {
		const rules = [
			createRule('long', [createAtom('b', 'equals', true)], createAtom('goal', 'equals', true), {
				priority: 0,
			}),
			createRule('b', [createAtom('a', 'equals', true)], createAtom('b', 'equals', true)),
			createRule('a', [createAtom('seed', 'equals', true)], createAtom('a', 'equals', true)),
			createRule(
				'short',
				[createAtom('seed', 'equals', true)],
				createAtom('goal', 'equals', true),
				{
					priority: 1,
				},
			),
		]
		const definition = { depth: 3 }
		const forward = expectLogical(
			reasoner.reason({ seed: true }, createLogicalDefinition('d', 'd', rules, definition)),
		)
		const backward = expectLogical(
			reasoner.reason(
				{ seed: true },
				createLogicalDefinition('d', 'd', rules, { ...definition, strategy: 'backward' }),
			),
		)
		expect(forward.success).toBe(true)
		expect(backward.success).toBe(true)
		expect(backward.rules).toEqual(forward.rules)
	})

	it('preserves the answer without stack overflow on deep proofs', { timeout: 30_000 }, () => {
		// Reversed, so forward fires every rule in one pass and a proof walks all of them.
		const count = 16_000
		const rules = sequence(count, 1)
			.toReversed()
			.map((index) =>
				createRule(
					`r${String(index)}`,
					[
						createCompound('or', [
							createAtom(index === 1 ? 'seed' : `k${String(index - 1)}`, 'equals', true),
							createAtom('seed', 'equals', true),
						]),
					],
					createAtom(`k${String(index)}`, 'equals', true),
				),
			)
		const definition = createLogicalDefinition('d', 'd', rules, { depth: count })
		const forward = expectLogical(reasoner.reason({ seed: true }, definition))
		const backward = expectLogical(
			reasoner.reason({ seed: true }, { ...definition, strategy: 'backward' }),
		)
		expect(forward.count).toBe(count)
		expect(backward.refusals).toEqual([])
		expect(backward.success).toBe(true)
		expect(backward.count).toBe(count)
		expect(backward.rules).toEqual(forward.rules)
	})

	it.each([
		[
			'throws on its first read',
			(read: number) => {
				if (read === 1) throw new Error('first read failure')
				return { x: true }
			},
		],
		['answers differently by read', (read: number) => ({ x: read === 2 })],
		['answers the same each read', () => ({ x: true })],
	])('agrees across strategies when an evaluator %s', (_name, script) => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r', [createAtom('x', 'equals', true)], createAtom('a', 'equals', true)),
		])
		const forwardReads = createScriptedEvaluator(script)
		const backwardReads = createScriptedEvaluator(script)
		const forward = expectLogical(
			createLogicalReasoner({ evaluator: forwardReads }).reason({ x: true }, definition),
		)
		const backward = expectLogical(
			createLogicalReasoner({ evaluator: backwardReads }).reason(
				{ x: true },
				{ ...definition, strategy: 'backward' },
			),
		)
		expect(backward.success).toBe(forward.success)
		expect(backward.rules).toEqual(forward.rules)
		expect(backward.count).toBe(forward.count)
		expect(backward.refusals).toEqual(forward.refusals)
		expect(readAnswerLines(backward.trace)).toEqual(readAnswerLines(forward.trace))
		expect(backwardReads.reads.slice(0, forwardReads.reads.length)).toEqual(forwardReads.reads)
	})

	it('runs the proofs after the answer, so each proof line follows the answer lines', () => {
		const definition = createLogicalDefinition(
			'd',
			'd',
			[createRule('r', [createAtom('x', 'equals', true)], createAtom('a', 'equals', true))],
			{ strategy: 'backward' },
		)
		expect(expectLogical(reasoner.reason({ x: true }, definition)).trace).toEqual([
			'Rule "r" derived: a=true (iteration 1)',
			'Backward chaining converged at iteration 2',
			'Proof: rule "r" established (depth 0)',
		])
	})

	it('refuses when a rule negates its own conclusion', () => {
		const rule = createRule(
			'a',
			[createCompound('not', [createAtom('a', 'equals', true)])],
			createAtom('a', 'equals', true),
		)
		const backward = reasonRules({}, [rule], 'backward')
		expect(backward.rules.map((entry) => entry.state)).toEqual(['met'])
		expect(backward.refusals).toEqual([{ cause: 'order', rule: 'a', key: 'a' }])
		expect(backward.trace).toContain('Proof: rule "a" not established (depth 0)')
		expect(reasonRules({}, [rule], 'forward').refusals).toEqual(backward.refusals)
	})

	it('validates generated rule sets across valid and refused variants', () => {
		const valid = sequence(400, 1).filter(
			(seed) =>
				reasoner.validate(createLogicalDefinition('d', 'd', generateRuleSet(seededRandom(seed))))
					.valid,
		)
		expect(valid.length).toBeGreaterThan(200)
	})

	it.each(sequence(400, 1))(
		'agrees on generated rule set %i without succeeding alongside unread rules',
		(seed) => {
			const random = seededRandom(seed)
			const rules = generateRuleSet(random)
			const depth = pickOne(random, [1, 2, 10])
			const definition = createLogicalDefinition('d', 'd', rules, { depth })
			for (const subject of GENERATED_SUBJECTS) {
				const forward = expectLogical(reasoner.reason(subject, definition))
				const backward = expectLogical(
					reasoner.reason(subject, { ...definition, strategy: 'backward' }),
				)
				expect(backward.rules).toEqual(forward.rules)
				expect(backward.conclusion).toBe(forward.conclusion)
				expect(backward.faults).toEqual(forward.faults)
				expect(backward.success).toBe(forward.success)
				expect(backward.count).toBe(forward.count)
				expect(backward.refusals).toEqual(forward.refusals)
				expect(readAnswerLines(backward.trace)).toEqual(readAnswerLines(forward.trace))
				expect(forward.success && forward.rules.some((rule) => rule.state === 'unread')).toBe(false)
				expect(forward.success && forward.conclusion === 'unread').toBe(false)
			}
		},
	)

	it('contains late-throwing rule getters during backward proof setup inside attempt', () => {
		const reads = createRecorder<[]>()
		const first = createRule(
			'first',
			[createAtom('a', 'equals', 1)],
			createAtom('m', 'equals', true),
		)
		const second = Object.defineProperty(
			createRule('late', [createAtom('m', 'equals', true)], createAtom('k', 'equals', true), {
				name: 'Late',
			}),
			'priority',
			{
				get() {
					reads.handler()
					if (reads.count > 2) throw new Error('revoked during proof')
					return 1
				},
			},
		)
		const result = expectLogical(
			reasoner.reason(
				{ a: 1 },
				createLogicalDefinition('d', 'd', [first, second], { strategy: 'backward' }),
			),
		)
		expect(result.success).toBe(true)
		expect(result.trace.some((line) => line.startsWith('Proof: stopped:'))).toBe(true)
	})

	it('refuses malformed settled branches even when another branch leaves the rule unread', () => {
		const definition = createLogicalDefinition('d', 'd', [
			createRule(
				'r1',
				[
					createCompound('or', [createAtom('a', 'equals', 1), createAtom('c', 'any', [])]),
					createAtom('b', 'equals', 1),
				],
				createAtom('k', 'equals', true),
			),
		])
		const result = expectLogical(reasoner.reason({ a: 1 }, definition))
		expect(result.success).toBe(false)
		expect(result.faults.map((entry) => entry.path)).toContain('b')
		expect(result.refusals).toContainEqual({ cause: 'definition', rule: 'r1' })
	})

	it('refuses array-backed rules passed to reason() just as validate() refuses them', () => {
		const validRule = createRule(
			'r1',
			[createAtom('a', 'equals', 1)],
			createAtom('k', 'equals', true),
		)
		const arrayRule = Object.assign([], validRule)
		const result = expectLogical(
			invokeUnchecked<ReasonResult>(reasoner, reasoner.reason, [
				{ a: 1 },
				{ reasoning: 'logical', id: 'd', name: 'd', strategy: 'forward', rules: [arrayRule] },
			]),
		)
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'definition', index: 0 }])
	})
})

describe('LogicalReasoner — options & trace toggle', () => {
	it('rejects unknown option keys and malformed option values via resolveOptions', () => {
		expect(new LogicalReasoner(undefined).id).toBe('logical')
		expect(createLogicalReasoner({ id: 'custom-logical', trace: false }).id).toBe('custom-logical')

		for (const badOptions of [
			null,
			{ bogus: true },
			{ id: 123 },
			{ trace: 'false' },
			{ evaluator: {} },
			{ evaluator: { id: 'e' } },
			{ evaluator: [] },
		]) {
			const error = captureError(() =>
				invokeUnchecked<LogicalReasoner>(
					LogicalReasoner,
					(input: unknown) => Reflect.construct(LogicalReasoner, [input]),
					[badOptions],
				),
			)
			expect(isContractError(error)).toBe(true)
		}
	})

	it('accepts callable evaluators carrying EvaluatorInterface members', () => {
		const delegate = createEvaluator()
		const callable = new LogicalReasoner({
			evaluator: Object.assign(() => undefined, {
				id: 'callable-eval',
				evaluate: delegate.evaluate.bind(delegate),
				batch: delegate.batch.bind(delegate),
			}),
		})
		const definition = createLogicalDefinition('d', 'd', [
			createRule('r1', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
		])
		const result = expectLogical(callable.reason({ a: 1 }, definition))
		expect(result.success).toBe(true)
		expect(result.conclusion).toBe('met')
	})

	it('skips all trace entries when trace is false across forward, backward, and refused runs', () => {
		const traced = createLogicalReasoner({ trace: true })
		const untraced = createLogicalReasoner({ trace: false })
		const rich = createLogicalDefinition(
			'rich',
			'Rich',
			[
				createRule(
					'disabled',
					[createAtom('flag', 'equals', true)],
					createAtom('skip', 'equals', true),
					{
						enabled: false,
					},
				),
				createRule('seed', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
				createRule(
					'neg',
					[createAtom('banned', 'equals', true)],
					createAtom('blocked', 'equals', true),
				),
				createRule(
					'decision',
					[
						createAtom('adult', 'equals', true),
						createCompound('not', [createAtom('blocked', 'equals', true)]),
					],
					createAtom('eligible', 'equals', true),
				),
			],
			{
				shape: objectShape({
					age: numberShape(),
					tier: { category: 'optional', inner: stringShape() },
				}),
			},
		)

		const forwardSubject = { age: '21' }
		const tracedForward = expectLogical(traced.reason(forwardSubject, rich))
		const untracedForward = expectLogical(untraced.reason(forwardSubject, rich))
		expect(tracedForward.trace.length).toBeGreaterThan(0)
		expect(untracedForward.trace).toEqual([])
		expect({ ...untracedForward, trace: tracedForward.trace }).toEqual(tracedForward)

		const tracedBackward = expectLogical(
			traced.reason(forwardSubject, { ...rich, strategy: 'backward' }),
		)
		const untracedBackward = expectLogical(
			untraced.reason(forwardSubject, { ...rich, strategy: 'backward' }),
		)
		expect(tracedBackward.trace.some((line) => line.startsWith('Proof:'))).toBe(true)
		expect(untracedBackward.trace).toEqual([])
		expect({ ...untracedBackward, trace: tracedBackward.trace }).toEqual(tracedBackward)

		const emptyDef = createLogicalDefinition('empty', 'Empty', [])
		const tracedEmpty = expectLogical(traced.reason({}, emptyDef))
		const untracedEmpty = expectLogical(untraced.reason({}, emptyDef))
		expect(tracedEmpty.trace).toEqual(['No rules defined'])
		expect(untracedEmpty.trace).toEqual([])
		expect({ ...untracedEmpty, trace: tracedEmpty.trace }).toEqual(tracedEmpty)

		const depthDef = createLogicalDefinition(
			'deep',
			'Deep',
			[
				createRule('r1', [createAtom('x', 'equals', 1)], createAtom('k1', 'equals', true)),
				createRule('r2', [createAtom('k1', 'equals', true)], createAtom('k2', 'equals', true)),
			],
			{ depth: 1, strategy: 'backward' },
		)
		const tracedDepth = expectLogical(traced.reason({ x: 1 }, depthDef))
		const untracedDepth = expectLogical(untraced.reason({ x: 1 }, depthDef))
		expect(tracedDepth.trace.length).toBeGreaterThan(0)
		expect(untracedDepth.trace).toEqual([])
		expect({ ...untracedDepth, trace: tracedDepth.trace }).toEqual(tracedDepth)

		const frozenRich = deepFreeze(rich)
		expect(expectLogical(untraced.reason(forwardSubject, frozenRich)).trace).toEqual([])
		expect(expectLogical(untraced.reason(forwardSubject, frozenRich))).toEqual(untracedForward)

		for (const badDisabled of [
			{
				reasoning: 'logical',
				id: 'sym-disabled',
				name: 'Symbol Disabled',
				strategy: 'forward',
				rules: [
					createRule('active', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
					{
						id: Symbol('sym'),
						name: 'Disabled',
						enabled: false,
						premises: [createAtom('a', 'equals', 1)],
						conclusion: createAtom('m', 'equals', true),
					},
				],
			},
			createLogicalDefinition('null-proto-disabled', 'Null Proto Disabled', [
				createRule('active', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
				Object.assign(
					createRule(
						'placeholder',
						[createAtom('a', 'equals', 1)],
						createAtom('m', 'equals', true),
						{
							enabled: false,
						},
					),
					{ id: Object.freeze(Object.create(null)) },
				),
			]),
		]) {
			const mutableTraced = expectLogical(
				invokeUnchecked<ReasonResult>(traced, traced.reason, [{ a: 1 }, badDisabled]),
			)
			const mutableUntraced = expectLogical(
				invokeUnchecked<ReasonResult>(untraced, untraced.reason, [{ a: 1 }, badDisabled]),
			)
			expect(mutableUntraced.success).toBe(false)
			expect(mutableTraced.success).toBe(false)
			expect(mutableUntraced.refusals).toEqual(mutableTraced.refusals)
			expect(mutableUntraced.trace).toEqual([])

			const frozenBad = deepFreeze(badDisabled)
			const frozenTraced = expectLogical(
				invokeUnchecked<ReasonResult>(traced, traced.reason, [{ a: 1 }, frozenBad]),
			)
			const frozenUntraced = expectLogical(
				invokeUnchecked<ReasonResult>(untraced, untraced.reason, [{ a: 1 }, frozenBad]),
			)
			const frozenTracedAgain = expectLogical(
				invokeUnchecked<ReasonResult>(traced, traced.reason, [{ a: 1 }, frozenBad]),
			)
			const frozenUntracedAgain = expectLogical(
				invokeUnchecked<ReasonResult>(untraced, untraced.reason, [{ a: 1 }, frozenBad]),
			)
			expect(frozenTraced.refusals).toEqual(mutableTraced.refusals)
			expect(frozenUntraced.refusals).toEqual(mutableTraced.refusals)
			expect(frozenTracedAgain.refusals).toEqual(mutableTraced.refusals)
			expect(frozenUntracedAgain.refusals).toEqual(mutableTraced.refusals)
			expect(frozenUntraced.trace).toEqual([])
		}

		const throwingDisabled = createLogicalDefinition('throw-disabled', 'Throw Disabled', [
			Object.defineProperty(
				createRule('off', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true), {
					enabled: false,
				}),
				'id',
				{
					enumerable: true,
					get() {
						throw new Error('disabled id failed')
					},
				},
			),
		])
		const thrownTraced = expectLogical(traced.reason({ a: 1 }, throwingDisabled))
		const thrownUntraced = expectLogical(untraced.reason({ a: 1 }, throwingDisabled))
		expect(thrownTraced.success).toBe(false)
		expect(thrownUntraced.success).toBe(false)
		expect(thrownUntraced.refusals).toEqual(thrownTraced.refusals)
		expect(thrownUntraced.refusals).toEqual([
			{ cause: 'thrown', index: 0, message: 'disabled id failed' },
		])
		expect(thrownUntraced.trace).toEqual([])
	})
})

describe('LogicalReasoner — closed-world closure, free cycles & stratification', () => {
	it('unblocks not(k = true) only when every concluder of k settles unmet', () => {
		const definition = createLogicalDefinition('close-gate', 'Close Gate', [
			createRule('k1', [createAtom('x', 'equals', 1)], createAtom('k', 'equals', true)),
			createRule('k2', [createAtom('y', 'equals', 1)], createAtom('k', 'equals', true)),
			createRule(
				'wait',
				[createCompound('not', [createAtom('k', 'equals', true)])],
				createAtom('after', 'equals', true),
			),
		])

		const derived = expectLogical(reasoner.reason({ x: 0, y: 1 }, definition))
		expect(derived.success).toBe(true)
		expect(derived.conclusion).toBe('unmet')

		const blocked = expectLogical(reasoner.reason({ x: 0 }, definition))
		expect(blocked.success).toBe(false)
		expect(blocked.conclusion).toBe('unread')
		expect(blocked.faults.map((entry) => entry.path)).toEqual(['y'])

		const closed = expectLogical(reasoner.reason({ x: 0, y: 0 }, definition))
		expect(closed.success).toBe(true)
		expect(closed.conclusion).toBe('met')
		expect(closed.count).toBe(1)
	})

	it('wakes only subscriber rules on chained derivation rather than rescanning unrelated rules', () => {
		const reads = createRecorder<[unknown]>()
		const delegate = createEvaluator()
		const spyReasoner = createLogicalReasoner({
			evaluator: {
				id: 'spy',
				evaluate(check, subject) {
					if (typeof check.field === 'string' && check.field.startsWith('u')) {
						reads.handler(check.field)
					}
					return delegate.evaluate(check, subject)
				},
				batch: delegate.batch.bind(delegate),
			},
		})
		const unrelated = sequence(40).map((index) =>
			createRule(
				`u-${index}`,
				[createAtom(`u${index}`, 'equals', true)],
				createAtom(`o${index}`, 'equals', true),
			),
		)
		const chain = sequence(10).map((index) =>
			createRule(
				`hop-${index}`,
				[
					index === 0
						? createAtom('seed', 'equals', true)
						: createAtom(`h${index - 1}`, 'equals', true),
				],
				createAtom(`h${index}`, 'equals', true),
			),
		)
		const subject = Object.fromEntries([
			['seed', true],
			...sequence(40).map((index): readonly [string, boolean] => [`u${index}`, true]),
		])
		const result = expectLogical(
			spyReasoner.reason(
				subject,
				createLogicalDefinition('wake', 'Wake', [...unrelated, ...chain]),
			),
		)
		expect(result.success).toBe(true)
		expect(result.count).toBe(50)
		// 40 unrelated rules read once in pass 1 (+ twice in final RuleResult formatting), never across 10 chain passes.
		expect(reads.count).toBe(120)
	})

	it('closes unblocked free cycles via #findFreeKeys while keeping input-blocked cycles open', () => {
		const definition = createLogicalDefinition('cycles', 'Cycles', [
			createRule(
				'blocked-1',
				[createAtom('blockedB', 'equals', true), createAtom('missingInput', 'equals', 1)],
				createAtom('blockedA', 'equals', true),
			),
			createRule(
				'blocked-2',
				[createAtom('blockedA', 'equals', true)],
				createAtom('blockedB', 'equals', true),
			),
			createRule(
				'free-1',
				[createAtom('freeB', 'equals', true)],
				createAtom('freeA', 'equals', true),
			),
			createRule(
				'free-2',
				[createAtom('freeA', 'equals', true)],
				createAtom('freeB', 'equals', true),
			),
			createRule(
				'after-free',
				[createCompound('not', [createAtom('freeA', 'equals', true)])],
				createAtom('freeClosed', 'equals', true),
			),
		])

		const result = expectLogical(reasoner.reason({}, definition))
		expect(result.success).toBe(false)
		expect(result.faults.map((entry) => entry.path)).toEqual(['missingInput'])
		expect(result.rules.find((entry) => entry.id === 'after-free')?.state).toBe('met')
		expect(result.rules.find((entry) => entry.id === 'blocked-1')?.state).toBe('unread')

		const pureFree = createLogicalDefinition('pure-free', 'Pure Free', [
			createRule('free-1', [createAtom('b', 'equals', true)], createAtom('a', 'equals', true)),
			createRule('free-2', [createAtom('a', 'equals', true)], createAtom('b', 'equals', true)),
			createRule(
				'after',
				[createCompound('not', [createAtom('a', 'equals', true)])],
				createAtom('done', 'equals', true),
			),
		])
		const settled = expectLogical(reasoner.reason({}, pureFree))
		expect(settled.success).toBe(true)
		expect(settled.conclusion).toBe('met')
	})

	it('refuses order retraction on delayed closed-read wakeup and conflict alongside mid-pass faults', () => {
		const delayedOrder = createLogicalDefinition('delayed-order', 'Delayed Order', [
			createRule(
				'r-or',
				[
					createCompound('or', [
						createAtom('x', 'equals', 1),
						createCompound('not', [createAtom('k', 'equals', true)]),
					]),
				],
				createAtom('m', 'equals', true),
			),
			createRule(
				'r-k',
				[createCompound('not', [createAtom('b', 'equals', true)])],
				createAtom('k', 'equals', true),
			),
			createRule('r-b', [createAtom('k', 'equals', true)], createAtom('b', 'equals', true)),
		])
		const orderResult = expectLogical(reasoner.reason({ x: 1 }, delayedOrder))
		expect(orderResult.success).toBe(false)
		expect(orderResult.refusals).toEqual([{ cause: 'order', rule: 'r-k', key: 'k' }])

		const midPassConflict = createLogicalDefinition('mid-conflict', 'Mid Conflict', [
			createRule('c1', [createAtom('a', 'equals', 1)], createAtom('out', 'equals', 'yes'), {
				priority: 1,
			}),
			createRule('c2', [createAtom('a', 'equals', 1)], createAtom('out', 'equals', 'no'), {
				priority: 2,
			}),
			createRule(
				'downstream',
				[createAtom('out', 'equals', 'yes'), createAtom('missingAfter', 'equals', 1)],
				createAtom('done', 'equals', true),
				{ priority: 3 },
			),
		])
		const conflictResult = expectLogical(reasoner.reason({ a: 1 }, midPassConflict))
		expect(conflictResult.success).toBe(false)
		expect(conflictResult.refusals).toEqual([
			{ cause: 'conflict', rule: 'c2', key: 'out', actual: 'no' },
		])
		expect(conflictResult.faults.map((entry) => entry.path)).toEqual(['missingAfter'])
	})
})

describe('LogicalReasoner — deep-frozen plan & validation caching (C4)', () => {
	it('caches validation and static topology plans for 500-rule deep-frozen definitions', () => {
		const rules = sequence(500).map((index) =>
			createRule(
				`r-${index}`,
				[
					index === 0
						? createAtom('seed', 'equals', true)
						: createAtom(`k${index - 1}`, 'equals', true),
				],
				createAtom(`k${index}`, 'equals', true),
			),
		)
		const mutableDef = createLogicalDefinition('chain-500', 'Chain 500', rules, { depth: 600 })
		const frozenDef = deepFreeze(
			createLogicalDefinition('chain-500', 'Chain 500', rules, { depth: 600 }),
		)

		const coldStart = performance.now()
		const cold = reasoner.validate(frozenDef)
		const coldMs = performance.now() - coldStart
		const expected = reasoner.validate(mutableDef)
		expect(cold).toEqual(expected)
		expect(cold.valid).toBe(true)
		expect(Object.isFrozen(cold)).toBe(true)
		expect(Object.isFrozen(cold.errors)).toBe(true)
		expect(Object.isFrozen(cold.warnings)).toBe(true)

		const warmStart = performance.now()
		for (let iteration = 0; iteration < 50; iteration += 1) {
			expect(reasoner.validate(frozenDef)).toBe(cold)
		}
		const warmMs = performance.now() - warmStart
		expect(warmMs).toBeLessThan(Math.max(coldMs * 2, 10))

		const frozenTrue = expectLogical(reasoner.reason({ seed: true }, frozenDef))
		const frozenFalse = expectLogical(reasoner.reason({ seed: false }, frozenDef))
		const mutableTrue = expectLogical(reasoner.reason({ seed: true }, mutableDef))
		const mutableFalse = expectLogical(reasoner.reason({ seed: false }, mutableDef))
		expect(frozenTrue).toEqual(mutableTrue)
		expect(frozenTrue.success).toBe(true)
		expect(frozenTrue.count).toBe(500)
		expect(frozenFalse).toEqual(mutableFalse)
		expect(frozenFalse.success).toBe(true)
		expect(frozenFalse.count).toBe(0)
	})

	it('never caches mutable, shallow-frozen, or getter-backed definitions across calls', () => {
		const mutableRules = [
			createRule('r1', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
		]
		const mutableDef = createLogicalDefinition('mut', 'Mutable', mutableRules)
		expect(reasoner.validate(mutableDef).valid).toBe(true)
		expect(expectLogical(reasoner.reason({ a: 1 }, mutableDef)).conclusion).toBe('met')

		mutableRules.push(
			createRule('r1', [createAtom('a', 'equals', 2)], createAtom('m', 'equals', true)),
		)
		const afterMutableValidate = reasoner.validate(mutableDef)
		expect(afterMutableValidate.valid).toBe(false)
		expect(afterMutableValidate.errors).toContain('Duplicate rule id "r1"')
		const afterMutableReason = expectLogical(reasoner.reason({ a: 1 }, mutableDef))
		expect(afterMutableReason.rules).toHaveLength(2)
		expect(afterMutableReason.conclusion).toBe('unmet')

		const shallowRules = [
			createRule('s1', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
		]
		const shallowDef = Object.freeze(createLogicalDefinition('shallow', 'Shallow', shallowRules))
		const beforeShallow = reasoner.validate(shallowDef)
		expect(beforeShallow.valid).toBe(true)
		shallowRules.length = 0
		const afterShallow = reasoner.validate(shallowDef)
		expect(afterShallow).not.toBe(beforeShallow)
		expect(afterShallow.valid).toBe(false)
		expect(afterShallow.errors).toContain('Definition must have at least one rule')
		const shallowReason = expectLogical(reasoner.reason({ a: 1 }, shallowDef))
		expect(shallowReason.success).toBe(false)
		expect(shallowReason.refusals).toEqual([{ cause: 'definition' }])

		const getterReads = createRecorder<[]>()
		const wrappedRule = Object.defineProperty(
			createRule('g1', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
			'priority',
			{
				enumerable: true,
				get() {
					getterReads.handler()
					return 1
				},
			},
		)
		Object.freeze(wrappedRule)
		const getterDef = Object.freeze(
			createLogicalDefinition('getter-def', 'Getter Def', Object.freeze([wrappedRule])),
		)
		const firstGetterVal = reasoner.validate(getterDef)
		const secondGetterVal = reasoner.validate(getterDef)
		expect(secondGetterVal).not.toBe(firstGetterVal)
		expectLogical(reasoner.reason({ a: 1 }, getterDef))
		const readsAfterOne = getterReads.count
		expectLogical(reasoner.reason({ a: 1 }, getterDef))
		expect(getterReads.count).toBeGreaterThan(readsAfterOne)

		class SubclassArray extends Array<Rule> {}
		const subclassRule = deepFreeze(
			createRule('sub1', [createAtom('a', 'equals', 1)], createAtom('k', 'equals', true)),
		)
		const subclassRules = Object.freeze(new SubclassArray(subclassRule))
		const subclassDef = Object.freeze(
			createLogicalDefinition('sub', 'Subclass Array', subclassRules),
		)
		const firstSubVal = reasoner.validate(subclassDef)
		const subReasonResult = expectLogical(reasoner.reason({ a: 1 }, subclassDef))
		const secondSubVal = reasoner.validate(subclassDef)
		expect(firstSubVal.valid).toBe(true)
		expect(secondSubVal).not.toBe(firstSubVal)
		expect(subReasonResult.success).toBe(true)
		expect(subReasonResult.conclusion).toBe('met')
	})

	it('populates frozen null-prototype derived facts on met runs and empty frozen derived on refused or unmet runs', () => {
		const definition = createLogicalDefinition('derived-test', 'Derived Test', [
			createRule('r1', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			createRule(
				'r2',
				[createAtom('adult', 'equals', true), createAtom('vip', 'equals', true)],
				createAtom('tier', 'equals', 'gold'),
			),
			createRule('r3', [createAtom('age', 'from', 65)], createAtom('senior', 'equals', true)),
			createRule(
				'proto',
				[createAtom('age', 'from', 18)],
				createAtom(['__proto__', 'flag'], 'equals', 'safe'),
			),
		])

		const metResult = expectLogical(reasoner.reason({ age: 30, vip: true }, definition))
		expect(metResult.success).toBe(true)
		expect(metResult.derived).toEqual({ adult: true, tier: 'gold', '__proto__.flag': 'safe' })
		expect(Object.isFrozen(metResult.derived)).toBe(true)
		expect(Object.getPrototypeOf(metResult.derived)).toBeNull()
		expect(metResult.derived?.['adult']).toBe(true)
		expect(metResult.derived?.['tier']).toBe('gold')
		expect(metResult.derived?.['senior']).toBeUndefined()
		expect(Object.hasOwn(Object.prototype, 'flag')).toBe(false)
		expect(isLogicalResult(metResult)).toBe(true)
		expect(logicalResultContract.is(projectResult(metResult))).toBe(true)

		const unreadResult = expectLogical(reasoner.reason({}, definition))
		expect(unreadResult.success).toBe(false)
		expect(unreadResult.derived).toEqual({})
		expect(Object.isFrozen(unreadResult.derived)).toBe(true)
		expect(Object.getPrototypeOf(unreadResult.derived)).toBeNull()
		expect(isLogicalResult(unreadResult)).toBe(true)
		expect(logicalResultContract.is(projectResult(unreadResult))).toBe(true)
	})

	it('closes underived conclusion keys as met on not true and unmet on equals false', () => {
		const definition = createLogicalDefinition('closed-not-true', 'Closed Not True', [
			createRule(
				'first',
				[createAtom('flag', 'equals', true)],
				createAtom('blocked', 'equals', true),
			),
			createRule(
				'uses-not-true',
				[createAtom('blocked', 'not', true)],
				createAtom('allowed', 'equals', true),
			),
			createRule(
				'uses-equals-false',
				[createAtom('blocked', 'equals', false)],
				createAtom('never', 'equals', true),
			),
		])

		const closedResult = expectLogical(reasoner.reason({ flag: false }, definition))
		expect(closedResult.success).toBe(true)
		expect(closedResult.derived).toEqual({ allowed: true })
		expect(closedResult.rules.find((rule) => rule.id === 'uses-not-true')?.state).toBe('met')
		expect(closedResult.rules.find((rule) => rule.id === 'uses-equals-false')?.state).toBe('unmet')
	})

	it('emits soft validation warnings on concluded-key equals false and primitive type mismatches without failing valid', () => {
		const warnedDef = createLogicalDefinition('warn-concluded', 'Warn Concluded', [
			createRule(
				'r1',
				[createAtom('input', 'equals', false)],
				createAtom('accepted', 'equals', 'yes'),
			),
			createRule(
				'r2',
				[createAtom('accepted', 'equals', false)],
				createAtom('doneFalse', 'equals', true),
			),
			createRule(
				'r3',
				[createAtom('accepted', 'equals', true)],
				createAtom('doneBool', 'equals', true),
			),
			createRule(
				'r4',
				[createAtom('accepted', 'not', 'no')],
				createAtom('doneClean', 'equals', true),
			),
		])

		const warned = reasoner.validate(warnedDef)
		expect(warned.valid).toBe(true)
		expect(warned.errors).toEqual([])
		expect(warned.warnings).toHaveLength(2)
		expect(warned.warnings[0]).toContain(
			'Premise on concluded key "accepted" compares equals false',
		)
		expect(warned.warnings[1]).toContain(
			'Premise on concluded key "accepted" compares boolean against rules that conclude string',
		)

		const cleanDef = createLogicalDefinition('clean-concluded', 'Clean Concluded', [
			createRule(
				'r1',
				[createAtom('input', 'equals', false)],
				createAtom('accepted', 'equals', 'yes'),
			),
			createRule(
				'r2',
				[createAtom('accepted', 'equals', 'yes')],
				createAtom('done', 'equals', true),
			),
		])
		expect(reasoner.validate(cleanDef)).toEqual({ valid: true, errors: [], warnings: [] })
	})
})
