import {
	buildBackwardChain,
	buildCompoundNest,
	buildCountedNest,
	buildExpressionNest,
	buildOperationNest,
	buildReasonContractCases,
	buildSharedNest,
	buildStaticDefinition,
	buildSubjects,
	buildSymbolicNest,
	computeBackwardConclusion,
	computeBinaryEce,
	computeDepthBoundary,
	countStationaryAlarms,
	measureEvidenceNullRate,
	measureEvidenceStopTime,
	measureShiftDelay,
	nextStandardNormal,
	nextUnitRandom,
	formatSymbolicFormula,
	createAdultDefinition,
	createAheadDefinition,
	createAncestry,
	createBatchEvaluator,
	createBuilderCollection,
	createBuilderCollectionDestroyedCalls,
	createBuilderCollectionTargetCalls,
	createCompoundDefinition,
	createCycleThrough,
	createDeductionChain,
	createDeductionFixture,
	createDeductionManagerDestroyedCalls,
	createDeductionManagerEvents,
	createDeductionManagerTargetCalls,
	createDefinitionBuilderDestroyedCalls,
	createDefinitionBuilderUnbrandedBuilder,
	createDerivationRule,
	createEntry,
	createEquationFixture,
	createEquationManagerDestroyedCalls,
	createEquationManagerEvents,
	createEquationManagerTargetCalls,
	createFactFixture,
	createFactManagerDestroyedCalls,
	createFactManagerEvents,
	createFactManagerTargetCalls,
	createFactorDefinition,
	createFactorManagerDestroyedCalls,
	createFactorManagerEvents,
	createFactorManagerTargetCalls,
	createFamilyDefinition,
	createFieldDefinition,
	createFlagAtom,
	createFlagRule,
	createGrantDefinition,
	createGroupManagerDestroyedCalls,
	createGroupManagerEvents,
	createGroupManagerTargetCalls,
	createHostileFactor,
	createLocatorCalls,
	createMismatchedReasoner,
	createMixedArity,
	createMortality,
	createNegatedFlag,
	createOddRule,
	createReasonDestroyedCalls,
	createRecordedReasoner,
	createRuleFixture,
	createRuleManagerDestroyedCalls,
	createRuleManagerEvents,
	createRuleManagerTargetCalls,
	createScriptedEvaluator,
	createSeededManagers,
	createShapedDefinition,
	createStringThrower,
	createSubjectBuilderDestroyedCalls,
	createSubjectBuilderUnbrandedBuilder,
	createSweptAnswer,
	createSweptFamily,
	createSweptRate,
	createSweptScore,
	createSweptTier,
	createThrowingReasoner,
	createUncheckedAtom,
	createValidatorsUnbrandedBuilder,
	createVariableManagerDestroyedCalls,
	createVariableManagerEvents,
	deepAddition,
	deepCompound,
	deepFreeze,
	deductiveReasoner,
	DerivedFactResult,
	deriveReference,
	DRIVER_SUBJECT,
	evaluateArray,
	evaluateDeepCompound,
	evaluateExpression,
	evaluateLookupTable,
	evaluateScale,
	evaluateSparseRanges,
	evaluateSubjectBinding,
	expectDeductive,
	expectLogical,
	expectQuantitative,
	expectSymbolic,
	extendReference,
	EXTREME_NUMBERS,
	findDepthBoundary,
	generateDeductiveRun,
	generateRuleSet,
	hasDerivedPair,
	INTEGER_KEY_SUBJECT,
	joinReference,
	LEAF,
	listMemberPaths,
	locateMember,
	LOGICAL_RESULT,
	NARROWERS,
	NESTED_SUBJECT,
	PASSED_RUNS,
	pickOne,
	QUANTITATIVE_RESULT,
	readAdditionLayers,
	readAnswerLines,
	readApplied,
	readArrayNode,
	readCompoundLayers,
	readConfidence,
	ReadCounter,
	readFaultTexts,
	readRuleApplied,
	readRuleErrors,
	readSolution,
	readSubjectTrace,
	readVariablePresence,
	reasonRules,
	repeatValue,
	replaceMember,
	REPLACEMENTS,
	requireVerdict,
	ResultGuardFixture,
	runAtDepth,
	runDeductiveScenario,
	runDefinitionBuilderMergeScenario,
	runDefinitionScale,
	runLogicalScenario,
	runMember,
	runOffKindScenario,
	runOwned,
	runQuantitativeScenario,
	runReasonScenarios,
	runRemoveScenario,
	runScalePipeline,
	runSubjectBuilderMergeScenario,
	runSubjectScale,
	runSymbolicScenario,
	runTwice,
	runUncheckedFactor,
	runUpsertScenario,
	scanOwnedTexts,
	scanProof,
	selectAccepted,
	sequence,
	sparse,
	STEP,
	sweepMembers,
	SWEPT_RUNS,
	SYMBOLIC_RESULT,
	symbolicReasoner,
	TERM,
	TRICKY_KEYS,
	ADVERSARIAL_SYMBOL_KEY,
	ADVERSARIAL_VALUE_SUBJECT,
	BASIC_SUBJECT,
} from './setup.js'
import { describe, expect, it } from 'vitest'
import { createRecorder, requireValue } from '@orkestrel/test'
import { numberShape, objectShape, seededRandom } from '@orkestrel/contract'
import type { Definition } from '@src/core'
import {
	createAtom,
	createConstant,
	createDeductionManager,
	createDeductiveDefinition,
	createDeductiveReasoner,
	createDefinitionBuilder,
	createEquation,
	createEquationManager,
	createFactManager,
	createFactorGroup,
	createGroupManager,
	createLogicalDefinition,
	createLogicalReasoner,
	createOperation,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createRule,
	createRuleManager,
	createStaticFactor,
	createSubjectBuilder,
	createSymbolicDefinition,
	createVariable,
	createVariableManager,
	isCheckState,
	isDefinition,
} from '@src/core'

