import type { Check, CheckResult, EvaluatorInterface, EvaluatorOptions, Subject } from '../types.js'
import { resolveField } from '@orkestrel/contract'
import { settleComparison } from '../helpers.js'
import { EVALUATOR_ID } from '../constants.js'
import { isComparison } from '../validators.js'

/**
 * Evaluates field predicates against subjects.
 *
 * @remarks
 * Every comparison reads `unread` when it cannot read a side, which {@link Comparison}
 * spells out, and a settled answer stays `met` or `unmet`. Fields resolve through the core
 * `resolveField` — a string `field` is one key (never dot-split), an array descends. An
 * unknown operator reads `unread`, and the result's `check` names it.
 *
 * @example
 * ```ts
 * import { createCheck, createEvaluator } from '@orkestrel/reason'
 *
 * const evaluator = createEvaluator()
 * const check = createCheck('age', 'above', 18)
 * evaluator.evaluate(check, { age: 25 })  // { check, state: 'met', actual: 25 }
 * evaluator.evaluate(check, {}).state     // 'unread'
 * evaluator.batch([check], { age: 25 })   // one CheckResult per check, positionally
 * ```
 */
export class Evaluator implements EvaluatorInterface {
	readonly #id: string

	constructor(options?: EvaluatorOptions) {
		this.#id = options?.id ?? EVALUATOR_ID
	}

	get id(): string {
		return this.#id
	}

	evaluate(check: Check, subject: Subject): CheckResult {
		const actual = resolveField(subject, check.field)
		const state = isComparison(check.operator)
			? settleComparison(actual, check.operator, check.value)
			: 'unread'
		return { check, state, actual }
	}

	batch(checks: readonly Check[], subject: Subject): readonly CheckResult[] {
		return checks.map((check) => this.evaluate(check, subject))
	}
}
