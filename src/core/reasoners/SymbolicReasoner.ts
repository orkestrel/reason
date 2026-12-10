import type { AuditFault, Result } from '@orkestrel/contract'
import type {
	Definition,
	Equation,
	Reasoning,
	ReasonRefusal,
	ReasonResult,
	ReasonValidationResult,
	ReasonerInterface,
	Subject,
	SymbolicExpression,
	SymbolicReasonerOptions,
} from '../types.js'
import {
	attempt,
	defaultOption,
	errorToMessage,
	failure,
	isArray,
	isBoolean,
	isFiniteNumber,
	isNumber,
	isObject,
	isString,
	isSuccess,
	preview,
	resolveField,
	resolveOptions,
	success,
} from '@orkestrel/contract'
import {
	applyOperation,
	buildRefusedResult,
	collectVariables,
	containsVariable,
	describeMismatch,
	filterUniqueFaults,
	findDuplicates,
	invertLeft,
	invertRight,
	matchesFrozenTree,
	roundTo,
	scanShape,
	scanShapeReads,
	scanSymbolicExpression,
	valueToFault,
} from '../helpers.js'
import {
	DEFAULT_PRECISION,
	DEFAULT_TRACE,
	INVERTIBLE_OPERATIONS,
	SYMBOLIC_ID,
} from '../constants.js'
import { ReasonError } from '../errors.js'
import { SubjectDoor } from '../SubjectDoor.js'
import { SymbolicState } from '../SymbolicState.js'
import {
	isEquation,
	isMathOperation,
	isRunnableDefinition,
	isRunnableSymbolicExpression,
	isSymbolicDefinition,
} from '../validators.js'

/**
 * Solves algebraic equations by variable isolation.
 *
 * @remarks
 * A definition with a `shape` admits its subject through the door first. Bindings
 * seed from `definition.variables`, then subject fields holding a finite number,
 * and nothing else, override same-named variables — the `id` field is skipped.
 * Topological dependency passes reorder independent equations cleanly; sink components solve
 * coupled linear systems using Gaussian elimination. Within an equation, single-occurrence targets
 * isolate through `INVERTIBLE_OPERATIONS` and domain-checked `power` inversion, while
 * multi-occurrence affine targets collect linear terms across both sides; unsolvable shapes,
 * non-finite values, or missing inputs isolate refusals and faults per equation while independent
 * equations still run. A variable nothing binds is a fault. `bindings` holds what was bound before
 * any equation solved.
 * A solved value is rounded to `precision` before binding, so later equations
 * see the rounded value; `solutions` reads the settled bindings keyed by each
 * equation's target (a failed equation's target still appears when bound
 * elsewhere). Nothing mutates its inputs; fully deterministic.
 *
 * @example
 * ```ts
 * import {
 * 	createConstant,
 * 	createEquation,
 * 	createSymbolicDefinition,
 * 	createSymbolicReasoner,
 * 	createVariable,
 * } from '@orkestrel/reason'
 *
 * const reasoner = createSymbolicReasoner()
 * const definition = createSymbolicDefinition('rate', 'Rate', [
 * 	createEquation('e1', createVariable('x'), createConstant(42), 'x'),
 * ])
 * reasoner.supports(definition) // true
 * reasoner.validate(definition).valid // true
 * const result = reasoner.reason({}, definition)
 * if (result.reasoning === 'symbolic') result.solutions // { x: 42 }
 * ```
 */
export class SymbolicReasoner implements ReasonerInterface {
	readonly #id: string
	readonly #trace: boolean
	readonly #door = new SubjectDoor()
	readonly #validations = new WeakMap<Definition, ReasonValidationResult>()

	constructor(options?: SymbolicReasonerOptions) {
		const resolved = resolveOptions(
			options,
			{
				id: defaultOption(isString, SYMBOLIC_ID),
				trace: defaultOption(isBoolean, DEFAULT_TRACE),
			},
			{ door: 'SymbolicReasoner' },
		)
		this.#id = resolved.id
		this.#trace = resolved.trace
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'symbolic'
	}

	/** Reports whether the definition's `reasoning` equals `symbolic`. */
	supports(definition: Definition): boolean {
		return definition.reasoning === 'symbolic'
	}

	/** Reports a definition's structural errors and soft warnings, evaluating nothing. */
	validate(definition: Definition): ReasonValidationResult {
		if (isObject(definition)) {
			const cached = this.#validations.get(definition)
			if (cached !== undefined) return cached
		}
		const result = this.#validateDefinition(definition)
		if (!isObject(definition) || !matchesFrozenTree(definition)) return result
		const snapshot: ReasonValidationResult = Object.freeze({
			valid: result.valid,
			errors: Object.freeze([...result.errors]),
			warnings: Object.freeze([...result.warnings]),
		})
		this.#validations.set(definition, snapshot)
		return snapshot
	}