// The proof of `tests/setup.ts` — the host-independent test infrastructure every Vitest
// project in this workspace loads as `setupFiles[0]`. Its subject is that module's own
// exported behavior: the narrowers, the builders, and the frozen data tables the suites
// read. The `@src/core` production behavior those builders compose is proven by the
// `src:core` suites, and nothing here re-proves it.

/** An inert `QuantitativeResult` — the narrowers read `reasoning` and nothing else. */

/** An inert `LogicalResult` — the {@link QUANTITATIVE_RESULT} sibling. */

/** An inert `SymbolicResult` — the {@link QUANTITATIVE_RESULT} sibling. */

/** An inert `DeductiveResult` — the {@link QUANTITATIVE_RESULT} sibling. */

/** Each narrower paired with the reasoning it accepts and a result carrying that reasoning. */

/** The leaf the compound-nesting cases wrap. */

/** The innermost term the addition-nesting cases wrap. */

/** The operand each addition layer adds. */

describe('result narrowers', () => {
	it('returns the matching single result unchanged', () => {
		for (const entry of NARROWERS) {
			expect(entry.narrow(entry.result)).toBe(entry.result)
		}
	})

	it('refuses a batch array', () => {
		for (const entry of NARROWERS) {
			expect(() => entry.narrow([entry.result])).toThrow(
				'Expected a single result, got a batch array',
			)
		}
	})

	it('refuses another reasoning and names the one it found', () => {
		for (const [index, entry] of NARROWERS.entries()) {
			const other = requireValue(NARROWERS[(index + 1) % NARROWERS.length])
			expect(() => entry.narrow(other.result)).toThrow(`got "${other.reasoning}"`)
		}
	})
})

describe('requireVerdict', () => {
	const refused = { ...QUANTITATIVE_RESULT, success: false }
	const fault = { reason: 'missing', path: 'a', expected: 'number' } as const

	it('returns a result whose success says what it holds', () => {
		expect(requireVerdict(QUANTITATIVE_RESULT)).toBe(QUANTITATIVE_RESULT)
		const faulted = { ...refused, faults: [fault] }
		expect(requireVerdict(faulted)).toBe(faulted)
		const named = { ...refused, refusals: [{ cause: 'silent' }] } as const
		expect(requireVerdict(named)).toBe(named)
	})

	it('refuses a failure that names nothing, and a success beside a refusal or a fault', () => {
		expect(() => requireVerdict(refused)).toThrow('success is false beside 0 refusals and 0 faults')
		expect(() => requireVerdict({ ...QUANTITATIVE_RESULT, faults: [fault] })).toThrow(
			'success is true beside 0 refusals and 1 faults',
		)
		expect(() =>
			requireVerdict({ ...QUANTITATIVE_RESULT, refusals: [{ cause: 'silent' }] }),
		).toThrow('success is true beside 1 refusals and 0 faults')
	})
})

describe('readFaultTexts', () => {
	it('reads one line for each fault, and none for a refusal', () => {
		const fault = { reason: 'missing', path: 'a', expected: 'number' } as const
		expect(readFaultTexts({ faults: [fault, fault] })).toEqual([
			'a: missing; expected number',
			'a: missing; expected number',
		])
		expect(readFaultTexts({ faults: [] })).toEqual([])
	})
})

describe('scanProof', () => {
	const definition = createFamilyDefinition('backward')
	const subject = { rank: 'first' }
	const result = expectDeductive(deductiveReasoner.reason(subject, definition))
	const proof = result.proof ?? []

	it('finds nothing in a sound proof', () => {
		expect(proof.map((step) => step.deduction)).toEqual(['grand', 'elder'])
		expect(scanProof(definition, subject, result)).toEqual([])
	})

	it('finds swapped premises, a step left out, a step too many, and a goal that is not last', () => {
		const [grand, elder] = proof
		if (grand === undefined || elder === undefined) throw new Error('expected two steps')
		const swapped = { ...grand, premises: grand.premises.toReversed() }
		expect(scanProof(definition, subject, { ...result, proof: [swapped, elder] })).toContain(
			'0: a premise does not match',
		)
		expect(scanProof(definition, subject, { ...result, proof: [elder] })).toEqual([
			'0: a premise is neither stated nor derived before it',
		])
		expect(scanProof(definition, subject, { ...result, proof: [grand, grand, elder] })).toEqual([])
		expect(scanProof(definition, subject, { ...result, proof: [elder, grand] })).toContain(
			'goal is not last',
		)
		const aside = { ...grand, fact: { ...grand.fact, terms: ['x', 'y'] } }
		expect(scanProof(definition, subject, { ...result, proof: [aside, grand, elder] })).toEqual([
			'0: the fact does not follow',
			'0: no later step rests on it',
		])
		const doubted = { ...grand, fact: { ...grand.fact, confidence: 0.5 } }
		expect(scanProof(definition, subject, { ...result, proof: [doubted, elder] })).toContain(
			'0: confidence',
		)
	})
})

