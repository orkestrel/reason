import type {
	Constraint,
	ConstraintOptions,
	ConstraintProblem,
	ConstraintRelation,
	ConstraintResult,
	ConstraintSolverInterface,
	PairConstraint,
	SumConstraint,
} from './types.js'
import {
	defaultOption,
	isArray,
	isNumber,
	isObject,
	isString,
	resolveOptionFields,
} from '@orkestrel/contract'
import { CONSTRAINT_NODE_LIMIT } from './constants.js'
import { ReasonError } from './errors.js'
import { isCompactPositiveInteger } from './validators.js'

/**
 * Solves bounded finite-domain CSPs using AC-3 arc consistency, linear-sum bounds propagation,
 * and MRV backtracking search within a strict node budget.
 *
 * @example
 * ```ts
 * import { createConstraintSolver } from '@orkestrel/reason'
 *
 * const solver = createConstraintSolver()
 * const result = solver.solve({
 * 	domains: [
 * 		{ name: 'a', values: [1, 2] },
 * 		{ name: 'b', values: [1, 2] },
 * 	],
 * 	constraints: [{ form: 'pair', left: 'a', right: 'b', relation: 'below' }],
 * })
 * result.assignment // { a: 1, b: 2 }
 * ```
 */
export class ConstraintSolver implements ConstraintSolverInterface {
	readonly #limit: number

