import {
	computeIsotonicLevels,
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