describe('deriveReference', () => {
	it('derives a join by its own matching, a ? string in a fact a constant', () => {
		const definition = createFamilyDefinition('forward')
		expect(deriveReference(definition, { rank: '?r' })).toEqual([
			{ id: 'c1', predicate: 'grand', terms: ['alice', 'carol'], confidence: 0.9 },
			{ id: 'c2', predicate: 'elder', terms: ['alice', '?r'], confidence: 0.9 },
		])
		expect(deriveReference(definition, {}).map((fact) => fact.predicate)).toEqual(['grand'])
	})
})

describe('scanOwnedTexts', () => {
	it('finds a text nothing the run read holds, and leaves the trace out', () => {
		const run = requireValue(PASSED_RUNS.at(-1))()
		expect(run.result.trace.length).toBeGreaterThan(0)
		expect(scanOwnedTexts(run)).toEqual([])
		const refusals = [{ cause: 'thrown', message: 'boom' }] as const
		const pushed = { ...run, result: { ...run.result, refusals } }
		expect(scanOwnedTexts(pushed)).toEqual(['boom'])
		expect(scanOwnedTexts({ ...pushed, thrown: 'boom' })).toEqual([])
	})
})

describe('the member sweep', () => {
	const run = requireValue(SWEPT_RUNS[0])
	const { definition } = run

	it('lists every declared member and stops at the opaque ones', () => {
		const value = { id: 'a', list: [{ value: { deep: 1 } }], shape: { deep: 1 } }
		expect(listMemberPaths(value)).toEqual([
			['id'],
			['list'],
			['list', '0'],
			['list', '0', 'value'],
			['shape'],
		])
		expect(listMemberPaths('text')).toEqual([])
	})

	it('replaces or deletes one member of a copy', () => {
		const value = { list: [{ id: 'a', note: 'b' }], kept: 1 }
		expect(replaceMember(value, ['list', '0', 'id'], [null])).toEqual({
			list: [{ id: null, note: 'b' }],
			kept: 1,
		})
		expect(replaceMember(value, ['list', '0', 'id'], [])).toEqual({
			list: [{ note: 'b' }],
			kept: 1,
		})
		expect(replaceMember(value, ['list', '0'], [])).toEqual({ list: sparse(1, []), kept: 1 })
		expect(value).toEqual({ list: [{ id: 'a', note: 'b' }], kept: 1 })
	})

	it('locates the part a path runs through', () => {
		expect(locateMember(definition, ['base'])).toEqual({})
		expect(locateMember(definition, ['groups', '0', 'base'])).toEqual({ group: 'drivers' })
		expect(locateMember(definition, ['groups', '0', 'id'])).toEqual({ index: 0 })
		expect(locateMember(definition, ['groups', '0', 'factors', '1', 'source'])).toEqual({
			group: 'drivers',
			factor: 'age',
		})
		expect(locateMember(definition, ['groups', '0', 'factors', '1'])).toEqual({
			group: 'drivers',
			index: 1,
		})
		expect(locateMember(definition, ['variables', 'seed'])).toEqual({ key: 'seed' })
	})

	it('tells a run that answered from one that refused, and a refusal that names its part', () => {
		const ran = createSweptAnswer(run, QUANTITATIVE_RESULT)
		const unnamed = createSweptAnswer(run, {
			...QUANTITATIVE_RESULT,
			success: false,
			refusals: [{ cause: 'definition', group: 'drivers' }],
		})
		const path = ['groups', '0', 'factors', '0', 'weight']
		const text = requireValue(REPLACEMENTS.find(([name]) => name === 'a string'))
		expect(runMember(ran, path, text).outcome).toBe('ran')
		expect(runMember(unnamed, path, text).outcome).toBe('unnamed')
		expect(runMember(unnamed, ['groups', '0', 'base'], text).outcome).toBe('named')
		const invented = createSweptAnswer(run, {
			...QUANTITATIVE_RESULT,
			success: false,
			refusals: [{ cause: 'operator', group: 'drivers', operator: 'undefined' }],
		})
		const deleted = requireValue(REPLACEMENTS.find(([name]) => name === 'deleted'))
		expect(runMember(invented, ['groups', '0', 'aggregation'], deleted).outcome).toBe('unnamed')
		expect(runMember(run, ['groups', '0', 'aggregation'], text).outcome).toBe('named')
		expect(runMember(run, ['name'], text).outcome).toBe('accepted')
		expect(runMember(run, ['reasoning'], text).outcome).toBe('named')
	})

	it('sweeps every replacement of every member', () => {
		expect(sweepMembers(run)).toHaveLength(listMemberPaths(definition).length * REPLACEMENTS.length)
	})
})

describe('buildCountedNest', () => {
	it('shares its child by identity and counts each own-key read without eager traversal', () => {
		const counter = new ReadCounter()
		const tree = buildCountedNest(1, counter)
		expect(tree.a).toBe(tree.b)
		expect(counter.count).toBe(0)
		expect(Object.keys(tree)).toEqual(['a', 'b'])
		expect(counter.count).toBe(1)
		Object.keys(tree)
		expect(counter.count).toBe(2)
	})
})

