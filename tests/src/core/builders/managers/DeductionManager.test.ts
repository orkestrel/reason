import {
	createDeductionFixture as deduction,
	createDeductionManagerEvents as events,
	createDeductionManagerTargetCalls as createTargetCalls,
	createDeductionManagerDestroyedCalls as createDestroyedCalls,
} from '../../../../setup.js'
import { createDeductionManager, DeductionManager, isReasonError } from '@src/core'
import { describe, expect, it } from 'vitest'
import { isContractError } from '@orkestrel/contract'
import { captureError } from '@orkestrel/test'

// `DeductionManager` — the self-owning, kind-free manager over a deductive
// definition's `deductions`. Deduction order is LOAD-BEARING (backward proving
// iterates in declaration order and returns on first success), so placement is
// proved by the order the plural accessor reports. `remove` is the batch family
// reporting exactly what it removed, `seat` is the owning builder's SILENT bulk
// re-seat channel, and `destroy()` is idempotent with every other call
// afterwards throwing DESTROYED.

describe('DeductionManager — construction and accessors', () => {
	it('defaults to an empty collection and seeds from options', () => {
		expect(createDeductionManager().deductions()).toEqual([])
		expect(
			createDeductionManager({ deductions: [deduction('a')] })
				.deductions()
				.map((entry) => entry.id),
		).toEqual(['a'])
	})

	it('reads ONE deduction by id and ALL deductions in declaration order', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		expect(deductions.deduction('a')?.name).toBe('a')
		expect(deductions.deduction('absent')).toBeUndefined()
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['a', 'b'])
	})

	it('constructs identically through the class and the factory', () => {
		const seed = [deduction('a')]
		expect(new DeductionManager({ deductions: seed }).deductions()).toEqual(
			createDeductionManager({ deductions: seed }).deductions(),
		)
	})
})

describe('DeductionManager — option refusals', () => {
	it('refuses unknown and malformed options and keeps valid ones', () => {
		for (const options of [
			null,
			{ bogus: true },
			{ deductions: 'a' },
			{ on: 'bad' },
			{ error: 'bad' },
		]) {
			const refused = captureError(() => Reflect.construct(DeductionManager, [options]))
			expect(isContractError(refused)).toBe(true)
			expect(String(refused)).toContain('DeductionManager')
		}
		expect(Reflect.construct(DeductionManager, [undefined])).toBeInstanceOf(DeductionManager)
		expect(Reflect.construct(DeductionManager, [{ deductions: undefined }])).toBeInstanceOf(
			DeductionManager,
		)
		expect(createDeductionManager(undefined).deductions()).toEqual([])
		expect(Reflect.construct(DeductionManager, [{ deductions: undefined }]).deductions()).toEqual(
			[],
		)
	})
})

describe('DeductionManager — placement verbs', () => {
	it('appends at the end without a target and after the target with one', () => {
		const deductions = createDeductionManager()
		deductions.append(deduction('a'))
		deductions.append(deduction('b'))
		deductions.append(deduction('c'), 'a')
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['a', 'c', 'b'])
	})

	it('prepends at the start without a target and before the target with one', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		deductions.prepend(deduction('c'))
		deductions.prepend(deduction('d'), 'b')
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['c', 'a', 'd', 'b'])
	})

	it('replaces a same-id deduction IN PLACE and appends an unmatched one', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		deductions.replace(deduction('a', 'wise'))
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['a', 'b'])
		expect(deductions.deduction('a')?.conclusion.predicate).toBe('wise')
		deductions.replace(deduction('z'))
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['a', 'b', 'z'])
	})

	it('throws TARGET when a target names no existing deduction', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a')] })
		for (const call of createTargetCalls(deductions)) {
			const error = captureError(call)
			if (!isReasonError(error)) throw new Error('expected a ReasonError')
			expect(error.code).toBe('TARGET')
		}
	})

	it('emits the affected deduction id per write verb, AFTER the mutation', () => {
		const deductions = createDeductionManager()
		const recorded = events(deductions)
		deductions.append(deduction('a'))
		deductions.prepend(deduction('b'))
		deductions.replace(deduction('a', 'wise'))
		deductions.remove('a')
		expect(recorded.append.calls).toEqual([['a']])
		expect(recorded.prepend.calls).toEqual([['b']])
		expect(recorded.replace.calls).toEqual([['a']])
		expect(recorded.remove.calls).toEqual([['a']])
	})
})

describe('DeductionManager — the remove batch family', () => {
	it('removes ONE deduction by id and reports whether it was there', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		expect(deductions.remove('a')).toBe(true)
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['b'])
		expect(deductions.remove('absent')).toBe(false)
	})

	it('removes an id LIST and returns true only when every named id existed', () => {
		const deductions = createDeductionManager({
			deductions: [deduction('a'), deduction('b'), deduction('c')],
		})
		expect(deductions.remove(['a', 'b'])).toBe(true)
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['c'])
		expect(deductions.remove(['c', 'absent'])).toBe(false)
		expect(deductions.deductions()).toEqual([])
		expect(deductions.remove([])).toBe(true)
	})

	it('removes EVERY deduction with no argument', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		deductions.remove()
		expect(deductions.deductions()).toEqual([])
	})

	it('emits once per deduction actually removed, and nothing for an absent id', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		const recorded = events(deductions)
		deductions.remove('absent')
		expect(recorded.remove.calls).toEqual([])
		deductions.remove(['a', 'absent'])
		expect(recorded.remove.calls).toEqual([['a']])
		recorded.remove.clear()
		deductions.remove()
		expect(recorded.remove.calls).toEqual([['b']])
	})
})

describe('DeductionManager — seat, the silent bulk re-seat channel', () => {
	it('replaces the whole collection with a different one and emits nothing', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a'), deduction('b')] })
		const recorded = events(deductions)
		deductions.seat([deduction('c'), deduction('d')])
		expect(deductions.deductions().map((entry) => entry.id)).toEqual(['c', 'd'])
		expect(deductions.deduction('a')).toBeUndefined()
		expect(recorded.append.calls).toEqual([])
		expect(recorded.prepend.calls).toEqual([])
		expect(recorded.replace.calls).toEqual([])
		expect(recorded.remove.calls).toEqual([])
	})

	it('throws DESTROYED after the manager is destroyed', () => {
		const deductions = createDeductionManager()
		deductions.destroy()
		const error = captureError(() => deductions.seat([]))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('DESTROYED')
	})
})

describe('DeductionManager — destroy', () => {
	it('emits destroy once and is idempotent', () => {
		const deductions = createDeductionManager()
		const recorded = events(deductions)
		deductions.destroy()
		deductions.destroy()
		expect(recorded.destroy.count).toBe(1)
	})

	it('throws DESTROYED on every call after destroy', () => {
		const deductions = createDeductionManager({ deductions: [deduction('a')] })
		deductions.destroy()
		for (const call of createDestroyedCalls(deductions)) {
			const error = captureError(call)
			if (!isReasonError(error)) throw new Error('expected a ReasonError')
			expect(error.code).toBe('DESTROYED')
		}
	})
})
