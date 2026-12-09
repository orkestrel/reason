import { LogicalState, createAtom, createRule } from '@src/core'
import { isContractError } from '@orkestrel/contract'
import { captureError } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'

describe('LogicalState', () => {
	const concluding = createRule(
		'r',
		[createAtom('a', 'equals', 1)],
		createAtom('ok', 'equals', true),
	)

	it('keeps fields within each reasoning call', () => {
		const state = new LogicalState([concluding])
		const other = new LogicalState([concluding])
		state.set('eligible', true)
		expect(state.field('eligible')).toBe(true)
		expect(state.has('eligible')).toBe(true)
		expect(state.fields).toEqual({ eligible: true })
		expect(other.fields).toEqual({})
		expect(other.has('eligible')).toBe(false)
	})

	it('knows the keys its rules conclude, and which rules conclude them', () => {
		const state = new LogicalState([concluding])
		expect(state.keys).toEqual(['ok'])
		expect(state.concludes('ok')).toBe(true)
		expect(state.concludes('a')).toBe(false)
		expect(state.concluders('ok')).toEqual([concluding])
		expect(state.concluders('a')).toEqual([])
	})

	it('reopens a closed key when it is derived, and keeps a mark separately', () => {
		const state = new LogicalState([concluding])
		expect(state.closed('ok')).toBe(false)
		state.close('ok')
		state.mark('ok')
		expect(state.closed('ok')).toBe(true)
		expect(state.marked('ok')).toBe(true)
		state.set('ok', true)
		expect(state.closed('ok')).toBe(false)
		expect(state.marked('ok')).toBe(true)
	})

	it('holds one refusal for a rule, by the rule itself', () => {
		const rule = createRule('r', [createAtom('a', 'equals', 1)], createAtom('ok', 'equals', true))
		const state = new LogicalState([rule])
		expect(state.refusal(rule)).toBeUndefined()
		state.refuse(rule, { cause: 'thrown', rule: 'r', message: 'boom' })
		expect(state.refusal(rule)).toEqual({ cause: 'thrown', rule: 'r', message: 'boom' })
		expect(state.refusal({ ...rule })).toBeUndefined()
	})

	it('holds a key literally named __proto__ as own data, inheriting nothing', () => {
		const state = new LogicalState([])
		const prototype = { inherited: true }
		state.set('__proto__', prototype)
		state.set('own', false)
		expect(state.field('inherited')).toBeUndefined()
		expect(Object.getPrototypeOf(state.fields)).toBe(null)
		expect(Object.keys(state.fields)).toEqual(['__proto__', 'own'])
		expect(state.has('__proto__')).toBe(true)
	})

	it('pre-extracts priority order, atoms, conclusions, closed reads, and ranked concluders', () => {
		const low = createRule(
			'low',
			[createAtom('mid', 'equals', true)],
			createAtom('out', 'equals', 1),
			{
				priority: 2,
			},
		)
		const high = createRule(
			'high',
			[
				createAtom('mid', 'equals', true),
				createAtom('mid', 'equals', true),
				createAtom('input', 'equals', 1),
			],
			createAtom('out', 'equals', 2),
			{ priority: -1 },
		)
		const mid = createRule(
			'mid',
			[createAtom('seed', 'equals', true)],
			createAtom('mid', 'equals', true),
		)
		const state = new LogicalState([low, high, mid])

		expect(state.ordered.map((rule) => rule.id)).toEqual(['high', 'mid', 'low'])
		expect(state.concluders('out').map((rule) => rule.id)).toEqual(['high', 'low'])
		expect(state.conclusions(high)).toEqual([['out', 2]])
		expect(state.atoms(high).map((atom) => atom.check.field)).toEqual(['mid', 'mid', 'input'])
		expect(state.reads(high)).toEqual(['mid'])
	})

	it('indexes subscribers in priority order and wakes only readers of set or closed keys', () => {
		const low = createRule(
			'low',
			[createAtom('mid', 'equals', true)],
			createAtom('out', 'equals', 1),
			{ priority: 5 },
		)
		const high = createRule(
			'high',
			[createAtom('mid', 'equals', true), createAtom('gate', 'equals', true)],
			createAtom('out', 'equals', 2),
			{ priority: -2 },
		)
		const gate = createRule(
			'gate-rule',
			[createAtom('input', 'equals', true)],
			createAtom('gate', 'equals', true),
			{ priority: 0 },
		)
		const mid = createRule(
			'mid-rule',
			[createAtom('seed', 'equals', true)],
			createAtom('mid', 'equals', true),
			{ priority: 1 },
		)
		const state = new LogicalState([low, mid, high, gate])

		expect(state.subscribers('mid').map((rule) => rule.id)).toEqual(['high', 'low'])
		expect(state.subscribers('gate').map((rule) => rule.id)).toEqual(['high'])
		expect(state.subscribers('seed')).toEqual([])
		expect(state.pending()).toEqual(['out', 'mid', 'gate'])

		expect(state.drain().map((rule) => rule.id)).toEqual(['high', 'gate-rule', 'mid-rule', 'low'])
		expect(state.drain()).toEqual([])
		expect(state.dirty(high)).toBe(false)

		state.record(high, 'unread')
		expect(state.outcome(high)).toBe('unread')

		state.set('mid', true)
		expect(state.pending()).toEqual(['out', 'gate'])
		expect(state.dirty(high)).toBe(true)
		expect(state.dirty(low)).toBe(true)
		expect(state.dirty(gate)).toBe(false)
		expect(state.drain().map((rule) => rule.id)).toEqual(['high', 'low'])

		state.close('gate')
		expect(state.closed('gate')).toBe(true)
		expect(state.pending()).toEqual(['out'])
		expect(state.drain().map((rule) => rule.id)).toEqual(['high'])

		// Re-closing an already closed key does not re-queue subscribers.
		state.close('gate')
		expect(state.drain()).toEqual([])
	})

	it('shares static topology from a template while isolating per-call state and defects', () => {
		const broken = createRule(
			'broken',
			[createAtom('missing', 'from', 'not-a-number')],
			createAtom('bad', 'equals', true),
		)
		const reader = createRule(
			'reader',
			[createAtom('bad', 'equals', true)],
			createAtom('done', 'equals', true),
			{ priority: 1 },
		)
		const template = new LogicalState([reader, broken], {
			empty: false,
			skipped: ['Skipped rule "off" (disabled)'],
			refusals: [{ cause: 'definition', index: 2 }],
		})
		expect(template.defects(broken)).toEqual([{ cause: 'definition', rule: 'broken' }])
		const cleanFirst = template.defects(reader)
		expect(cleanFirst).toEqual([])
		expect(template.defects(reader)).toBe(cleanFirst)
		expect(template.empty).toBe(false)
		expect(template.skipped).toEqual(['Skipped rule "off" (disabled)'])
		expect(template.refusals).toEqual([{ cause: 'definition', index: 2 }])

		const first = new LogicalState([reader, broken], { template })
		const second = new LogicalState([reader, broken], { template })
		expect(first.rules).toBe(template.rules)
		expect(first.ordered).toBe(template.ordered)
		expect(first.subscribers('bad')).toBe(template.subscribers('bad'))
		expect(first.skipped).toBe(template.skipped)
		expect(first.refusals).toBe(template.refusals)
		expect(first.defects(reader)).toBe(cleanFirst)
		expect(second.defects(reader)).toBe(cleanFirst)
		expect(second.defects(broken)).toEqual([{ cause: 'definition', rule: 'broken' }])

		first.drain()
		first.set('bad', true)
		first.close('done')
		first.mark('done')
		first.refuse(reader, { cause: 'thrown', rule: 'reader', message: 'boom' })
		first.record(broken, 'unmet')

		expect(second.has('bad')).toBe(false)
		expect(second.closed('done')).toBe(false)
		expect(second.marked('done')).toBe(false)
		expect(second.refusal(reader)).toBeUndefined()
		expect(second.outcome(broken)).toBeUndefined()
		expect(second.pending()).toEqual(['done', 'bad'])
		expect(second.drain().map((rule) => rule.id)).toEqual(['broken', 'reader'])
	})

	it('breaks a priority tie in concluders by authored order', () => {
		const first = createRule(
			'first',
			[createAtom('a', 'equals', 1)],
			createAtom('out', 'equals', 1),
		)
		const second = createRule(
			'second',
			[createAtom('a', 'equals', 1)],
			createAtom('out', 'equals', 2),
		)
		const urgent = createRule(
			'urgent',
			[createAtom('a', 'equals', 1)],
			createAtom('out', 'equals', 3),
			{
				priority: -1,
			},
		)
		const state = new LogicalState([first, second, urgent])
		expect(state.concluders('out').map((rule) => rule.id)).toEqual(['urgent', 'first', 'second'])
	})

	it('refuses a template that is not a LogicalState, and an option of the wrong type', () => {
		const template = new LogicalState([concluding])
		const lookalike = { ...template, rules: template.rules }
		const cases: ReadonlyArray<readonly [string, unknown]> = [
			['template', { template: lookalike }],
			['template', { template: 'state' }],
			['empty', { empty: 'no' }],
			['skipped', { skipped: [1] }],
			['refusals', { refusals: [{ cause: 'tired' }] }],
		]
		for (const [path, options] of cases) {
			const refused = captureError(() => Reflect.construct(LogicalState, [[concluding], options]))
			expect(isContractError(refused)).toBe(true)
			expect(isContractError(refused) ? refused.message : undefined).toContain(
				`LogicalState: ${path} must be`,
			)
		}
		const unknown = captureError(() =>
			Reflect.construct(LogicalState, [[concluding], { templat: template }]),
		)
		expect(isContractError(unknown)).toBe(true)
		expect(isContractError(unknown) ? unknown.message : undefined).toContain(
			'LogicalState: unknown option "templat"',
		)
		expect(Reflect.construct(LogicalState, [[concluding], { template }])).toBeInstanceOf(
			LogicalState,
		)
	})

	it('finds supplied conclusion keys across flat keys and nested field paths', () => {
		const dotted = createRule(
			'dotted',
			[createAtom('input', 'equals', true)],
			createAtom('a.b', 'equals', true),
		)
		const nested = createRule(
			'nested',
			[createAtom(['nested', 'flag'], 'equals', true)],
			createAtom(['nested', 'flag'], 'equals', true),
		)
		const state = new LogicalState([dotted, nested])

		expect(state.supplied({ 'a.b': undefined, nested: { flag: true } })).toEqual([
			'a.b',
			'nested.flag',
		])
		expect(state.supplied({ input: true })).toEqual([])
	})
})