describe('readAnswerLines', () => {
	it('drops a proof line, and reads the strategy on the engine lines that carry it', () => {
		expect(
			readAnswerLines([
				'Proof: rule "r" established (depth 0)',
				'Rule "r" derived: a=true (iteration 1)',
				'Backward chaining converged at iteration 2',
			]),
		).toEqual([
			'Rule "r" derived: a=true (iteration 1)',
			'Forward chaining converged at iteration 2',
		])
	})

	it('leaves any other text alone, so a difference in it still fails', () => {
		const lines = [
			'Rule "r": Backward chaining dependency unavailable',
			'Proofreading is no proof line',
			'Backward chaining converged at iteration 2 of many',
		]
		expect(readAnswerLines(lines)).toEqual(lines)
	})
})

describe('deep freezing', () => {
	it('freezes the value in place and every plain object and array it reaches', () => {
		const tree = { name: 'root', items: [1, 2], child: { flags: [true] } }
		expect(deepFreeze(tree)).toBe(tree)
		expect(Object.isFrozen(tree)).toBe(true)
		expect(Object.isFrozen(tree.items)).toBe(true)
		expect(Object.isFrozen(tree.child)).toBe(true)
		expect(Object.isFrozen(tree.child.flags)).toBe(true)
		expect(() => {
			tree.child.flags[0] = false
		}).toThrow(TypeError)
	})

	it('returns a value outside the plain object family untouched', () => {
		const stamp = new Date(0)
		const table = new Map([['key', { nested: true }]])
		expect(deepFreeze(stamp)).toBe(stamp)
		expect(Object.isFrozen(stamp)).toBe(false)
		expect(deepFreeze(table)).toBe(table)
		expect(Object.isFrozen(table)).toBe(false)
		expect(deepFreeze(7)).toBe(7)
	})
})

describe('subject fixtures', () => {
	it('spans one field of each scalar kind', () => {
		expect(new Set(Object.values(BASIC_SUBJECT).map((value) => typeof value))).toEqual(
			new Set(['string', 'number', 'boolean']),
		)
		expect(BASIC_SUBJECT.id).toBe('subject-1')
	})

	it('nests two levels for the field-path descent cases', () => {
		expect(NESTED_SUBJECT.id).toBe('nested-1')
		expect(NESTED_SUBJECT.address).toEqual({ city: 'NY', zip: '10001' })
		expect(NESTED_SUBJECT.scores).toEqual({ math: 90, english: 80 })
	})

	it('carries the driver-scoring factors as numbers', () => {
		expect(Object.keys(DRIVER_SUBJECT)).toEqual(['driverAge', 'violationCount', 'vehicleYear'])
		expect(Object.entries(DRIVER_SUBJECT).filter(([, value]) => typeof value !== 'number')).toEqual(
			[],
		)
	})
})

describe('definition and reasoner builders', () => {
	it('assembles one sum group holding one static factor', () => {
		expect(buildStaticDefinition('rate', 7)).toEqual({
			reasoning: 'quantitative',
			id: 'rate',
			name: 'rate',
			aggregation: 'sum',
			groups: [
				{
					id: 'g1',
					name: 'g1',
					aggregation: 'sum',
					factors: [{ id: 'f1', name: 'f1', source: { origin: 'static', value: 7 } }],
				},
			],
		})
	})

	it('defaults its id and its factor value', () => {
		const definition = buildStaticDefinition()
		expect(definition.id).toBe('static-quant')
		expect(definition.name).toBe('static-quant')
		const group = requireValue(definition.groups[0])
		expect(requireValue(group.factors[0]).source).toEqual({ origin: 'static', value: 42 })
	})

	it('scripts a reasoner that validates clean and throws on every run', () => {
		const reasoner = createThrowingReasoner()
		const definition = buildStaticDefinition()
		expect(reasoner.id).toBe('throwing')
		expect(reasoner.reasoning).toBe('quantitative')
		expect(reasoner.supports(definition)).toBe(true)
		expect(reasoner.validate(definition)).toEqual({ valid: true, errors: [], warnings: [] })
		expect(() => reasoner.reason(BASIC_SUBJECT, definition)).toThrow('boom')
	})

	it('registers the scripted reasoner under the reasoning it is given', () => {
		const reasoner = createThrowingReasoner('no reasoner here', 'logical')
		const definition = buildStaticDefinition()
		expect(reasoner.reasoning).toBe('logical')
		expect(reasoner.supports(definition)).toBe(false)
		expect(() => reasoner.reason(BASIC_SUBJECT, definition)).toThrow('no reasoner here')
	})
})

describe('sequence and fill builders', () => {
	it('runs a scenario twice and returns the outcomes in call order', () => {
		const seen: string[] = []
		const outcomes = runTwice(() => {
			seen.push(`run-${seen.length}`)
			return seen.length
		})
		expect(seen).toEqual(['run-0', 'run-1'])
		expect(outcomes).toEqual([1, 2])
	})

	it('counts up from the start it is given', () => {
		expect(sequence(4, 3)).toEqual([3, 4, 5, 6])
		expect(sequence(3)).toEqual([0, 1, 2])
	})

	it('produces an empty range and an empty fill for a non-positive count', () => {
		expect(sequence(0)).toEqual([])
		expect(sequence(-3, 5)).toEqual([])
		expect(repeatValue(0, 'x')).toEqual([])
		expect(repeatValue(-3, 'x')).toEqual([])
		expect(buildSubjects(0)).toEqual([])
	})

	it('fills every slot with the one reference it is given', () => {
		const marker = { shared: true }
		const filled = repeatValue(3, marker)
		expect(filled).toHaveLength(3)
		for (const slot of filled) expect(slot).toBe(marker)
	})

	it('numbers each built subject by its index', () => {
		expect(buildSubjects(3)).toEqual([
			{ id: 's0', value: 0 },
			{ id: 's1', value: 1 },
			{ id: 's2', value: 2 },
		])
	})

	it('leaves a real hole at every index it is not given', () => {
		const holed = sparse(4, [
			[1, 'b'],
			[3, 'd'],
		])
		expect(holed).toHaveLength(4)
		expect(Object.keys(holed)).toEqual(['1', '3'])
		expect(1 in holed).toBe(true)
		expect(0 in holed).toBe(false)
		expect(holed[1]).toBe('b')
	})
})