	/**
	 * Evaluates one subject against a definition, throwing only `MISMATCH` for a wrong reasoning — a
	 * malformed definition yields a failure result.
	 */
	reason(subject: Subject, definition: Definition): ReasonResult {
		if (definition.reasoning !== 'symbolic') {
			throw new ReasonError(
				'MISMATCH',
				`Expected symbolic definition, got "${definition.reasoning}"`,
				{ definition: definition.id, reasoning: this.reasoning },
			)
		}

		// Runtime never assumes validate() ran — a malformed definition is a failure
		// result, not a throw.
		if (!isRunnableDefinition(definition)) {
			return buildRefusedResult(definition, { refusals: [{ cause: 'definition' }], faults: [] })
		}

		const admission = this.#door.admit(subject, definition.shape)
		const admitted = admission.subject
		if (admitted === undefined) return buildRefusedResult(definition, admission)

		const trace: string[] = []
		const refusals: ReasonRefusal[] = []
		const precision = definition.precision ?? DEFAULT_PRECISION

		const seeds: ReadonlyArray<readonly [string, unknown]> = Object.entries(definition.variables)
		refusals.push(
			...seeds.flatMap(([key, value]): readonly ReasonRefusal[] =>
				isNumber(value) ? [] : [{ cause: 'definition', key }],
			),
		)
		const state = new SymbolicState(
			Object.fromEntries(
				seeds.flatMap(([key, value]) => (isNumber(value) ? [[key, value] as const] : [])),
			),
		)
		const fields = attempt(() => Object.entries(admitted))
		if (!isSuccess(fields)) {
			refusals.push({ cause: 'thrown', message: errorToMessage(fields.error) })
		}
		const bound = (isSuccess(fields) ? fields.value : []).flatMap(([key, value]) =>
			key !== 'id' && isFiniteNumber(value) ? [[key, value] as const] : [],
		)
		for (const [key, value] of bound) {
			state.set(key, value)
			if (this.#trace) trace.push(`Subject field "${key}" bound as ${key} = ${value}`)
		}
		if (this.#trace && bound.length > 0)
			trace.push(`Bound ${bound.length} variable(s) from subject`)
		const bindings = { ...state.values }

		if (definition.equations.length === 0) {
			if (this.#trace) trace.push('No equations to solve')
			refusals.push({ cause: 'definition' })
		}

		const equations = Array.from(definition.equations).flatMap((equation, index) => {
			const selected = attempt(() => this.#selectEquation(equation))
			if (!isSuccess(selected)) {
				refusals.push({ cause: 'thrown', index, message: errorToMessage(selected.error) })
				return []
			}
			if (isSuccess(selected.value)) return [selected.value.value]
			const id = selected.value.error
			refusals.push({ cause: 'definition', ...(id === undefined ? { index } : { equation: id }) })
			return []
		})
		const targets = new Set(equations.map((equation) => equation.target))
		const leaves: AuditFault[] = []
		this.#solveEquations(equations, state, targets, admitted, precision, trace, refusals, leaves)

		const solutions = new SymbolicState()
		for (const equation of equations) {
			const value = state.values[equation.target]
			if (value !== undefined) solutions.set(equation.target, value)
		}

		const faults = filterUniqueFaults(leaves)
		return {
			reasoning: 'symbolic',
			solutions: { ...solutions.values },
			bindings,
			success: refusals.length === 0 && faults.length === 0,
			trace,
			refusals,
			faults,
			repairs: admission.repairs,
			defaulted: admission.defaulted,
		}
	}

	#validateDefinition(definition: Definition): ReasonValidationResult {
		if (!isObject(definition) || definition.reasoning !== 'symbolic') {
			return { valid: false, errors: [describeMismatch('symbolic', definition)], warnings: [] }
		}
		const equations: unknown = definition.equations
		if (!isSymbolicDefinition(definition)) {
			const entries: readonly unknown[] = isArray(equations) ? equations : []
			return {
				valid: false,
				errors: [
					'Definition does not match the symbolic definition shape',
					...entries.flatMap((equation, index) =>
						isEquation(equation) ? [] : [`Equation at index ${String(index)} is malformed`],
					),
				],
				warnings: [],
			}
		}
		const shape = definition.shape
		const scan =
			shape === undefined
				? { errors: [], warnings: [] }
				: scanShapeReads(
						shape,
						[],
						definition.equations.flatMap((equation) => [
							...collectVariables(equation.left),
							...collectVariables(equation.right),
						]),
						new Set([
							...Object.keys(definition.variables),
							...definition.equations.map((equation) => equation.target),
						]),
					)
		const errors = [
			...(definition.id ? [] : ['Definition must have an id']),
			...(definition.name ? [] : ['Definition must have a name']),
			...(definition.equations.length === 0 ? ['Definition must have at least one equation'] : []),
			...findDuplicates(definition.equations).map((id) => `Duplicate equation id "${id}"`),
			...definition.equations.flatMap((equation) => [
				...(equation.id ? [] : ['Equation must have an id']),
				...(equation.target ? [] : [`Equation "${equation.id}" must have a target variable`]),
				...scanSymbolicExpression(equation.left),
				...scanSymbolicExpression(equation.right),
			]),
			...(shape === undefined ? [] : scanShape(shape)),
			...scan.errors,
		]
		return { valid: errors.length === 0, errors, warnings: scan.warnings }
	}

	// Alternates topological passes with sink-SCC linear system solves until every equation settles.
	#solveEquations(
		equations: readonly Equation[],
		state: SymbolicState,
		targets: ReadonlySet<string>,
		admitted: Subject,
		precision: number,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): void {
		const limit = equations.length + 1
		let remaining: readonly Equation[] = equations
		for (let step = 0; step < limit; step += 1) {
			if (remaining.length === 0) break
			const afterTopological = this.#runTopologicalPass(
				remaining,
				state,
				targets,
				admitted,
				precision,
				trace,
				refusals,
				leaves,
			)
			if (afterTopological.length < remaining.length) {
				remaining = afterTopological
				continue
			}
			const afterCoupled = this.#runCoupledPass(
				remaining,
				state,
				targets,
				admitted,
				precision,
				trace,
				refusals,
				leaves,
			)
			if (afterCoupled.length < remaining.length) {
				remaining = afterCoupled
				continue
			}
			for (const equation of remaining) {
				this.#solveSingleEquation(
					equation,
					state,
					targets,
					admitted,
					precision,
					trace,
					refusals,
					leaves,
				)
			}
			remaining = []
			break
		}
	}

	#runTopologicalPass(
		pending: readonly Equation[],
		state: SymbolicState,
		targets: ReadonlySet<string>,
		admitted: Subject,
		precision: number,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): readonly Equation[] {
		const pendingTargetCounts = new Map<string, number>()
		for (const equation of pending) {
			pendingTargetCounts.set(equation.target, (pendingTargetCounts.get(equation.target) ?? 0) + 1)
		}
		const deferred: Equation[] = []
		for (const equation of pending) {
			const shouldDefer = attempt(() =>
				this.#readsPendingTarget(equation, pendingTargetCounts, state.values),
			)
			if (!isSuccess(shouldDefer)) {
				const message = errorToMessage(shouldDefer.error)
				if (this.#trace) trace.push(`Equation "${equation.id}": FAILED — ${message}`)
				refusals.push({ cause: 'thrown', equation: equation.id, message })
				this.#decrementTargetCount(pendingTargetCounts, equation.target)
				continue
			}
			if (shouldDefer.value) {
				deferred.push(equation)
				continue
			}
			this.#decrementTargetCount(pendingTargetCounts, equation.target)
			this.#solveSingleEquation(
				equation,
				state,
				targets,
				admitted,
				precision,
				trace,
				refusals,
				leaves,
			)
		}
		return deferred
	}

	#decrementTargetCount(counts: Map<string, number>, target: string): void {
		const count = counts.get(target) ?? 0
		if (count <= 1) counts.delete(target)
		else counts.set(target, count - 1)
	}

	#readsPendingTarget(
		equation: Equation,
		pendingTargetCounts: ReadonlyMap<string, number>,
		bindings: Readonly<Record<string, number>>,
	): boolean {
		for (const name of this.#collectExpressionVars(equation.left)) {
			if (
				name !== equation.target &&
				bindings[name] === undefined &&
				(pendingTargetCounts.get(name) ?? 0) > 0
			) {
				return true
			}
		}
		for (const name of this.#collectExpressionVars(equation.right)) {
			if (
				name !== equation.target &&
				bindings[name] === undefined &&
				(pendingTargetCounts.get(name) ?? 0) > 0
			) {
				return true
			}
		}
		return false
	}

	#collectExpressionVars(expression: SymbolicExpression): ReadonlySet<string> {
		const vars = new Set<string>()
		const stack: SymbolicExpression[] = [expression]
		while (stack.length > 0) {
			const node = stack.pop()
			if (node === undefined) continue
			if (node.form === 'variable') {
				vars.add(node.name)
			} else if (node.form === 'operation') {
				stack.push(node.left)
				if (node.right !== undefined) stack.push(node.right)
			}
		}
		return vars
	}

	#solveSingleEquation(
		equation: Equation,
		state: SymbolicState,
		targets: ReadonlySet<string>,
		admitted: Subject,
		precision: number,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): void {
		const { id, target } = equation
		// The backstop: an equation that passed its guard and still threw refuses alone.
		const solved = attempt(() => this.#solve(equation, state.values, targets))
		if (!isSuccess(solved)) {
			const message = errorToMessage(solved.error)
			if (this.#trace) trace.push(`Equation "${id}": FAILED — ${message}`)
			refusals.push({ cause: 'thrown', equation: id, message })
			return
		}
		if (!isSuccess(solved.value)) {
			const refusal = solved.value.error
			const unbound = [
				...this.#collectExpressionVars(equation.left),
				...this.#collectExpressionVars(equation.right),
			]
				.filter((name) => state.values[name] === undefined && !targets.has(name))
				.map((name) => valueToFault(name, 'number', resolveField(admitted, name)))
			if (this.#trace)
				trace.push(`Equation "${id}": FAILED — ${refusal?.cause ?? 'unbound variable'}`)
			leaves.push(...unbound)
			// An unbound variable no equation solves is a fault, and a fault is no refusal.
			if (refusal !== undefined) refusals.push({ ...refusal, equation: id })
			return
		}
		const value = solved.value.value
		const rounded = roundTo(value, precision)
		// The finite gate covers a non-finite solved value as well as a finite value that
		// overflows during rounding (a huge constant scaled past the double range).
		if (!isFiniteNumber(value) || !isFiniteNumber(rounded)) {
			const actual = isFiniteNumber(value) ? rounded : value
			if (this.#trace)
				trace.push(`Equation "${id}": FAILED — produced non-finite value (${preview(actual)})`)
			refusals.push({ cause: 'value', equation: id, key: target, actual })
			return
		}
		// Rounded before binding — later equations see the rounded value.
		state.set(target, rounded)
		if (this.#trace) trace.push(`Equation "${id}": ${target} = ${rounded}`)
	}

	#runCoupledPass(
		remaining: readonly Equation[],
		state: SymbolicState,
		targets: ReadonlySet<string>,
		admitted: Subject,
		precision: number,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
	): readonly Equation[] {
		const targetList: string[] = []
		const targetToIndex = new Map<string, number>()
		for (const equation of remaining) {
			if (!targetToIndex.has(equation.target)) {
				targetToIndex.set(equation.target, targetList.length)
				targetList.push(equation.target)
			}
		}
		const targetCount = targetList.length
		const deps: number[][] = Array.from({ length: targetCount }, () => [])
		const settled = new Set<Equation>()
		for (const equation of remaining) {
			const ownerIndex = targetToIndex.get(equation.target)
			if (ownerIndex === undefined) continue
			const ownerDeps = deps[ownerIndex]
			if (ownerDeps === undefined) continue
			const collected = attempt(() => [
				...this.#collectExpressionVars(equation.left),
				...this.#collectExpressionVars(equation.right),
			])
			if (!isSuccess(collected)) {
				const message = errorToMessage(collected.error)
				if (this.#trace) trace.push(`Equation "${equation.id}": FAILED — ${message}`)
				refusals.push({ cause: 'thrown', equation: equation.id, message })
				settled.add(equation)
				continue
			}
			for (const name of collected.value) {
				if (state.values[name] !== undefined) continue
				const depIndex = targetToIndex.get(name)
				if (depIndex !== undefined && !ownerDeps.includes(depIndex)) ownerDeps.push(depIndex)
			}
		}
		if (settled.size > 0) {
			return remaining.filter((equation) => !settled.has(equation))
		}

		const sinkComponents = this.#findSinkComponents(targetCount, deps)
		for (const component of sinkComponents) {
			const componentTargets = new Set<string>()
			for (const idx of component) {
				const name = targetList[idx]
				if (name !== undefined) componentTargets.add(name)
			}
			const componentEquations = remaining.filter((equation) =>
				componentTargets.has(equation.target),
			)
			this.#solveCoupledComponent(
				componentEquations,
				componentTargets,
				state,
				targets,
				admitted,
				precision,
				trace,
				refusals,
				leaves,
				settled,
			)
		}
		return remaining.filter((equation) => !settled.has(equation))
	}

	// Kosaraju SCC extraction returning sink components (no outgoing edges to other SCCs).
	#findSinkComponents(
		targetCount: number,
		deps: ReadonlyArray<readonly number[]>,
	): ReadonlyArray<readonly number[]> {
		const visited = new Uint8Array(targetCount)
		const finishOrder: number[] = []
		const stackNode: number[] = []
		const stackEdge: number[] = []
		for (let start = 0; start < targetCount; start += 1) {
			if (visited[start] === 1) continue
			visited[start] = 1
			stackNode.push(start)
			stackEdge.push(0)
			while (stackNode.length > 0) {
				const top = stackNode.length - 1
				const node = stackNode[top]
				const edgeIndex = stackEdge[top]
				if (node === undefined || edgeIndex === undefined) break
				const neighbors = deps[node] ?? []
				if (edgeIndex < neighbors.length) {
					stackEdge[top] = edgeIndex + 1
					const next = neighbors[edgeIndex]
					if (next !== undefined && visited[next] === 0) {
						visited[next] = 1
						stackNode.push(next)
						stackEdge.push(0)
					}
				} else {
					stackNode.pop()
					stackEdge.pop()
					finishOrder.push(node)
				}
			}
		}

		const revDeps: number[][] = Array.from({ length: targetCount }, () => [])
		for (let u = 0; u < targetCount; u += 1) {
			for (const v of deps[u] ?? []) {
				revDeps[v]?.push(u)
			}
		}

		const assigned = new Int32Array(targetCount).fill(-1)
		const components: number[][] = []
		for (let pos = finishOrder.length - 1; pos >= 0; pos -= 1) {
			const root = finishOrder[pos]
			if (root === undefined || assigned[root] !== -1) continue
			const compId = components.length
			const component: number[] = [root]
			assigned[root] = compId
			const queue: number[] = [root]
			while (queue.length > 0) {
				const current = queue.pop()
				if (current === undefined) continue
				for (const next of revDeps[current] ?? []) {
					if (assigned[next] === -1) {
						assigned[next] = compId
						component.push(next)
						queue.push(next)
					}
				}
			}
			components.push(component)
		}

		return components.filter((component, compId) =>
			component.every((u) => (deps[u] ?? []).every((v) => assigned[v] === compId)),
		)
	}

	#solveCoupledComponent(
		componentEquations: readonly Equation[],
		componentTargets: ReadonlySet<string>,
		state: SymbolicState,
		targets: ReadonlySet<string>,
		admitted: Subject,
		precision: number,
		trace: string[],
		refusals: ReasonRefusal[],
		leaves: AuditFault[],
		settled: Set<Equation>,
	): void {
		const size = componentEquations.length
		if (size !== componentTargets.size || size === 0) {
			for (const equation of componentEquations) {
				this.#solveSingleEquation(
					equation,
					state,
					targets,
					admitted,
					precision,
					trace,
					refusals,
					leaves,
				)
				settled.add(equation)
			}
			return
		}

		const extractedRows: Array<{
			readonly coeffs: ReadonlyMap<string, number>
			readonly constant: number
		}> = []
		for (const equation of componentEquations) {
			const row = attempt(() => this.#extractRow(equation, componentTargets, state.values, targets))
			if (!isSuccess(row)) {
				const message = errorToMessage(row.error)
				if (this.#trace) trace.push(`Equation "${equation.id}": FAILED — ${message}`)
				refusals.push({ cause: 'thrown', equation: equation.id, message })
				settled.add(equation)
				return
			}
			if (row.value.status === 'value') {
				if (this.#trace) {
					trace.push(
						`Equation "${equation.id}": FAILED — produced non-finite value (${preview(row.value.actual)})`,
					)
				}
				refusals.push({
					cause: 'value',
					equation: equation.id,
					key: equation.target,
					actual: row.value.actual,
				})
				settled.add(equation)
				return
			}
			if (row.value.status !== 'affine') {
				for (const item of componentEquations) {
					this.#solveSingleEquation(
						item,
						state,
						targets,
						admitted,
						precision,
						trace,
						refusals,
						leaves,
					)
					settled.add(item)
				}
				return
			}
			extractedRows.push({ coeffs: row.value.coeffs, constant: row.value.constant })
		}

		const origMatrix = new Float64Array(size * size)
		const workMatrix = new Float64Array(size * size)
		const origRhs = new Float64Array(size)
		const workRhs = new Float64Array(size)
		for (let rowIdx = 0; rowIdx < size; rowIdx += 1) {
			const rowData = extractedRows[rowIdx]
			if (rowData === undefined) continue
			const rhsVal = rowData.constant === 0 ? 0 : -rowData.constant
			origRhs[rowIdx] = rhsVal
			workRhs[rowIdx] = rhsVal
			for (let colIdx = 0; colIdx < size; colIdx += 1) {
				const colTarget = componentEquations[colIdx]?.target
				const coeff = colTarget === undefined ? 0 : (rowData.coeffs.get(colTarget) ?? 0)
				origMatrix[rowIdx * size + colIdx] = coeff
				workMatrix[rowIdx * size + colIdx] = coeff
			}
		}

		const solution = this.#solveGaussian(workMatrix, workRhs, origMatrix, origRhs, size)
		if (solution === undefined) {
			for (const equation of componentEquations) {
				if (this.#trace) trace.push(`Equation "${equation.id}": FAILED — unsolved`)
				refusals.push({ cause: 'unsolved', equation: equation.id, key: equation.target })
				settled.add(equation)
			}
			return
		}

		const roundedValues: number[] = []
		for (let idx = 0; idx < size; idx += 1) {
			const raw = solution[idx] ?? 0
			roundedValues.push(roundTo(raw, precision))
		}
		if (!roundedValues.every((val) => isFiniteNumber(val))) {
			for (let idx = 0; idx < size; idx += 1) {
				const equation = componentEquations[idx]
				const rounded = roundedValues[idx]
				if (equation === undefined) continue
				if (!isFiniteNumber(rounded)) {
					if (this.#trace) {
						trace.push(
							`Equation "${equation.id}": FAILED — produced non-finite value (${preview(rounded)})`,
						)
					}
					refusals.push({
						cause: 'value',
						equation: equation.id,
						key: equation.target,
						actual: rounded,
					})
				} else {
					if (this.#trace) trace.push(`Equation "${equation.id}": FAILED — unsolved`)
					refusals.push({ cause: 'unsolved', equation: equation.id, key: equation.target })
				}
				settled.add(equation)
			}
			return
		}

		for (let idx = 0; idx < size; idx += 1) {
			const equation = componentEquations[idx]
			const value = roundedValues[idx]
			if (equation === undefined || value === undefined) continue
			state.set(equation.target, value)
			if (this.#trace) trace.push(`Equation "${equation.id}": ${equation.target} = ${value}`)
			settled.add(equation)
		}
	}

	#solveGaussian(
		matrix: Float64Array,
		rhs: Float64Array,
		origMatrix: Float64Array,
		origRhs: Float64Array,
		size: number,
	): Float64Array | undefined {
		for (let col = 0; col < size; col += 1) {
			const pivotRow = this.#findPivotRow(matrix, size, col)
			const pivotVal = matrix[pivotRow * size + col] ?? 0
			if (!isFiniteNumber(pivotVal) || Math.abs(pivotVal) <= 1e-12) return undefined
			if (pivotRow !== col) {
				for (let k = col; k < size; k += 1) {
					const tmp = matrix[col * size + k] ?? 0
					matrix[col * size + k] = matrix[pivotRow * size + k] ?? 0
					matrix[pivotRow * size + k] = tmp
				}
				const tmpRhs = rhs[col] ?? 0
				rhs[col] = rhs[pivotRow] ?? 0
				rhs[pivotRow] = tmpRhs
			}
			const pivot = matrix[col * size + col] ?? 0
			for (let row = col + 1; row < size; row += 1) {
				const factor = (matrix[row * size + col] ?? 0) / pivot
				if (!isFiniteNumber(factor)) return undefined
				matrix[row * size + col] = 0
				for (let k = col + 1; k < size; k += 1) {
					matrix[row * size + k] =
						(matrix[row * size + k] ?? 0) - factor * (matrix[col * size + k] ?? 0)
				}
				rhs[row] = (rhs[row] ?? 0) - factor * (rhs[col] ?? 0)
			}
		}

		const sol = new Float64Array(size)
		for (let row = size - 1; row >= 0; row -= 1) {
			const tailSum = this.#dotRow(matrix, sol, size, row, row + 1)
			const diag = matrix[row * size + row] ?? 0
			if (!isFiniteNumber(diag) || diag === 0) return undefined
			const rawVal = ((rhs[row] ?? 0) - tailSum) / diag
			if (!isFiniteNumber(rawVal)) return undefined
			sol[row] = rawVal === 0 ? 0 : rawVal
		}

		for (let row = 0; row < size; row += 1) {
			const computed = this.#dotRow(origMatrix, sol, size, row, 0)
			const targetRhs = origRhs[row] ?? 0
			const err = Math.abs(computed - targetRhs)
			const rowScale = Math.abs(targetRhs) + this.#absDotRow(origMatrix, sol, size, row)
			if (!isFiniteNumber(err) || err > Math.max(1e-9, 1e-11 * rowScale)) return undefined
		}
		return sol
	}

	#findPivotRow(matrix: Float64Array, size: number, col: number): number {
		let pivotRow = col
		let pivotAbs = Math.abs(matrix[col * size + col] ?? 0)
		for (let row = col + 1; row < size; row += 1) {
			const candidate = Math.abs(matrix[row * size + col] ?? 0)
			if (candidate > pivotAbs) {
				pivotAbs = candidate
				pivotRow = row
			}
		}
		return pivotRow
	}

	#dotRow(
		matrix: Float64Array,
		sol: Float64Array,
		size: number,
		row: number,
		startCol: number,
	): number {
		let sum = 0
		for (let col = startCol; col < size; col += 1) {
			sum += (matrix[row * size + col] ?? 0) * (sol[col] ?? 0)
		}
		return sum
	}

	#absDotRow(matrix: Float64Array, sol: Float64Array, size: number, row: number): number {
		let sum = 0
		for (let col = 0; col < size; col += 1) {
			sum += Math.abs((matrix[row * size + col] ?? 0) * (sol[col] ?? 0))
		}
		return sum
	}

	// Reads an equation's members once, or fails with the id of one the engine cannot run, absent
	// when it has none.
	#selectEquation(equation: Equation): Result<Equation, string | undefined> {
		if (!isObject(equation) || Array.isArray(equation)) {
			return failure(undefined)
		}
		const { id, name, description, left, right, target } = equation
		if (!isString(id)) return failure(undefined)
		if (
			!isString(name) ||
			(description !== undefined && !isString(description)) ||
			!isString(target) ||
			!isObject(left) ||
			!isObject(right) ||
			!isRunnableSymbolicExpression(left) ||
			!isRunnableSymbolicExpression(right)
		) {
			return failure(id)
		}
		return success({ id, name, left, right, target })
	}

	// Isolate around whichever side holds the unbound target; if target appears on both sides,
	// solve linearly; a pre-bound target (or one absent from both sides) re-evaluates the right side.
	#solve(
		equation: Equation,
		bindings: Readonly<Record<string, number>>,
		targets: ReadonlySet<string>,
	): Result<number, ReasonRefusal | undefined> {
		const { left, right, target } = equation
		const leftHas = containsVariable(left, target, bindings)
		const rightHas = containsVariable(right, target, bindings)

		if (leftHas !== rightHas) {
			const value = this.#evaluate(leftHas ? right : left, bindings, targets)
			if (!isSuccess(value)) return value
			return this.#isolate(leftHas ? left : right, target, value.value, bindings, targets)
		}
		const structural = this.#checkSides(left, right)
		if (structural !== undefined) return failure(structural)
		if (leftHas) return this.#solveAffine(left, right, target, bindings, targets)
		return this.#evaluate(right, bindings, targets)
	}

	// Checks both sides iteratively when the target is pre-bound or absent from both sides, so
	// an unread malformed operation on `left` still refuses as `validate()` does.
	#checkSides(left: SymbolicExpression, right: SymbolicExpression): ReasonRefusal | undefined {
		const stack: SymbolicExpression[] = [right, left]
		while (stack.length > 0) {
			const node = stack.pop()
			if (node === undefined || node.form !== 'operation') continue
			const { operator } = node
			if (!isMathOperation(operator)) return { cause: 'operator', operator }
			const unary =
				operator === 'round' || operator === 'ceil' || operator === 'floor' || operator === 'abs'
			if (!unary && node.right === undefined) return { cause: 'definition' }
			if (node.right !== undefined) stack.push(node.right)
			stack.push(node.left)
		}
		return undefined
	}

	// Peel invertible operations off around the target until the bare variable
	// remains; every unsolvable shape refuses or delegates multi-occurrence linear trees.
	#isolate(
		expression: SymbolicExpression,
		target: string,
		value: number,
		bindings: Readonly<Record<string, number>>,
		targets: ReadonlySet<string>,
	): Result<number, ReasonRefusal | undefined> {
		if (expression.form === 'variable' && expression.name === target) return success(value)
		if (expression.form !== 'operation') return failure({ cause: 'unsolved', key: target })

		const { operator, left, right } = expression
		if (!isMathOperation(operator)) return failure({ cause: 'operator', operator })

		if (operator === 'power') {
			if (right === undefined) return failure({ cause: 'definition', operator })
			const leftHas = containsVariable(left, target, bindings)
			const rightHas = containsVariable(right, target, bindings)
			if (rightHas || !leftHas)
				return failure({ cause: 'unsolved', key: target, operator: 'power' })
			const exponent = this.#evaluate(right, bindings, targets)
			if (!isSuccess(exponent)) return exponent
			const exp = exponent.value
			if (exp === 0) return failure({ cause: 'unsolved', key: target, operator: 'power' })
			return this.#isolate(left, target, this.#invertPower(value, exp), bindings, targets)
		}

		if (!INVERTIBLE_OPERATIONS.has(operator)) {
			return failure({ cause: 'unsolved', key: target, operator })
		}
		if (right === undefined) return failure({ cause: 'definition', operator })

		const leftHas = containsVariable(left, target, bindings)
		const rightHas = containsVariable(right, target, bindings)

		if (leftHas === rightHas) {
			const structural = this.#checkSides(left, right)
			if (structural !== undefined) return failure(structural)
			return this.#solveAffine(
				expression,
				{ form: 'constant', value },
				target,
				bindings,
				targets,
				operator,
			)
		}
		const known = this.#evaluate(leftHas ? right : left, bindings, targets)
		if (!isSuccess(known)) return known
		const peeled = leftHas
			? invertLeft(operator, value, known.value)
			: invertRight(operator, value, known.value)
		return this.#isolate(leftHas ? left : right, target, peeled, bindings, targets)
	}

	#invertPower(value: number, exp: number): number {
		if (!isFiniteNumber(value) || !isFiniteNumber(exp)) return Number.NaN
		if (Number.isInteger(exp)) {
			if (exp < 0 && value === 0) return Number.NaN
			const baseRhs = exp < 0 ? 1 / value : value
			const absExp = Math.abs(exp)
			if (absExp === 1) return baseRhs
			if (absExp % 2 === 1) {
				if (absExp === 3) return Math.cbrt(baseRhs)
				if (baseRhs < 0) return -Math.pow(-baseRhs, 1 / absExp)
				return Object.is(baseRhs, -0) ? -0 : Math.pow(baseRhs, 1 / absExp)
			}
			if (baseRhs < 0) return Number.NaN
			return absExp === 2 ? Math.sqrt(baseRhs) : Math.pow(baseRhs, 1 / absExp)
		}
		if (value < 0 || (value === 0 && exp < 0)) return Number.NaN
		if (Math.abs(exp) < 1) {
			const k = Math.round(1 / exp)
			if (k !== 0 && Math.abs(exp * k - 1) <= 1e-15) return Math.pow(value, k)
		}
		return Math.pow(value, 1 / exp)
	}

	#solveAffine(
		left: SymbolicExpression,
		right: SymbolicExpression,
		target: string,
		bindings: Readonly<Record<string, number>>,
		targets: ReadonlySet<string>,
		operator?: string,
	): Result<number, ReasonRefusal | undefined> {
		const unknownTargets = new Set([target])
		const missing = this.#findUnboundVariable(left, right, unknownTargets, bindings, targets)
		if (missing !== undefined) return failure(missing.refusal)
		const leftAffine = this.#extractAffine(left, unknownTargets, bindings, targets)
		if (leftAffine.status === 'failed') return failure(leftAffine.refusal)
		const rightAffine = this.#extractAffine(right, unknownTargets, bindings, targets)
		if (rightAffine.status === 'failed') return failure(rightAffine.refusal)

		if (leftAffine.status === 'value') {
			return isFiniteNumber(leftAffine.actual)
				? success(leftAffine.actual)
				: failure({ cause: 'value', key: target, actual: leftAffine.actual })
		}
		if (rightAffine.status === 'value') {
			return isFiniteNumber(rightAffine.actual)
				? success(rightAffine.actual)
				: failure({ cause: 'value', key: target, actual: rightAffine.actual })
		}
		if (leftAffine.status === 'non-affine' || rightAffine.status === 'non-affine') {
			return failure({
				cause: 'unsolved',
				key: target,
				...(operator === undefined ? {} : { operator }),
			})
		}

		const reduced = this.#subtractAffine(leftAffine, rightAffine)
		if (reduced.status === 'value') {
			return isFiniteNumber(reduced.actual)
				? success(reduced.actual)
				: failure({ cause: 'value', key: target, actual: reduced.actual })
		}
		const coeff = reduced.coeffs.get(target) ?? 0
		if (coeff === 0) return failure({ cause: 'unsolved', key: target })
		const solved = reduced.constant === 0 ? 0 : -reduced.constant / coeff
		return success(solved)
	}

	#extractRow(
		equation: Equation,
		unknownTargets: ReadonlySet<string>,
		bindings: Readonly<Record<string, number>>,
		allTargets: ReadonlySet<string>,
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown }
		| { readonly status: 'failed'; readonly refusal: ReasonRefusal | undefined }
		| { readonly status: 'non-affine'; readonly operator: string } {
		const structural = this.#checkSides(equation.left, equation.right)
		if (structural !== undefined) return { status: 'failed', refusal: structural }
		const missing = this.#findUnboundVariable(
			equation.left,
			equation.right,
			unknownTargets,
			bindings,
			allTargets,
		)
		if (missing !== undefined) return missing
		const leftAffine = this.#extractAffine(equation.left, unknownTargets, bindings, allTargets)
		if (leftAffine.status === 'failed') return leftAffine
		const rightAffine = this.#extractAffine(equation.right, unknownTargets, bindings, allTargets)
		if (rightAffine.status === 'failed') return rightAffine
		if (leftAffine.status === 'value') return leftAffine
		if (rightAffine.status === 'value') return rightAffine
		if (leftAffine.status !== 'affine') return leftAffine
		if (rightAffine.status !== 'affine') return rightAffine
		return this.#subtractAffine(leftAffine, rightAffine)
	}

	#findUnboundVariable(
		left: SymbolicExpression,
		right: SymbolicExpression,
		unknownTargets: ReadonlySet<string>,
		bindings: Readonly<Record<string, number>>,
		allTargets: ReadonlySet<string>,
	): { readonly status: 'failed'; readonly refusal: ReasonRefusal | undefined } | undefined {
		for (const side of [left, right]) {
			for (const name of this.#collectExpressionVars(side)) {
				if (bindings[name] === undefined && !unknownTargets.has(name)) {
					return {
						status: 'failed',
						refusal: allTargets.has(name) ? { cause: 'unsolved', key: name } : undefined,
					}
				}
			}
		}
		return undefined
	}

	#extractAffine(
		expression: SymbolicExpression,
		unknownTargets: ReadonlySet<string>,
		bindings: Readonly<Record<string, number>>,
		allTargets: ReadonlySet<string>,
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown }
		| { readonly status: 'failed'; readonly refusal: ReasonRefusal | undefined }
		| { readonly status: 'non-affine'; readonly operator: string } {
		const workStack: Array<{ readonly node: SymbolicExpression; readonly visited: boolean }> = [
			{ node: expression, visited: false },
		]
		const valueStack: Array<{
			readonly coeffs: ReadonlyMap<string, number>
			readonly constant: number
		}> = []

		while (workStack.length > 0) {
			const frame = workStack.pop()
			if (frame === undefined) continue
			const { node } = frame
			if (node.form === 'constant') {
				if (!isFiniteNumber(node.value)) return { status: 'value', actual: node.value }
				valueStack.push({ coeffs: new Map(), constant: node.value })
				continue
			}
			if (node.form === 'variable') {
				const { name } = node
				if (unknownTargets.has(name) && bindings[name] === undefined) {
					valueStack.push({ coeffs: new Map([[name, 1]]), constant: 0 })
					continue
				}
				const bound = bindings[name]
				if (bound === undefined) {
					return {
						status: 'failed',
						refusal: allTargets.has(name) ? { cause: 'unsolved', key: name } : undefined,
					}
				}
				if (!isFiniteNumber(bound)) return { status: 'value', actual: bound }
				valueStack.push({ coeffs: new Map(), constant: bound })
				continue
			}
			const { operator } = node
			if (!isMathOperation(operator)) {
				return { status: 'failed', refusal: { cause: 'operator', operator } }
			}
			const unary =
				operator === 'round' || operator === 'ceil' || operator === 'floor' || operator === 'abs'
			if (!unary && node.right === undefined) {
				return { status: 'failed', refusal: { cause: 'definition', operator } }
			}
			if (!frame.visited) {
				workStack.push({ node, visited: true })
				if (!unary && node.right !== undefined) {
					workStack.push({ node: node.right, visited: false })
				}
				workStack.push({ node: node.left, visited: false })
				continue
			}
			if (unary) {
				const left = valueStack.pop()
				if (left === undefined || left.coeffs.size > 0) {
					return { status: 'non-affine', operator }
				}
				const val = applyOperation(operator, left.constant, 0)
				if (!isFiniteNumber(val)) return { status: 'value', actual: val }
				valueStack.push({ coeffs: new Map(), constant: val })
				continue
			}
			const right = valueStack.pop()
			const left = valueStack.pop()
			if (left === undefined || right === undefined) {
				return { status: 'non-affine', operator }
			}
			const combined = this.#combineAffine(operator, left, right)
			if (combined.status !== 'affine') return combined
			valueStack.push({ coeffs: combined.coeffs, constant: combined.constant })
		}

		const result = valueStack.pop()
		if (result === undefined) return { status: 'non-affine', operator: 'unknown' }
		return { status: 'affine', coeffs: result.coeffs, constant: result.constant }
	}

	#combineAffine(
		operator: string,
		left: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
		right: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown }
		| { readonly status: 'non-affine'; readonly operator: string } {
		switch (operator) {
			case 'add':
				return this.#addAffine(left, right)
			case 'subtract':
				return this.#subtractAffine(left, right)
			case 'multiply':
				if (right.coeffs.size === 0) return this.#scaleAffine(left, right.constant)
				if (left.coeffs.size === 0) return this.#scaleAffine(right, left.constant)
				return { status: 'non-affine', operator }
			case 'divide':
				if (right.coeffs.size > 0) return { status: 'non-affine', operator }
				return this.#divideAffine(left, right.constant)
			case 'percentage':
				if (right.coeffs.size === 0) return this.#scaleAffine(left, right.constant / 100)
				if (left.coeffs.size === 0) return this.#scaleAffine(right, left.constant / 100)
				return { status: 'non-affine', operator }
			case 'average': {
				const summed = this.#addAffine(left, right)
				return summed.status === 'affine' ? this.#divideAffine(summed, 2) : summed
			}
			default: {
				if (left.coeffs.size > 0 || right.coeffs.size > 0) {
					return { status: 'non-affine', operator }
				}
				const val = applyOperation(operator, left.constant, right.constant)
				return isFiniteNumber(val)
					? { status: 'affine', coeffs: new Map(), constant: val }
					: { status: 'value', actual: val }
			}
		}
	}

	#addAffine(
		left: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
		right: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown } {
		const constant = left.constant + right.constant
		if (!isFiniteNumber(constant)) return { status: 'value', actual: constant }
		const coeffs = new Map(left.coeffs)
		for (const [key, rightCoeff] of right.coeffs) {
			const next = (coeffs.get(key) ?? 0) + rightCoeff
			if (!isFiniteNumber(next)) return { status: 'value', actual: next }
			if (next === 0) coeffs.delete(key)
			else coeffs.set(key, next)
		}
		return { status: 'affine', coeffs, constant }
	}

	#subtractAffine(
		left: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
		right: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown } {
		const constant = left.constant - right.constant
		if (!isFiniteNumber(constant)) return { status: 'value', actual: constant }
		const coeffs = new Map(left.coeffs)
		for (const [key, rightCoeff] of right.coeffs) {
			const next = (coeffs.get(key) ?? 0) - rightCoeff
			if (!isFiniteNumber(next)) return { status: 'value', actual: next }
			if (next === 0) coeffs.delete(key)
			else coeffs.set(key, next)
		}
		return { status: 'affine', coeffs, constant }
	}

	#scaleAffine(
		expr: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
		factor: number,
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown } {
		const constant = expr.constant * factor
		if (!isFiniteNumber(constant)) return { status: 'value', actual: constant }
		const coeffs = new Map<string, number>()
		for (const [key, coeff] of expr.coeffs) {
			const next = coeff * factor
			if (!isFiniteNumber(next)) return { status: 'value', actual: next }
			if (next !== 0) coeffs.set(key, next)
		}
		return { status: 'affine', coeffs, constant }
	}

	#divideAffine(
		expr: { readonly coeffs: ReadonlyMap<string, number>; readonly constant: number },
		divisor: number,
	):
		| {
				readonly status: 'affine'
				readonly coeffs: ReadonlyMap<string, number>
				readonly constant: number
		  }
		| { readonly status: 'value'; readonly actual: unknown } {
		if (divisor === 0) return { status: 'value', actual: Number.NaN }
		const constant = expr.constant / divisor
		if (!isFiniteNumber(constant)) return { status: 'value', actual: constant }
		const coeffs = new Map<string, number>()
		for (const [key, coeff] of expr.coeffs) {
			const next = coeff / divisor
			if (!isFiniteNumber(next)) return { status: 'value', actual: next }
			if (next !== 0) coeffs.set(key, next)
		}
		return { status: 'affine', coeffs, constant }
	}

	// Unary operations ignore `right`; a binary operation with no right operand and an unknown
	// operation refuse. An unbound variable refuses only when an equation solves for it, because
	// any other is a fault of the input.
	#evaluate(
		expression: SymbolicExpression,
		bindings: Readonly<Record<string, number>>,
		targets: ReadonlySet<string>,
	): Result<number, ReasonRefusal | undefined> {
		if (expression.form === 'constant') return success(expression.value)
		if (expression.form === 'variable') {
			const { name } = expression
			const value = bindings[name]
			if (value !== undefined) return success(value)
			return failure(targets.has(name) ? { cause: 'unsolved', key: name } : undefined)
		}
		const { operator } = expression
		const left = this.#evaluate(expression.left, bindings, targets)
		if (!isSuccess(left)) return left
		if (!isMathOperation(operator)) return failure({ cause: 'operator', operator })
		if (operator === 'round' || operator === 'ceil' || operator === 'floor' || operator === 'abs') {
			return success(applyOperation(operator, left.value, 0))
		}
		if (expression.right === undefined) return failure({ cause: 'definition', operator })
		const right = this.#evaluate(expression.right, bindings, targets)
		if (!isSuccess(right)) return right
		return success(applyOperation(operator, left.value, right.value))
	}
}
