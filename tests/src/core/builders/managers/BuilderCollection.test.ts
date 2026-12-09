import {
	type Entry,
	createEntry as entry,
	createBuilderCollection as collection,
	createBuilderCollectionTargetCalls as createTargetCalls,
	createBuilderCollectionDestroyedCalls as createDestroyedCalls,
} from '../../../../setup.js'
import { BuilderCollection, isReasonError } from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError } from '@orkestrel/test'

// `BuilderCollection<T>` — the id-keyed collection state the list managers share by
// COMPOSITION. It owns its array as copy-on-write state, delegates every write verb
// to the exported collection-level pure helper, emits nothing itself, reports from
// `remove` whether the id was there, and names its OWNER in the DESTROYED message.

describe('BuilderCollection — accessors', () => {
	it('reads ONE entry by id and ALL entries in order', () => {
		const entries = collection('a', 'b')
		expect(entries.entry('a')).toEqual(entry('a'))
		expect(entries.entry('absent')).toBeUndefined()
		expect(entries.entries().map((element) => element.id)).toEqual(['a', 'b'])
	})

	it('starts empty until it is seated', () => {
		expect(new BuilderCollection<Entry>('TestOwner').entries()).toEqual([])
	})
})

describe('BuilderCollection — placement verbs', () => {
	it('appends at the end without a target and after the target with one', () => {
		const entries = collection()
		entries.append(entry('a'))
		entries.append(entry('b'))
		entries.append(entry('c'), 'a')
		expect(entries.entries().map((element) => element.id)).toEqual(['a', 'c', 'b'])
	})

	it('prepends at the start without a target and before the target with one', () => {
		const entries = collection('a', 'b')
		entries.prepend(entry('c'))
		entries.prepend(entry('d'), 'b')
		expect(entries.entries().map((element) => element.id)).toEqual(['c', 'a', 'd', 'b'])
	})

	it('repositions a re-appended id rather than updating it in place', () => {
		const entries = collection('a', 'b')
		entries.append(entry('a', 9))
		expect(entries.entries().map((element) => element.id)).toEqual(['b', 'a'])
		expect(entries.entry('a')?.value).toBe(9)
	})

	it('replaces a same-id entry IN PLACE and appends an unmatched one', () => {
		const entries = collection('a', 'b')
		entries.replace(entry('a', 9))
		expect(entries.entries().map((element) => element.id)).toEqual(['a', 'b'])
		expect(entries.entry('a')?.value).toBe(9)
		entries.replace(entry('z'))
		expect(entries.entries().map((element) => element.id)).toEqual(['a', 'b', 'z'])
	})

	it('throws TARGET when a target names no entry', () => {
		const entries = collection('a')
		for (const call of createTargetCalls(entries)) {
			const error = captureError(call)
			if (!isReasonError(error)) throw new Error('expected a ReasonError')
			expect(error.code).toBe('TARGET')
		}
	})

	it('never mutates the seed array it was seated with', () => {
		const seed = [entry('a')]
		const entries = new BuilderCollection<Entry>('TestOwner')
		entries.seat(seed)
		entries.append(entry('b'))
		entries.remove('a')
		expect(seed).toEqual([entry('a')])
	})
})

describe('BuilderCollection — remove', () => {
	it('reports whether an entry with that id was there', () => {
		const entries = collection('a', 'b')
		expect(entries.remove('a')).toBe(true)
		expect(entries.entries().map((element) => element.id)).toEqual(['b'])
		expect(entries.remove('a')).toBe(false)
		expect(entries.entries().map((element) => element.id)).toEqual(['b'])
	})

	it('removes every same-id twin in one call', () => {
		const entries = new BuilderCollection<Entry>('TestOwner')
		entries.seat([entry('a', 1), entry('a', 2), entry('b')])
		expect(entries.remove('a')).toBe(true)
		expect(entries.entries().map((element) => element.id)).toEqual(['b'])
	})
})

describe('BuilderCollection — seat', () => {
	it('replaces the whole collection in one assignment', () => {
		const entries = collection('a', 'b')
		entries.seat([entry('c')])
		expect(entries.entries().map((element) => element.id)).toEqual(['c'])
		entries.seat([])
		expect(entries.entries()).toEqual([])
	})
})

describe('BuilderCollection — destroy', () => {
	it('is idempotent', () => {
		const entries = collection()
		entries.destroy()
		expect(() => entries.destroy()).not.toThrow()
	})

	it('throws a DESTROYED error naming its OWNER on every other call', () => {
		const entries = collection('a')
		entries.destroy()
		for (const call of createDestroyedCalls(entries)) {
			const error = captureError(call)
			if (!isReasonError(error)) throw new Error('expected a ReasonError')
			expect(error.code).toBe('DESTROYED')
			expect(error.message).toBe('TestOwner has been destroyed')
		}
	})
})
