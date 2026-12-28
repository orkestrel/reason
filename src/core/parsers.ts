import type {
	Definition,
	Equation,
	MathOperation,
	ReasonResult,
	SymbolicExpression,
	TemporalInterval,
	TemporalIntervalOptions,
} from './types.js'
import { isNonEmptyString, isNumber, isString, parseJSONAs } from '@orkestrel/contract'
import { isDefinition, isReasonResult } from './validators.js'

// Coercers for the definition and result families — the JSON boundary of the
// store-ability surface. Every parser here returns `T | undefined` and never throws.

/**
 * Parses a JSON string into a {@link Definition}, failing safe to `undefined`.
 *
 * @remarks
 * The safe inverse of the builders: `parseJSONAs` composed with the data guard
 * {@link isDefinition}. A built definition body is the durable JSON payload —
 * `JSON.stringify(definition)` round-trips through `parseDefinition`. The
 * authoring hazards: a required `Check.value: undefined` drops its key on
 * `JSON.stringify` (author `null` instead), and a `Fact.terms` element of
 * `undefined` serializes to `null` (terms must be JSON-safe scalars/strings).
 *
 * @param json - The JSON text to parse
 * @returns A {@link Definition} of any reasoning, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createLogicalDefinition, parseDefinition } from '@src/core'
 *
 * const text = JSON.stringify(createLogicalDefinition('e', 'E', []))
 * parseDefinition(text) // the definition, restored
 * parseDefinition('{}') // undefined — fails safe
 * ```
 */
export function parseDefinition(json: string): Definition | undefined {
	return parseJSONAs(json, isDefinition)
}

/**
 * Parses a JSON string into a {@link ReasonResult}, failing safe to `undefined`.
 *
 * @remarks
 * Composes `parseJSONAs` with {@link isReasonResult} across quantitative,
 * logical, symbolic, and deductive outcomes without throwing on malformed JSON
 * or off-contract payloads.
 *
 * @param json - The JSON text to parse
 * @returns A {@link ReasonResult} of any reasoning, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createAtom, createLogicalDefinition, createLogicalReasoner, createReason, createRule, parseReasonResult } from '@src/core'
 *
 * const engine = createReason({ reasoners: [createLogicalReasoner()] })
 * const def = createLogicalDefinition('e', 'E', [createRule('r', [createAtom('a', 'from', 1)], createAtom('b', 'equals', true))])
 * const text = JSON.stringify(engine.reason({ a: 2 }, def))
 * parseReasonResult(text) // the result, restored
 * parseReasonResult('{}') // undefined — fails safe
 * ```
 */
export function parseReasonResult(json: string): ReasonResult | undefined {
	return parseJSONAs(json, isReasonResult)
}

/**
 * Parses an ISO-8601 date, ISO date range (`YYYY-MM-DD/YYYY-MM-DD`), calendar year (`YYYY`),
 * fiscal year (`FY2025`), fiscal quarter (`Q1 2026`, `Q4 FY2025`), or month-day-year string
 * (`Jan 15, 2026`) into a half-open UTC epoch-day {@link TemporalInterval}, returning `undefined`
 * on vague, unanchored, or invalid calendar dates.
 */
