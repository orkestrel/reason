import type { OptionFieldsFor } from '@orkestrel/contract'
import type {
	DeductionEntry,
	DeductionJoinInterface,
	DeductionJoinOptions,
	DeductionMatch,
	DeductionRange,
	Fact,
} from './types.js'
import { isMap, isString, lazyOption, resolveOptionFields } from '@orkestrel/contract'
import { factToArityKey, matchFacts, termToKey } from './helpers.js'

/**
 * Joins premise bindings against a predicate-and-arity fact index with per-position hash buckets.
 *
 * @remarks
 * Writes the id of each object it newly registers into the `identities` table of its options,
 * which the caller may share across joins so one object keeps one identity. Maintains `(predicate+arity)` buckets beside lazy per-position `(pos + '\0' + termKey)` hash
 * buckets, selects the tightest constrained premise first during multi-premise joins, verifies
 * every candidate with `matchFacts` (`equalValues` SameValueZero equality), re-binds surviving
 * tuples in authored premise order so first-bound `-0`/`+0` signs win canonically, and sorts
 * surviving matches by `[order_p0, order_p1, ...]` lexicographically. Each premise is matched
 * under the bindings the premises before it made, and never instantiated first, so a `?` string
 * a fact holds stays a constant after a variable binds it.
 */
export class DeductionJoin implements DeductionJoinInterface {
	readonly #identities: Map<object, number>
	readonly #buckets = new Map<string, DeductionEntry[]>()
	readonly #positions = new Map<string, Map<string, DeductionEntry[]>>()
	readonly #facts: Fact[] = []

