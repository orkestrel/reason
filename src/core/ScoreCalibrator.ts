import type {
	CalibrationDecision,
	CalibrationEstimate,
	CalibrationOptions,
	CalibrationPoint,
	ScoreCalibratorInterface,
} from './types.js'
import {
	attempt,
	defaultOption,
	isArray,
	isNumber,
	isSuccess,
	resolveOptionFields,
} from '@orkestrel/contract'
import { CALIBRATION_DEFAULT_ALPHA } from './constants.js'
import { ReasonError } from './errors.js'
import { computeAugmentedLevel, computeConformalThreshold } from './helpers.js'
import { isCalibrationPoint } from './validators.js'

/**
 * Calibrates binary decision scores using tie-grouped Pool-Adjacent-Violators isotonic regression,
 * Venn-Abers minimax probability bounds, and finite-sample split-conformal admission thresholds.
 *
 * @remarks
 * `threshold` and `decide()` control positive coverage (`outcome === 1`, admitting when
 * `score >= threshold`) and do not bound negative false-admit rates. Use
 * `computeConformalCeiling` with strict `score > ceiling` admission to control negative
 * false-admit rate `P(admit | outcome === 0) <= alpha`.
 *
 * @example
 * ```ts
 * import { createScoreCalibrator } from '@orkestrel/reason'
 *
 * const calibrator = createScoreCalibrator([
 * 	{ score: 0.1, outcome: 0 },
 * 	{ score: 0.9, outcome: 1 },
 * ])
 * calibrator.estimate(0.85).probability // strictly between 0 and 1
 * ```
 */
export class ScoreCalibrator implements ScoreCalibratorInterface {
	readonly #alpha: number
	#points: readonly CalibrationPoint[] = Object.freeze([])
	#threshold = Number.POSITIVE_INFINITY

	constructor(points?: readonly CalibrationPoint[], options?: CalibrationOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				alpha: defaultOption(
					(value: unknown): value is number =>
						isNumber(value) &&
						Number.isFinite(value) &&
						!Object.is(value, -0) &&
						value > 0 &&
						value < 1,
					CALIBRATION_DEFAULT_ALPHA,
					{ limit: 'a finite number strictly between 0 and 1' },
				),
			},
			{
				door: 'ScoreCalibrator',
				refuse: (fault) => {
					throw new ReasonError('INVALID', 'Invalid ScoreCalibrator option.', {
						faults: [fault],
					})
				},
			},
		)
		this.#alpha = resolved.alpha
		if (points !== undefined) this.fit(points)
	}

	/** Holds the number of fitted calibration points. */
	get count(): number {
		return this.#points.length
	}

	/** Holds the configured split-conformal miscoverage target `alpha`. */
	get alpha(): number {
		return this.#alpha
	}

	/** Holds the finite-sample split-conformal admission threshold for positive examples. */
	get threshold(): number {
		return this.#threshold
	}

	/**
	 * Fits calibration points and recomputes the split-conformal admission threshold.
	 */
	fit(points: readonly CalibrationPoint[]): void {
		if (!isArray(points)) {
			throw new ReasonError('INVALID', 'ScoreCalibrator points must be an array.')
		}
		const copied = attempt(() => {
			const list: CalibrationPoint[] = []
			const cursor = { index: 0 }
			while (cursor.index < points.length) {
				const item: unknown = points[cursor.index]
				if (!isCalibrationPoint(item)) {
					throw new ReasonError(
						'INVALID',
						`ScoreCalibrator point at index ${cursor.index} is invalid.`,
					)
				}
				list.push(
					Object.freeze({ score: item.score === 0 ? 0 : item.score, outcome: item.outcome }),
				)
				cursor.index += 1
			}
			return list
		})
		if (!isSuccess(copied)) {
			if (copied.error instanceof ReasonError) throw copied.error
			throw new ReasonError('INVALID', 'ScoreCalibrator points could not be read.')
		}
		const copy = copied.value
		copy.sort((left, right) => left.score - right.score)
		this.#points = Object.freeze(copy)
		this.#threshold = computeConformalThreshold(this.#points, this.#alpha)
	}

	/**
	 * Computes Venn-Abers `(lower, upper, probability, width)` bounds and the split-conformal
	 * admission decision for `score`.
	 */
	estimate(score: number): CalibrationEstimate {
		if (!isNumber(score) || !Number.isFinite(score)) {
			throw new ReasonError('INVALID', 'ScoreCalibrator score must be a finite number.')
		}
		if (this.#points.length === 0) {
			throw new ReasonError(
				'INVALID',
				'ScoreCalibrator requires at least one calibration point before estimate.',
			)
		}
		const cleanScore = score === 0 ? 0 : score
		const p0 = computeAugmentedLevel(this.#points, cleanScore, 0)
		const p1 = computeAugmentedLevel(this.#points, cleanScore, 1)
		const lower = p0 <= p1 ? p0 : p1
		const upper = p1 >= p0 ? p1 : p0
		const probability = p1 / (1 - p0 + p1)
		const width = upper - lower
		const decision = this.decide(cleanScore)
		return Object.freeze({ lower, upper, probability, width, decision })
	}

	/**
	 * Returns `'admit'` when `score` meets the split-conformal threshold, else `'escalate'`.
	 */
	decide(score: number): CalibrationDecision {
		if (!isNumber(score) || !Number.isFinite(score)) {
			throw new ReasonError('INVALID', 'ScoreCalibrator score must be a finite number.')
		}
		return score >= this.#threshold ? 'admit' : 'escalate'
	}
}
