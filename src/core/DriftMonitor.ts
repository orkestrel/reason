import type {
	DriftMonitorInterface,
	DriftMonitorOptions,
	DriftSnapshot,
	DriftStatus,
} from './types.js'
import {
	defaultOption,
	isNonNegativeInteger,
	isNumber,
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	DRIFT_MONITOR_ALLOWANCE,
	DRIFT_MONITOR_THRESHOLD,
	DRIFT_MONITOR_WARMUP,
} from './constants.js'
import { ReasonError } from './errors.js'

/**
 * Monitors a scalar stream in `O(1)` memory using Welford online mean/variance and two-sided
 * CUSUM change-point detection against a locked warmup baseline.
 *
 * @example
 * ```ts
 * import { createDriftMonitor } from '@orkestrel/reason'
 *
 * const monitor = createDriftMonitor({ warmup: 30, threshold: 7, allowance: 0.75 })
 * monitor.observe(1.0).status // 'stable'
 * ```
 */
export class DriftMonitor implements DriftMonitorInterface {
	readonly #threshold: number
	readonly #allowance: number
	readonly #warmup: number
	#count = 0
	#mean = 0
	#m2 = 0
	#upper = 0
	#lower = 0
	#baseMean = 0
	#baseStd = 1
	#baseReady = false
	#status: DriftStatus = 'stable'

	constructor(options?: DriftMonitorOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				threshold: defaultOption(
					(value: unknown): value is number =>
						isNumber(value) && Number.isFinite(value) && !Object.is(value, -0) && value > 0,
					DRIFT_MONITOR_THRESHOLD,
					{ limit: 'a finite positive number' },
				),
				allowance: defaultOption(
					(value: unknown): value is number =>
						isNumber(value) && Number.isFinite(value) && !Object.is(value, -0) && value >= 0,
					DRIFT_MONITOR_ALLOWANCE,
					{ limit: 'a finite non-negative number' },
				),
				warmup: defaultOption(
					(value: unknown): value is number =>
						isNonNegativeInteger(value) && !Object.is(value, -0) && value >= 2,
					DRIFT_MONITOR_WARMUP,
					{ limit: 'an integer of at least 2' },
				),
			},
			{
				door: 'DriftMonitor',
				refuse: (fault) => {
					throw new ReasonError('INVALID', 'Invalid DriftMonitor option.', { faults: [fault] })
				},
			},
		)
		this.#threshold = resolved.threshold
		this.#allowance = resolved.allowance
		this.#warmup = resolved.warmup
	}

	/** Holds the total number of observed samples since creation or the last `clear`. */
	get count(): number {
		return this.#count
	}

	/** Holds the current two-sided CUSUM status (`'stable'` or `'shifted'`). */
	get status(): DriftStatus {
		return this.#status
	}

	/** Returns a frozen snapshot of the current online statistics and CUSUM accumulators. */
	get snapshot(): DriftSnapshot {
		const variance = this.#count > 1 ? this.#m2 / (this.#count - 1) : 0
		return Object.freeze({
			count: this.#count,
			mean: this.#mean,
			variance,
			upper: this.#upper,
			lower: this.#lower,
			status: this.#status,
		})
	}

	/**
	 * Records one finite scalar observation, updates Welford statistics, locks the baseline after
	 * `warmup` samples, and advances the two-sided CUSUM accumulators.
	 */
	observe(value: number): DriftSnapshot {
		if (!isNumber(value) || !Number.isFinite(value)) {
			throw new ReasonError('INVALID', 'DriftMonitor value must be a finite number.')
		}
		const clean = value === 0 ? 0 : value
		this.#count += 1
		const delta = clean - this.#mean
		this.#mean += delta / this.#count
		const delta2 = clean - this.#mean
		this.#m2 += delta * delta2

		if (!this.#baseReady) {
			if (this.#count >= this.#warmup) {
				const variance = this.#m2 / (this.#count - 1)
				this.#baseMean = this.#mean
				this.#baseStd = Math.sqrt(variance > 1e-12 ? variance : 1e-12)
				this.#baseReady = true
			}
			return this.snapshot
		}

		const z = (clean - this.#baseMean) / this.#baseStd
		this.#upper = Math.max(0, this.#upper + z - this.#allowance)
		this.#lower = Math.max(0, this.#lower - z - this.#allowance)
		this.#status =
			this.#upper > this.#threshold || this.#lower > this.#threshold ? 'shifted' : 'stable'
		return this.snapshot
	}

	/**
	 * Clears all observed samples, Welford accumulators, locked baseline, and CUSUM state.
	 */
	clear(): void {
		this.#count = 0
		this.#mean = 0
		this.#m2 = 0
		this.#upper = 0
		this.#lower = 0
		this.#baseMean = 0
		this.#baseStd = 1
		this.#baseReady = false
		this.#status = 'stable'
	}
}
