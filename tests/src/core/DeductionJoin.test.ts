import type { Fact } from '@src/core'
import { DeductionJoin, createFact, indexByArity } from '@src/core'
import { isContractError } from '@orkestrel/contract'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorder } from '@orkestrel/test'

describe('DeductionJoin', () => {
	it('writes each newly registered object id into the identities table it was given', () => {
		const identities = new Map<object, number>()
		const marker = { label: 'ada' }
		const join = new DeductionJoin(new Map(), { identities })
		join.add(createFact('a', 'owns', [marker, 'x']))
		expect(identities.size).toBe(0)
		expect(join.resolve([createFact('p', 'owns', [marker, '?what'])])).toEqual([{ '?what': 'x' }])
		expect(identities.has(marker)).toBe(true)
		const shared = new DeductionJoin(new Map(), { identities })
		shared.add(createFact('b', 'owns', [marker, 'y']))
		expect(shared.resolve([createFact('p', 'owns', [marker, '?what'])])).toEqual([{ '?what': 'y' }])
		expect(identities.size).toBe(1)
	})

	it('refuses an identities option that is not a Map', () => {
		for (const identities of [new WeakMap(), [], 'table', 3]) {
			const refused = captureError(() =>
				Reflect.construct(DeductionJoin, [new Map(), { identities }]),
			)
			expect(isContractError(refused)).toBe(true)
			expect(isContractError(refused) ? refused.message : undefined).toContain(
				'DeductionJoin: identities must be',
			)
		}
		const unknown = captureError(() =>
			Reflect.construct(DeductionJoin, [new Map(), { identity: new Map() }]),
		)
		expect(isContractError(unknown)).toBe(true)
		expect(isContractError(unknown) ? unknown.message : undefined).toContain(
			'DeductionJoin: unknown option "identity"',
		)
		expect(Reflect.construct(DeductionJoin, [new Map(), { identities: undefined }])).toBeInstanceOf(
			DeductionJoin,
		)
	})

	it('joins consistent bindings in fact order and starts each resolution from empty bindings', () => {
		const join = new DeductionJoin(
			indexByArity([
				createFact('person', 'human', ['Ada']),
				createFact('city', 'resident', ['Ada', 'London']),
			]),
		)
		expect(
			join.resolve([
				createFact('human', 'human', ['?person']),
				createFact('resident', 'resident', ['?person', '?city']),
			]),
		).toEqual([{ '?person': 'Ada', '?city': 'London' }])
		expect(join.resolve([])).toEqual([{}])
		expect(join.resolve([createFact('missing', 'missing', ['?person'])])).toEqual([])
	})

	it('keeps a variable bound to a ? string constant for later premises', () => {
		const join = new DeductionJoin(
			indexByArity([
				createFact('role', 'has', ['role', '?x']),
				createFact('allowed', 'allowed', ['admin']),
			]),
		)
		const role = createFact('p1', 'has', ['role', '?r'])
		expect(join.resolve([role])).toEqual([{ '?r': '?x' }])
		expect(join.resolve([role, createFact('p2', 'allowed', ['?r'])])).toEqual([])
		expect(join.resolve([createFact('p1', 'has', ['role', 'admin'])])).toEqual([])
	})

	it('closes the caller iterator on an empty stage without reading another premise', () => {
		const closed = createRecorder<[]>()
		const premises = Object.defineProperty(
			[createFact('missing', 'missing', [])],
			Symbol.iterator,
			{
				value: function* () {
					try {
						yield createFact('missing', 'missing', [])
						throw new Error('The next premise must remain unread')
					} finally {
						closed.handler()
					}
				},
			},
		)
		expect(new DeductionJoin(new Map()).resolve(premises)).toEqual([])
		expect(closed.calls).toEqual([[]])
	})

	it('joins a broad premise list without recursive stack growth', () => {
		const fact = createFact('fact', 'human', ['Ada'])
		const premises: readonly Fact[] = Array.from({ length: 20000 }, () => fact)
		expect(new DeductionJoin(indexByArity([fact])).resolve(premises)).toEqual([{}])
	})

	it('selects tightest premise bucket while sorting matches canonically by premise order', () => {
		const facts = [
			createFact('e1', 'edge', ['a', 'x1']),
			createFact('e2', 'edge', ['b', 'x2']),
			createFact('e3', 'edge', ['c', 'x3']),
			createFact('e4', 'edge', ['x1', 'z1']),
			createFact('e5', 'edge', ['x2', 'z2']),
			createFact('e6', 'edge', ['x3', 'z3']),
			createFact('t1', 'tag', ['z3', 'gold']),
			createFact('t2', 'tag', ['z1', 'gold']),
			createFact('k1', 'k', [1, 'first']),
			createFact('k2', 'k', [1, 'second']),
			createFact('m1', 'm', ['second', 'm-first']),
			createFact('m2', 'm', ['first', 'm-second']),
		]
		const join = new DeductionJoin(indexByArity(facts))
		expect(
			join.resolve([
				createFact('p1', 'edge', ['?a', '?b']),
				createFact('p2', 'edge', ['?b', '?c']),
				createFact('p3', 'tag', ['?c', 'gold']),
			]),
		).toEqual([
			{ '?a': 'a', '?b': 'x1', '?c': 'z1' },
			{ '?a': 'c', '?b': 'x3', '?c': 'z3' },
		])
		expect(
			join.resolve([
				createFact('pk', 'k', [1, '?label']),
				createFact('pm', 'm', ['?label', '?tag']),
			]),
		).toEqual([
			{ '?label': 'first', '?tag': 'm-second' },
			{ '?label': 'second', '?tag': 'm-first' },
		])
	})

	it('distinguishes signed zero, NaN, strings, and colliding symbol descriptions', () => {
		const symA = Symbol('shared')
		const symB = Symbol('shared')
		const join = new DeductionJoin(
			indexByArity([
				createFact('n0', 'num', [-0]),
				createFact('zstr', 'num', ['0']),
				createFact('nn', 'nan', [Number.NaN]),
				createFact('nstr', 'nan', ['NaN']),
				createFact('sa', 'sym', [symA, 'A']),
				createFact('sb', 'sym', [symB, 'B']),
				createFact('q1', 'lit', ['?x']),
				createFact('q2', 'box', ['?x', 'yes']),
			]),
		)
		expect(join.resolve([createFact('p', 'num', [+0])])).toEqual([{}])
		expect(join.resolve([createFact('p', 'num', ['0'])])).toEqual([{}])
		expect(join.resolve([createFact('p', 'nan', [Number.NaN])])).toEqual([{}])
		expect(join.resolve([createFact('p', 'sym', [symA, '?out'])])).toEqual([{ '?out': 'A' }])
		expect(join.resolve([createFact('p', 'sym', [symB, '?out'])])).toEqual([{ '?out': 'B' }])
		expect(
			join.resolve([createFact('p1', 'lit', ['?v']), createFact('p2', 'box', ['?v', '?flag'])]),
		).toEqual([{ '?v': '?x', '?flag': 'yes' }])
	})

	it('isolates repeated resolve invocations and respects watermark and limit bounds in match', () => {
		const join = new DeductionJoin(new Map())
		const f1 = createFact('f1', 'a', ['x'])
		const f2 = createFact('f2', 'b', ['x', 1])
		const f3 = createFact('f3', 'b', ['x', 2])
		const f4 = createFact('f4', 'b', ['x', 3])
		expect(join.add(f1)).toBe(0)
		expect(join.add(f2)).toBe(1)
		expect(join.count).toBe(2)

		const premises = [createFact('pa', 'a', ['?x']), createFact('pb', 'b', ['?x', '?y'])]
		expect(join.match(premises, -1, 2)).toEqual([
			{ bindings: { '?x': 'x', '?y': 1 }, facts: [f1, f2] },
		])
		expect(join.add(f3)).toBe(2)
		expect(join.add(f4)).toBe(3)
		expect(join.match(premises, 2, 3)).toEqual([
			{ bindings: { '?x': 'x', '?y': 2 }, facts: [f1, f3] },
		])
		expect(join.match(premises, 2, 2)).toEqual([])

		const isolated = new DeductionJoin(indexByArity([f1, f2]))
		expect(isolated.resolve([createFact('miss', 'missing', [])])).toEqual([])
		expect(isolated.resolve(premises)).toEqual([{ '?x': 'x', '?y': 1 }])
		expect(isolated.resolve([createFact('pa', 'a', ['?x'])])).toEqual([{ '?x': 'x' }])
	})

	it('populates positional buckets lazily on first constrained query and keeps them updated on subsequent add calls', () => {
		const join = new DeductionJoin(new Map())
		const p1 = createFact('e1', 'edge', ['n1', 'n2'])
		const p2 = createFact('e2', 'edge', ['n2', 'target'])
		join.add(p1)
		join.add(p2)

		expect(join.match([createFact('open', 'edge', ['?a', '?b'])])).toEqual([
			{ bindings: { '?a': 'n1', '?b': 'n2' }, facts: [p1] },
			{ bindings: { '?a': 'n2', '?b': 'target' }, facts: [p2] },
		])

		expect(join.resolve([createFact('tight', 'edge', ['?src', 'target'])])).toEqual([
			{ '?src': 'n2' },
		])

		const p3 = createFact('e3', 'edge', ['n3', 'target'])
		join.add(p3)
		expect(join.match([createFact('tight', 'edge', ['?src', 'target'])], 2, 3)).toEqual([
			{ bindings: { '?src': 'n3' }, facts: [p3] },
		])
		expect(join.resolve([createFact('tight', 'edge', ['?src', 'target'])])).toEqual([
			{ '?src': 'n2' },
			{ '?src': 'n3' },
		])
	})

	it('seeds count and monotonic orders when constructed from a non-empty arity index', () => {
		const f0 = createFact('e0', 'edge', ['a', 'b'])
		const f1 = createFact('e1', 'edge', ['b', 'c'])
		const seeded = new DeductionJoin(indexByArity([f0, f1]))
		const edgePremise = createFact('p', 'edge', ['?x', '?y'])
		expect(seeded.count).toBe(2)
		expect(seeded.match([edgePremise])).toEqual([
			{ bindings: { '?x': 'a', '?y': 'b' }, facts: [f0] },
			{ bindings: { '?x': 'b', '?y': 'c' }, facts: [f1] },
		])

		const f2 = createFact('e2', 'edge', ['c', 'd'])
		expect(seeded.add(f2)).toBe(2)
		expect(seeded.count).toBe(3)
		expect(seeded.match([edgePremise], 1, 3)).toEqual([
			{ bindings: { '?x': 'b', '?y': 'c' }, facts: [f1] },
			{ bindings: { '?x': 'c', '?y': 'd' }, facts: [f2] },
		])
	})

	it('preserves first-premise negative zero sign across tightest-first normal and 66-premise joins', () => {
		const normalFacts = [
			createFact('p-neg', 'p', [-0, 'a']),
			createFact('p-1', 'p', [1, 'a']),
			createFact('p-2', 'p', [2, 'a']),
			createFact('q-pos', 'q', [0]),
		]
		const normalJoin = new DeductionJoin(indexByArity(normalFacts))
		const normalPremises = [createFact('a1', 'p', ['?x', 'a']), createFact('a2', 'q', ['?x'])]
		const normalResolved = normalJoin.resolve(normalPremises)
		expect(normalResolved).toHaveLength(1)
		expect(Object.is(normalResolved[0]?.['?x'], -0)).toBe(true)
		const normalMatched = normalJoin.match(normalPremises)
		expect(normalMatched).toHaveLength(1)
		expect(Object.is(normalMatched[0]?.bindings['?x'], -0)).toBe(true)

		const wideFacts: readonly Fact[] = [
			createFact('w0-neg', 'p0', [-0, 'a']),
			createFact('w0-1', 'p0', [1, 'a']),
			createFact('w0-2', 'p0', [2, 'a']),
			...Array.from({ length: 64 }, (_, index) =>
				createFact(`w${index + 1}`, `p${index + 1}`, ['a']),
			),
			createFact('wq', 'q', [0]),
		]
		const wideJoin = new DeductionJoin(indexByArity(wideFacts))
		const widePremises: readonly Fact[] = [
			createFact('wp0', 'p0', ['?x', 'a']),
			...Array.from({ length: 64 }, (_, index) =>
				createFact(`wp${index + 1}`, `p${index + 1}`, ['a']),
			),
			createFact('wpq', 'q', ['?x']),
		]
		const wideResolved = wideJoin.resolve(widePremises)
		expect(wideResolved).toHaveLength(1)
		expect(Object.is(wideResolved[0]?.['?x'], -0)).toBe(true)
		const wideMatched = wideJoin.match(widePremises)
		expect(wideMatched).toHaveLength(1)
		expect(Object.is(wideMatched[0]?.bindings['?x'], -0)).toBe(true)
	})
})
