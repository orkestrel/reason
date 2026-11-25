import {
	buildCountedNest,
	ReadCounter,
	NARROWERS,
	LEAF,
	TERM,
	STEP,
	readCompoundLayers,
	readAdditionLayers,
	ADVERSARIAL_SYMBOL_KEY,
	ADVERSARIAL_VALUE_SUBJECT,
	BASIC_SUBJECT,
	buildStaticDefinition,
	buildSubjects,
	collectTexts,
	createFamilyDefinition,
	createSweptAnswer,
	createThrowingReasoner,
	deductiveReasoner,
	deriveReference,
	expectDeductive,
	PASSED_RUNS,
	QUANTITATIVE_RESULT,
	readFaultTexts,
	requireVerdict,
	scanOwnedTexts,
	scanProof,
	deepAddition,
	deepCompound,
	deepFreeze,
	DRIVER_SUBJECT,
	EXTREME_NUMBERS,
	INTEGER_KEY_SUBJECT,
	NESTED_SUBJECT,
	readAnswerLines,
	listMemberPaths,
	locateMember,
	repeatValue,
	replaceMember,
	REPLACEMENTS,
	runMember,
	runTwice,
	sequence,
	sparse,
	sweepMembers,
	SWEPT_RUNS,
	TRICKY_KEYS,
} from './setup.js'
import { describe, expect, it } from 'vitest'
import { requireValue } from '@orkestrel/test'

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

	it('collectTexts reads the keys of records only when asked', () => {
		expect(collectTexts({ a: ['b', { c: 1 }], d: 'e' }, true)).toEqual(['a', 'b', 'c', 'd', 'e'])
		expect(collectTexts({ a: ['b', { c: 1 }], d: 'e' }, false)).toEqual(['b', 'e'])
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