describe('expression builders', () => {
	it('wraps the leaf in one single-operand and-compound per layer', () => {
		const [node, layers] = readCompoundLayers(deepCompound(3, LEAF), (layer) => {
			expect(layer.operator).toBe('and')
			expect(layer.operands).toHaveLength(1)
		})
		expect(layers).toBe(3)
		expect(node).toBe(LEAF)
	})

	it('left-nests one add operation per layer around the same step', () => {
		const [node, layers] = readAdditionLayers(deepAddition(3, TERM, STEP), (layer) => {
			expect(layer.operator).toBe('add')
			expect(layer.right).toBe(STEP)
		})
		expect(layers).toBe(3)
		expect(node).toBe(TERM)
	})

	it('returns the leaf unwrapped for a non-positive depth', () => {
		expect(deepCompound(0, LEAF)).toBe(LEAF)
		expect(deepCompound(-2, LEAF)).toBe(LEAF)
		expect(deepAddition(0, TERM, STEP)).toBe(TERM)
		expect(deepAddition(-2, TERM, STEP)).toBe(TERM)
	})
})

describe('frozen data tables', () => {
	it('keeps every extreme number finite and each zero distinct', () => {
		expect(Object.isFrozen(EXTREME_NUMBERS)).toBe(true)
		expect(EXTREME_NUMBERS.filter((value) => !Number.isFinite(value))).toEqual([])
		expect(EXTREME_NUMBERS.filter((value) => Object.is(value, -0))).toHaveLength(1)
		expect(EXTREME_NUMBERS.filter((value) => Object.is(value, 0))).toHaveLength(1)
	})

	it('carries the adversarial key shapes the field-path proofs read', () => {
		expect(Object.isFrozen(TRICKY_KEYS)).toBe(true)
		expect(new Set(TRICKY_KEYS).size).toBe(TRICKY_KEYS.length)
		for (const key of ['__proto__', 'constructor', 'prototype', 'toString', '', 'a.b']) {
			expect(TRICKY_KEYS).toContain(key)
		}
		const astral = requireValue(TRICKY_KEYS.find((key) => key.length > [...key].length))
		expect([...astral]).toHaveLength(1)
		expect(astral.length).toBe(2)
	})

	it('enumerates its integer-like keys ascending ahead of its string keys', () => {
		expect(Object.isFrozen(INTEGER_KEY_SUBJECT)).toBe(true)
		expect(Object.keys(INTEGER_KEY_SUBJECT)).toEqual(['1', '2', '10', 'zeta', 'id', 'alpha'])
		const scored = Object.entries(INTEGER_KEY_SUBJECT).filter(([key]) => key !== 'id')
		expect(scored.filter(([, value]) => typeof value !== 'number')).toEqual([])
	})

	it('hides its symbol-keyed property from the string keys that surface as facts', () => {
		expect(Object.isFrozen(ADVERSARIAL_VALUE_SUBJECT)).toBe(true)
		expect(Object.keys(ADVERSARIAL_VALUE_SUBJECT)).toEqual(['id', 'big', 'sym', 'fn'])
		expect(Object.getOwnPropertySymbols(ADVERSARIAL_VALUE_SUBJECT)).toEqual([
			ADVERSARIAL_SYMBOL_KEY,
		])
		const hidden = requireValue(
			Object.getOwnPropertyDescriptor(ADVERSARIAL_VALUE_SUBJECT, ADVERSARIAL_SYMBOL_KEY),
		)
		expect(hidden.value).toBe('hidden')
	})

	it('types every string-keyed value outside the object family', () => {
		expect(
			Object.entries(ADVERSARIAL_VALUE_SUBJECT).map(([key, value]) => [key, typeof value]),
		).toEqual([
			['id', 'string'],
			['big', 'bigint'],
			['sym', 'symbol'],
			['fn', 'function'],
		])
	})
})

describe('narrowers and contract helpers', () => {
	it('narrows single results directly and rejects batches with expect helpers', () => {
		expect(expectQuantitative(QUANTITATIVE_RESULT)).toBe(QUANTITATIVE_RESULT)
		expect(expectLogical(LOGICAL_RESULT)).toBe(LOGICAL_RESULT)
		expect(expectSymbolic(SYMBOLIC_RESULT)).toBe(SYMBOLIC_RESULT)
		expect(() => expectQuantitative([QUANTITATIVE_RESULT])).toThrow('batch array')
		expect(() => expectLogical(QUANTITATIVE_RESULT)).toThrow('got "quantitative"')
		expect(() => expectSymbolic(QUANTITATIVE_RESULT)).toThrow('got "quantitative"')
	})

	it('builds the guard/contract comparison table and filters adversarial subjects', () => {
		const cases = buildReasonContractCases()
		expect(cases.definitions.length).toBeGreaterThan(0)
		expect(cases.results.length).toBeGreaterThan(0)
		expect(selectAccepted((value) => typeof value === 'string').length).toBeGreaterThan(0)
	})
})

