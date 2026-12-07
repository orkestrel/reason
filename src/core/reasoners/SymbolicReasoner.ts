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
	errorToMessage,
	failure,
	isArray,
	isFiniteNumber,
	isNumber,
	isObject,
	isString,
	isSuccess,
	preview,
	resolveField,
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
	roundTo,
	scanShape,
	scanShapeReads,
	scanSymbolicExpression,
	valueToFault,
} from '../helpers.js'
import { DEFAULT_PRECISION, INVERTIBLE_OPERATIONS, SYMBOLIC_ID } from '../constants.js'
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
 * Equations solve strictly in order: when the `target` is unbound and appears
 * on exactly one side, it is isolated by peeling invertible operations (`add` /
 * `subtract` / `multiply` / `divide`); a non-invertible operation, a target on
 * both sides of an operation, or a variable another equation has not yet solved
 * refuses its equation (plus a `FAILED` trace) while later equations still run. A
 * variable nothing binds is a fault. Inversion or division by zero yields `NaN`,
 * caught by the non-finite check. `bindings` holds what was bound before any
 * equation solved.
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
	readonly #door = new SubjectDoor()

	constructor(options?: SymbolicReasonerOptions) {
		this.#id = options?.id ?? SYMBOLIC_ID
	}

	get id(): string {
		return this.#id
	}

	get reasoning(): Reasoning {
		return 'symbolic'
	}

	supports(definition: Definition): boolean {
		return definition.reasoning === 'symbolic'
	}

	validate(definition: Definition): ReasonValidationResult {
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
			trace.push(`Subject field "${key}" bound as ${key} = ${value}`)
		}
		if (bound.length > 0) trace.push(`Bound ${bound.length} variable(s) from subject`)
		const bindings = { ...state.values }

		if (definition.equations.length === 0) {
			trace.push('No equations to solve')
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
		for (const equation of equations) {
			const { id, target } = equation
			// The backstop: an equation that passed its guard and still threw refuses alone.
			const solved = attempt(() => this.#solve(equation, state.values, targets))
			if (!isSuccess(solved)) {
				const message = errorToMessage(solved.error)
				trace.push(`Equation "${id}": FAILED — ${message}`)
				refusals.push({ cause: 'thrown', equation: id, message })
				continue
			}
			if (!isSuccess(solved.value)) {
				const refusal = solved.value.error
				const unbound = [...collectVariables(equation.left), ...collectVariables(equation.right)]
					.filter((name) => state.values[name] === undefined && !targets.has(name))
					.map((name) => valueToFault(name, 'number', resolveField(admitted, name)))
				trace.push(`Equation "${id}": FAILED — ${refusal?.cause ?? 'unbound variable'}`)
				leaves.push(...unbound)
				// An unbound variable no equation solves is a fault, and a fault is no refusal.
				if (refusal !== undefined) refusals.push({ ...refusal, equation: id })
				continue
			}
			const value = solved.value.value
			const rounded = roundTo(value, precision)
			// The finite gate covers a non-finite solved value as well as a finite value that
			// overflows during rounding (a huge constant scaled past the double range).
			if (!isFiniteNumber(value) || !isFiniteNumber(rounded)) {
				const actual = isFiniteNumber(value) ? rounded : value
				trace.push(`Equation "${id}": FAILED — produced non-finite value (${preview(actual)})`)
				refusals.push({ cause: 'value', equation: id, key: target, actual })
				continue
			}
			// Rounded before binding — later equations see the rounded value.
			state.set(target, rounded)
			trace.push(`Equation "${id}": ${target} = ${rounded}`)
		}

		const solutions = new SymbolicState()
		for (const equation of equations) {
			const value = state.values[equation.target]
			if (value !== undefined) solutions.set(equation.target, value)
		}

		const faults = filterUniqueFaults(leaves)
		return {
			reasoning: 'symbolic',
			solutions: solutions.values,
			bindings,
			success: refusals.length === 0 && faults.length === 0,
			trace,
			refusals,
			faults,
			repairs: admission.repairs,
			defaulted: admission.defaulted,
		}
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

	// Isolate around whichever side holds the unbound target; a pre-bound target
	// (or one absent from both sides) re-evaluates the right side instead.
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
	// remains; every unsolvable shape refuses.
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
		if (!INVERTIBLE_OPERATIONS.has(operator)) {
			return failure({ cause: 'unsolved', key: target, operator })
		}
		if (right === undefined) return failure({ cause: 'definition', operator })

		const leftHas = containsVariable(left, target, bindings)
		if (leftHas === containsVariable(right, target, bindings)) {
			return failure({ cause: 'unsolved', key: target, operator })
		}
		const known = this.#evaluate(leftHas ? right : left, bindings, targets)
		if (!isSuccess(known)) return known
		const peeled = leftHas
			? invertLeft(operator, value, known.value)
			: invertRight(operator, value, known.value)
		return this.#isolate(leftHas ? left : right, target, peeled, bindings, targets)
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
