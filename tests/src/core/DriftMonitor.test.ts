import { createDriftMonitor, ReasonError } from '@src/core'
import { createHostileValues } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { countStationaryAlarms, measureShiftDelay } from '../../setup.js'

describe('DriftMonitor', () => {
	it('matches exact Welford mean and variance and clears cleanly', () => {
		const samples = [2.5, 4.0, 3.5, 6.0, 4.5, 5.5]
		const monitor = createDriftMonitor({ warmup: 10 })
		const acc = { last: monitor.snapshot }
		for (const value of samples) {
			acc.last = monitor.observe(value)
		}
		const mean = samples.reduce((sum, item) => sum + item, 0) / samples.length
		const variance =
			samples.reduce((sum, item) => sum + (item - mean) ** 2, 0) / (samples.length - 1)
		expect(acc.last.count).toBe(samples.length)
		expect(acc.last.mean).toBeCloseTo(mean, 12)
		expect(acc.last.variance).toBeCloseTo(variance, 12)
		expect(acc.last.status).toBe('stable')

		monitor.clear()
		expect(monitor.count).toBe(0)
		expect(monitor.status).toBe('stable')
		expect(monitor.snapshot).toEqual({
			count: 0,
			mean: 0,
			variance: 0,
			upper: 0,
			lower: 0,
			status: 'stable',
		})
	})

	it('detects >= 1.5 sigma upward and downward shifts within < 20 samples with < 1% false-alarm rate', () => {
		const stationary = countStationaryAlarms(200, 60, 100, () =>
			createDriftMonitor({ warmup: 60, threshold: 7, allowance: 0.75 }),
		)
		expect(stationary.alarms / stationary.checks).toBeLessThan(0.01)
		expect(
			measureShiftDelay(50, 60, 40, 1.5, 5000, () =>
				createDriftMonitor({ warmup: 60, threshold: 7, allowance: 0.75 }),
			),
		).toBeLessThan(20)
		expect(
			measureShiftDelay(50, 60, 40, -1.5, 8000, () =>
				createDriftMonitor({ warmup: 60, threshold: 7, allowance: 0.75 }),
			),
		).toBeLessThan(20)
	})

	it('refuses invalid options and non-finite or hostile observations', () => {
		expect(() => createDriftMonitor({ threshold: 0 })).toThrow(ReasonError)
		expect(() => createDriftMonitor({ threshold: -0 })).toThrow(ReasonError)
		expect(() => createDriftMonitor({ allowance: -0.1 })).toThrow(ReasonError)
		expect(() => createDriftMonitor({ allowance: -0 })).toThrow(ReasonError)
		expect(() => createDriftMonitor({ warmup: 1 })).toThrow(ReasonError)
		expect(() => createDriftMonitor({ warmup: 2.5 })).toThrow(ReasonError)

		const monitor = createDriftMonitor()
		expect(() => monitor.observe(Number.NaN)).toThrow(ReasonError)
		expect(() => monitor.observe(Number.POSITIVE_INFINITY)).toThrow(ReasonError)
		for (const hostile of createHostileValues()) {
			expect(() => Reflect.apply(monitor.observe, monitor, [hostile])).toThrow(ReasonError)
		}
	})
})
