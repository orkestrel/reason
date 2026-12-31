import {
	computeConformalCeiling,
	computeIsotonicLevels,
	createCompactHead,
	createScoreCalibrator,
	ReasonError,
	type CalibrationPoint,
} from '@src/core'
import { createHostileValues } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { computeBinaryEce, nextUnitRandom } from '../../setup.js'

describe('ScoreCalibrator', () => {
	it('produces finite Venn-Abers log-loss with zero Inf and lowers ECE over miscalibrated scores', () => {
		const prng = { seed: 42 }
		const calibration: CalibrationPoint[] = []
		const testScores: number[] = []
		const testOutcomes: Array<0 | 1> = []
		const calCount = { index: 0 }
		while (calCount.index < 300) {
			const raw = nextUnitRandom(prng)
			const trueProb = 1 / (1 + Math.exp(-(raw - 0.5) * 3))
			const outcome: 0 | 1 = nextUnitRandom(prng) < trueProb ? 1 : 0
			const overconfident = Math.min(1, Math.max(0, 1 / (1 + Math.exp(-(raw - 0.25) * 16))))
			calibration.push({ score: overconfident, outcome })
			calCount.index += 1
		}
		const evalCount = { index: 0 }
		while (evalCount.index < 300) {
			const raw = nextUnitRandom(prng)
			const trueProb = 1 / (1 + Math.exp(-(raw - 0.5) * 3))
			const outcome: 0 | 1 = nextUnitRandom(prng) < trueProb ? 1 : 0
			const overconfident = Math.min(1, Math.max(0, 1 / (1 + Math.exp(-(raw - 0.25) * 16))))
			testScores.push(overconfident)
			testOutcomes.push(outcome)
			evalCount.index += 1
		}

		const calibrator = createScoreCalibrator(calibration, { alpha: 0.1 })
		expect(calibrator.count).toBe(300)
		expect(calibrator.alpha).toBe(0.1)

		const calibrated: number[] = []
		const logLoss = { total: 0 }
		const cursor = { index: 0 }
		while (cursor.index < testScores.length) {
			const score = testScores[cursor.index] ?? 0
			const outcome = testOutcomes[cursor.index] ?? 0
			const est = calibrator.estimate(score)
			expect(est.lower).toBeGreaterThanOrEqual(0)
			expect(est.upper).toBeLessThanOrEqual(1)
			expect(est.lower).toBeLessThanOrEqual(est.probability)
			expect(est.probability).toBeLessThanOrEqual(est.upper)
			expect(est.width).toBeCloseTo(est.upper - est.lower, 12)
			expect(est.probability).toBeGreaterThan(0)
			expect(est.probability).toBeLessThan(1)
			const loss = outcome === 1 ? -Math.log(est.probability) : -Math.log(1 - est.probability)
			expect(Number.isFinite(loss)).toBe(true)
			logLoss.total += loss
			calibrated.push(est.probability)
			cursor.index += 1
		}
		expect(Number.isFinite(logLoss.total / testScores.length)).toBe(true)
		expect(computeBinaryEce(calibrated, testOutcomes, 10)).toBeLessThan(
			computeBinaryEce(testScores, testOutcomes, 10),
		)

		const allZero = createScoreCalibrator([
			{ score: 0, outcome: 0 },
			{ score: 1, outcome: 0 },
		])
		const zeroEst = allZero.estimate(0)
		expect(zeroEst.probability).toBeGreaterThan(0)
		expect(Number.isFinite(-Math.log(1 - zeroEst.probability))).toBe(true)

		const allOne = createScoreCalibrator([
			{ score: 0, outcome: 1 },
			{ score: 1, outcome: 1 },
		])
		const oneEst = allOne.estimate(1)
		expect(oneEst.probability).toBeLessThan(1)
		expect(Number.isFinite(-Math.log(oneEst.probability))).toBe(true)

		const ordered: readonly CalibrationPoint[] = [
			{ score: 0.2, outcome: 1 },
			{ score: 0.2, outcome: 0 },
			{ score: 0.5, outcome: 1 },
			{ score: 0.8, outcome: 0 },
		]
		const reversed = [...ordered].reverse()
		expect(computeIsotonicLevels(ordered)).toEqual(computeIsotonicLevels(reversed))
	})

	it('achieves empirical split-conformal coverage >= 1 - alpha across 200 seeds', () => {
		const alpha = 0.1
		const stats = { covered: 0, total: 0 }
		const seedState = { index: 0 }
		while (seedState.index < 200) {
			const prng = { seed: 1000 + seedState.index * 97 }
			const points: CalibrationPoint[] = []
			const cal = { index: 0 }
			while (cal.index < 100) {
				points.push({ score: nextUnitRandom(prng), outcome: 1 })
				cal.index += 1
			}
			const calibrator = createScoreCalibrator(points, { alpha })
			const probe = { index: 0 }
			while (probe.index < 50) {
				stats.covered += calibrator.decide(nextUnitRandom(prng)) === 'admit' ? 1 : 0
				stats.total += 1
				probe.index += 1
			}
			seedState.index += 1
		}
		expect(stats.covered / stats.total).toBeGreaterThanOrEqual(1 - alpha - 0.005)
		expect(stats.covered / stats.total).toBeLessThanOrEqual(1 - alpha + 0.02)
	})

	it('refuses invalid options, empty fit state, and non-finite or hostile inputs', () => {
		expect(() => createScoreCalibrator(undefined, { alpha: 0 })).toThrow(ReasonError)
		expect(() => createScoreCalibrator(undefined, { alpha: 1 })).toThrow(ReasonError)
		expect(() => createScoreCalibrator(undefined, { alpha: -0 })).toThrow(ReasonError)
		expect(() => createScoreCalibrator(undefined, { alpha: Number.NaN })).toThrow(ReasonError)
		const empty = createScoreCalibrator()
		expect(empty.count).toBe(0)
		expect(empty.decide(0.5)).toBe('escalate')
		expect(() => empty.estimate(0.5)).toThrow(ReasonError)
		expect(() => empty.estimate(Number.POSITIVE_INFINITY)).toThrow(ReasonError)
		expect(() => empty.decide(Number.NaN)).toThrow(ReasonError)
		for (const hostile of createHostileValues()) {
			expect(() => Reflect.apply(empty.fit, empty, [hostile])).toThrow(ReasonError)
			expect(() => Reflect.apply(empty.decide, empty, [hostile])).toThrow(ReasonError)
		}
	})
})