describe('nesting and boundary helpers', () => {
	it('builds nested expressions, shared trees, and depth boundaries', () => {
		expect(buildExpressionNest(2).form).toBe('compound')
		expect(buildSymbolicNest(2).form).toBe('operation')
		expect(buildCompoundNest(2).form).toBe('compound')
		expect(buildOperationNest(2).form).toBe('operation')
		expect(buildSharedNest(2)).toHaveProperty('a')
		const [low, high] = findDepthBoundary(1, 10, (depth) => depth <= 4, Boolean)
		expect(low).toBe(4)
		expect(high).toBe(5)
		expect(createValidatorsUnbrandedBuilder()['reasons.definitionBuilder']).toBe(true)
	})
})

describe('evaluation helpers', () => {
	it('evaluates symbolic expressions, bindings, traces, and factor ranges', () => {
		expect(evaluateExpression(createConstant(7))).toBe(7)
		expect(evaluateSubjectBinding(9).solutions.y).toBe(9)
		expect(
			readSolution(
				createSymbolicDefinition('d', 'd', [
					createEquation('e1', createVariable('x'), createConstant(5), 'x'),
				]),
			),
		).toBe(5)
		const trace = readSubjectTrace(
			createSymbolicDefinition('d', 'd', [
				createEquation('e1', createVariable('x'), createConstant(1), 'x'),
			]),
			(result) => expect(result.solutions.x).toBe(1),
		)
		expect(trace.length).toBeGreaterThan(0)
		expect(createFieldDefinition().groups).toHaveLength(1)
		expect(evaluateSparseRanges()).toEqual([{ cause: 'definition', group: 'g1', factor: 'f1' }])
		expect(evaluateLookupTable()).toEqual({
			genHit: 1500,
			properHit: 100000,
			emojiHit: 100006,
			emptyHit: 100005,
			miss: -1,
		})
		expect(evaluateScale(2, 3).value).toBe(15)
		expect(createBatchEvaluator(() => []).id).toBe('batch')
		expect(() => createHostileFactor().bounds).not.toThrow()
		expect(runUncheckedFactor(createStaticFactor('f', 2)).value).toBe(2)
		expect(evaluateArray('any', [1, 2], 2)).toBe('met')
		expect(
			readVariablePresence(createOperation('add', createVariable('x'), createConstant(1))),
		).toEqual({ present: true, absent: false })
	})
})

describe('logical and rule helpers', () => {
	it('builds logical fixtures, scripted evaluators, and backward chains', () => {
		expect(createDerivationRule('r', 'a', 1, 'b').id).toBe('r')
		expect(createCompoundDefinition(createFlagAtom('a')).rules).toHaveLength(1)
		expect(createUncheckedAtom('a', 'odd', 1).check.operator).toBe('odd')
		expect(createNegatedFlag('a').form).toBe('compound')
		expect(createFlagRule('r1', 'ok').id).toBe('r1')
		expect(createCycleThrough(createFlagAtom('b'))).toHaveLength(2)
		expect(readRuleErrors(createAtom('a', 'above', 1)).length).toBeGreaterThan(0)
		expect(
			createShapedDefinition(createFlagAtom('a'), objectShape({ a: numberShape() })).reasoning,
		).toBe('logical')
		const scripted = createScriptedEvaluator(() => ({ a: 1 }))
		expect(scripted.evaluate({ field: 'a', operator: 'equals', value: 1 }, {}).state).toBe('met')
		expect(scripted.reads).toEqual(['a'])
		expect(reasonRules({ a: 1 }, [createDerivationRule('r', 'a', 1, 'ok')]).conclusion).toBe('met')
		expect(runAtDepth(10).conclusion).toBe('met')
		expect(computeBackwardConclusion(0, 1)).toBe('unmet')
		expect(buildBackwardChain()).toHaveLength(6)
		expect(readRuleApplied('r1', 10)).toBe('met')
		expect(computeDepthBoundary()).toEqual([true, true, true, false, false, false])
		expect(evaluateDeepCompound(true).conclusion).toBe('met')
		expect(createAdultDefinition('equals', true).rules).toHaveLength(2)
		expect(createOddRule('a').id).toBe('odd')
		const logicalRes = expectLogical(LOGICAL_RESULT)
		expect(readApplied(logicalRes, 'missing')).toBeUndefined()
		const random = seededRandom(7)
		expect(['a', 'b']).toContain(pickOne(random, ['a', 'b']))
		expect(generateRuleSet(random).length).toBeGreaterThan(0)
	})
})