	constructor(index: ReadonlyMap<string, readonly Fact[]>, options?: DeductionJoinOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				// A guard that narrows to `ReadonlyMap` would refuse a table the join must write to.
				// `isMap` admits any value whose prototype chain reaches this realm's `Map.prototype`: a
				// `Map`, a subclass, and also a proxy or an `Object.create(Map.prototype)` object, which
				// throws later on `get` or `set`. It refuses a `Map` from another realm and a non-`Map` value.
				identities: lazyOption(
					(value): value is Map<object, number> => isMap(value),
					() => new Map<object, number>(),
				),
			} satisfies OptionFieldsFor<DeductionJoinOptions>,
			{ door: 'DeductionJoin' },
		)
		this.#identities = resolved.identities
		for (const [arityKey, seed] of index) {
			if (seed.length === 0) continue
			const bucket: DeductionEntry[] = []
			for (let indexPos = 0; indexPos < seed.length; indexPos += 1) {
				const fact = seed[indexPos]
				if (fact === undefined) continue
				const order = this.#facts.length
				this.#facts.push(fact)
				bucket.push({ fact, order })
			}
			if (bucket.length > 0) this.#buckets.set(arityKey, bucket)
		}
	}

	get count(): number {
		return this.#facts.length
	}

	add(fact: Fact): number {
		const order = this.#facts.length
		this.#facts.push(fact)
		const arityKey = factToArityKey(fact)
		const entry: DeductionEntry = { fact, order }
		const existingBucket = this.#buckets.get(arityKey)
		if (existingBucket !== undefined) {
			existingBucket.push(entry)
			const existingPositions = this.#positions.get(arityKey)
			if (existingPositions !== undefined) this.#indexPositions(entry, existingPositions)
			return order
		}
		this.#buckets.set(arityKey, [entry])
		return order
	}

	resolve(premises: readonly Fact[]): ReadonlyArray<Readonly<Record<string, unknown>>> {
		const collected = this.#collectOpenPremises(premises)
		if (collected === undefined) return []
		if (collected.length === 0) return [{}]
		if (collected.length === 1) {
			const single = collected[0]
			if (single === undefined) return []
			return this.#matchSingle(single.premise, single.range).map((entry) => entry.bindings)
		}
		const premiseList = collected.map((entry) => entry.premise)
		const arityKeys = collected.map((entry) => entry.arityKey)
		const arityBuckets = collected.map((entry) => entry.arityBucket)
		const ranges = collected.map((entry) => entry.range)
		const minOrders = collected.map(() => 0)
		const maxOrders = collected.map(() => Number.POSITIVE_INFINITY)
		const matches: Array<{
			readonly match: DeductionMatch
			readonly orders: readonly number[]
		}> = []
		this.#joinBranch(premiseList, arityKeys, arityBuckets, minOrders, maxOrders, ranges, matches)
		if (matches.length > 1) this.#sortMatches(matches)
		return matches.map((entry) => entry.match.bindings)
	}

	match(
		premises: readonly Fact[],
		watermark = -1,
		limit = this.#facts.length,
	): readonly DeductionMatch[] {
		if (premises.length === 0) return [{ bindings: {}, facts: [] }]
		if (limit <= 0) return []
		if (watermark >= 0 && limit <= watermark) return []
		const effectiveWatermark = watermark < 0 ? 0 : watermark
		if (premises.length === 1) {
			const premise = premises[0]
			if (premise === undefined) return []
			const arityKey = factToArityKey(premise)
			const arityBucket = this.#buckets.get(arityKey)
			if (arityBucket === undefined || arityBucket.length === 0) return []
			const range = this.#selectTightestRange(
				premise,
				arityKey,
				arityBucket,
				{},
				effectiveWatermark,
				limit,
			)
			if (range.count === 0) return []
			return this.#matchSingle(premise, range)
		}
		if (effectiveWatermark === 0) return this.#matchInitial(premises, limit)
		return this.#matchDelta(premises, effectiveWatermark, limit)
	}

	#matchInitial(premises: readonly Fact[], limit: number): readonly DeductionMatch[] {
		const arityKeys: string[] = []
		const arityBuckets: Array<readonly DeductionEntry[]> = []
		const initialRanges: DeductionRange[] = []
		for (let index = 0; index < premises.length; index += 1) {
			const premise = premises[index]
			if (premise === undefined) return []
			const arityKey = factToArityKey(premise)
			const arityBucket = this.#buckets.get(arityKey)
			if (arityBucket === undefined || arityBucket.length === 0) return []
			const range = this.#selectTightestRange(premise, arityKey, arityBucket, {}, 0, limit)
			if (range.count === 0) return []
			arityKeys.push(arityKey)
			arityBuckets.push(arityBucket)
			initialRanges.push(range)
		}
		const minOrders = premises.map(() => 0)
		const maxOrders = premises.map(() => limit)
		const matches: Array<{
			readonly match: DeductionMatch
			readonly orders: readonly number[]
		}> = []
		this.#joinBranch(
			premises,
			arityKeys,
			arityBuckets,
			minOrders,
			maxOrders,
			initialRanges,
			matches,
		)
		if (matches.length > 1) this.#sortMatches(matches)
		return matches.map((entry) => entry.match)
	}

	#matchDelta(
		premises: readonly Fact[],
		watermark: number,
		limit: number,
	): readonly DeductionMatch[] {
		const length = premises.length
		const arityKeys: string[] = []
		const arityBuckets: Array<readonly DeductionEntry[]> = []
		const deltaRanges = new Map<number, DeductionRange>()
		const deltaPositions: number[] = []
		for (let index = 0; index < length; index += 1) {
			const premise = premises[index]
			if (premise === undefined) return []
			const arityKey = factToArityKey(premise)
			const arityBucket = this.#buckets.get(arityKey)
			if (arityBucket === undefined || arityBucket.length === 0) return []
			const first = arityBucket[0]
			if (first === undefined || first.order >= limit) return []
			arityKeys.push(arityKey)
			arityBuckets.push(arityBucket)
			const last = arityBucket[arityBucket.length - 1]
			if (last !== undefined && last.order >= watermark) {
				const deltaRange = this.#selectTightestRange(
					premise,
					arityKey,
					arityBucket,
					{},
					watermark,
					limit,
				)
				if (deltaRange.count > 0) {
					deltaPositions.push(index)
					deltaRanges.set(index, deltaRange)
				}
			}
		}
		if (deltaPositions.length === 0) return []

		const fullRanges: DeductionRange[] = []
		for (let index = 0; index < length; index += 1) {
			const premise = premises[index]
			const arityKey = arityKeys[index]
			const arityBucket = arityBuckets[index]
			if (premise === undefined || arityKey === undefined || arityBucket === undefined) return []
			const full = this.#selectTightestRange(premise, arityKey, arityBucket, {}, 0, limit)
			if (full.count === 0) return []
			fullRanges.push(full)
		}

		// For broad rules (more than 64 premises) with multiple delta premises, execute one
		// full pass over [0, limit) to avoid O(P^2) semi-naive branch enumeration.
		if (length > 64 && deltaPositions.length > 1) {
			const minOrders = premises.map(() => 0)
			const maxOrders = premises.map(() => limit)
			const matches: Array<{
				readonly match: DeductionMatch
				readonly orders: readonly number[]
			}> = []
			this.#joinBranch(premises, arityKeys, arityBuckets, minOrders, maxOrders, fullRanges, matches)
			if (matches.length > 1) this.#sortMatches(matches)
			return matches.map((entry) => entry.match)
		}

		const maxDelta = deltaPositions[deltaPositions.length - 1] ?? 0
		const oldRanges: DeductionRange[] = []
		let maxValidDelta = maxDelta
		for (let index = 0; index < maxDelta; index += 1) {
			const premise = premises[index]
			const arityKey = arityKeys[index]
			const arityBucket = arityBuckets[index]
			if (premise === undefined || arityKey === undefined || arityBucket === undefined) {
				maxValidDelta = index
				break
			}
			const oldRange = this.#selectTightestRange(premise, arityKey, arityBucket, {}, 0, watermark)
			if (oldRange.count === 0) {
				maxValidDelta = index
				break
			}
			oldRanges.push(oldRange)
		}

		const matches: Array<{
			readonly match: DeductionMatch
			readonly orders: readonly number[]
		}> = []
		for (const deltaPos of deltaPositions) {
			if (deltaPos > maxValidDelta) break
			const deltaRange = deltaRanges.get(deltaPos)
			if (deltaRange === undefined) continue
			const minOrders = premises.map((_, idx) => (idx === deltaPos ? watermark : 0))
			const maxOrders = premises.map((_, idx) => (idx < deltaPos ? watermark : limit))
			const branchRanges = premises.map((_, idx) => {
				if (idx === deltaPos) return deltaRange
				if (idx < deltaPos) return oldRanges[idx] ?? deltaRange
				return fullRanges[idx] ?? deltaRange
			})
			this.#joinBranch(
				premises,
				arityKeys,
				arityBuckets,
				minOrders,
				maxOrders,
				branchRanges,
				matches,
			)
		}
		if (matches.length > 1) this.#sortMatches(matches)
		return matches.map((entry) => entry.match)
	}

	#collectOpenPremises(premises: readonly Fact[]):
		| ReadonlyArray<{
				readonly premise: Fact
				readonly arityKey: string
				readonly arityBucket: readonly DeductionEntry[]
				readonly range: DeductionRange
		  }>
		| undefined {
		const collected: Array<{
			readonly premise: Fact
			readonly arityKey: string
			readonly arityBucket: readonly DeductionEntry[]
			readonly range: DeductionRange
		}> = []
		for (const premise of premises) {
			const arityKey = factToArityKey(premise)
			const arityBucket = this.#buckets.get(arityKey)
			if (arityBucket === undefined || arityBucket.length === 0) return undefined
			const range = this.#selectTightestRange(
				premise,
				arityKey,
				arityBucket,
				{},
				0,
				Number.POSITIVE_INFINITY,
			)
			if (range.count === 0) return undefined
			collected.push({ premise, arityKey, arityBucket, range })
		}
		return collected
	}

	#matchSingle(premise: Fact, range: DeductionRange): readonly DeductionMatch[] {
		const results: DeductionMatch[] = []
		for (let index = range.start; index < range.end; index += 1) {
			const candidate = range.bucket[index]
			if (candidate === undefined) continue
			const bindings = matchFacts(premise, candidate.fact)
			if (bindings !== undefined) results.push({ bindings, facts: [candidate.fact] })
		}
		return results
	}

	#joinBranch(
		premises: readonly Fact[],
		arityKeys: readonly string[],
		arityBuckets: ReadonlyArray<readonly DeductionEntry[]>,
		minOrders: readonly number[],
		maxOrders: readonly number[],
		initialRanges: readonly DeductionRange[],
		results: Array<{
			readonly match: DeductionMatch
			readonly orders: readonly number[]
		}>,
	): void {
		if (premises.length > 64) {
			this.#joinStatic(
				premises,
				arityKeys,
				arityBuckets,
				minOrders,
				maxOrders,
				initialRanges,
				results,
			)
			return
		}
		const length = premises.length
		const firstIndex = this.#pickFirstIndex(initialRanges)
		const firstPremise = premises[firstIndex]
		const firstRange = initialRanges[firstIndex]
		if (firstPremise === undefined || firstRange === undefined) return
		const firstRemaining = premises.map((_, idx) => idx).filter((idx) => idx !== firstIndex)
		const nodes: Array<{
			readonly premiseIndex: number
			readonly fact: Fact
			readonly order: number
			readonly parent: number
		}> = []
		const stack: Array<{
			readonly remaining: readonly number[]
			readonly bindings: Record<string, unknown>
			readonly node: number
		}> = []
		for (let idx = firstRange.end - 1; idx >= firstRange.start; idx -= 1) {
			const candidate = firstRange.bucket[idx]
			if (candidate === undefined) continue
			const nextBindings = matchFacts(firstPremise, candidate.fact)
			if (nextBindings === undefined) continue
			const nodeIndex = nodes.length
			nodes.push({
				premiseIndex: firstIndex,
				fact: candidate.fact,
				order: candidate.order,
				parent: -1,
			})
			stack.push({ remaining: firstRemaining, bindings: nextBindings, node: nodeIndex })
		}
		while (stack.length > 0) {
			const frame = stack.pop()
			if (frame === undefined) continue
			const next = this.#pickNextPremise(
				premises,
				arityKeys,
				arityBuckets,
				frame.remaining,
				frame.bindings,
				minOrders,
				maxOrders,
			)
			if (next === undefined) continue
			const targetPremise = premises[next.premiseIndex]
			if (targetPremise === undefined) continue
			const nextRemaining = frame.remaining.filter((idx) => idx !== next.premiseIndex)
			if (nextRemaining.length === 0) {
				for (let idx = next.range.end - 1; idx >= next.range.start; idx -= 1) {
					const candidate = next.range.bucket[idx]
					if (candidate === undefined) continue
					const nextBindings = matchFacts(targetPremise, candidate.fact, frame.bindings)
					if (nextBindings === undefined) continue
					results.push(
						this.#materializeMatch(
							premises,
							nodes,
							frame.node,
							{
								premiseIndex: next.premiseIndex,
								fact: candidate.fact,
								order: candidate.order,
							},
							length,
						),
					)
				}
				continue
			}
			for (let idx = next.range.end - 1; idx >= next.range.start; idx -= 1) {
				const candidate = next.range.bucket[idx]
				if (candidate === undefined) continue
				const nextBindings = matchFacts(targetPremise, candidate.fact, frame.bindings)
				if (nextBindings === undefined) continue
				const nodeIndex = nodes.length
				nodes.push({
					premiseIndex: next.premiseIndex,
					fact: candidate.fact,
					order: candidate.order,
					parent: frame.node,
				})
				stack.push({ remaining: nextRemaining, bindings: nextBindings, node: nodeIndex })
			}
		}
	}

	#joinStatic(
		premises: readonly Fact[],
		arityKeys: readonly string[],
		arityBuckets: ReadonlyArray<readonly DeductionEntry[]>,
		minOrders: readonly number[],
		maxOrders: readonly number[],
		initialRanges: readonly DeductionRange[],
		results: Array<{
			readonly match: DeductionMatch
			readonly orders: readonly number[]
		}>,
	): void {
		const length = premises.length
		const ordered = premises
			.map((_, idx) => idx)
			.sort((left, right) => {
				const countDiff = (initialRanges[left]?.count ?? 0) - (initialRanges[right]?.count ?? 0)
				return countDiff !== 0 ? countDiff : left - right
			})
		const firstIndex = ordered[0]
		if (firstIndex === undefined) return
		const firstPremise = premises[firstIndex]
		const firstRange = initialRanges[firstIndex]
		if (firstPremise === undefined || firstRange === undefined) return
		const nodes: Array<{
			readonly premiseIndex: number
			readonly fact: Fact
			readonly order: number
			readonly parent: number
		}> = []
		const stack: Array<{
			readonly step: number
			readonly bindings: Record<string, unknown>
			readonly node: number
		}> = []
		for (let idx = firstRange.end - 1; idx >= firstRange.start; idx -= 1) {
			const candidate = firstRange.bucket[idx]
			if (candidate === undefined) continue
			const nextBindings = matchFacts(firstPremise, candidate.fact)
			if (nextBindings === undefined) continue
			const nodeIndex = nodes.length
			nodes.push({
				premiseIndex: firstIndex,
				fact: candidate.fact,
				order: candidate.order,
				parent: -1,
			})
			stack.push({ step: 1, bindings: nextBindings, node: nodeIndex })
		}
		while (stack.length > 0) {
			const frame = stack.pop()
			if (frame === undefined) continue
			const premiseIndex = ordered[frame.step]
			if (premiseIndex === undefined) continue
			const targetPremise = premises[premiseIndex]
			const arityKey = arityKeys[premiseIndex]
			const arityBucket = arityBuckets[premiseIndex]
			if (targetPremise === undefined || arityKey === undefined || arityBucket === undefined)
				continue
			const range = this.#selectTightestRange(
				targetPremise,
				arityKey,
				arityBucket,
				frame.bindings,
				minOrders[premiseIndex] ?? 0,
				maxOrders[premiseIndex] ?? Number.POSITIVE_INFINITY,
			)
			if (range.count === 0) continue
			if (frame.step === length - 1) {
				for (let idx = range.end - 1; idx >= range.start; idx -= 1) {
					const candidate = range.bucket[idx]
					if (candidate === undefined) continue
					const nextBindings = matchFacts(targetPremise, candidate.fact, frame.bindings)
					if (nextBindings === undefined) continue
					results.push(
						this.#materializeMatch(
							premises,
							nodes,
							frame.node,
							{
								premiseIndex,
								fact: candidate.fact,
								order: candidate.order,
							},
							length,
						),
					)
				}
				continue
			}
			for (let idx = range.end - 1; idx >= range.start; idx -= 1) {
				const candidate = range.bucket[idx]
				if (candidate === undefined) continue
				const nextBindings = matchFacts(targetPremise, candidate.fact, frame.bindings)
				if (nextBindings === undefined) continue
				const nodeIndex = nodes.length
				nodes.push({
					premiseIndex,
					fact: candidate.fact,
					order: candidate.order,
					parent: frame.node,
				})
				stack.push({ step: frame.step + 1, bindings: nextBindings, node: nodeIndex })
			}
		}
	}

	#materializeMatch(
		premises: readonly Fact[],
		nodes: ReadonlyArray<{
			readonly premiseIndex: number
			readonly fact: Fact
			readonly order: number
			readonly parent: number
		}>,
		leafNode: number,
		lastEntry: { readonly premiseIndex: number; readonly fact: Fact; readonly order: number },
		length: number,
	): {
		readonly match: DeductionMatch
		readonly orders: readonly number[]
	} {
		const facts = new Array<Fact>(length)
		const orders = new Array<number>(length)
		facts[lastEntry.premiseIndex] = lastEntry.fact
		orders[lastEntry.premiseIndex] = lastEntry.order
		let cursor = leafNode
		for (let step = 1; step < length; step += 1) {
			const node = nodes[cursor]
			if (node === undefined) break
			facts[node.premiseIndex] = node.fact
			orders[node.premiseIndex] = node.order
			cursor = node.parent
		}
		return { match: { bindings: this.#bindPremises(premises, facts), facts }, orders }
	}

	#bindPremises(premises: readonly Fact[], facts: readonly Fact[]): Record<string, unknown> {
		const initial = premises[0]
		const firstFact = facts[0]
		if (initial === undefined || firstFact === undefined) return {}
		let bindings = matchFacts(initial, firstFact) ?? {}
		for (let pos = 1; pos < premises.length; pos += 1) {
			const premise = premises[pos]
			const fact = facts[pos]
			if (premise === undefined || fact === undefined) continue
			bindings = matchFacts(premise, fact, bindings) ?? bindings
		}
		return bindings
	}

	#pickFirstIndex(ranges: readonly DeductionRange[]): number {
		let bestIndex = 0
		for (let index = 1; index < ranges.length; index += 1) {
			if ((ranges[index]?.count ?? 0) < (ranges[bestIndex]?.count ?? 0)) {
				bestIndex = index
			}
		}
		return bestIndex
	}

	#pickNextPremise(
		premises: readonly Fact[],
		arityKeys: readonly string[],
		arityBuckets: ReadonlyArray<readonly DeductionEntry[]>,
		remaining: readonly number[],
		bindings: Readonly<Record<string, unknown>>,
		minOrders: readonly number[],
		maxOrders: readonly number[],
	): { readonly premiseIndex: number; readonly range: DeductionRange } | undefined {
		let best: { readonly premiseIndex: number; readonly range: DeductionRange } | undefined =
			undefined
		for (let index = 0; index < remaining.length; index += 1) {
			const premiseIndex = remaining[index]
			if (premiseIndex === undefined) continue
			const premise = premises[premiseIndex]
			const arityKey = arityKeys[premiseIndex]
			const arityBucket = arityBuckets[premiseIndex]
			if (premise === undefined || arityKey === undefined || arityBucket === undefined) continue
			const range = this.#selectTightestRange(
				premise,
				arityKey,
				arityBucket,
				bindings,
				minOrders[premiseIndex] ?? 0,
				maxOrders[premiseIndex] ?? Number.POSITIVE_INFINITY,
			)
			if (range.count === 0) return undefined
			if (best === undefined || range.count < best.range.count) {
				best = { premiseIndex, range }
			}
		}
		return best
	}

	#ensurePositions(
		arityKey: string,
		arityBucket: readonly DeductionEntry[],
	): Map<string, DeductionEntry[]> {
		const cached = this.#positions.get(arityKey)
		if (cached !== undefined) return cached
		const posMap = new Map<string, DeductionEntry[]>()
		for (let index = 0; index < arityBucket.length; index += 1) {
			const entry = arityBucket[index]
			if (entry !== undefined) this.#indexPositions(entry, posMap)
		}
		this.#positions.set(arityKey, posMap)
		return posMap
	}

	#indexPositions(entry: DeductionEntry, posMap: Map<string, DeductionEntry[]>): void {
		const terms = entry.fact.terms
		for (let pos = 0; pos < terms.length; pos += 1) {
			const key = `${pos}\0${termToKey(terms[pos], this.#identities)}`
			const list = posMap.get(key)
			if (list === undefined) posMap.set(key, [entry])
			else list.push(entry)
		}
	}

	#selectTightestRange(
		premise: Fact,
		arityKey: string,
		arityBucket: readonly DeductionEntry[],
		bindings: Readonly<Record<string, unknown>>,
		minOrder: number,
		maxOrder: number,
	): DeductionRange {
		const arityBounds = this.#findRange(arityBucket, minOrder, maxOrder)
		if (arityBounds.end <= arityBounds.start) {
			return { bucket: arityBucket, start: 0, end: 0, count: 0 }
		}
		if (premise.terms.length === 0) {
			return {
				bucket: arityBucket,
				start: arityBounds.start,
				end: arityBounds.end,
				count: arityBounds.end - arityBounds.start,
			}
		}
		let best: DeductionRange = {
			bucket: arityBucket,
			start: arityBounds.start,
			end: arityBounds.end,
			count: arityBounds.end - arityBounds.start,
		}
		for (let pos = 0; pos < premise.terms.length; pos += 1) {
			const patternTerm = premise.terms[pos]
			const isVar = isString(patternTerm) && patternTerm.startsWith('?')
			if (isVar && !Object.hasOwn(bindings, patternTerm)) continue
			const posMap = this.#ensurePositions(arityKey, arityBucket)
			const expected: unknown = isVar ? bindings[patternTerm] : patternTerm
			const key = `${pos}\0${termToKey(expected, this.#identities)}`
			const posBucket = posMap.get(key)
			if (posBucket === undefined || posBucket.length === 0) {
				return { bucket: arityBucket, start: 0, end: 0, count: 0 }
			}
			const bounds = this.#findRange(posBucket, minOrder, maxOrder)
			const count = bounds.end - bounds.start
			if (count <= 0) return { bucket: posBucket, start: 0, end: 0, count: 0 }
			if (count < best.count) {
				best = { bucket: posBucket, start: bounds.start, end: bounds.end, count }
			}
		}
		return best
	}

	#findRange(
		bucket: readonly DeductionEntry[],
		minOrder: number,
		maxOrder: number,
	): { readonly start: number; readonly end: number } {
		if (bucket.length === 0 || maxOrder <= minOrder) return { start: 0, end: 0 }
		const first = bucket[0]
		const last = bucket[bucket.length - 1]
		if (first === undefined || last === undefined) return { start: 0, end: 0 }
		if (last.order < minOrder || first.order >= maxOrder) return { start: 0, end: 0 }
		const start = first.order >= minOrder ? 0 : this.#lowerBound(bucket, minOrder, 0, bucket.length)
		const end =
			last.order < maxOrder
				? bucket.length
				: this.#lowerBound(bucket, maxOrder, start, bucket.length)
		return { start, end }
	}

	#lowerBound(
		bucket: readonly DeductionEntry[],
		target: number,
		start: number,
		end: number,
	): number {
		if (start >= end) return start
		const mid = (start + end) >>> 1
		const entry = bucket[mid]
		if (entry !== undefined && entry.order < target) {
			return this.#lowerBound(bucket, target, mid + 1, end)
		}
		return this.#lowerBound(bucket, target, start, mid)
	}

	#sortMatches(
		matches: Array<{
			readonly match: DeductionMatch
			readonly orders: readonly number[]
		}>,
	): void {
		matches.sort((left, right) => {
			for (let pos = 0; pos < left.orders.length; pos += 1) {
				const diff = (left.orders[pos] ?? 0) - (right.orders[pos] ?? 0)
				if (diff !== 0) return diff
			}
			return 0
		})
	}
}