describe('computeConformalCeiling', () => {
	it('returns +Infinity when negatives are empty or below alpha rank, and selects the tie-safe order statistic', () => {
		expect(computeConformalCeiling([], 0.1)).toBe(Number.POSITIVE_INFINITY)
		expect(computeConformalCeiling([{ score: 0.9, outcome: 1 }], 0.1)).toBe(
			Number.POSITIVE_INFINITY,
		)
		const fiveNegs: readonly CalibrationPoint[] = [0.1, 0.2, 0.3, 0.4, 0.5].map((score) => ({
			score,
			outcome: 0,
		}))
		expect(computeConformalCeiling(fiveNegs, 0.1)).toBe(Number.POSITIVE_INFINITY)

		const fifteenRaw = [15, 3, 12, 7, 1, 9, 14, 4, 8, 2, 11, 6, 13, 5, 10]
		const fifteenPoints: CalibrationPoint[] = [
			...fifteenRaw.map((score): CalibrationPoint => ({ score, outcome: 0 })),
			{ score: 99, outcome: 1 },
		]
		const snapshot = [...fifteenPoints]
		expect(computeConformalCeiling(fifteenPoints, 0.1)).toBe(15)
		expect(computeConformalCeiling(fifteenPoints, 0.2)).toBe(13)
		expect(fifteenPoints).toEqual(snapshot)

		const allTies: readonly CalibrationPoint[] = [0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4].map(
			(score) => ({ score, outcome: 0 }),
		)
		const tiedCeiling = computeConformalCeiling(allTies, 0.1)
		expect(tiedCeiling).toBe(0.4)
		expect(0.4 > tiedCeiling).toBe(false)

		const negZeroPoints: readonly CalibrationPoint[] = Array.from({ length: 9 }, () => ({
			score: -0,
			outcome: 0,
		}))
		expect(Object.is(computeConformalCeiling(negZeroPoints, 0.1), 0)).toBe(true)
	})

	it('holds false-admit rate <= alpha across 400 seeds and exposes the clamped-formula violation', () => {
		const alpha = 0.1
		const stats = { admitted: 0, clampedAdmitted: 0, total: 0 }
		const seedState = { index: 0 }
		while (seedState.index < 400) {
			const prng = { seed: 5000 + seedState.index * 71 }
			const scores: number[] = []
			const cal = { index: 0 }
			while (cal.index < 5) {
				scores.push(nextUnitRandom(prng))
				cal.index += 1
			}
			const points: CalibrationPoint[] = scores.map((score) => ({ score, outcome: 0 }))
			const ceiling = computeConformalCeiling(points, alpha)
			const sorted = [...scores].sort((left, right) => left - right)
			const clampedRank = Math.min(sorted.length, Math.ceil((sorted.length + 1) * (1 - alpha)))
			const clampedCeiling = sorted[clampedRank - 1] ?? Number.POSITIVE_INFINITY
			const draw = nextUnitRandom(prng)
			stats.admitted += draw > ceiling ? 1 : 0
			stats.clampedAdmitted += draw > clampedCeiling ? 1 : 0
			stats.total += 1
			seedState.index += 1
		}
		expect(stats.admitted / stats.total).toBe(0)
		expect(stats.clampedAdmitted / stats.total).toBeGreaterThan(alpha)
	})

	it('refuses invalid alpha values, non-array points, and malformed calibration entries', () => {
		const valid: readonly CalibrationPoint[] = [{ score: 0.2, outcome: 0 }]
		expect(() => computeConformalCeiling(valid, 0)).toThrow(ReasonError)
		expect(() => computeConformalCeiling(valid, 1)).toThrow(ReasonError)
		expect(() => computeConformalCeiling(valid, -0)).toThrow(ReasonError)
		expect(() => computeConformalCeiling(valid, Number.NaN)).toThrow(ReasonError)
		expect(() => computeConformalCeiling(valid, Number.POSITIVE_INFINITY)).toThrow(ReasonError)
		for (const hostile of createHostileValues()) {
			expect(() => Reflect.apply(computeConformalCeiling, undefined, [hostile, 0.1])).toThrow(
				ReasonError,
			)
		}
		expect(() =>
			Reflect.apply(computeConformalCeiling, undefined, [[{ score: Number.NaN, outcome: 0 }], 0.1]),
		).toThrow(ReasonError)
	})

	it('gates a 2-stage centroid-cosine and CompactHead recipe using strict greater-than ceilings', () => {
		const centroidA = [1, 0]
		const centroidB = [0, 1]
		const head = createCompactHead({
			labels: ['a', 'b'],
			width: 2,
			matrix: Float64Array.from([1, -1, -1, 1]),
			bias: Float64Array.from([0, 0]),
		})
		const oodNegs: CalibrationPoint[] = Array.from({ length: 10 }, (_, idx) => ({
			score: 0.1 + idx * 0.02,
			outcome: 0,
		}))
		const marginNegs: CalibrationPoint[] = Array.from({ length: 10 }, (_, idx) => ({
			score: 0.1 + idx * 0.02,
			outcome: 0,
		}))
		const oodCeiling = computeConformalCeiling(oodNegs, 0.1)
		const marginCeiling = computeConformalCeiling(marginNegs, 0.1)
		const probes: ReadonlyArray<readonly [readonly number[], string]> = [
			[[0.95, 0.05], 'a'],
			[[0.05, 0.95], 'b'],
			[[-0.9, -0.9], 'escalate'],
			[[0.707, 0.707], 'escalate'],
		]
		for (const [vec, expected] of probes) {
			const simA = (vec[0] ?? 0) * (centroidA[0] ?? 0) + (vec[1] ?? 0) * (centroidA[1] ?? 0)
			const simB = (vec[0] ?? 0) * (centroidB[0] ?? 0) + (vec[1] ?? 0) * (centroidB[1] ?? 0)
			const maxCos = simA >= simB ? simA : simB
			const scores = head.score(vec)
			const margin = Math.abs((scores[0] ?? 0) - (scores[1] ?? 0))
			const decision =
				maxCos > oodCeiling && margin > marginCeiling ? head.classify(vec) : 'escalate'
			expect(decision).toBe(expected)
		}
	})
})