	constructor(options?: ConstraintOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				limit: defaultOption(isCompactPositiveInteger, CONSTRAINT_NODE_LIMIT, {
					limit: 'a positive safe integer',
				}),
			},
			{
				door: 'ConstraintSolver',
				refuse: (fault) => {
					throw new ReasonError('INVALID', 'Invalid ConstraintSolver option.', { faults: [fault] })
				},
			},
		)
		this.#limit = resolved.limit
	}

	/** Holds the maximum search node budget per `solve` call. */
	get limit(): number {
		return this.#limit
	}

	/** Solves `problem` deterministically within `limit` search nodes. */
	solve(problem: ConstraintProblem): ConstraintResult {
		if (!isObject(problem) || isArray(problem)) {
			throw new ReasonError('INVALID', 'ConstraintProblem must be an object.')
		}
		if (!isArray(problem.domains) || !isArray(problem.constraints)) {
			throw new ReasonError('INVALID', 'ConstraintProblem domains and constraints must be arrays.')
		}
		const names: string[] = []
		const indexMap = new Map<string, number>()
		const initialDomains: number[][] = []
		const dCursor = { index: 0 }
		while (dCursor.index < problem.domains.length) {
			const entry = problem.domains[dCursor.index]
			if (
				!isObject(entry) ||
				!isString(entry.name) ||
				entry.name.length === 0 ||
				!isArray(entry.values)
			) {
				throw new ReasonError('INVALID', `Invalid domain at index ${dCursor.index}.`)
			}
			if (indexMap.has(entry.name)) {
				throw new ReasonError('INVALID', `Duplicate variable domain "${entry.name}".`)
			}
			const unique = new Set<number>()
			const vCursor = { index: 0 }
			while (vCursor.index < entry.values.length) {
				const raw = entry.values[vCursor.index]
				if (!isNumber(raw) || !Number.isFinite(raw)) {
					throw new ReasonError('INVALID', `Non-finite value in domain "${entry.name}".`)
				}
				unique.add(raw === 0 ? 0 : raw)
				vCursor.index += 1
			}
			const sorted = [...unique].sort((left, right) => left - right)
			indexMap.set(entry.name, names.length)
			names.push(entry.name)
			initialDomains.push(sorted)
			dCursor.index += 1
		}

		const cCursor = { index: 0 }
		while (cCursor.index < problem.constraints.length) {
			this.#validateConstraint(problem.constraints[cCursor.index], indexMap)
			cCursor.index += 1
		}

		if (!this.#propagate(initialDomains, indexMap, problem.constraints)) {
			return Object.freeze({ outcome: 'unsatisfiable', nodes: 1 })
		}
		const state = { nodes: 0 }
		return this.#search(names, indexMap, initialDomains, problem.constraints, state)
	}

	#validateConstraint(constraint: Constraint | undefined, indexMap: Map<string, number>): void {
		if (!isObject(constraint) || isArray(constraint)) {
			throw new ReasonError('INVALID', 'Constraint must be an object.')
		}
		const rel = constraint.relation
		if (
			rel !== 'equals' &&
			rel !== 'not' &&
			rel !== 'above' &&
			rel !== 'below' &&
			rel !== 'from' &&
			rel !== 'to'
		) {
			throw new ReasonError('INVALID', `Unsupported constraint relation "${String(rel)}".`)
		}
		if (constraint.form === 'pair') {
			if (!indexMap.has(constraint.left) || !indexMap.has(constraint.right)) {
				throw new ReasonError('INVALID', 'Pair constraint references an unknown variable.')
			}
			if (
				constraint.offset !== undefined &&
				(!isNumber(constraint.offset) || !Number.isFinite(constraint.offset))
			) {
				throw new ReasonError('INVALID', 'Pair constraint offset must be a finite number.')
			}
			return
		}
		if (constraint.form === 'sum') {
			if (!isArray(constraint.variables) || constraint.variables.length === 0) {
				throw new ReasonError('INVALID', 'Sum constraint must name at least one variable.')
			}
			const cursor = { index: 0 }
			while (cursor.index < constraint.variables.length) {
				const name = constraint.variables[cursor.index]
				if (name === undefined || !indexMap.has(name)) {
					throw new ReasonError('INVALID', 'Sum constraint references an unknown variable.')
				}
				cursor.index += 1
			}
			if (!isNumber(constraint.target) || !Number.isFinite(constraint.target)) {
				throw new ReasonError('INVALID', 'Sum constraint target must be a finite number.')
			}
			return
		}
		throw new ReasonError('INVALID', 'Constraint form must be "pair" or "sum".')
	}

	#matchesRelation(lhs: number, rhs: number, relation: ConstraintRelation): boolean {
		if (relation === 'equals') return lhs === rhs
		if (relation === 'not') return lhs !== rhs
		if (relation === 'above') return lhs > rhs
		if (relation === 'below') return lhs < rhs
		if (relation === 'from') return lhs >= rhs
		return lhs <= rhs
	}

	#revisePair(
		domains: number[][],
		leftIdx: number,
		rightIdx: number,
		relation: ConstraintRelation,
		offset: number,
	): boolean {
		const leftDom = domains[leftIdx]
		const rightDom = domains[rightIdx]
		if (leftDom === undefined || rightDom === undefined) return false
		const kept: number[] = []
		const lState = { index: 0 }
		while (lState.index < leftDom.length) {
			const lVal = leftDom[lState.index] ?? 0
			const support = { found: false }
			const rState = { index: 0 }
			while (rState.index < rightDom.length) {
				const rVal = rightDom[rState.index] ?? 0
				if (this.#matchesRelation(lVal + offset, rVal, relation)) {
					support.found = true
					break
				}
				rState.index += 1
			}
			if (support.found) kept.push(lVal)
			lState.index += 1
		}
		if (kept.length === leftDom.length) return false
		domains[leftIdx] = kept
		return true
	}

	#invertRelation(relation: ConstraintRelation): ConstraintRelation {
		if (relation === 'above') return 'below'
		if (relation === 'below') return 'above'
		if (relation === 'from') return 'to'
		if (relation === 'to') return 'from'
		return relation
	}

	#propagateSum(
		domains: number[][],
		indexMap: Map<string, number>,
		constraint: SumConstraint,
	): { readonly ok: boolean; readonly changed: boolean } {
		const idxs: number[] = []
		const cState = { index: 0, minSum: 0, maxSum: 0 }
		while (cState.index < constraint.variables.length) {
			const name = constraint.variables[cState.index] ?? ''
			const id = indexMap.get(name)
			const dom = id === undefined ? undefined : domains[id]
			if (id === undefined || dom === undefined || dom.length === 0) {
				return { ok: false, changed: false }
			}
			idxs.push(id)
			cState.minSum += dom[0] ?? 0
			cState.maxSum += dom[dom.length - 1] ?? 0
			cState.index += 1
		}
		const rel = constraint.relation
		const target = constraint.target
		if (
			(rel === 'equals' && (cState.minSum > target || cState.maxSum < target)) ||
			(rel === 'from' && cState.maxSum < target) ||
			(rel === 'above' && cState.maxSum <= target) ||
			(rel === 'to' && cState.minSum > target) ||
			(rel === 'below' && cState.minSum >= target) ||
			(rel === 'not' && cState.minSum === cState.maxSum && cState.minSum === target)
		) {
			return { ok: false, changed: false }
		}
		const out = { changed: false }
		const vState = { index: 0 }
		while (vState.index < idxs.length) {
			const id = idxs[vState.index] ?? 0
			const dom = domains[id] ?? []
			const vMin = dom[0] ?? 0
			const vMax = dom[dom.length - 1] ?? 0
			const restMin = cState.minSum - vMin
			const restMax = cState.maxSum - vMax
			const kept = dom.filter((val) => {
				const lo = restMin + val
				const hi = restMax + val
				if (rel === 'equals') return hi >= target && lo <= target
				if (rel === 'from') return hi >= target
				if (rel === 'above') return hi > target
				if (rel === 'to') return lo <= target
				if (rel === 'below') return lo < target
				return !(lo === hi && lo === target)
			})
			if (kept.length === 0) return { ok: false, changed: true }
			if (kept.length < dom.length) {
				domains[id] = kept
				out.changed = true
			}
			vState.index += 1
		}
		return { ok: true, changed: out.changed }
	}

	#propagate(
		domains: number[][],
		indexMap: Map<string, number>,
		constraints: readonly Constraint[],
	): boolean {
		const check = { index: 0 }
		while (check.index < domains.length) {
			if ((domains[check.index]?.length ?? 0) === 0) return false
			check.index += 1
		}
		const loop = { changed: true }
		while (loop.changed) {
			loop.changed = false
			const cState = { index: 0 }
			while (cState.index < constraints.length) {
				const constraint = constraints[cState.index]
				if (constraint !== undefined && constraint.form === 'pair') {
					const pair: PairConstraint = constraint
					const leftIdx = indexMap.get(pair.left)
					const rightIdx = indexMap.get(pair.right)
					const offset = pair.offset ?? 0
					if (leftIdx === undefined || rightIdx === undefined) return false
					if (this.#revisePair(domains, leftIdx, rightIdx, pair.relation, offset)) {
						if ((domains[leftIdx]?.length ?? 0) === 0) return false
						loop.changed = true
					}
					if (
						this.#revisePair(
							domains,
							rightIdx,
							leftIdx,
							this.#invertRelation(pair.relation),
							-offset,
						)
					) {
						if ((domains[rightIdx]?.length ?? 0) === 0) return false
						loop.changed = true
					}
				} else if (constraint !== undefined) {
					const res = this.#propagateSum(domains, indexMap, constraint)
					if (!res.ok) return false
					if (res.changed) loop.changed = true
				}
				cState.index += 1
			}
		}
		return true
	}

	#search(
		names: readonly string[],
		indexMap: Map<string, number>,
		domains: number[][],
		constraints: readonly Constraint[],
		state: { nodes: number },
	): ConstraintResult {
		if (state.nodes >= this.#limit) {
			return Object.freeze({ outcome: 'exhausted', nodes: state.nodes })
		}
		state.nodes += 1
		const mrv = { idx: -1, size: Number.POSITIVE_INFINITY }
		const cursor = { index: 0 }
		while (cursor.index < domains.length) {
			const len = domains[cursor.index]?.length ?? 0
			if (len === 0) return Object.freeze({ outcome: 'unsatisfiable', nodes: state.nodes })
			if (len > 1 && len < mrv.size) {
				mrv.idx = cursor.index
				mrv.size = len
			}
			cursor.index += 1
		}
		if (mrv.idx === -1) {
			const assignment: Record<string, number> = {}
			const fill = { index: 0 }
			while (fill.index < names.length) {
				const name = names[fill.index] ?? ''
				assignment[name] = domains[fill.index]?.[0] ?? 0
				fill.index += 1
			}
			return Object.freeze({
				outcome: 'satisfied',
				assignment: Object.freeze(assignment),
				nodes: state.nodes,
			})
		}
		const choices = domains[mrv.idx] ?? []
		const cState = { index: 0 }
		while (cState.index < choices.length) {
			const val = choices[cState.index] ?? 0
			const nextDomains = domains.map((entry, idx) => (idx === mrv.idx ? [val] : entry.slice()))
			if (this.#propagate(nextDomains, indexMap, constraints)) {
				const sub = this.#search(names, indexMap, nextDomains, constraints, state)
				if (sub.outcome === 'satisfied' || sub.outcome === 'exhausted') return sub
			}
			cState.index += 1
		}
		return Object.freeze({ outcome: 'unsatisfiable', nodes: state.nodes })
	}
}
