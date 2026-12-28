import {
	createCompactHead,
	expandCompactCodebook,
	foldLinearWeights,
	ReasonError,
	scoreCompactMatrix,
	selectCompactLabel,
} from '@src/core'
import { createHostileValues } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'

describe('CompactHead', () => {
	it('scores and classifies matrix heads with polarity, bias, and folded basis parity', () => {
		const head = createCompactHead({
			labels: ['neg', 'pos'],
			width: 2,
			matrix: Float64Array.of(-1, 0, 1, 0),
			bias: Float64Array.of(0.5, 0),
			polarity: 'max',
		})
		expect(head.labels).toEqual(['neg', 'pos'])
		expect(head.width).toBe(2)
		expect(head.polarity).toBe('max')
		expect(Array.from(head.score([3, 0]))).toEqual([-2.5, 3])
		expect(head.classify([3, 0])).toBe('pos')
		expect(head.classify([0, 0])).toBe('neg')

		const minHead = createCompactHead({
			labels: ['low', 'high'],
			width: 2,
			matrix: Float64Array.of(1, 0, -1, 0),
			polarity: 'min',
		})
		expect(minHead.classify([2, 0])).toBe('high')
		expect(selectCompactLabel(Float64Array.of(1, 1), ['a', 'b'], 'max')).toBe('a')

		const raw = expandCompactCodebook('AB', 2, 11)
		const basis = Float64Array.of(1, 0, 2, 0, 1, -1)
		const folded = foldLinearWeights(raw, 2, 2, basis, 3)
		const codebookHead = createCompactHead({
			labels: ['c0', 'c1'],
			width: 3,
			codebook: 'AB',
			basis,
			exponent: 11,
		})
		const sample = [0.5, -1, 2]
		expect(Array.from(codebookHead.score(sample))).toEqual(
			Array.from(scoreCompactMatrix(sample, folded, undefined, 2, 3)),
		)
	})

	it('refuses invalid options, ambiguous matrix/codebook, and hostile feature vectors', () => {
		expect(() => createCompactHead({ labels: ['a'], width: 1 })).toThrow(ReasonError)
		expect(() =>
			createCompactHead({
				labels: ['a'],
				width: 1,
				matrix: Float64Array.of(1),
				codebook: 'A',
			}),
		).toThrow(ReasonError)
		expect(() =>
			createCompactHead({
				labels: ['a'],
				width: 1,
				matrix: Float64Array.of(1),
				exponent: 11,
			}),
		).toThrow(ReasonError)
		expect(() =>
			createCompactHead({ labels: ['a'], width: -0, matrix: Float64Array.of(1) }),
		).toThrow(ReasonError)
		expect(() =>
			createCompactHead({ labels: ['a', 'a'], width: 1, matrix: Float64Array.of(1, 2) }),
		).toThrow(ReasonError)

		const head = createCompactHead({
			labels: ['a', 'b'],
			width: 2,
			matrix: Float64Array.of(1, 0, 0, 1),
		})
		for (const hostile of createHostileValues()) {
			expect(() => Reflect.apply(head.score, head, [hostile])).toThrow(ReasonError)
		}
	})
})