export function parseTemporalInterval(
	text: string,
	options?: TemporalIntervalOptions,
): TemporalInterval | undefined {
	if (!isString(text)) return undefined
	const label = text.trim()
	if (label.length === 0) return undefined
	const fiscal = options?.fiscal ?? 1
	if (
		!isNumber(fiscal) ||
		!Number.isInteger(fiscal) ||
		Object.is(fiscal, -0) ||
		fiscal < 1 ||
		fiscal > 12
	) {
		return undefined
	}
	const months: Readonly<Record<string, number>> = {
		jan: 1,
		january: 1,
		feb: 2,
		february: 2,
		mar: 3,
		march: 3,
		apr: 4,
		april: 4,
		may: 5,
		jun: 6,
		june: 6,
		jul: 7,
		july: 7,
		aug: 8,
		august: 8,
		sep: 9,
		sept: 9,
		september: 9,
		oct: 10,
		october: 10,
		nov: 11,
		november: 11,
		dec: 12,
		december: 12,
	}

	const rangeMatch = /^(\d{4})-(\d{2})-(\d{2})\/(\d{4})-(\d{2})-(\d{2})$/u.exec(label)
	if (rangeMatch !== null) {
		const sy = Number(rangeMatch[1])
		const sm = Number(rangeMatch[2])
		const sd = Number(rangeMatch[3])
		const ey = Number(rangeMatch[4])
		const em = Number(rangeMatch[5])
		const ed = Number(rangeMatch[6])
		const startMs = Date.UTC(sy, sm - 1, sd)
		const endMs = Date.UTC(ey, em - 1, ed)
		const startCheck = new Date(startMs)
		const endCheck = new Date(endMs)
		if (
			startCheck.getUTCFullYear() !== sy ||
			startCheck.getUTCMonth() !== sm - 1 ||
			startCheck.getUTCDate() !== sd ||
			endCheck.getUTCFullYear() !== ey ||
			endCheck.getUTCMonth() !== em - 1 ||
			endCheck.getUTCDate() !== ed
		) {
			return undefined
		}
		const start = startMs / 86400000
		const end = endMs / 86400000 + 1
		return start < end ? Object.freeze({ start, end, label }) : undefined
	}

	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(label)
	if (isoMatch !== null) {
		const y = Number(isoMatch[1])
		const m = Number(isoMatch[2])
		const d = Number(isoMatch[3])
		const ms = Date.UTC(y, m - 1, d)
		const check = new Date(ms)
		if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
			return undefined
		}
		const start = ms / 86400000
		return Object.freeze({ start, end: start + 1, label })
	}

	const namedMatch = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/u.exec(label)
	if (namedMatch !== null) {
		const monthToken = (namedMatch[1] ?? '').toLowerCase()
		const m = months[monthToken]
		const d = Number(namedMatch[2])
		const y = Number(namedMatch[3])
		if (m === undefined) return undefined
		const ms = Date.UTC(y, m - 1, d)
		const check = new Date(ms)
		if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
			return undefined
		}
		const start = ms / 86400000
		return Object.freeze({ start, end: start + 1, label })
	}

	const fyMatch = /^FY\s?(\d{4})$/iu.exec(label)
	if (fyMatch !== null) {
		const year = Number(fyMatch[1])
		const startYear = fiscal === 1 ? year : year - 1
		const start = Date.UTC(startYear, fiscal - 1, 1) / 86400000
		const end = Date.UTC(startYear + 1, fiscal - 1, 1) / 86400000
		return Object.freeze({ start, end, label })
	}

	const qMatch = /^(?:Q([1-4])\s+(FY)?\s?(\d{4})|(FY)?\s?(\d{4})\s+Q([1-4]))$/iu.exec(label)
	if (qMatch !== null) {
		const quarter = Number(qMatch[1] ?? qMatch[6])
		const isFiscal = (qMatch[2] ?? qMatch[4]) !== undefined
		const year = Number(qMatch[3] ?? qMatch[5])
		const baseMonth = isFiscal ? fiscal - 1 : 0
		const baseYear = isFiscal && fiscal > 1 ? year - 1 : year
		const startOffset = baseMonth + (quarter - 1) * 3
		const start = Date.UTC(baseYear + Math.floor(startOffset / 12), startOffset % 12, 1) / 86400000
		const endOffset = startOffset + 3
		const end = Date.UTC(baseYear + Math.floor(endOffset / 12), endOffset % 12, 1) / 86400000
		return Object.freeze({ start, end, label })
	}

	const yearMatch = /^(\d{4})$/u.exec(label)
	if (yearMatch !== null) {
		const year = Number(yearMatch[1])
		const start = Date.UTC(year, 0, 1) / 86400000
		const end = Date.UTC(year + 1, 0, 1) / 86400000
		return Object.freeze({ start, end, label })
	}

	return undefined
}

/**
 * Parses an infix arithmetic formula into a validated {@link SymbolicExpression} tree using an
 * iterative Pratt precedence-climbing parser. Returns `undefined` on ambiguous `-x^y`, postfix
 * `%`, implicit multiplication, unknown functions, wrong arity, or malformed syntax.
 */
