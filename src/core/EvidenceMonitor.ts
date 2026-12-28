import type {
	EvidenceMonitorInterface,
	EvidenceMonitorOptions,
	EvidenceSnapshot,
	EvidenceStatus,
} from './types.js'
import { defaultOption, isNumber, resolveOptionFields } from '@orkestrel/contract'
import {
	EVIDENCE_DEFAULT_ALPHA,
	EVIDENCE_DEFAULT_BASELINE,
	EVIDENCE_MAX_FRACTION,
} from './constants.js'
import { ReasonError } from './errors.js'

/**
 * Monitors sequential bounded `[0, 1]` samples with an anytime-valid nonnegative supermartingale
 * (`e`-process) preserving Type-I error `<= alpha` under continuous peeking.
 *
 * @example
 * ```ts
 * import { createEvidenceMonitor } from '@orkestrel/reason'
 *
 * const monitor = createEvidenceMonitor({ baseline: 0.05, alpha: 0.05 })
 * monitor.observe(0).status // 'open'
 * ```
 */
export class EvidenceMonitor implements EvidenceMonitorInterface {
	readonly #baseline: number
	readonly #threshold: number
	readonly #fraction: number
	readonly #maxLambda: number
	#count = 0
	#sum = 0
	#wealth = 1
	#status: EvidenceStatus = 'open'

	constructor(options?: EvidenceMonitorOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				baseline: defaultOption(
					(value: unknown): value is number =>
						isNumber(value) &&
						Number.isFinite(value) &&
						!Object.is(value, -0) &&
						value > 0 &&
						value < 1,
					EVIDENCE_DEFAULT_BASELINE,
					{ limit: 'a finite number strictly between 0 and 1' },
				),
				alpha: defaultOption(
					(value: unknown): value is number =>
						isNumber(value) &&
						Number.isFinite(value) &&
						!Object.is(value, -0) &&
						value > 0 &&
						value < 1,
					EVIDENCE_DEFAULT_ALPHA,
					{ limit: 'a finite number strictly between 0 and 1' },
				),
				fraction: defaultOption(
					(value: unknown): value is number =>
						isNumber(value) &&
						Number.isFinite(value) &&
						!Object.is(value, -0) &&
						value > 0 &&
						value <= 0.95,
					EVIDENCE_MAX_FRACTION,
					{ limit: 'a finite number in (0, 0.95]' },
				),
			},
			{
				door: 'EvidenceMonitor',
				refuse: (fault) => {
					throw new ReasonError('INVALID', 'Invalid EvidenceMonitor option.', { faults: [fault] })
				},
			},
		)
		this.#baseline = resolved.baseline
		this.#threshold = 1 / resolved.alpha
		this.#fraction = resolved.fraction
		this.#maxLambda = this.#fraction / this.#baseline
	}

	/** Holds the number of observations processed since creation or the last `clear`. */
	get count(): number {
		return this.#count
	}

	/** Holds the current martingale wealth `E_t`. */
	get wealth(): number {
		return this.#wealth
	}

	/** Holds the rejection threshold `1 / alpha`. */
	get threshold(): number {
		return this.#threshold
	}

	/** Holds the current decision status (`'open'` or `'rejected'`). */
	get status(): EvidenceStatus {
		return this.#status
	}

	/** Returns a frozen snapshot of the current evidence state. */
	get snapshot(): EvidenceSnapshot {
		return Object.freeze({
			count: this.#count,
			wealth: this.#wealth,
			threshold: this.#threshold,
			status: this.#status,
		})
	}

	/**
	 * Records one sample in `[0, 1]`, updates wealth using a predictable bet strictly determined
	 * from prior samples, and returns the updated snapshot.
	 */
	observe(sample: number): EvidenceSnapshot {
		if (!isNumber(sample) || !Number.isFinite(sample) || sample < 0 || sample > 1) {
			throw new ReasonError('INVALID', 'EvidenceMonitor sample must be a finite number in [0, 1].')
		}
		const clean = sample === 0 ? 0 : sample
		const priorWeight = 2
		const estimate = (this.#sum + this.#baseline * priorWeight) / (this.#count + priorWeight)
		const rawLambda =
			estimate > this.#baseline
				? (estimate - this.#baseline) / (this.#baseline * (1 - this.#baseline))
				: 0
		const lambda = rawLambda < this.#maxLambda ? rawLambda : this.#maxLambda
		this.#wealth *= 1 + lambda * (clean - this.#baseline)
		this.#sum += clean
		this.#count += 1
		if (this.#wealth >= this.#threshold) {
			this.#status = 'rejected'
		}
		return this.snapshot
	}

	/** Clears all observed samples, wealth, and status back to initial state. */
	clear(): void {
		this.#count = 0
		this.#sum = 0
		this.#wealth = 1
		this.#status = 'open'
	}
}
