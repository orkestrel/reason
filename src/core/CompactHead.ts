import type { OptionFieldsFor } from '@orkestrel/contract'
import type { CompactHeadInterface, CompactHeadOptions, CompactHeadPolarity } from './types.js'
import {
	defaultOption,
	optionalOption,
	optionFaultToError,
	requiredOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { COMPACT_HEAD_EXPONENT } from './constants.js'
import { ReasonError } from './errors.js'
import {
	expandCompactCodebook,
	foldLinearWeights,
	scoreCompactMatrix,
	selectCompactLabel,
} from './helpers.js'
import {
	isCompactCodebook,
	isCompactHeadLabels,
	isCompactHeadPolarity,
	isCompactPositiveInteger,
} from './validators.js'

/**
 * Classifies fixed-width numeric feature vectors through a linear matrix folded once at
 * construction from either an explicit weight matrix or a compact printable ASCII codebook.
 *
 * @example
 * ```ts
 * import { createCompactHead } from '@orkestrel/reason'
 *
 * const head = createCompactHead({
 * 	labels: ['neg', 'pos'],
 * 	width: 2,
 * 	matrix: Float64Array.of(-1, 0, 1, 0),
 * })
 * head.classify([3, 0]) // 'pos'
 * ```
 */
export class CompactHead implements CompactHeadInterface {
	readonly #labels: readonly string[]
	readonly #width: number
	readonly #polarity: CompactHeadPolarity
	readonly #matrix: Float64Array
	readonly #bias: Float64Array | undefined

	constructor(options: CompactHeadOptions) {
		const { labels, width, matrix, codebook, exponent, basis, bias, polarity } =
			resolveOptionFields(
				options,
				{
					labels: requiredOption(isCompactHeadLabels),
					width: requiredOption(isCompactPositiveInteger),
					matrix: optionalOption((value): value is Float64Array => value instanceof Float64Array),
					codebook: optionalOption(isCompactCodebook),
					exponent: optionalOption(isCompactPositiveInteger),
					basis: optionalOption((value): value is Float64Array => value instanceof Float64Array),
					bias: optionalOption((value): value is Float64Array => value instanceof Float64Array),
					polarity: defaultOption(isCompactHeadPolarity, 'max'),
				} satisfies OptionFieldsFor<CompactHeadOptions>,
				{
					door: 'CompactHead',
					refuse: (fault) => {
						const cause = optionFaultToError(fault, 'CompactHead')
						return new ReasonError('INVALID', cause.message, {
							...(fault.key === undefined ? {} : { field: fault.key }),
						})
					},
				},
			)
		if ((matrix === undefined) === (codebook === undefined)) {
			throw new ReasonError('INVALID', 'A compact head requires exactly one of matrix or codebook.')
		}
		if (matrix !== undefined && exponent !== undefined) {
			throw new ReasonError('INVALID', 'A compact head accepts exponent only with codebook.')
		}
		const classes = labels.length
		if (bias !== undefined && (bias.length !== classes || !bias.every(Number.isFinite))) {
			throw new ReasonError(
				'INVALID',
				`Compact head bias must be a finite Float64Array of length ${classes}.`,
				{ expected: classes },
			)
		}
		if (codebook !== undefined) {
			const rawWidth = codebook.length
			const raw = expandCompactCodebook(codebook, classes, exponent ?? COMPACT_HEAD_EXPONENT)
			if (basis === undefined && rawWidth !== width) {
				throw new ReasonError(
					'INVALID',
					`Codebook length ${rawWidth} must equal width ${width} when basis is omitted.`,
					{ rawWidth, width },
				)
			}
			this.#matrix =
				basis !== undefined ? foldLinearWeights(raw, classes, rawWidth, basis, width) : raw
		} else if (matrix !== undefined) {
			if (matrix.length === 0 || !matrix.every(Number.isFinite)) {
				throw new ReasonError(
					'INVALID',
					'Compact head matrix must be a non-empty finite Float64Array.',
				)
			}
			if (basis !== undefined) {
				if (matrix.length % classes !== 0) {
					throw new ReasonError(
						'INVALID',
						`Compact head matrix length ${matrix.length} must be divisible by ${classes} classes.`,
						{ classes, length: matrix.length },
					)
				}
				this.#matrix = foldLinearWeights(matrix, classes, matrix.length / classes, basis, width)
			} else {
				const expected = classes * width
				if (matrix.length !== expected) {
					throw new ReasonError(
						'INVALID',
						`Compact head matrix must have length ${expected} (${classes} x ${width}); received ${matrix.length}.`,
						{ expected, length: matrix.length },
					)
				}
				this.#matrix = matrix.slice()
			}
		} else {
			throw new ReasonError('INVALID', 'A compact head requires exactly one of matrix or codebook.')
		}
		this.#labels = Object.freeze(labels.slice())
		this.#width = width
		this.#polarity = polarity
		this.#bias = bias?.slice()
	}

	get labels(): readonly string[] {
		return this.#labels
	}

	get width(): number {
		return this.#width
	}

	get polarity(): CompactHeadPolarity {
		return this.#polarity
	}

	/** Computes one linear score per class for `features`. */
	score(features: ArrayLike<number>): Float64Array {
		return scoreCompactMatrix(features, this.#matrix, this.#bias, this.#labels.length, this.#width)
	}

	/** Returns the label selected by `polarity` for `features`. */
	classify(features: ArrayLike<number>): string {
		return selectCompactLabel(this.score(features), this.#labels, this.#polarity)
	}
}
