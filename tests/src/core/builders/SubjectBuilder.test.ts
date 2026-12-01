import {
	runUpsertScenario,
	runRemoveScenario,
	runSubjectBuilderMergeScenario as runMergeScenario,
	createSubjectBuilderDestroyedCalls as createDestroyedCalls,
	createSubjectBuilderUnbrandedBuilder as createUnbrandedBuilder,
	deepFreeze,
	runTwice,
} from '../../../setup.js'
import type { SubjectBuilderEventMap, SubjectBuilderInterface, Subject } from '@src/core'
import { createSubjectBuilder, isReasonError, isSubjectBuilder } from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorders } from '@orkestrel/test'

// `SubjectBuilder` — the definitions & subjects capability layer's stateful
// subject builder: a flat single-collection workspace
// mutated through single-word methods, then `build()` a fresh plain
// `Subject` at act-time. Every mutation-then-build scenario that follows runs
// TWICE (fresh entities, same operations) and deep-equals the two outcomes,
// pinning both correctness and determinism in one assertion.

describe('SubjectBuilder — set / field / fields round-trip', () => {
	it('upserts fields through set and reads them back through field/fields', () => {
		const seed = deepFreeze<Subject>({ id: 's1', age: 30 })

		const [first, second] = runTwice(() => runUpsertScenario(seed))

		expect(first).toEqual({ id: 's1', age: 31, name: 'Alice' })
		expect(second).toEqual(first)

		const subject = createSubjectBuilder(seed)
		subject.set('age', 40)
		expect(subject.field('age')).toBe(40)
		expect(subject.field('missing')).toBeUndefined()
		expect(subject.fields()).toEqual({ id: 's1', age: 40 })
	})

	it('accepts id in the helper set while refusing it on the entity method', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		const error = captureError(() => subject.set('id', 'other'))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(subject.id).toBe('s1')
		expect(subject.build().id).toBe('s1')
	})
})

describe('SubjectBuilder — remove', () => {
	it('removes many keys with the array-first overload and returns true only when all existed', () => {
		const seed = deepFreeze<Subject>({ id: 's1', age: 30, name: 'Alice', extra: true })

		const [first, second] = runTwice(() => runRemoveScenario(seed))

		expect(first.allExisted).toBe(true)
		expect(first.built).toEqual({ id: 's1', extra: true })
		expect(second).toEqual(first)

		const subject = createSubjectBuilder(seed)
		expect(subject.remove(['age', 'missing'])).toBe(false)
		expect(subject.build()).toEqual({ id: 's1', name: 'Alice', extra: true })
	})

	it('removes one key with the single-key overload and returns whether it existed', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		expect(subject.remove('age')).toBe(true)
		expect(subject.remove('age')).toBe(false)
		expect(subject.build()).toEqual({ id: 's1' })
	})

	it('removes every field in key order with no arguments and refuses a destroyed builder', () => {
		const subject = createSubjectBuilder({ second: 2, first: 1, third: 3 })
		const events = createRecorders<SubjectBuilderEventMap, 'remove'>(subject.emitter, ['remove'])

		subject.remove()

		expect(subject.fields()).toEqual({})
		expect(events.remove.calls).toEqual([['second'], ['first'], ['third']])

		subject.destroy()
		const error = captureError(() => subject.remove())
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('DESTROYED')
		expect(error.message).toBe('SubjectBuilder has been destroyed')
	})

	it('throws MISMATCH when removing "id" and leaves the id intact', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		const error = captureError(() => subject.remove('id'))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')
		expect(subject.build()).toEqual({ id: 's1', age: 30 })
	})
})

describe('SubjectBuilder — merge', () => {
	it('reconciles incoming-wins from a plain Subject, base id preserved, emits merge(incoming)', () => {
		const base = deepFreeze<Subject>({ id: 's1', age: 30, name: 'Alice' })
		const incoming: Subject = { age: 31, extra: true }

		const [first, second] = runTwice(() => runMergeScenario(base, incoming))

		expect(first.built).toEqual({ id: 's1', age: 31, name: 'Alice', extra: true })
		expect(first.mergeCalls).toEqual([[incoming]])
		expect(second.built).toEqual(first.built)
	})
})

describe('SubjectBuilder — clear', () => {
	it('removes every non-id field and emits clear()', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30, name: 'Alice' })
		const events = createRecorders<SubjectBuilderEventMap, 'clear'>(subject.emitter, ['clear'])

		subject.clear()

		expect(subject.build()).toEqual({ id: 's1' })
		expect(events.clear.calls).toEqual([[]])
	})
})

describe('SubjectBuilder — repeat', () => {
	it('mints deterministic baseId-index ids and returns plain payloads without emitting', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		const events = createRecorders<SubjectBuilderEventMap, 'set' | 'remove' | 'merge' | 'clear'>(
			subject.emitter,
			['set', 'remove', 'merge', 'clear'],
		)

		const [first, second] = runTwice(() => subject.repeat(3))

		expect(first).toEqual([
			{ id: 's1-0', age: 30 },
			{ id: 's1-1', age: 30 },
			{ id: 's1-2', age: 30 },
		])
		expect(second).toEqual(first)
		expect(isSubjectBuilder(first[0])).toBe(false)
		expect(events.set.calls).toEqual([])
		expect(events.remove.calls).toEqual([])
		expect(events.merge.calls).toEqual([])
		expect(events.clear.calls).toEqual([])
	})
})

