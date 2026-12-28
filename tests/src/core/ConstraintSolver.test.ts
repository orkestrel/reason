import { createConstraintSolver, ReasonError } from '@src/core'
import { describe, expect, it } from 'vitest'

describe('ConstraintSolver', () => {
	it('solves discrete allocation and scheduling puzzles within node limits', () => {
		const solver = createConstraintSolver({ limit: 10000 })
		expect(solver.limit).toBe(10000)

		const allocation = solver.solve({
			domains: [
				{ name: 'cpu', values: [1, 2, 3, 4] },
				{ name: 'gpu', values: [1, 2, 3, 4] },
				{ name: 'ram', values: [2, 4, 6] },
			],
			constraints: [
				{ form: 'sum', variables: ['cpu', 'gpu', 'ram'], relation: 'equals', target: 8 },
				{ form: 'pair', left: 'cpu', right: 'gpu', relation: 'above' },
				{ form: 'pair', left: 'ram', right: 'cpu', relation: 'from' },
			],
		})
		expect(allocation.outcome).toBe('satisfied')
		expect(allocation.assignment).toBeDefined()
		const a = allocation.assignment
		expect((a?.cpu ?? 0) + (a?.gpu ?? 0) + (a?.ram ?? 0)).toBe(8)
		expect(a?.cpu ?? 0).toBeGreaterThan(a?.gpu ?? 0)
		expect(a?.ram ?? 0).toBeGreaterThanOrEqual(a?.cpu ?? 0)

		const schedule = solver.solve({
			domains: [
				{ name: 'design', values: [0, 1, 2, 3] },
				{ name: 'build', values: [0, 1, 2, 3] },
				{ name: 'verify', values: [0, 1, 2, 3] },
			],
			constraints: [
				{ form: 'pair', left: 'design', right: 'build', relation: 'to', offset: 1 },
				{ form: 'pair', left: 'build', right: 'verify', relation: 'to', offset: 2 },
			],
		})
		expect(schedule.outcome).toBe('satisfied')
		expect(schedule.assignment).toEqual({ design: 0, build: 1, verify: 3 })
	})

	it('proves unsatisfiability and respects strict node exhaustion budgets', () => {
		const solver = createConstraintSolver()
		const unsat = solver.solve({
			domains: [
				{ name: 'x', values: [1, 2] },
				{ name: 'y', values: [1, 2] },
				{ name: 'z', values: [1, 2] },
			],
			constraints: [
				{ form: 'pair', left: 'x', right: 'y', relation: 'not' },
				{ form: 'pair', left: 'y', right: 'z', relation: 'not' },
				{ form: 'pair', left: 'x', right: 'z', relation: 'not' },
			],
		})
		expect(unsat.outcome).toBe('unsatisfiable')
		expect(unsat.assignment).toBeUndefined()

		const tight = createConstraintSolver({ limit: 1 })
		const exhausted = tight.solve({
			domains: [
				{ name: 'a', values: [1, 2, 3, 4] },
				{ name: 'b', values: [1, 2, 3, 4] },
				{ name: 'c', values: [1, 2, 3, 4] },
			],
			constraints: [{ form: 'sum', variables: ['a', 'b', 'c'], relation: 'equals', target: 11 }],
		})
		expect(exhausted.outcome).toBe('exhausted')
		expect(exhausted.nodes).toBe(1)
	})

	it('refuses invalid solver options and malformed problems', () => {
		expect(() => createConstraintSolver({ limit: 0 })).toThrow(ReasonError)
		expect(() => createConstraintSolver({ limit: -0 })).toThrow(ReasonError)
		const solver = createConstraintSolver()
		expect(() =>
			solver.solve({
				domains: [{ name: 'a', values: [1] }],
				constraints: [{ form: 'pair', left: 'a', right: 'ghost', relation: 'equals' }],
			}),
		).toThrow(ReasonError)
		expect(() =>
			solver.solve({
				domains: [
					{ name: 'a', values: [1] },
					{ name: 'a', values: [2] },
				],
				constraints: [],
			}),
		).toThrow(ReasonError)
	})
})
