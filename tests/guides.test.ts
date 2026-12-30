// The consumer-side guides-parity drop-in: runs `@orkestrel/guide`'s checks against
// this repo's own `guides/README.md` manifest. The constants that follow are this
// package's own, as is the executed section that closes the file.

import { GuideCommand } from '@orkestrel/guide/server'
import { readInventory } from '@orkestrel/test/server'
import { createVitest } from 'vitest/node'

/** Every fence language this package's guides are allowed to use. */
const FENCE_LANGUAGES = Object.freeze(['ts'])
/** The fence language whose blocks count as worked examples. */
const EXAMPLE_LANGUAGE = 'ts'
const PACKAGE_NAME = '@orkestrel/reason'
/** The one guide this package sources, whose tagline the README pitch equals. */
const GUIDE_SPEC = 'guides/reason.md'
/** Each import specifier this package's own guides may resolve against. */
const MODULES = Object.freeze({ [PACKAGE_NAME]: 'src/core', '@src/core': 'src/core' })
/**
 * Declarations deliberately kept out of the barrel, as `computeSymbolKey` strings.
 *
 * A class that one-class-per-file evicted from its single consumer cannot become a
 * local, so it stays exported without being public. Naming it here is what makes that
 * intentional rather than forgotten — and the assertion that follows it fails when a name
 * here stops being stranded, so the list cannot rot. Every class is public, so it is empty.
 */
const INTERNAL: readonly string[] = Object.freeze([])