describe('SubjectBuilder — emitter event pins per verb', () => {
	it('carries the documented payload on set, remove, merge, and clear events', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		const events = createRecorders<SubjectBuilderEventMap, 'set' | 'remove' | 'merge' | 'clear'>(
			subject.emitter,
			['set', 'remove', 'merge', 'clear'],
		)

		subject.set('age', 31)
		subject.remove('age')
		subject.merge({ name: 'Alice' })
		subject.clear()

		expect(events.set.calls).toEqual([['age', 31]])
		expect(events.remove.calls).toEqual([['age']])
		expect(events.merge.calls).toEqual([[{ name: 'Alice' }]])
		expect(events.clear.calls).toEqual([[]])
	})
})

describe('SubjectBuilder — destroy', () => {
	it('throws DESTROYED from every method afterwards except emitter and destroy', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		subject.destroy()

		for (const call of createDestroyedCalls(subject)) {
			const error = captureError(call)
			if (!isReasonError(error)) throw new Error('expected a ReasonError')
			expect(error.code).toBe('DESTROYED')
		}
	})

	it('is idempotent and destroys the emitter LAST (a destroy listener still fires)', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		const events = createRecorders<SubjectBuilderEventMap, 'destroy'>(subject.emitter, ['destroy'])

		subject.destroy()
		expect(() => subject.destroy()).not.toThrow()

		expect(events.destroy.calls).toEqual([[]])
		expect(subject.emitter.destroyed).toBe(true)
	})
})

describe('SubjectBuilder — build determinism', () => {
	it('returns a fresh deep-equal snapshot from build() on every call', () => {
		const subject = createSubjectBuilder({ id: 's1', age: 30 })
		subject.set('name', 'Alice')

		const first = subject.build()
		const second = subject.build()

		expect(second).toEqual(first)
		expect(second).not.toBe(first)
	})
})

describe('SubjectBuilder — id defaulting, requirement, and seed protection', () => {
	it('defaults id to seed.id and lets options.id override it', () => {
		const seed = { id: 's1', age: 30 }
		expect(createSubjectBuilder(seed).id).toBe('s1')
		expect(createSubjectBuilder(seed, { id: 'custom' }).id).toBe('custom')
		expect(createSubjectBuilder(seed, { id: 'custom' }).build().id).toBe('custom')
	})

	it('builds anonymously when neither options.id nor a string seed.id is present', () => {
		const subject = createSubjectBuilder({ age: 30 })
		expect(subject.id).toBeUndefined()

		subject.set('name', 'Alice')
		const built = subject.build()
		expect(built).toEqual({ age: 30, name: 'Alice' })
		expect(Object.hasOwn(built, 'id')).toBe(false)

		const error = captureError(() => subject.set('id', 'other'))
		if (!isReasonError(error)) throw new Error('expected a ReasonError')
		expect(error.code).toBe('MISMATCH')

		const removeError = captureError(() => subject.remove('id'))
		if (!isReasonError(removeError)) throw new Error('expected a ReasonError')
		expect(removeError.code).toBe('MISMATCH')

		expect(subject.remove('age')).toBe(true)
		subject.merge({ extra: true })
		expect(subject.build()).toEqual({ name: 'Alice', extra: true })

		subject.clear()
		expect(subject.build()).toEqual({})
		expect(subject.id).toBeUndefined()
	})

	it('never leaks an "id" key into build() from a non-string seed.id', () => {
		const subject = createSubjectBuilder({ id: 42, age: 1 })
		expect(subject.id).toBeUndefined()
		const built = subject.build()
		expect(Object.hasOwn(built, 'id')).toBe(false)
		expect(built).toEqual({ age: 1 })
	})

	it('never leaks an "id" key when merging an id-carrying subject into an anonymous builder', () => {
		const subject = createSubjectBuilder({ age: 30 })
		subject.merge({ id: 's1', name: 'Alice' })
		const built = subject.build()
		expect(Object.hasOwn(built, 'id')).toBe(false)
		expect(built).toEqual({ age: 30, name: 'Alice' })
	})

	it('never leaks an "id" key from repeat() on an anonymous builder', () => {
		const subject = createSubjectBuilder({ age: 30 })
		const clones = subject.repeat(2)
		for (const clone of clones) expect(Object.hasOwn(clone, 'id')).toBe(false)
		expect(clones).toEqual([{ age: 30 }, { age: 30 }])
	})

	it('never mutates the seed (deep-frozen) across every mutation surface', () => {
		const seed = deepFreeze<Subject>({ id: 's1', age: 30, name: 'Alice' })
		const snapshot: Subject = { ...seed }

		const subject = createSubjectBuilder(seed)
		subject.set('age', 99)
		subject.remove('name')
		subject.merge({ extra: true })
		subject.clear()
		subject.repeat(2)

		expect(seed).toEqual(snapshot)
	})
})

describe('SubjectBuilder — brand soundness', () => {
	it('rejects a plain record forging a build() field as a SubjectBuilder', () => {
		const forged: unknown = createUnbrandedBuilder()
		expect(isSubjectBuilder(forged)).toBe(false)
	})

	it('accepts a real entity and rejects plain built data', () => {
		const subject: SubjectBuilderInterface = createSubjectBuilder({ id: 's1', age: 30 })
		expect(isSubjectBuilder(subject)).toBe(true)
		expect(isSubjectBuilder(subject.build())).toBe(false)
	})
})
