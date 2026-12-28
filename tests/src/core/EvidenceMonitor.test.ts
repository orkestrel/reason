import { createEvidenceMonitor, ReasonError } from '@src/core'
import { createHostileValues } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { measureEvidenceNullRate, measureEvidenceStopTime } from '../../setup.js'

describe('EvidenceMonitor', () => {
	it('maintains Type-I <= 0.05 across 2000 null trajectories with every-step peeking and rejects 3x defect rate >= 4x faster than fixed horizon 1000', () => {
		const nullRate = measureEvidenceNullRate(2000, 300, 0.05, () =>
			createEvidenceMonitor({ baseline: 0.05, alpha: 0.05 }),
		)
		expect(nullRate).toBeLessThanOrEqual(0.05)

		const stopTime = measureEvidenceStopTime(200, 1000, 0.15, 12000, () =>
			createEvidenceMonitor({ baseline: 0.05, alpha: 0.05 }),
		)
		expect(stopTime).toBeLessThanOrEqual(250)
	})

	it('updates wealth monotonically with predictable bets and clears cleanly', () => {
		const monitor = createEvidenceMonitor({ baseline: 0.1, alpha: 0.05, fraction: 0.95 })
		expect(monitor.count).toBe(0)
		expect(monitor.wealth).toBe(1)
		expect(monitor.threshold).toBeCloseTo(20, 12)
		expect(monitor.status).toBe('open')

		const afterZero = monitor.observe(0)
		expect(afterZero.count).toBe(1)
		expect(afterZero.wealth).toBe(1)

		monitor.observe(1)
		monitor.observe(1)
		expect(monitor.wealth).toBeGreaterThan(1)

		monitor.clear()
		expect(monitor.count).toBe(0)
		expect(monitor.wealth).toBe(1)
		expect(monitor.status).toBe('open')
	})

	it('refuses invalid options and out-of-range or hostile samples', () => {
		expect(() => createEvidenceMonitor({ baseline: 0 })).toThrow(ReasonError)
		expect(() => createEvidenceMonitor({ baseline: 1 })).toThrow(ReasonError)
		expect(() => createEvidenceMonitor({ baseline: -0 })).toThrow(ReasonError)
		expect(() => createEvidenceMonitor({ alpha: 0 })).toThrow(ReasonError)
		expect(() => createEvidenceMonitor({ alpha: 1 })).toThrow(ReasonError)
		expect(() => createEvidenceMonitor({ fraction: 0.99 })).toThrow(ReasonError)

		const monitor = createEvidenceMonitor()
		expect(() => monitor.observe(-0.01)).toThrow(ReasonError)
		expect(() => monitor.observe(1.01)).toThrow(ReasonError)
		expect(() => monitor.observe(Number.NaN)).toThrow(ReasonError)
		for (const hostile of createHostileValues()) {
			expect(() => Reflect.apply(monitor.observe, monitor, [hostile])).toThrow(ReasonError)
		}
	})
})