describe('deductive and swept helpers', () => {
	it('builds deductive definitions, joins references, and provides swept fixtures', () => {
		const mortality = createMortality(['socrates'])
		expect(mortality.facts).toHaveLength(1)
		const deduced = expectDeductive(deductiveReasoner.reason({}, mortality))
		expect(hasDerivedPair(deduced, 1, 2)).toBe(false)
		expect(readConfidence(deduced, 'mortal')).toBe(1)
		expect(createMixedArity().deductions).toHaveLength(2)
		expect(createDeductionChain(3)).toHaveLength(3)
		const known = [...mortality.facts]
		expect(extendReference(mortality, known)).toBe(1)
		expect(
			joinReference(mortality.deductions[0]?.premises ?? [], known, new Map(), 1),
		).toHaveLength(1)
		expect(
			runOwned(createQuantitativeReasoner(), {}, buildStaticDefinition('s', 3)).result.success,
		).toBe(true)
		expect(createFactorDefinition(createStaticFactor('f', 4)).groups).toHaveLength(1)
		expect(createAheadDefinition().equations).toHaveLength(2)
		expect(createGrantDefinition([], 'forward').deductions).toHaveLength(1)
		expect(isDefinition(createSweptScore())).toBe(true)
		expect(isDefinition(createSweptTier('forward'))).toBe(true)
		expect(isDefinition(createSweptRate())).toBe(true)
		expect(isDefinition(createSweptFamily('backward'))).toBe(true)
		expect(readArrayNode([1, 2])).toEqual([1, 2])
		expect(readArrayNode({})).toBeUndefined()
		expect(generateDeductiveRun(seededRandom(3)).definition.reasoning).toBe('deductive')
		expect(createAncestry(5).deductions).toHaveLength(2)
	})
})

describe('orchestrator and scale helpers', () => {
	it('runs thrower reasoners, scale suites, and scenario runners', () => {
		expect(() => createStringThrower().reason({}, buildStaticDefinition())).toThrow('string-throw')
		expect(() =>
			createMismatchedReasoner().reason({}, createLogicalDefinition('l', 'L', [])),
		).toThrow('Expected quantitative definition')
		const validations = createRecorder<[Definition]>()
		const recorded = createRecordedReasoner(validations)
		expect(recorded.validate(buildStaticDefinition()).valid).toBe(true)
		expect(validations.count).toBe(1)
		const destroyedReason = createReason()
		destroyedReason.destroy()
		for (const call of createReasonDestroyedCalls(destroyedReason)) {
			expect(call).toThrow('destroyed')
		}
		expect(runDefinitionScale()).toHaveLength(300)
		expect(runSubjectScale().results).toHaveLength(7500)
		const engine = createReason({
			reasoners: [
				createQuantitativeReasoner(),
				createLogicalReasoner(),
				symbolicReasoner,
				createDeductiveReasoner(),
			],
		})
		const scenarios = runReasonScenarios(
			engine,
			{ age: 30, income: 30000, state: 'CA' },
			{ age: 25, riskScore: 50 },
			{ riskScore: 50 },
			createDeductiveDefinition('d', 'd', [], []),
		)
		expect(scenarios.quantitative.success).toBe(true)
		const scoreDef = createQuantitativeDefinition('s', 'S', [
			createFactorGroup('g', 'sum', [createStaticFactor('f', 10)]),
		])
		const thresholdDef = createLogicalDefinition('t', 'T', [
			createRule('r', [createAtom('score', 'from', 5)], createAtom('ok', 'equals', true)),
		])
		expect(runScalePipeline(scoreDef, thresholdDef).scores).toHaveLength(5000)
	})
})