await new GuideCommand({
	root: new URL('../', import.meta.url),
	patterns: ['src/**/*.ts', 'tests/**/*.ts', 'guides/*.md', '*.md', 'package.json'],
	modules: MODULES,
	languages: FENCE_LANGUAGES,
	language: EXAMPLE_LANGUAGE,
	reader: readInventory,
	runner: createVitest,
}).execute(async ({ files, report, rows }) => {
	const { booleanShape, isRecord, numberShape, objectShape, optionalShape, parseJSON } =
		await import('@orkestrel/contract')
	const { computeSymbolKey, findMissingSymbols } = await import('@orkestrel/guide')
	const { requireValue } = await import('@orkestrel/test')
	const {
		BuilderCollection,
		DeductionJoin,
		LogicalState,
		SymbolicState,
		indexByArity,
		appendFactor,
		appendGroup,
		createAggregator,
		createAtom,
		createBounds,
		createCheck,
		createCompound,
		createConstant,
		createDefinitionBuilder,
		createDefinitionContract,
		createEquation,
		createEvaluator,
		createFact,
		createFactorGroup,
		createFieldFactor,
		createDeduction,
		createDeductiveDefinition,
		createDeductiveReasoner,
		createLogicalDefinition,
		createLogicalReasoner,
		createLookupFactor,
		createOperation,
		createQuantitativeDefinition,
		createQuantitativeReasoner,
		createReason,
		createRule,
		createStaticFactor,
		createSubjectBuilder,
		createSubjectDoor,
		createSymbolicDefinition,
		createSymbolicReasoner,
		createTransform,
		createCalculator,
		createVariable,
		mergeQuantitativeDefinition,
		parseDefinition,
		parseReasonResult,
		projectResult,
		replaceGroup,
		resultContract,
		roundTo,
	} = await import('@src/core')
	const { expectDeductive, expectLogical, expectQuantitative, expectSymbolic } =
		await import('./setup.js')
	const { describe, expect, it } = await import('vitest')
	const own = requireValue(
		rows.find((row) => row.entry.spec === GUIDE_SPEC),
		`Missing manifest row: ${GUIDE_SPEC}`,
	)
	const manifest = parseJSON(requireValue(files['package.json'], 'Missing inventory: package.json'))
	if (!isRecord(manifest)) throw new Error('Invalid package manifest: package.json')
	it('lists at least one guide in the manifest', () => {
		expect(report.input).toEqual([])
		expect(rows.length).toBeGreaterThan(0)
		expect(own.entry.spec).toBe(GUIDE_SPEC)
	})

	// The example half of the equality case is silent over an empty population: with no
	// title on both sides `findDrift` compares no pair and the case passes on the summaries
	// alone. This pins the population this repository's own guide contributes, so removing
	// every `@example` title reddens the suite instead of quietly retiring half the gate.
	// The failure names both title sets, because a pin reporting only its own emptiness
	// leaves the reader to work out which side dropped the title.
	it('pairs at least one example title across the guide and the source', () => {
		expect(report.examples.titles.filter((finding) => finding.spec === GUIDE_SPEC)).toEqual([])
	})

	// The README's pitch and the guide's tagline are one text, each read as the blockquote
	// under its file's H1. `README.md` is outside the concept index, so the reader is
	// applied to it directly rather than through a manifest row. Each side is guarded
	// against `undefined` first, so a file that lost its blockquote reports that rather
	// than reporting two absences as agreement.
	it('opens the README with the guide tagline', () => {
		expect(manifest.name).toBe(PACKAGE_NAME)
		expect(report.pitch).toEqual([])
	})

	describe.for(rows)('$entry.concept', ({ entry, guide, source }) => {
		it('uses only listed fence languages', () => {
			expect(report.fences.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})

		it('extracts a non-empty documented surface', () => {
			expect(guide.surface().length).toBeGreaterThan(0)
		})
		it('re-exports every direct declaration that is not named internal', () => {
			const stranded = findMissingSymbols(source.exports(), source.surface())
			expect(stranded.filter((key) => !INTERNAL.includes(key))).toEqual([])
		})
		it('names no symbol internal that the barrel already exports', () => {
			const stranded = findMissingSymbols(source.exports(), source.surface())
			expect(INTERNAL.filter((key) => !stranded.includes(key))).toEqual([])
		})
		it('re-exports only direct declarations', () => {
			expect(findMissingSymbols(source.surface(), source.exports())).toEqual([])
		})
		it('documents every barrel export', () => {
			expect(findMissingSymbols(source.surface(), guide.surface())).toEqual([])
		})
		it('documents only barrel exports', () => {
			expect(findMissingSymbols(guide.surface(), source.surface())).toEqual([])
		})

		it('exposes no hidden module-scope declarations', () => {
			expect(source.hidden().map(computeSymbolKey)).toEqual([])
		})

		it('documents populated method groups', () => {
			expect(report.sections.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})
		it('keeps behavioral interfaces and implementing classes in parity', () => {
			expect(report.methods.filter((finding) => finding.spec === entry.spec)).toEqual([])
			expect(report.declarations.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})

		// The equality gate: a `Summary` cell against its export's description paragraph, a
		// titled fence against the `@example` of that title. `findDrift` owns the comparison
		// and names both sides; converge the two sides with `npm run docs`, never by
		// weakening this assertion. `findDrift` pairs an example only where a title is
		// present on both sides, so an untitled `@example` block is outside this case. Each
		// collected line is the spec, the key, and each side's text or `absent` — the same
		// worklist `npm run docs` prints, so a failure here is read the way that command's
		// output is.
		it('keeps every compared summary and example equal to its source', () => {
			expect(report.drift.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})

		it('documents an example for every Surface function', () => {
			expect(report.examples.functions.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})
		it('documents an example for every method', () => {
			expect(report.examples.methods.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})

		it('imports only real exports in every ```ts fence', () => {
			expect(report.imports.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})

		it('resolves every relative link', () => {
			expect(report.links.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})
		it('links only to test files that exist', () => {
			expect(report.tests.filter((finding) => finding.spec === entry.spec)).toEqual([])
		})
	})

	// The parity assertions above resolve NAMES. A fence that states a value its
	// code contradicts passes every one of them, so each flagship fence of
	// `guides/reason.md` is transcribed here and its trailing-comment values are
	// asserted against what the code actually returns. Change a fence, change the
	// transcription beside it.

	describe('flagship fences', () => {
		it('`§ Surface` completes the orchestrator round trip', () => {
			const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
			const definition = createQuantitativeDefinition('risk', 'Risk score', [
				createFactorGroup('drivers', 'sum', [
					createFieldFactor('age', 'age'),
					createStaticFactor('floor', 10),
				]),
			])

			const result = expectQuantitative(reason.reason({ age: 25 }, definition))
			expect(result.value).toBe(35)
			expect(result.trace.length).toBeGreaterThan(0)

			expect(reason.supports('quantitative')).toBe(true)
			expect(reason.reasoner('quantitative')?.supports(definition)).toBe(true)
			reason.destroy()
		})

		it('`§ Quantitative scoring` evaluates the factor pipeline', () => {
			const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
			const definition = createQuantitativeDefinition('premium', 'Premium', [
				createFactorGroup(
					'risk',
					'sum',
					[
						createFieldFactor('age', 'age', {
							checks: [createCheck('licensed', 'equals', true)],
							transforms: [createTransform('percentage', 50)],
							bounds: createBounds(0, 40),
							required: true,
						}),
						createLookupFactor('region', 'region', { CA: 12, NY: 8 }, { fallback: 5, weight: 2 }),
					],
					{ base: 100 },
				),
			])

			const result = expectQuantitative(
				reason.reason({ age: 40, licensed: true, region: 'CA' }, definition),
			)
			expect(result.value).toBe(144)
			expect(result.groups[0]?.factors.map((factor) => factor.id)).toEqual(['age', 'region'])
			reason.destroy()
		})

		it('`§ Quantitative scoring` runs the operators directly', () => {
			const evaluator = createEvaluator()
			const check = createCheck('age', 'above', 18)
			expect(evaluator.evaluate(check, { age: 25 })).toEqual({ check, state: 'met', actual: 25 })
			expect(evaluator.batch([check], { age: 25 })).toHaveLength(1)

			const calculator = createCalculator()
			expect(calculator.apply(10, createTransform('multiply', 2))).toBe(20)
			expect(
				calculator.chain(10, [createTransform('add', 5), createTransform('multiply', 2)]),
			).toBe(30)

			expect(createAggregator().aggregate([10, 20, 30], 'sum')).toBe(60)
		})

		it('`§ Numeric domains` confirms the float claims and the scaled-integer recipe', () => {
			expect(0.1 + 0.2).toBe(0.30000000000000004)
			expect(roundTo(0.1 + 0.2, 4)).toBe(0.3)
			expect(roundTo(1 / 1_000_000, 4)).toBe(0)
			expect(roundTo(1 / 1_000_000, 6)).toBe(0.000001)

			expect((100 * 1.05 * 1.05 * 1.15) / 6).toBe(21.131249999999998)
			expect(roundTo((100 * 1.05 * 1.05 * 1.15) / 6, 4)).toBe(21.1312)
			expect(roundTo(21.13125, 4)).toBe(21.1313)

			const numerator = 100n * 105n * 105n * 115n
			const denominator = 100n * 100n * 100n * 6n
			const scaled = (numerator * 20000n) / denominator
			const rounded = scaled % 2n >= 1n ? scaled / 2n + 1n : scaled / 2n
			expect(Number(rounded) / 10000).toBe(21.1313)
		})

		it('`§ Logical chaining` chains forward and backward', () => {
			const reason = createReason({ reasoners: [createLogicalReasoner()] })
			const rules = [
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
				createRule(
					'eligible',
					[
						createCompound('and', [
							createAtom('adult', 'equals', true),
							createAtom('accidents', 'below', 2),
						]),
					],
					createAtom('eligible', 'equals', true),
				),
			]

			const forward = expectLogical(
				reason.reason(
					{ age: 25, accidents: 0 },
					createLogicalDefinition('e', 'Eligibility', rules),
				),
			)
			expect(forward.conclusion).toBe('met')

			const goal = createLogicalDefinition('e', 'Eligibility', rules, {
				strategy: 'backward',
				depth: 5,
			})
			expect(expectLogical(reason.reason({ age: 25, accidents: 0 }, goal)).conclusion).toBe('met')
			reason.destroy()
		})

		it('`§ Reading what is there` refuses a missing field', () => {
			const reason = createReason({ reasoners: [createLogicalReasoner()] })
			const definition = createLogicalDefinition('credit', 'Credit', [
				createRule('low', [createAtom('credit', 'below', 600)], createAtom('low', 'equals', true)),
			])

			const result = expectLogical(reason.reason({}, definition))
			expect(result.conclusion).toBe('unread')
			expect(result.success).toBe(false)
			expect(result.refusals).toEqual([])
			expect(result.faults).toEqual([{ reason: 'missing', path: 'credit', expected: 'number' }])
			reason.destroy()
		})

		it('`§ The subject door` admits, repairs, and refuses a subject', () => {
			const definition = createLogicalDefinition(
				'adult',
				'Adult',
				[createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true))],
				{ shape: objectShape({ age: numberShape(), licensed: optionalShape(booleanShape()) }) },
			)
			const reasoner = createLogicalReasoner()

			const repaired = reasoner.reason({ age: '30' }, definition)
			expect(repaired.success).toBe(true)
			expect(repaired.repairs).toEqual([
				{ reason: 'type', path: ['age'], expected: 'number', received: '"30"' },
			])
			expect(reasoner.reason({ age: 30, agee: 1 }, definition).faults).toEqual([
				{ reason: 'extra', path: ['agee'] },
			])
			expect(reasoner.reason({ age: '30.0' }, definition).faults).toEqual([
				{ reason: 'type', path: ['age'], expected: 'number', received: '"30.0"' },
			])
		})

		it('`§ The subject door` operates the door on its own', () => {
			const door = createSubjectDoor()
			const shape = objectShape({ age: numberShape() })
			expect(door.admit({ age: '30' }, shape).subject).toEqual({ age: 30 })
			expect(door.admit({}, shape).faults).toEqual([
				{ reason: 'missing', path: ['age'], expected: 'number' },
			])
		})

		it('`§ Publishing definitions and results` validates the contracts', () => {
			const definition = createLogicalDefinition('e', 'Eligibility', [])
			const contract = createDefinitionContract()
			expect(contract.is(definition)).toBe(true)
			expect(contract.schema).toMatchObject({
				anyOf: [
					{ type: 'object', properties: { reasoning: { enum: ['quantitative'] } } },
					{ type: 'object', properties: { reasoning: { enum: ['logical'] } } },
					{ type: 'object', properties: { reasoning: { enum: ['symbolic'] } } },
					{ type: 'object', properties: { reasoning: { enum: ['deductive'] } } },
				],
			})
			expect(contract.is({})).toBe(false)
			const result = createLogicalReasoner().reason({}, definition)
			expect(resultContract.is(projectResult(result))).toBe(true)
			expect(resultContract.is({})).toBe(false)
		})

		it('`§ Symbolic solving` isolates and feeds forward with rounding', () => {
			const reason = createReason({ reasoners: [createSymbolicReasoner()] })
			const definition = createSymbolicDefinition(
				'pricing',
				'Pricing',
				[
					// net + tax = total → isolate: net = total - tax
					createEquation(
						'net',
						createOperation('add', createVariable('net'), createVariable('tax')),
						createVariable('total'),
						'net',
					),
					// discount = net * 10 / 100 — 'net' fed forward
					createEquation(
						'discount',
						createVariable('discount'),
						createOperation(
							'divide',
							createOperation('multiply', createVariable('net'), createConstant(10)),
							createConstant(100),
						),
						'discount',
					),
				],
				{ variables: { tax: 5 } },
			)

			const result = expectSymbolic(reason.reason({ total: 25 }, definition))
			expect(result.solutions).toEqual({ net: 20, discount: 2 })
			expect(definition.equations.map((equation) => equation.id)).toEqual(['net', 'discount'])
			reason.destroy()
		})

		it('`§ Deductive derivation and proof` derives facts and builds proofs', () => {
			const reason = createReason({ reasoners: [createDeductiveReasoner()] })
			const grandparent = createDeduction(
				'grand',
				[createFact('p1', 'parent', ['?x', '?y']), createFact('p2', 'parent', ['?y', '?z'])],
				createFact('c1', 'grandparent', ['?x', '?z']),
			)
			const definition = createDeductiveDefinition(
				'family',
				'Family',
				[
					createFact('f1', 'parent', ['alice', 'bob']),
					createFact('f2', 'parent', ['bob', 'carol'], 0.9),
				],
				[grandparent],
			)

			const result = expectDeductive(reason.reason({}, definition))
			expect(result.derived).toHaveLength(1)
			expect(result.derived[0]?.predicate).toBe('grandparent')
			expect(result.derived[0]?.terms).toEqual(['alice', 'carol'])
			expect(result.derived[0]?.confidence).toBe(0.9)
			expect(definition.facts.map((fact) => fact.id)).toEqual(['f1', 'f2'])
			expect(definition.deductions.map((deduction) => deduction.id)).toEqual(['grand'])

			const proved = expectDeductive(
				reason.reason(
					{},
					createDeductiveDefinition(
						'family',
						'Family',
						[
							createFact('f1', 'parent', ['alice', 'bob']),
							createFact('f2', 'parent', ['bob', 'carol']),
						],
						[grandparent],
						{ strategy: 'backward' },
					),
				),
			)
			expect(proved.derived[0]?.terms).toEqual(['alice', 'carol'])
			expect(proved.proof?.map((step) => step.deduction)).toEqual(['grand'])
			expect(proved.proof?.[0]?.premises.map((fact) => fact.id)).toEqual(['f1', 'f2'])
			reason.destroy()
		})

		it('`§ Shaping definitions as data` chains pure helpers across the JSON round trip', () => {
			const base = createQuantitativeDefinition('risk', 'Risk', [
				createFactorGroup('drivers', 'sum', [createStaticFactor('floor', 10)]),
			])

			const drivers = base.groups[0]
			const grown =
				drivers === undefined
					? base
					: replaceGroup(base, appendFactor(drivers, createFieldFactor('age', 'age')))

			const wide = appendGroup(
				grown,
				createFactorGroup('region', 'sum', [createStaticFactor('flat', 5)]),
				'drivers',
			)
			expect(wide.groups.map((group) => group.id)).toEqual(['drivers', 'region'])

			const merged = mergeQuantitativeDefinition(
				wide,
				createQuantitativeDefinition('risk', 'Risk v2', []),
			)
			expect(merged.name).toBe('Risk v2')

			expect(parseDefinition(JSON.stringify(merged))).toEqual(merged)
			expect(parseDefinition('{}')).toBeUndefined()
			expect(parseReasonResult('{}')).toBeUndefined()
			const outcome = createReason({ reasoners: [createLogicalReasoner()] }).reason(
				{ age: 21 },
				createLogicalDefinition('elig', 'Eligibility', [
					createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
				]),
			)
			expect(parseReasonResult(JSON.stringify(outcome))).toEqual(outcome)
		})

		it('`§ The definition workspace` mutates drafts with DefinitionBuilder', () => {
			const draft = createDefinitionBuilder(
				createQuantitativeDefinition('risk', 'Risk', [
					createFactorGroup('drivers', 'sum', [createStaticFactor('floor', 10)]),
				]),
			)

			draft.factors.append('drivers', createFieldFactor('age', 'age'))
			draft.factors.replace(
				'drivers',
				createFieldFactor('age', 'age', { checks: [createCheck('licensed', 'equals', true)] }),
			)
			draft.groups.append(createFactorGroup('region', 'sum', [createStaticFactor('flat', 5)]))
			draft.groups.prepend(createFactorGroup('base', 'sum', [createStaticFactor('seed', 1)]))
			expect(draft.groups.group('region')?.id).toBe('region')
			draft.clear('description')

			const reason = createReason({ reasoners: [createQuantitativeReasoner()] })
			const result = expectQuantitative(reason.reason({ age: 25, licensed: true }, draft.build()))
			expect(result.value).toBe(41)

			draft.groups.seat([createFactorGroup('only', 'sum', [])])
			expect(draft.build()).toEqual(draft.build())
			draft.destroy()
			reason.destroy()
		})

		it('`§ The definition workspace` exposes the accessor pair on every kind of draft', () => {
			const logical = createDefinitionBuilder(createLogicalDefinition('elig', 'Eligibility', []))
			logical.rules.append(
				createRule('adult', [createAtom('age', 'from', 18)], createAtom('adult', 'equals', true)),
			)
			expect(logical.rules.rule('adult')?.name).toBe('adult')
			expect(logical.rules.rules()).toHaveLength(1)

			const symbolic = createDefinitionBuilder(createSymbolicDefinition('rate', 'Rate', []))
			symbolic.equations.append(createEquation('e1', createVariable('x'), createConstant(42), 'x'))
			expect(symbolic.equations.equation('e1')?.target).toBe('x')
			symbolic.variables.add('x', 42)
			expect(symbolic.variables.variable('x')).toBe(42)

			const deductive = createDefinitionBuilder(
				createDeductiveDefinition('mortality', 'Mortality', [], []),
			)
			deductive.facts.append(createFact('f1', 'human', ['socrates']))
			expect(deductive.facts.fact('f1')?.predicate).toBe('human')
			deductive.deductions.append(
				createDeduction(
					'mortal',
					[createFact('p1', 'human', ['?x'])],
					createFact('c1', 'mortal', ['?x']),
				),
			)
			expect(deductive.deductions.deduction('mortal')?.name).toBe('mortal')
		})

		it('`§ Reasoning state and joins` drives the state, the join, and the collection directly', () => {
			const adult = createRule(
				'adult',
				[createAtom('age', 'from', 18)],
				createAtom('adult', 'equals', true),
			)
			const urgent = createRule(
				'urgent',
				[createAtom('age', 'from', 21)],
				createAtom('adult', 'equals', true),
				{ priority: -1 },
			)

			const state = new LogicalState([adult, urgent])
			expect(state.keys).toEqual(['adult'])
			expect(state.concludes('adult')).toBe(true)
			expect(state.concluders('adult').map((rule) => rule.id)).toEqual(['urgent', 'adult'])
			expect(state.atoms(adult).map((atom) => atom.check.field)).toEqual(['age'])
			expect(state.conclusions(adult)).toEqual([['adult', true]])
			expect(state.reads(adult)).toEqual([])
			expect(state.subscribers('adult')).toEqual([])
			expect(state.pending()).toEqual(['adult'])
			expect(state.drain().map((rule) => rule.id)).toEqual(['urgent', 'adult'])
			expect(state.record(urgent, 'unmet')).toBe('unmet')
			expect(state.outcome(urgent)).toBe('unmet')
			expect(state.dirty(urgent)).toBe(false)
			state.set('adult', true)
			expect(state.has('adult')).toBe(true)
			expect(state.field('adult')).toBe(true)
			expect(state.pending()).toEqual([])
			state.close('adult')
			expect(state.closed('adult')).toBe(true)
			state.mark('adult')
			expect(state.marked('adult')).toBe(true)
			state.refuse(adult, { cause: 'thrown', rule: 'adult', message: 'boom' })
			expect(state.refusal(adult)?.cause).toBe('thrown')
			expect(state.defects(adult)).toEqual([])
			expect(state.supplied({ adult: false })).toEqual(['adult'])

			const join = new DeductionJoin(
				indexByArity([
					createFact('f1', 'parent', ['alice', 'bob']),
					createFact('f2', 'parent', ['bob', 'carol']),
				]),
			)
			expect(join.count).toBe(2)
			expect(join.add(createFact('f3', 'parent', ['carol', 'dana']))).toBe(2)
			const chain = [
				createFact('p1', 'parent', ['?x', '?y']),
				createFact('p2', 'parent', ['?y', '?z']),
			]
			expect(join.resolve(chain)).toHaveLength(2)
			expect(join.match(chain, 2).map((match) => match.facts.map((fact) => fact.id))).toEqual([
				['f2', 'f3'],
			])

			const solved = new SymbolicState({ x: 2 })
			solved.set('y', 4)
			expect(solved.values).toEqual({ x: 2, y: 4 })

			const rules = new BuilderCollection<ReturnType<typeof createRule>>('RuleDraft')
			rules.seat([adult])
			rules.append(urgent)
			rules.prepend(createRule('seed', [], createAtom('seed', 'equals', true)))
			rules.replace(
				createRule('adult', [createAtom('age', 'from', 16)], createAtom('adult', 'equals', true)),
			)
			expect(rules.entry('urgent')?.priority).toBe(-1)
			expect(rules.entries().map((rule) => rule.id)).toEqual(['seed', 'adult', 'urgent'])
			expect(rules.remove('seed')).toBe(true)
			rules.destroy()
			expect(() => rules.entries()).toThrow('RuleDraft has been destroyed')
		})

		it('`§ The subject workspace` mutates fields with SubjectBuilder', () => {
			const applicant = createSubjectBuilder({ id: 'alice', age: 25 })
			applicant.set('region', 'CA')
			applicant.merge({ licensed: true, accidents: 0 })
			expect(applicant.remove(['accidents'])).toBe(true)
			expect(applicant.fields()).toEqual({
				id: 'alice',
				age: 25,
				region: 'CA',
				licensed: true,
			})

			expect(applicant.repeat(3).map((subject) => subject.id)).toEqual([
				'alice-0',
				'alice-1',
				'alice-2',
			])
			applicant.destroy()
		})
	})
})