export function parseFormula(text: string): SymbolicExpression | undefined {
	if (!isString(text)) return undefined
	const trimmed = text.trim()
	if (trimmed.length === 0) return undefined

	const functions: Readonly<
		Record<string, { readonly operator: MathOperation; readonly arity: 1 | 2 }>
	> = {
		round: { operator: 'round', arity: 1 },
		ceil: { operator: 'ceil', arity: 1 },
		floor: { operator: 'floor', arity: 1 },
		abs: { operator: 'abs', arity: 1 },
		min: { operator: 'minimum', arity: 2 },
		max: { operator: 'maximum', arity: 2 },
		avg: { operator: 'average', arity: 2 },
		pct: { operator: 'percentage', arity: 2 },
	}
	const binaryOps: Readonly<
		Record<
			string,
			{ readonly operator: MathOperation; readonly bp: number; readonly right: boolean }
		>
	> = {
		'+': { operator: 'add', bp: 10, right: false },
		'-': { operator: 'subtract', bp: 10, right: false },
		'*': { operator: 'multiply', bp: 20, right: false },
		'/': { operator: 'divide', bp: 20, right: false },
		'^': { operator: 'power', bp: 30, right: true },
	}

	type StackOp =
		| {
				readonly form: 'bin'
				readonly operator: MathOperation
				readonly bp: number
				readonly right: boolean
		  }
		| { readonly form: 'neg'; readonly bp: number }
		| { readonly form: 'paren' }
		| {
				readonly form: 'call'
				readonly operator: MathOperation
				readonly arity: 1 | 2
				readonly count: number
		  }

	const values: SymbolicExpression[] = []
	const ops: StackOp[] = []
	const state = { pos: 0, expectPrefix: true, depth: 0 }

	while (state.pos <= trimmed.length) {
		while (state.pos < trimmed.length && /\s/u.test(trimmed.charAt(state.pos))) state.pos += 1
		if (state.pos >= trimmed.length) break
		const ch = trimmed.charAt(state.pos)

		if (state.expectPrefix) {
			if (ch === '+') {
				state.pos += 1
				continue
			}
			if (ch === '-') {
				ops.push({ form: 'neg', bp: 25 })
				state.pos += 1
				continue
			}
			if (ch === '(') {
				ops.push({ form: 'paren' })
				state.depth += 1
				state.pos += 1
				continue
			}
			if (ch >= '0' && ch <= '9') {
				const numMatch = /^\d+(?:\.\d+)?/u.exec(trimmed.slice(state.pos))
				if (numMatch === null) return undefined
				const raw = numMatch[0]
				const value = Number(raw)
				if (!Number.isFinite(value)) return undefined
				const after = trimmed.charAt(state.pos + raw.length)
				if (after === '.' || /[A-Za-z_]/u.test(after)) return undefined
				values.push({ form: 'constant', value: value === 0 ? 0 : value })
				state.pos += raw.length
				state.expectPrefix = false
				continue
			}
			if (/[A-Za-z_]/u.test(ch)) {
				const idMatch = /^[A-Za-z_][A-Za-z0-9_.]*/u.exec(trimmed.slice(state.pos))
				if (idMatch === null) return undefined
				const name = idMatch[0]
				if (name === 'NaN' || name === 'Infinity') return undefined
				const afterPos = { idx: state.pos + name.length }
				while (afterPos.idx < trimmed.length && /\s/u.test(trimmed.charAt(afterPos.idx)))
					afterPos.idx += 1
				if (trimmed.charAt(afterPos.idx) === '(') {
					const fn = functions[name]
					if (fn === undefined) return undefined
					ops.push({ form: 'call', operator: fn.operator, arity: fn.arity, count: 0 })
					state.depth += 1
					state.pos = afterPos.idx + 1
					continue
				}
				values.push({ form: 'variable', name })
				state.pos += name.length
				state.expectPrefix = false
				continue
			}
			return undefined
		}

		if (ch === ',' || ch === ')') {
			while (ops.length > 0) {
				const top = ops[ops.length - 1]
				if (top === undefined || top.form === 'paren' || top.form === 'call') break
				ops.pop()
				if (top.form === 'neg') {
					const operand = values.pop()
					if (operand === undefined) return undefined
					values.push({
						form: 'operation',
						operator: 'subtract',
						left: { form: 'constant', value: 0 },
						right: operand,
					})
				} else {
					const right = values.pop()
					const left = values.pop()
					if (left === undefined || right === undefined) return undefined
					values.push({ form: 'operation', operator: top.operator, left, right })
				}
			}
			const frame = ops[ops.length - 1]
			if (ch === ',') {
				if (frame === undefined || frame.form !== 'call') return undefined
				const nextCount = frame.count + 1
				if (nextCount >= frame.arity) return undefined
				ops[ops.length - 1] = {
					form: 'call',
					operator: frame.operator,
					arity: frame.arity,
					count: nextCount,
				}
				state.pos += 1
				state.expectPrefix = true
				continue
			}
			if (frame === undefined) return undefined
			ops.pop()
			state.depth -= 1
			if (frame.form === 'call') {
				if (frame.count + 1 !== frame.arity) return undefined
				if (frame.arity === 1) {
					const operand = values.pop()
					if (operand === undefined) return undefined
					values.push({ form: 'operation', operator: frame.operator, left: operand })
				} else {
					const right = values.pop()
					const left = values.pop()
					if (left === undefined || right === undefined) return undefined
					values.push({ form: 'operation', operator: frame.operator, left, right })
				}
			}
			state.pos += 1
			state.expectPrefix = false
			continue
		}

		const bin = binaryOps[ch]
		if (bin === undefined) return undefined
		if (bin.operator === 'power' && ops[ops.length - 1]?.form === 'neg') return undefined
		while (ops.length > 0) {
			const top = ops[ops.length - 1]
			if (top === undefined || top.form === 'paren' || top.form === 'call') break
			if (top.bp < bin.bp || (bin.right && top.bp === bin.bp)) break
			ops.pop()
			if (top.form === 'neg') {
				const operand = values.pop()
				if (operand === undefined) return undefined
				values.push({
					form: 'operation',
					operator: 'subtract',
					left: { form: 'constant', value: 0 },
					right: operand,
				})
			} else {
				const right = values.pop()
				const left = values.pop()
				if (left === undefined || right === undefined) return undefined
				values.push({ form: 'operation', operator: top.operator, left, right })
			}
		}
		ops.push({ form: 'bin', operator: bin.operator, bp: bin.bp, right: bin.right })
		state.pos += 1
		state.expectPrefix = true
	}

	if (state.expectPrefix || state.depth !== 0) return undefined
	while (ops.length > 0) {
		const top = ops.pop()
		if (top === undefined || top.form === 'paren' || top.form === 'call') return undefined
		if (top.form === 'neg') {
			const operand = values.pop()
			if (operand === undefined) return undefined
			values.push({
				form: 'operation',
				operator: 'subtract',
				left: { form: 'constant', value: 0 },
				right: operand,
			})
		} else {
			const right = values.pop()
			const left = values.pop()
			if (left === undefined || right === undefined) return undefined
			values.push({ form: 'operation', operator: top.operator, left, right })
		}
	}
	return values.length === 1 ? values[0] : undefined
}

/**
 * Parses a single-`=` equation string (`left = right`) into a validated {@link Equation}, returning
 * `undefined` when either side fails {@link parseFormula} or the separator is ambiguous.
 */
export function parseEquation(
	text: string,
	id: string,
	target: string,
	name?: string,
): Equation | undefined {
	if (!isString(text) || !isNonEmptyString(id) || !isNonEmptyString(target)) return undefined
	const parts = text.split('=')
	if (parts.length !== 2) return undefined
	const leftRaw = parts[0]
	const rightRaw = parts[1]
	if (leftRaw === undefined || rightRaw === undefined) return undefined
	if (/[<>!]=?$/u.test(leftRaw.trim()) || rightRaw.trim().startsWith('=')) return undefined
	const left = parseFormula(leftRaw)
	const right = parseFormula(rightRaw)
	if (left === undefined || right === undefined) return undefined
	return Object.freeze({ id, name: name ?? id, left, right, target })
}