describe('builder and manager helpers', () => {
	it('runs subject builder scenario and destruction call helpers', () => {
		expect(runUpsertScenario({ id: 's1' }).age).toBe(31)
		expect(runRemoveScenario({ id: 's1', age: 1, name: 'a' }).allExisted).toBe(true)
		expect(runSubjectBuilderMergeScenario({ id: 's1' }, { a: 1 }).mergeCalls).toHaveLength(1)
		const builder = createSubjectBuilder({ id: 's1' })
		builder.destroy()
		for (const call of createSubjectBuilderDestroyedCalls(builder)) {
			expect(call).toThrow('destroyed')
		}
		expect(createSubjectBuilderUnbrandedBuilder().build()).toEqual({ id: 's1' })
	})

	it('wires manager event recorders, target calls, and destroyed calls across managers', () => {
		const variables = createVariableManager({ variables: { x: 1 } })
		const varEvents = createVariableManagerEvents(variables)
		variables.add('z', 2)
		expect(varEvents.add.count).toBe(1)
		variables.destroy()
		for (const call of createVariableManagerDestroyedCalls(variables))
			expect(call).toThrow('destroyed')

		const rules = createRuleManager({ rules: [createRuleFixture('a')] })
		const ruleEvents = createRuleManagerEvents(rules)
		rules.append(createRuleFixture('x'))
		expect(ruleEvents.append.count).toBe(1)
		for (const call of createRuleManagerTargetCalls(rules)) expect(call).toThrow('absent')
		rules.destroy()
		for (const call of createRuleManagerDestroyedCalls(rules)) expect(call).toThrow('destroyed')

		const deductions = createDeductionManager({ deductions: [createDeductionFixture('a')] })
		const dedEvents = createDeductionManagerEvents(deductions)
		deductions.append(createDeductionFixture('x'))
		expect(dedEvents.append.count).toBe(1)
		for (const call of createDeductionManagerTargetCalls(deductions)) expect(call).toThrow('absent')
		deductions.destroy()
		for (const call of createDeductionManagerDestroyedCalls(deductions))
			expect(call).toThrow('destroyed')

		const groups = createGroupManager({
			groups: [createFactorGroup('a', 'sum', [])],
		})
		const grpEvents = createGroupManagerEvents(groups)
		groups.append(createFactorGroup('x', 'sum', []))
		expect(grpEvents.append.count).toBe(1)
		for (const call of createGroupManagerTargetCalls(groups)) expect(call).toThrow('absent')
		groups.destroy()
		for (const call of createGroupManagerDestroyedCalls(groups)) expect(call).toThrow('destroyed')

		const seeded = createSeededManagers(['a'])
		const facEvents = createFactorManagerEvents(seeded.factors)
		seeded.factors.append('drivers', createStaticFactor('b', 1))
		expect(facEvents.append.count).toBe(1)
		for (const call of createLocatorCalls(seeded.factors)) expect(call).toThrow('absent')
		for (const call of createFactorManagerTargetCalls(seeded.factors))
			expect(call).toThrow('absent')
		seeded.factors.destroy()
		for (const call of createFactorManagerDestroyedCalls(seeded.factors))
			expect(call).toThrow('destroyed')

		const facts = createFactManager({ facts: [createFactFixture('a')] })
		const factEvents = createFactManagerEvents(facts)
		facts.append(createFactFixture('x'))
		expect(factEvents.append.count).toBe(1)
		for (const call of createFactManagerTargetCalls(facts)) expect(call).toThrow('absent')
		facts.destroy()
		for (const call of createFactManagerDestroyedCalls(facts)) expect(call).toThrow('destroyed')

		const equations = createEquationManager({ equations: [createEquationFixture('a')] })
		const eqEvents = createEquationManagerEvents(equations)
		equations.append(createEquationFixture('x'))
		expect(eqEvents.append.count).toBe(1)
		for (const call of createEquationManagerTargetCalls(equations)) expect(call).toThrow('absent')
		equations.destroy()
		for (const call of createEquationManagerDestroyedCalls(equations))
			expect(call).toThrow('destroyed')

		const collection = createBuilderCollection('a')
		for (const call of createBuilderCollectionTargetCalls(collection))
			expect(call).toThrow('absent')
		collection.destroy()
		for (const call of createBuilderCollectionDestroyedCalls(collection))
			expect(call).toThrow('destroyed')
	})

	it('runs definition builder scenario helpers and destruction call guards', () => {
		expect(runQuantitativeScenario(createQuantitativeDefinition('r', 'R', [])).groups).toHaveLength(
			2,
		)
		expect(
			runLogicalScenario(
				createLogicalDefinition('l', 'L', []),
				createRuleFixture('r1'),
				createRuleFixture('r2'),
				createRuleFixture('r3'),
			).rules,
		).toHaveLength(3)
		expect(
			runSymbolicScenario(
				createSymbolicDefinition('s', 'S', []),
				createEquationFixture('e1'),
				createEquationFixture('e2'),
			).equations,
		).toHaveLength(2)
		expect(
			runDeductiveScenario(
				createDeductiveDefinition('d', 'D', [], []),
				createFactFixture('f1'),
				createFactFixture('f2'),
				createDeductionFixture('i1'),
				createDeductionFixture('i2'),
			).deductions,
		).toHaveLength(2)
		expect(runOffKindScenario().reasoning).toBe('quantitative')
		expect(
			runDefinitionBuilderMergeScenario(
				createQuantitativeDefinition('r', 'R', []),
				createQuantitativeDefinition('r', 'R2', []),
			).mergeCalls,
		).toHaveLength(1)
		const defBuilder = createDefinitionBuilder(createQuantitativeDefinition('r', 'R', []))
		defBuilder.destroy()
		for (const call of createDefinitionBuilderDestroyedCalls(defBuilder))
			expect(call).toThrow('destroyed')
		expect(createDefinitionBuilderUnbrandedBuilder().build().reasoning).toBe('quantitative')
		expect(createEntry('x', 9)).toEqual({ id: 'x', value: 9 })
		expect(isCheckState('met')).toBe(true)
	})
})

describe('fixture classes', () => {
	it('instantiates DerivedFactResult and ResultGuardFixture with expected properties', () => {
		const fact = new DerivedFactResult()
		expect(fact.id).toBe('f1')
		expect(fact.predicate).toBe('bird')
		expect(fact.terms).toEqual(['tweety'])

		const guarded = new ResultGuardFixture({ reasoning: 'quantitative' })
		expect(guarded.fixture).toBe(true)
		expect(Object.getOwnPropertyDescriptor(guarded, 'reasoning')?.value).toBe('quantitative')
	})
})

describe('statistical calibration and drift helpers', () => {
	it('produces deterministic random draws, finite ECE, and drift trial summaries', () => {
		const prng = { seed: 7 }
		const draw = nextUnitRandom(prng)
		expect(draw).toBeGreaterThan(0)
		expect(draw).toBeLessThan(1)
		expect(Number.isFinite(nextStandardNormal({ seed: 11 }))).toBe(true)
		expect(computeBinaryEce([0.2, 0.8], [0, 1], 2)).toBeCloseTo(0.2, 12)
		expect(
			countStationaryAlarms(1, 2, 3, () => ({
				observe: () => ({ status: 'stable' }),
			})),
		).toEqual({ alarms: 0, checks: 3 })
		expect(
			measureShiftDelay(1, 2, 4, 1.5, 100, () => ({
				observe: () => ({ status: 'stable' }),
			})),
		).toBe(4)
		expect(
			measureEvidenceNullRate(2, 5, 0.05, () => ({
				observe: () => ({ status: 'open' }),
			})),
		).toBe(0)
		expect(
			measureEvidenceStopTime(2, 5, 0.15, 200, () => ({
				observe: () => ({ status: 'open' }),
			})),
		).toBe(5)
		expect(
			formatSymbolicFormula({
				form: 'operation',
				operator: 'add',
				left: { form: 'variable', name: 'a' },
				right: { form: 'constant', value: 2 },
			}),
		).toBe('(a + 2)')
	})
})
