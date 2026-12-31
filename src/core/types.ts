import type { AuditFault, ContractShape, FieldPath, LiteralValue } from '@orkestrel/contract'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type { DEFINITION_BUILDER_BRAND, SUBJECT_BUILDER_BRAND } from './constants.js'

// A synchronous, deterministic reasoning engine.
// Declarative, JSON-serializable definitions are evaluated against subjects
// (plain data records) to produce traceable results. The layers are the `Reason`
// orchestrator (registry + dispatch + events), the quantitative, logical,
// symbolic, and deductive reasoners, and the injectable Evaluator,
// Calculator, and Aggregator operators. Nothing mutates its inputs; every
// result is a fresh object carrying `success`, a human-readable `trace`,
// `refusals`, and `faults`. An input that cannot be read is never a value: the
// engine refuses and names it. Types are the source of truth; every discriminant names its axis,
// never `kind` / `type`: `reasoning` splits definitions and results, `form`
// splits expression nodes, `origin` splits factor sources.

// === Vocabulary

/**
 * Names the reasoning strategies — the axis a {@link Definition} and a
 * {@link ReasonResult} discriminate on.
 *
 * @remarks
 * `quantitative` — factor-based numeric scoring. `logical` — rule-based boolean
 * deduction with forward / backward chaining. `symbolic` — algebraic equation
 * solving by variable isolation. `deductive` — fact derivation with
 * pattern variables and proofs.
 */
export type Reasoning = 'quantitative' | 'logical' | 'symbolic' | 'deductive'

/**
 * Names what a chaining reasoner answers from its one fixpoint: `forward` (everything it
 * derived) or `backward` (that answer with its proof).
 */
export type ChainStrategy = 'forward' | 'backward'

/**
 * Names a math operation applied by the {@link CalculatorInterface} and inside
 * {@link SymbolicExpression} trees.
 *
 * @remarks
 * `round` / `ceil` / `floor` / `abs` are unary — they ignore the operand /
 * right side. All others are binary.
 */
export type MathOperation =
	| 'add'
	| 'subtract'
	| 'multiply'
	| 'divide'
	| 'percentage'
	| 'minimum'
	| 'maximum'
	| 'average'
	| 'power'
	| 'round'
	| 'ceil'
	| 'floor'
	| 'abs'

/**
 * Names how the {@link AggregatorInterface} reduces a list of numbers to one.
 *
 * @remarks
 * When weights apply: `sum` multiplies each value by its weight, `product`
 * raises each value to its weight (weight-as-exponent), `average` is the
 * weighted mean, and `minimum` / `maximum` ignore weights entirely.
 */
export type Aggregation = 'sum' | 'product' | 'average' | 'minimum' | 'maximum'

/**
 * Names the comparison a {@link Check} applies between a resolved subject field and
 * its expected value.
 *
 * @remarks
 * `above` / `below` / `from` / `to` — `>` / `<` / `>=` / `<=` over finite numbers.
 * `between` / `outside` — inclusive test against a two-element `[minimum, maximum]` of
 * finite numbers. `equals` / `not` — `===` / `!==` over two values of one primitive type,
 * where any other difference of type reads `unread`, so `x not 'none'` over 90 is `unread`
 * and the author writes `x not null`. `null` is a value: `equals null` and `not null` settle
 * on a present field. `any` / `none` — an exact hit settles, otherwise an element of another
 * type reads `unread`, otherwise settled. Under all four, a string that is blank or differs
 * from its trim reads `unread`. An absent field, an object, an array, `NaN`, `±Infinity`,
 * or a bigint reads `unread` for every comparison, and so does a malformed expected value.
 */
export type Comparison =
	| 'equals'
	| 'not'
	| 'above'
	| 'below'
	| 'from'
	| 'to'
	| 'any'
	| 'none'
	| 'between'
	| 'outside'

/**
 * Names a logical connective inside a compound {@link Expression}.
 *
 * @remarks
 * Evaluated in strong Kleene logic over {@link CheckState}: `and` is `unmet` when
 * any operand is, `or` is `met` when any operand is, and otherwise an `unread`
 * operand leaves the connective `unread`. `not` takes one operand, `implies` and
 * `xor` take two, and `and` and `or` take at least one; any other arity is
 * invalid and reads `unread`.
 */
export type LogicalOperator = 'and' | 'or' | 'not' | 'implies' | 'xor'

/**
 * Names what a {@link Check}, a {@link RuleResult}, or a {@link LogicalResult} settled on.
 *
 * @remarks
 * `met` and `unmet` are settled answers. `unread` means the engine could not read
 * an input the answer depends on, so there is no answer, and the run refuses.
 */
export type CheckState = 'met' | 'unmet' | 'unread'

/**
 * Represents the data record being reasoned about — a plain readonly bag of fields, read
 * by {@link FieldPath}.
 */
export type Subject = Readonly<Record<string, unknown>>

// === Checks, transforms & bounds

/**
 * Represents a single field predicate: resolves `field` from the subject and compares it
 * to `value` with `operator`.
 *
 * @remarks
 * `field` follows the {@link FieldPath} idiom — a string is a single key (never
 * dot-split), an array descends into nested objects. `value` is unconstrained
 * (`unknown`): the operator decides what shapes are meaningful.
 */
export interface Check {
	readonly field: FieldPath
	readonly operator: Comparison
	readonly value: unknown
}

/**
 * Represents one check beside what it read.
 *
 * @remarks
 * `check` is the authored {@link Check}. `actual` is the resolved value (possibly
 * `undefined`); `state` is `unread` when the field or the expected value cannot be
 * compared, which {@link Comparison} spells out, and for an operator the engine does
 * not know.
 */
export interface CheckResult {
	readonly check: Check
	readonly state: CheckState
	readonly actual: unknown
}

/**
 * Represents one key an expression reads, with whether that read sits under an odd number
 * of negations.
 */
export interface PolarRead {
	readonly key: string
	readonly negated: boolean
}

/**
 * Represents one math step applied to a number by the {@link CalculatorInterface}.
 *
 * @remarks
 * The absent-`operand` default is operation-specific and identity-preserving;
 * unary operations ignore it. Default: `1` for `multiply` / `divide` /
 * `power`, `0` for every other binary operation.
 */
export interface Transform {
	readonly operation: MathOperation
	readonly operand?: number
}

/**
 * Represents an inclusive numeric clamp — either side may be absent (unbounded).
 */
export interface Bounds {
	readonly minimum?: number
	readonly maximum?: number
}

// === Quantitative definitions

/** Represents a factor source yielding a fixed number. */
export interface StaticSource {
	readonly origin: 'static'
	readonly value: number
}

/**
 * Represents a factor source reading a subject field as a number.
 *
 * @remarks
 * The field must hold a finite number. Anything else, a numeric string, `NaN`,
 * and absence included, leaves the source unread, and the run refuses.
 */
export interface FieldSource {
	readonly origin: 'field'
	readonly field: FieldPath
}

/**
 * Represents a factor source mapping a subject field through a lookup table.
 *
 * @remarks
 * The field must hold a string, a finite number, or a boolean, stringified into a
 * `table` key (a numeric `42` finds the key `'42'`), and anything else leaves the
 * source unread. Only the table's own keys hit; a readable key the table does not
 * hold takes the factor's `fallback`, and with none the source is unread.
 */
export interface LookupSource {
	readonly origin: 'lookup'
	readonly field: FieldPath
	readonly table: Readonly<Record<string, number>>
}

/**
 * Represents a factor source banding a numeric subject field through ordered ranges.
 *
 * @remarks
 * The field must hold a finite number, and anything else leaves the source unread.
 * Ranges are scanned in order and the first match wins. A range without `bounds`
 * matches anything (a catch-all); an absent bound side is open. No match takes the
 * factor's `fallback`, and with none the source is unread.
 */
export interface RangeSource {
	readonly origin: 'range'
	readonly field: FieldPath
	readonly ranges: readonly FactorRange[]
}

/** Represents a static, field, lookup, or range factor source, discriminated by `origin`. */
export type FactorSource = StaticSource | FieldSource | LookupSource | RangeSource

/** Represents one band of a {@link RangeSource} — an optional inclusive bounds test and the value it yields. */
export interface FactorRange {
	readonly bounds?: Bounds
	readonly value: number
}

/**
 * Represents one scored input of a quantitative group.
 *
 * @remarks
 * Evaluated as a pipeline: `checks` gate (an unmet check leaves the factor
 * unapplied, otherwise an unread check refuses) → `source` resolve (an unread source
 * refuses) → finite check → `transforms` chain → `bounds` clamp → finite recheck.
 * `fallback` serves a lookup's unknown key and a range's missing band, and
 * `validate` refuses it on any other source. `weight` participates only at group
 * aggregation. Default: `1`. `priority` orders evaluation ascending, stable.
 * Default: `0`. `enabled: false` skips the factor entirely (omitted from results);
 * `required: true` means the factor must apply, so an unmet check refuses
 * (making `success` false) without aborting the run.
 */
export interface Factor {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly source: FactorSource
	readonly fallback?: number
	readonly checks?: readonly Check[]
	readonly transforms?: readonly Transform[]
	readonly bounds?: Bounds
	readonly weight?: number
	readonly priority?: number
	readonly enabled?: boolean
	readonly required?: boolean
}

/**
 * Represents a group of factors aggregated into one value.
 *
 * @remarks
 * `base` is added before aggregation. Default: `0`.
 * The group value is `base` plus the aggregation of its applied
 * factors' values (with per-factor weights), clamped to `bounds` — never
 * rounded. `strict: true` makes the group all-or-nothing: if any evaluated
 * factor did not apply, the group contributes only its `base` and reports
 * `applied: false`. A group with zero applied factors is excluded from the
 * definition-level aggregation. A group needs at least one factor.
 */
export interface FactorGroup {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly factors: readonly Factor[]
	readonly aggregation: Aggregation
	readonly base?: number
	readonly bounds?: Bounds
	readonly enabled?: boolean
	readonly strict?: boolean
}

/**
 * Defines factor-based numeric scoring.
 *
 * @remarks
 * `base` is added before aggregation. Default: `0`.
 * The final value is `base` plus the aggregation of the applied
 * groups' values (no weights at this level), clamped to `bounds`, then rounded
 * to `precision` decimal places. Default: `4`. Needs at least one group. When
 * every group settled as unapplied the value is `base` plus the aggregation's
 * identity and `success` is true, because that is authored; `minimum` and `maximum`
 * have no identity and refuse. `shape` declares the subject, which then passes the
 * {@link SubjectDoorInterface} before any factor reads it.
 */
export interface QuantitativeDefinition {
	readonly reasoning: 'quantitative'
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly groups: readonly FactorGroup[]
	readonly aggregation: Aggregation
	readonly base?: number
	readonly bounds?: Bounds
	readonly precision?: number
	readonly shape?: ContractShape
}

// === Logical definitions

/** Represents a leaf boolean expression — one {@link Check} against the subject. */
export interface Atom {
	readonly form: 'atom'
	readonly check: Check
}

/** Represents a compound boolean expression — a {@link LogicalOperator} over nested operands. */
export interface Compound {
	readonly form: 'compound'
	readonly operator: LogicalOperator
	readonly operands: readonly Expression[]
}

/** Represents a boolean expression tree, discriminated by `form`. */
export type Expression = Atom | Compound

/**
 * Represents one logical rule: when every premise holds, the `conclusion`'s atoms are
 * asserted as derived facts.
 *
 * @remarks
 * `priority` orders evaluation ascending, lower first. Default: `0`.
 * `enabled: false` skips the rule (omitted from results). Conclusion extraction
 * ignores connectives — every atom inside the conclusion is asserted as a
 * `field = value` fact, even under `not` / `or`.
 */
export interface Rule {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly premises: readonly Expression[]
	readonly conclusion: Expression
	readonly priority?: number
	readonly enabled?: boolean
}

/**
 * Defines rule-based deduction.
 *
 * @remarks
 * `strategy` picks how the trace reads: forward fixpoint chaining, or the same chaining with
 * goal-driven proofs beside it. Both give one answer. `depth` caps the passes that derive
 * something. Default: `10`.
 * `shape` declares the subject, which then passes the {@link SubjectDoorInterface}
 * before any rule reads it.
 */
export interface LogicalDefinition {
	readonly reasoning: 'logical'
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly rules: readonly Rule[]
	readonly strategy: ChainStrategy
	readonly depth?: number
	readonly shape?: ContractShape
}

// === Symbolic definitions

/** Represents a symbolic expression leaf naming a variable. */
export interface Variable {
	readonly form: 'variable'
	readonly name: string
}

/** Represents a symbolic expression leaf holding a fixed number. */
export interface Constant {
	readonly form: 'constant'
	readonly value: number
}

/**
 * Represents a symbolic operation node.
 *
 * @remarks
 * `right` is absent for unary operators (`round` / `ceil` / `floor` / `abs`)
 * and treated as the constant `0` when absent on a binary operator.
 */
export interface Operation {
	readonly form: 'operation'
	readonly operator: MathOperation
	readonly left: SymbolicExpression
	readonly right?: SymbolicExpression
}

/** Represents an algebraic expression tree, discriminated by `form`. */
export type SymbolicExpression = Variable | Constant | Operation

/**
 * Represents one equation `left = right`, solved for the `target` variable.
 *
 * @remarks
 * When `target` is unbound and appears on exactly one side, it is isolated
 * algebraically through invertible operations (`add` / `subtract` / `multiply`
 * / `divide`); otherwise the right side is evaluated directly.
 */
export interface Equation {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly left: SymbolicExpression
	readonly right: SymbolicExpression
	readonly target: string
}

/**
 * Defines equation-solving.
 *
 * @remarks
 * `variables` seeds the bindings; numeric subject fields override same-named
 * variables. Equations solve strictly in order, each solution rounded to
 * `precision` decimal places before feeding forward into later equations.
 * Default: `4`. `shape` declares the subject, which then passes the
 * {@link SubjectDoorInterface} before any field binds.
 */
export interface SymbolicDefinition {
	readonly reasoning: 'symbolic'
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly equations: readonly Equation[]
	readonly variables: Readonly<Record<string, number>>
	readonly precision?: number
	readonly shape?: ContractShape
}

// === Deductive definitions

/**
 * Represents one fact: a `predicate` over positional `terms`.
 *
 * @remarks
 * In a deduction's premise or conclusion, a string term starting with `?` is a variable (the
 * prefix is part of its name). In a stated, subject, or derived fact the same string is a
 * constant. `confidence` is `0–1` and propagates multiplicatively through derivations.
 * Default: `1`.
 */
export interface Fact {
	readonly id: string
	readonly predicate: string
	readonly terms: readonly unknown[]
	readonly confidence?: number
}

/**
 * Represents one deduction rule: when every premise pattern matches a known fact
 * (with consistent variable bindings), the instantiated `conclusion` is
 * derived.
 *
 * @remarks
 * A derived fact's confidence is the product of its matched premise facts'
 * confidences times the deduction's own `confidence`, rounded to four decimal
 * places. Default: `1`. `enabled: false` skips the deduction silently.
 */
export interface Deduction {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly premises: readonly Fact[]
	readonly conclusion: Fact
	readonly confidence?: number
	readonly enabled?: boolean
}

/**
 * Defines fact-derivation.
 *
 * @remarks
 * `facts` is the base knowledge; scalar subject fields are additionally
 * injected as `has(key, value)` facts. `strategy` picks what the one derivation answers:
 * forward gives every derived fact, and backward the first fact of the earliest enabled
 * deduction that derived one, with its proof. `depth` caps the passes. Default: `10`.
 * `shape` declares the subject, which then passes the {@link SubjectDoorInterface}
 * before any field becomes a fact.
 */
export interface DeductiveDefinition {
	readonly reasoning: 'deductive'
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly deductions: readonly Deduction[]
	readonly facts: readonly Fact[]
	readonly strategy: ChainStrategy
	readonly depth?: number
	readonly shape?: ContractShape
}

/** Represents any reasoning definition, discriminated by `reasoning`. */
export type Definition =
	| QuantitativeDefinition
	| LogicalDefinition
	| SymbolicDefinition
	| DeductiveDefinition

// === Refusals

/**
 * Names why a part of a run refused.
 *
 * @remarks
 * `definition` — a part is malformed or empty and could not run. `required` — a required
 * factor did not apply. `source` — a lookup or a range holds no entry for the value read,
 * and no fallback. `value` — a computed value is not a finite number. `operator` — a check
 * or an operation names an operator the engine does not know. `supplied` — the subject holds
 * a key a rule concludes. `conflict` — a rule concluded a second value for a key. `order` —
 * a rule concluded a key that a fired rule read as closed. `comparison` — a rule compares a
 * conclusion in a way its value, or its absence, cannot answer. `depth` — the derivation did
 * not settle within the depth. `unsolved` — an equation could not be solved for its target.
 * `thrown` — a part threw. `malformed` — an injected or borrowed part's result contradicts
 * its contract. `unread` — a part could not read a value the run itself supplies. `silent` —
 * a part failed and named no cause. No reasoner of this package gives `unread` or `silent`;
 * the packages that compose its runs do.
 */
export type ReasonRefusalCause =
	| 'definition'
	| 'required'
	| 'source'
	| 'value'
	| 'operator'
	| 'supplied'
	| 'conflict'
	| 'order'
	| 'comparison'
	| 'depth'
	| 'unsolved'
	| 'thrown'
	| 'malformed'
	| 'unread'
	| 'silent'

/**
 * Represents one reason a run refused, as its cause and the members that locate it.
 *
 * @remarks
 * `path` names the enclosing parts of a composed run, outermost first. `rule`, `group`,
 * `factor`, `equation`, and `deduction` name the part by id, and `index` a malformed entry that
 * has no id. `key` is a conclusion key, an equation's target, or a seeded variable; `field` is a
 * subject's field path; `operator` is as authored; `actual` is the value that was read or
 * computed; `depth` is the cap a derivation ran out of. `message` comes only with `thrown`, and
 * is the thrown error's own.
 */
export interface ReasonRefusal {
	readonly cause: ReasonRefusalCause
	readonly path?: readonly string[]
	readonly rule?: string
	readonly group?: string
	readonly factor?: string
	readonly equation?: string
	readonly deduction?: string
	readonly index?: number
	readonly key?: string
	readonly operator?: string
	readonly field?: FieldPath
	readonly actual?: unknown
	readonly depth?: number
	readonly message?: string
}

// === Results

/**
 * Represents one factor's evaluation outcome.
 *
 * @remarks
 * `raw` is the resolved source value before transforms / clamping (absent when
 * the source never resolved), and `fallback` is true when the factor's `fallback`
 * supplied it. `actual` is what the source read at its field, absent for a static
 * source and for a factor its checks gated out. `checks` is present whenever the
 * factor declared checks and they ran. An unapplied factor carries `value: 0`.
 */
export interface FactorResult {
	readonly id: string
	readonly applied: boolean
	readonly value: number
	readonly raw?: number
	readonly actual?: unknown
	readonly fallback: boolean
	readonly checks?: readonly CheckResult[]
}

/**
 * Represents one group's evaluation outcome — its clamped value and the per-factor
 * results (disabled factors omitted entirely).
 *
 * @remarks
 * An unapplied group's `value` may be non-finite (a `minimum` / `maximum`
 * aggregation over zero applied factors is `base + NaN`) — it is excluded from
 * the definition-level aggregation, so only an applied non-finite value reaches
 * the definition-level finite check.
 */
export interface GroupResult {
	readonly id: string
	readonly applied: boolean
	readonly value: number
	readonly factors: readonly FactorResult[]
}

/**
 * Represents the outcome of quantitative reasoning.
 *
 * @remarks
 * `count` tallies the applied groups. `success` is `false` exactly when `refusals` or
 * `faults` holds an entry — the numeric `value` is still computed, and is no answer then.
 * `faults` names the input fields the run could not read, and `refusals` says why else it
 * refused, so no fault is repeated there. `repairs` and `defaulted` report what the
 * {@link SubjectDoorInterface} changed.
 */
export interface QuantitativeResult {
	readonly reasoning: 'quantitative'
	readonly value: number
	readonly groups: readonly GroupResult[]
	readonly count: number
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/**
 * Represents one rule's evaluation outcome.
 *
 * @remarks
 * `premises` carries each premise's state and `state` is their conjunction, so a
 * rule is `met` when every premise is, `unmet` when any is, and otherwise `unread`.
 * `checks` carries every atom of the premises, in extraction order, as the final
 * evaluation read it.
 */
export interface RuleResult {
	readonly id: string
	readonly state: CheckState
	readonly premises: readonly CheckState[]
	readonly checks: readonly CheckResult[]
}

/**
 * Represents the outcome of logical reasoning.
 *
 * @remarks
 * `conclusion` is `unread` when the run refused, else the last evaluated rule's state
 * (`unmet` when no rule was evaluated); `count` tallies the `met` rules; disabled
 * rules are omitted from `rules` entirely. `success` is `false` exactly when `refusals`
 * or `faults` holds an entry. `faults` names the input fields left unread, transitively
 * through conclusions and never a conclusion key. A rule can refuse with no input field to
 * name (an ordering read on a settled conclusion, an unknown operator); its entry in
 * `refusals` names it, and `faults` stays empty. `repairs` and `defaulted` report what the
 * {@link SubjectDoorInterface} changed. `derived` holds the conclusion keys settled by met
 * rules (`{}` when none fired or the run refused; optional only for backwards structural
 * compatibility with external fixtures).
 */
export interface LogicalResult {
	readonly reasoning: 'logical'
	readonly conclusion: CheckState
	readonly rules: readonly RuleResult[]
	readonly count: number
	readonly derived?: Readonly<Record<string, LiteralValue | null>>
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/**
 * Represents the outcome of symbolic reasoning — final bindings keyed by each equation's
 * `target` (a failed equation's target still appears when bound elsewhere).
 *
 * @remarks
 * `bindings` holds each variable's value before any equation solved. `success` is `false`
 * exactly when `refusals` or `faults` holds an entry. `faults` names each variable no subject
 * field, `variables` seed, or equation binds. `repairs` and `defaulted` report what the
 * {@link SubjectDoorInterface} changed.
 */
export interface SymbolicResult {
	readonly reasoning: 'symbolic'
	readonly solutions: Readonly<Record<string, number>>
	readonly bindings: Readonly<Record<string, number>>
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/**
 * Represents one deduction applied once: the fact it derived and the fact each premise
 * matched, in premise order.
 *
 * @remarks
 * `deduction` is the deduction's id. Each entry of `premises` is a stated or subject fact,
 * or the fact of an earlier step.
 */
export interface DeductiveStep {
	readonly fact: Fact
	readonly deduction: string
	readonly premises: readonly Fact[]
}

/**
 * Represents the outcome of deductive reasoning.
 *
 * @remarks
 * `derived` lists the newly derived facts (deriving nothing is still success), and the one
 * goal under the backward strategy. `proof` is produced only by that strategy, and only when
 * a deduction derived a fact: the goal's step and each step it rests on, in derivation order,
 * each once, the goal last. Hitting the depth cap refuses, because an unfinished
 * derivation is no answer, and the run keeps the fact and the proof it reached. `faults`
 * holds only what the {@link SubjectDoorInterface} refused, because a fact that is absent is
 * no read. `repairs` and `defaulted` report what that door changed.
 */
export interface DeductiveResult {
	readonly reasoning: 'deductive'
	readonly derived: readonly Fact[]
	readonly proof?: readonly DeductiveStep[]
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/** Represents one indexed fact alongside its insertion order in a {@link DeductionJoinInterface}. */
export interface DeductionEntry {
	readonly fact: Fact
	readonly order: number
}

/** Represents a bounded slice of an indexed bucket for incremental join selection. */
export interface DeductionRange {
	readonly bucket: readonly DeductionEntry[]
	readonly start: number
	readonly end: number
	readonly count: number
}

/** Represents one bound premise match returned by {@link DeductionJoinInterface.match}. */
export interface DeductionMatch {
	readonly bindings: Readonly<Record<string, unknown>>
	readonly facts: readonly Fact[]
}

/**
 * Configures the `DeductionJoin` constructor.
 *
 * @remarks
 * `identities` — the object-identity table that keys object terms in the position buckets,
 * shared across joins so one object keeps one identity. The join writes the id of each newly
 * registered object into this `Map`. Default: a fresh empty table.
 */
export interface DeductionJoinOptions {
	readonly identities?: Map<object, number>
}

/**
 * Joins premise bindings against a predicate-and-arity fact index.
 *
 * @remarks
 * Facts keep their insertion order, which is the order every match sorts by. A premise is
 * matched under the bindings the premises before it made, so a `?` string a fact holds stays
 * a constant after a variable binds it. The join is the deductive reasoner's per-call index;
 * it is never shared across calls.
 */
export interface DeductionJoinInterface {
	/** Holds how many facts the join indexes. */
	readonly count: number
	/**
	 * Indexes one fact after the facts already held and returns its insertion order.
	 */
	add(fact: Fact): number
	/**
	 * Returns the bindings under which every premise matches indexed facts, in insertion order;
	 * no premise yields one empty binding set, and a premise nothing matches yields none.
	 */
	resolve(premises: readonly Fact[]): ReadonlyArray<Readonly<Record<string, unknown>>>
	/**
	 * Returns each premise match among the first `limit` facts that rests on at least one fact at
	 * or after `watermark`, with the facts it matched.
	 *
	 * @remarks
	 * A `watermark` below zero (the default, `-1`) matches every fact; `limit` defaults to
	 * every fact the join holds. A `limit` at or below a non-negative `watermark` matches nothing.
	 */
	match(premises: readonly Fact[], watermark?: number, limit?: number): readonly DeductionMatch[]
}

/** Represents any reasoning result, discriminated by `reasoning`. */
export type ReasonResult = QuantitativeResult | LogicalResult | SymbolicResult | DeductiveResult

/**
 * Represents what resolving a {@link FactorSource} found.
 *
 * @remarks
 * `value` is absent when the source is unread. `actual` is what the source read at its
 * field, absent for a static source. `fallback` is true when the factor's `fallback`
 * supplied the value.
 */
export interface SourceResult {
	readonly value?: number
	readonly actual?: unknown
	readonly fallback: boolean
}

/**
 * Represents what the {@link SubjectDoorInterface} made of one subject.
 *
 * @remarks
 * `subject` is present exactly when the door admitted it, parsed. On a refusal, `faults`
 * names each cause and `refusals` what no fault can say; a `faults` of `FAULT_LIMIT` entries
 * is an audit that stopped there. On admission, `repairs` lists the lossless coercions
 * `parse` made and `defaulted` the paths `parse` filled.
 */
export interface SubjectAdmission {
	readonly subject?: Subject
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
	readonly refusals: readonly ReasonRefusal[]
}

/** Declares the door a subject passes before a reasoner reads it. */
export interface SubjectDoorInterface {
	/** Admits a subject through a shape, or refuses it and says why; no shape admits it unchanged. */
	admit(subject: Subject, shape?: ContractShape): SubjectAdmission
}

/**
 * Represents what a shape says about one field path.
 *
 * @remarks
 * `declared` is false when the shape leaves no room for the path. `shape` is the field's
 * own shape, its `optional` wrapper removed, or the `raw` or `json` node the path runs into. It
 * is absent when the path runs into an open object or a union, which say nothing about what
 * lies under them.
 */
export interface ShapeRead {
	readonly declared: boolean
	readonly shape?: ContractShape
}

/** Represents what scanning a definition's shape against its reads found. */
export interface ShapeScan {
	readonly errors: readonly string[]
	readonly warnings: readonly string[]
}

/**
 * Represents the outcome of validating a definition — hard `errors` (definition unusable)
 * and soft `warnings` (suspicious but runnable). `valid` is `true` exactly when
 * `errors` is empty.
 *
 * @remarks
 * Errors cover a definition its exact guard refuses, connective arity, a malformed
 * expected value, a conclusion that is not `equals` atoms under `and` or that asserts
 * `false`, a cycle through negation among conclusion keys, duplicate ids, a
 * conclusion's array-path overlay key also read through an array path, empty rules,
 * groups, and factors, a rule with no premises, a `fallback` on a source that cannot
 * use it, a binary operation with no right side, and a confidence outside `[0, 1]`. Warnings cover an
 * empty deduction set, a deduction with no premises, a deductive conclusion
 * carrying a `?variable` unbound by all of its deduction's premises, and a stated fact
 * holding a `?` string, which is a constant there.
 */
export interface ReasonValidationResult {
	readonly valid: boolean
	readonly errors: readonly string[]
	readonly warnings: readonly string[]
}

// === Operator options

/**
 * Configures `createEvaluator` / the `Evaluator` constructor.
 *
 * @remarks
 * `id` — the evaluator's identity string. Default: `EVALUATOR_ID`.
 */
export interface EvaluatorOptions {
	readonly id?: string
}

/**
 * Configures `createCalculator` / the `Calculator` constructor.
 *
 * @remarks
 * `id` — the calculator's identity string. Default: `CALCULATOR_ID`.
 */
export interface CalculatorOptions {
	readonly id?: string
}

/**
 * Configures `createAggregator` / the `Aggregator` constructor.
 *
 * @remarks
 * `id` — the aggregator's identity string. Default: `AGGREGATOR_ID`.
 */
export interface AggregatorOptions {
	readonly id?: string
}

// === Reasoner options

/**
 * Configures `createQuantitativeReasoner` / the `QuantitativeReasoner`
 * constructor.
 *
 * @remarks
 * `id` — the reasoner's identity string. Default: `QUANTITATIVE_ID`.
 * `evaluator` / `calculator` / `aggregator` — injectable operators. Default:
 * a fresh default-constructed instance of each. `trace` — if `true`, records trace
 * entries; if `false`, returns an empty `trace` list. Default: `true`.
 */
export interface QuantitativeReasonerOptions {
	readonly id?: string
	readonly evaluator?: EvaluatorInterface
	readonly calculator?: CalculatorInterface
	readonly aggregator?: AggregatorInterface
	readonly trace?: boolean
}

/**
 * Configures `createLogicalReasoner` / the `LogicalReasoner` constructor.
 *
 * @remarks
 * `id` — the reasoner's identity string. Default: `LOGICAL_ID`.
 * `evaluator` — the injectable check evaluator. Default: a fresh
 * default-constructed instance. `trace` — if `true`, records trace
 * entries; if `false`, returns an empty `trace` list. Default: `true`.
 */
export interface LogicalReasonerOptions {
	readonly id?: string
	readonly evaluator?: EvaluatorInterface
	readonly trace?: boolean
}

/**
 * Configures `createSymbolicReasoner` / the `SymbolicReasoner` constructor.
 *
 * @remarks
 * `id` — the reasoner's identity string. Default: `SYMBOLIC_ID`.
 * `trace` — if `true`, records trace entries; if `false`, returns an empty `trace` list.
 * Default: `true`.
 */
export interface SymbolicReasonerOptions {
	readonly id?: string
	readonly trace?: boolean
}

/**
 * Configures `createDeductiveReasoner` / the `DeductiveReasoner`
 * constructor.
 *
 * @remarks
 * `id` — the reasoner's identity string. Default: `DEDUCTIVE_ID`.
 * `trace` — if `true`, records trace entries; if `false`, returns an empty `trace` list.
 * Default: `true`.
 */
export interface DeductiveReasonerOptions {
	readonly id?: string
	readonly trace?: boolean
}

// === Contracts

/**
 * Evaluates {@link Check}s against subjects.
 *
 * @remarks
 * An unknown operator reads `unread`. `batch` answers one result for each check. A reasoner
 * refuses a wrong batch or a result with no state as `malformed`, and a throw as `thrown`.
 * Pure: a reasoner reads one check more than once in a run, so `evaluate` answers the
 * same for the same check and subject. One that does not can contradict itself in a result.
 */
export interface EvaluatorInterface {
	readonly id: string
	/**
	 * Resolves `check.field` from the subject and compares it; an unknown operator reads
	 * `unread`.
	 */
	evaluate(check: Check, subject: Subject): CheckResult
	/**
	 * Evaluates many checks positionally against one subject.
	 */
	batch(checks: readonly Check[], subject: Subject): readonly CheckResult[]
}

/**
 * Applies math {@link Transform}s to numbers.
 *
 * @remarks
 * Total: an unknown operation returns the value unchanged, and `divide` by
 * zero yields `NaN` rather than throwing. `chain` is a strict left fold —
 * `NaN` flows through.
 */
export interface CalculatorInterface {
	readonly id: string
	/**
	 * Applies one math step — an absent operand defaults to `1` for `multiply` / `divide` /
	 * `power`, and to `0` otherwise.
	 */
	apply(value: number, transform: Transform): number
	/**
	 * Left-folds a transform list over the value; `NaN` flows through and no step is skipped.
	 */
	chain(value: number, transforms: readonly Transform[]): number
}

/**
 * Reduces number lists to one number per {@link Aggregation}.
 *
 * @remarks
 * Total: never throws. Empty-input identities: `sum` / `average` → `0`,
 * `product` → `1`, `minimum` / `maximum` → `NaN`. `weights` of another length than
 * `values` have no answer and yield `NaN`, as a zero total weight on `average` does.
 */
export interface AggregatorInterface {
	readonly id: string
	/**
	 * Reduces the values per aggregation; `weights` are honored only on an exact length match,
	 * and `minimum` / `maximum` ignore them.
	 */
	aggregate(
		values: readonly number[],
		aggregation: Aggregation,
		weights?: readonly number[],
	): number
}

/**
 * Configures the `LogicalState` constructor.
 *
 * @remarks
 * `template` — a state whose static rule topology (ordered rules, atoms, conclusions, reads,
 * subscribers, and concluders) this one shares instead of recomputing; per-call state still
 * starts fresh. `empty` — whether the definition held no enabled rules. `skipped` — the ids of
 * the rules left out of the plan. `refusals` — the refusals the plan itself carries. When
 * `template` is set, the positional `rules` argument is ignored alongside `empty`, `skipped`,
 * and `refusals`. Default: derived from the rules.
 */
export interface LogicalStateOptions {
	readonly template?: LogicalStateInterface
	readonly empty?: boolean
	readonly skipped?: readonly string[]
	readonly refusals?: readonly ReasonRefusal[]
}

/**
 * Stores the static rule topology, derived fields, closed keys, and dirty-rule wakeup state
 * of one logical reasoning call.
 *
 * @remarks
 * A conclusion key is one an enabled rule of the definition concludes. It holds a derived
 * value, or it is closed once every rule that could have concluded it settled without
 * firing, or it is still pending and reads `unread`. A closed key a fired rule read is marked:
 * deriving it afterwards would retract what that rule stood on. A rule that threw holds its
 * refusal, so it reads `unread` for the rest of the call and runs no further. The topology
 * accessors are pure reads shareable across calls; the rest is per-call state.
 */
export interface LogicalStateInterface {
	/** Holds the fields derived so far, keyed by conclusion key. */
	readonly fields: Subject
	/** Lists every key a rule concludes. */
	readonly keys: readonly string[]
	/** Lists the rules the state was built over, in the order given. */
	readonly rules: readonly Rule[]
	/** Lists the rules ordered by ascending priority, authored order breaking ties. */
	readonly ordered: readonly Rule[]
	/** True when the definition held no enabled rules; false otherwise. */
	readonly empty: boolean
	/** Lists the ids of the rules the plan left out. */
	readonly skipped: readonly string[]
	/** Lists the refusals the plan itself carries. */
	readonly refusals: readonly ReasonRefusal[]
	/**
	 * Lists the atoms a rule reads.
	 */
	atoms(rule: Rule): readonly Atom[]
	/**
	 * Lists the key-and-value pairs a rule concludes.
	 */
	conclusions(rule: Rule): ReadonlyArray<readonly [string, unknown]>
	/**
	 * Lists the keys a rule reads.
	 */
	reads(rule: Rule): readonly string[]
	/**
	 * Lists the rules that read a key.
	 */
	subscribers(key: string): readonly Rule[]
	/**
	 * Lists the rules that conclude a key, ordered by ascending priority, authored order
	 * breaking ties.
	 */
	concluders(key: string): readonly Rule[]
	/**
	 * Reports whether any rule concludes a key.
	 */
	concludes(key: string): boolean
	/**
	 * Lists the conclusion keys still pending — neither derived nor closed.
	 */
	pending(): readonly string[]
	/**
	 * Reports whether a key holds a derived value.
	 */
	has(key: string): boolean
	/**
	 * Returns the value a key holds, or `undefined` when it holds none.
	 */
	field(key: string): unknown
	/**
	 * Derives a key's value, which leaves it neither pending nor closed, and wakes the rules that
	 * read it.
	 */
	set(key: string, value: unknown): void
	/**
	 * Reports whether a key is closed.
	 */
	closed(key: string): boolean
	/**
	 * Closes a key and wakes the rules that read it; closing a closed key does nothing.
	 */
	close(key: string): void
	/**
	 * Reports whether a fired rule read a key while it was closed.
	 */
	marked(key: string): boolean
	/**
	 * Marks a closed key a fired rule read.
	 */
	mark(key: string): void
	/**
	 * Returns the refusal a rule threw, or `undefined` when it holds none.
	 */
	refusal(rule: Rule): ReasonRefusal | undefined
	/**
	 * Holds the refusal a rule threw.
	 */
	refuse(rule: Rule, refusal: ReasonRefusal): void
	/**
	 * Returns the state a rule settled on, or `undefined` when it has not settled.
	 */
	outcome(rule: Rule): CheckState | undefined
	/**
	 * Holds the state a rule settled on, clears the rule's dirty mark, and returns the state.
	 */
	record(rule: Rule, state: CheckState): CheckState
	/**
	 * Reports whether a rule still awaits evaluation.
	 */
	dirty(rule: Rule): boolean
	/**
	 * Returns the rules awaiting evaluation in priority order and clears them.
	 */
	drain(): readonly Rule[]
	/**
	 * Lists the premise defects a rule carries, computed once per rule.
	 */
	defects(rule: Rule): readonly ReasonRefusal[]
	/**
	 * Lists the conclusion keys a subject already holds, each once.
	 */
	supplied(subject: Subject): readonly string[]
}

/**
 * Stores numeric bindings for one symbolic reasoning call.
 *
 * @remarks
 * Built over its seed values alone: the bindings are copied at construction, so writes never
 * reach the caller's record.
 */
export interface SymbolicStateInterface {
	/** Holds the bindings, keyed by variable name. */
	readonly values: Readonly<Record<string, number>>
	/**
	 * Binds a variable to a number, replacing any earlier binding.
	 */
	set(name: string, value: number): void
}

/**
 * Declares a reasoning strategy adapter — one per {@link Reasoning}.
 *
 * @remarks
 * `reason` throws a `ReasonError` (`MISMATCH`) when handed a definition of a
 * different reasoning; every other malformation yields a failure result, not a
 * throw — the runtime never assumes `validate` ran. `supports` / `validate` /
 * `reason` each take plain data only — a {@link DefinitionBuilderInterface} /
 * {@link SubjectBuilderInterface}'s `build()` output is passed instead, by the
 * caller.
 */
export interface ReasonerInterface {
	readonly id: string
	readonly reasoning: Reasoning
	/**
	 * Reports whether the definition's `reasoning` equals this adapter's own.
	 */
	supports(definition: Definition): boolean
	/**
	 * Reports a definition's structural errors and soft warnings, evaluating nothing.
	 */
	validate(definition: Definition): ReasonValidationResult
	/**
	 * Evaluates one subject against a definition, throwing only `MISMATCH` for a wrong
	 * reasoning — a malformed definition yields a failure result.
	 */
	reason(subject: Subject, definition: Definition): ReasonResult
}

/**
 * Names a machine-readable `ReasonError` code.
 *
 * @remarks
 * `MISSING` — no reasoner registered for the definition's reasoning.
 * `INVALID` — pre-run validation failed (`validate: true`). `MISMATCH` — a
 * cross-reasoning definition handed to a reasoner or to a
 * {@link DefinitionBuilderInterface}'s `merge`, a `clear` key that is not
 * clearable for the builder's reasoning, or a write to a
 * {@link SubjectBuilderInterface}'s immutable `id`. `DESTROYED` — any use of a
 * destroyed orchestrator, builder, or manager. `TARGET` — any locator id
 * naming no existing element: the optional `target` id passed to `appendById` /
 * `prependById` (and the per-kind `append*` / `prepend*` helpers built on
 * them), or the required `groupId` every {@link FactorManagerInterface} verb
 * threads. `OPERATOR` — a math operator outside the accepted vocabulary: one
 * the {@link MathOperation} union does not name, or one outside the invertible
 * subset the symbolic isolation step can undo.
 */
export type ReasonErrorCode =
	| 'MISSING'
	| 'INVALID'
	| 'MISMATCH'
	| 'DESTROYED'
	| 'TARGET'
	| 'OPERATOR'

/**
 * Represents the push observation surface of a {@link ReasonInterface}.
 *
 * @remarks
 * `register` fires when a reasoner is registered (carrying its reasoning);
 * `reason` fires once per successful result, synchronously before it returns
 * (bail-suppressed failure results do not fire it); `error` fires with the raw
 * thrown value when a reasoner throws (regardless of `bail`); `destroy` fires
 * once on teardown. Listener isolation is the emitter's own — a throwing
 * listener routes to the handler passed as the `error` option, never onto
 * this map.
 */
export type ReasonEventMap = {
	/** Fires when a reasoner is registered — carries its reasoning. */
	readonly register: readonly [reasoning: Reasoning]
	/** Fires when a reasoning run succeeds — carries the produced result. */
	readonly reason: readonly [result: ReasonResult]
	/** Fires when a reasoner throws — carries the raw thrown value. */
	readonly error: readonly [error: unknown]
	/** Fires when the orchestrator is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createReason` / the `Reason` constructor.
 *
 * @remarks
 * `reasoners` — the initial registry (a later entry of the same reasoning
 * replaces an earlier one). `bail` — if `true`, a reasoner throw is rethrown
 * after the `error` emit; if `false`, it becomes a failure result. Default:
 * `true`. `validate` — if `true`, a `reason` call validates a definition it has not
 * yet seen and throws `INVALID` on failure, remembering a valid definition by its
 * identity; if `false`, no call validates. Default: `true`. `on` — initial event
 * listeners. `error` — the emitter's listener-error handler.
 */
export interface ReasonOptions {
	readonly reasoners?: readonly ReasonerInterface[]
	readonly bail?: boolean
	readonly validate?: boolean
	readonly on?: EmitterHooks<ReasonEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the reasoning orchestrator — a thin router over registered
 * {@link ReasonerInterface}s.
 *
 * @remarks
 * Dispatch is purely by `definition.reasoning` registry lookup; a missing
 * reasoner throws `MISSING` (never subject to `bail`, no `error` emit). The
 * batch `reason` overload maps subjects in order onto an equal-length result
 * array. After `destroy()` every method except the `emitter` getter and
 * `destroy` itself throws `DESTROYED`. `reason` and `validate` each take
 * plain data only — a {@link DefinitionBuilderInterface} /
 * {@link SubjectBuilderInterface}'s `build()` output is passed instead, by
 * the caller.
 */
export interface ReasonInterface {
	readonly emitter: EmitterInterface<ReasonEventMap>
	// Array overload first so a list resolves to the batch form.
	/**
	 * Dispatches one subject — or maps a subject array in order — to the registered reasoner.
	 *
	 * @remarks
	 * A reasoning with no registered reasoner throws `MISSING`.
	 */
	reason(subjects: readonly Subject[], definition: Definition): readonly ReasonResult[]
	reason(subject: Subject, definition: Definition): ReasonResult
	/**
	 * Registers a reasoner, replacing one already registered for the same reasoning, and emits
	 * the `register` event.
	 */
	register(reasoner: ReasonerInterface): void
	/**
	 * Returns the one reasoner registered for a reasoning, or `undefined` when none is.
	 */
	reasoner(reasoning: Reasoning): ReasonerInterface | undefined
	/**
	 * Lists every registered reasoner as a fresh array.
	 */
	reasoners(): readonly ReasonerInterface[]
	/**
	 * Reports whether a reasoner is registered for a reasoning.
	 */
	supports(reasoning: Reasoning): boolean
	/**
	 * Delegates validation to the registered reasoner — a missing reasoner is an invalid result
	 * here rather than a throw.
	 */
	validate(definition: Definition): ReasonValidationResult
	/**
	 * Clears the registry, emits the `destroy` event, and destroys the emitter last; the call
	 * is idempotent.
	 */
	destroy(): void
}

// === Definitions & subjects capability layer — entity managers
//
// The `DefinitionBuilder` manager contracts: each manager is self-owning — it
// owns its collection as private copy-on-write state, owns its own
// {@link EmitterInterface} over its own verb-named event map, and takes its own
// options record (a seed collection + `on` / `error`). Managers are kind-free:
// a `DefinitionBuilder` composes every one of them regardless of `reasoning`,
// and `build()` ignores an off-kind manager (no `MISMATCH` gating —
// appending a rule to a quantitative builder is inert, never a throw). A write
// verb copies-on-write into the manager's own state through the exported
// collection-level pure helpers and emits through the manager's own emitter;
// the accessors are pure reads and emit nothing. `destroy()` is idempotent and
// tears the emitter down last; any call after it throws
// `ReasonError('DESTROYED', …)`. `seat` is the owning builder's bulk re-seat
// channel (used by `merge`) — it replaces the whole collection in one silent
// call (no per-element events).

/**
 * Holds the id-keyed collection state the `DefinitionBuilder`'s list managers share.
 *
 * @remarks
 * Held by composition, never inherited: each manager keeps one in a `#` field and exposes only
 * the members its own interface declares. It owns the collection as copy-on-write state and
 * emits nothing — the owning manager emits, after the mutation. `destroy()` is idempotent;
 * every other call after it throws `ReasonError('DESTROYED', …)` naming the owner.
 *
 * @typeParam T - An id-carrying element type
 */
export interface BuilderCollectionInterface<T extends { readonly id: string }> {
	/**
	 * Returns the one entry carrying an id, or `undefined` when none does.
	 */
	entry(id: string): T | undefined
	/**
	 * Lists every entry in order.
	 */
	entries(): readonly T[]
	/**
	 * Replaces the whole collection in one silent assignment.
	 */
	seat(entries: readonly T[]): void
	/**
	 * Inserts an entry at the end, or after `target`, removing a same-id entry first; a
	 * `target` naming no entry throws `TARGET`.
	 */
	append(entry: T, target?: string): void
	/**
	 * Inserts an entry at the start, or before `target`, removing a same-id entry first; a
	 * `target` naming no entry throws `TARGET`.
	 */
	prepend(entry: T, target?: string): void
	/**
	 * Swaps a same-id entry in place, appending it when the collection carries none.
	 */
	replace(entry: T): void
	/**
	 * Removes the entry carrying an id and reports whether one was there.
	 */
	remove(id: string): boolean
	/**
	 * Tears the collection down idempotently; every other call after it throws `DESTROYED`.
	 */
	destroy(): void
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a quantitative
 * definition's `groups` — a self-owning, kind-free collection manager.
 *
 * @remarks
 * `append` / `prepend` place a group relative to an optional `target` id (a
 * naming miss throws `ReasonError('TARGET', …)`); `replace` swaps a same-id
 * group in place. `remove` is the batch family: no argument removes every
 * group, one id removes that group, an id list removes those groups and
 * returns true only when every named id existed. It emits one `remove` per
 * group actually removed — an id naming no group emits nothing and returns
 * false.
 */
export interface GroupManagerInterface {
	readonly emitter: EmitterInterface<GroupManagerEventMap>
	/**
	 * Returns the one group carrying an id, or `undefined` when none does.
	 */
	group(id: string): FactorGroup | undefined
	/**
	 * Lists every group in order.
	 */
	groups(): readonly FactorGroup[]
	/**
	 * Inserts a group at the end, or after `target`, removing a same-id group first; a `target`
	 * naming no group throws `TARGET`.
	 */
	append(group: FactorGroup, target?: string): void
	/**
	 * Inserts a group at the start, or before `target`, removing a same-id group first; a
	 * `target` naming no group throws `TARGET`.
	 */
	prepend(group: FactorGroup, target?: string): void
	/**
	 * Swaps a same-id group in place, appending it when the collection carries none.
	 */
	replace(group: FactorGroup): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes groups: every group with no argument, one group by id, or the groups an id list
	 * names; the id forms report whether every named id existed.
	 *
	 * @remarks
	 * Each removal emits one `remove` event carrying the group id.
	 */
	remove(ids: readonly string[]): boolean
	remove(id: string): boolean
	remove(): void
	/**
	 * Replaces the whole collection in one silent call — the owning builder's bulk re-seat
	 * channel.
	 */
	seat(groups: readonly FactorGroup[]): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/** Represents the push observation surface of a {@link GroupManagerInterface}. */
export type GroupManagerEventMap = {
	/** Fires when a group is appended — carries its id. */
	readonly append: readonly [id: string]
	/** Fires when a group is prepended — carries its id. */
	readonly prepend: readonly [id: string]
	/** Fires when a group is replaced in place — carries its id. */
	readonly replace: readonly [id: string]
	/** Fires when a group is removed — carries its id. */
	readonly remove: readonly [id: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createGroupManager` / the `GroupManager` constructor.
 *
 * @remarks
 * `groups` — the initial collection. Default: `[]`. `on` — initial event
 * listeners. `error` — the emitter's listener-error handler.
 */
export interface GroupManagerOptions {
	readonly groups?: readonly FactorGroup[]
	readonly on?: EmitterHooks<GroupManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a `FactorGroup`'s
 * `factors`, threaded through the required `groupId` locator (a factor lives
 * inside its group).
 *
 * @remarks
 * Divergent from the other managers: factors nest inside groups, so this
 * manager holds no collection state of its own — it reads and writes through
 * the sibling {@link GroupManagerInterface} (`groups.group(groupId)` then
 * `groups.replace(…)`). A `groupId` naming no existing group throws
 * `ReasonError('TARGET', …, { groupId })`. `append` / `prepend` additionally
 * take an optional `target` factor id (a naming miss throws
 * `ReasonError('TARGET', …)`). It still owns its own emitter (factor-id
 * payloads). `remove` is the batch family behind the leading `groupId`
 * locator: the locator alone removes every factor of that group, a further id
 * removes that factor, a further id list removes those factors and returns
 * true only when every named id existed. It emits one `remove` per factor
 * actually removed, each paired with the sibling `GroupManagerInterface`'s
 * `replace` for the containing group.
 */
export interface FactorManagerInterface {
	readonly emitter: EmitterInterface<FactorManagerEventMap>
	/**
	 * Returns the one factor of a named group carrying an id, or `undefined` when none does.
	 */
	factor(groupId: string, id: string): Factor | undefined
	/**
	 * Lists every factor of one named group in order.
	 */
	factors(groupId: string): readonly Factor[]
	/**
	 * Inserts a factor into the named group at the end, or after `target`, removing a same-id
	 * factor first.
	 */
	append(groupId: string, factor: Factor, target?: string): void
	/**
	 * Inserts a factor into the named group at the start, or before `target`, removing a
	 * same-id factor first.
	 */
	prepend(groupId: string, factor: Factor, target?: string): void
	/**
	 * Swaps a same-id factor in place within the named group, appending it when the group
	 * carries none.
	 */
	replace(groupId: string, factor: Factor): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes factors of the named group: every factor with the locator alone, one factor by a
	 * further id, or the factors a further id list names; the id forms report whether every
	 * named id existed.
	 */
	remove(groupId: string, ids: readonly string[]): boolean
	remove(groupId: string, id: string): boolean
	remove(groupId: string): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/** Represents the push observation surface of a {@link FactorManagerInterface}. */
export type FactorManagerEventMap = {
	/** Fires when a factor is appended — carries its id. */
	readonly append: readonly [id: string]
	/** Fires when a factor is prepended — carries its id. */
	readonly prepend: readonly [id: string]
	/** Fires when a factor is replaced in place — carries its id. */
	readonly replace: readonly [id: string]
	/** Fires when a factor is removed — carries its id. */
	readonly remove: readonly [id: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createFactorManager` / the `FactorManager` constructor.
 *
 * @remarks
 * The sibling `GroupManagerInterface` reference is a constructor argument, not
 * an option. `on` — initial event listeners. `error` — the
 * emitter's listener-error handler.
 */
export interface FactorManagerOptions {
	readonly on?: EmitterHooks<FactorManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a logical definition's
 * `rules` — a self-owning, kind-free collection manager.
 *
 * @remarks
 * Rule order is load-bearing — the forward conclusion is the last declared
 * non-disabled rule, so `append` without a `target` makes a new rule the
 * conclusion. `remove` is the batch family: no argument removes every rule,
 * one id removes that rule, an id list removes those rules and returns true
 * only when every named id existed. It emits one `remove` per rule actually
 * removed — an id naming no rule emits nothing and returns false.
 */
export interface RuleManagerInterface {
	readonly emitter: EmitterInterface<RuleManagerEventMap>
	/**
	 * Returns the one rule carrying an id, or `undefined` when none does.
	 */
	rule(id: string): Rule | undefined
	/**
	 * Lists every rule in order.
	 */
	rules(): readonly Rule[]
	/**
	 * Inserts a rule at the end, or after `target`, removing a same-id rule first — an absent
	 * `target` makes it the new forward conclusion.
	 */
	append(rule: Rule, target?: string): void
	/**
	 * Inserts a rule at the start, or before `target`, removing a same-id rule first.
	 */
	prepend(rule: Rule, target?: string): void
	/**
	 * Swaps a same-id rule in place, appending it when the collection carries none.
	 */
	replace(rule: Rule): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes rules: every rule with no argument, one rule by id, or the rules an id list
	 * names; the id forms report whether every named id existed.
	 */
	remove(ids: readonly string[]): boolean
	remove(id: string): boolean
	remove(): void
	/**
	 * Replaces the whole collection in one silent call — the owning builder's bulk re-seat
	 * channel.
	 */
	seat(rules: readonly Rule[]): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/** Represents the push observation surface of a {@link RuleManagerInterface}. */
export type RuleManagerEventMap = {
	/** Fires when a rule is appended — carries its id. */
	readonly append: readonly [id: string]
	/** Fires when a rule is prepended — carries its id. */
	readonly prepend: readonly [id: string]
	/** Fires when a rule is replaced in place — carries its id. */
	readonly replace: readonly [id: string]
	/** Fires when a rule is removed — carries its id. */
	readonly remove: readonly [id: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createRuleManager` / the `RuleManager` constructor.
 *
 * @remarks
 * `rules` — the initial collection. Default: `[]`. `on` — initial event
 * listeners. `error` — the emitter's listener-error handler.
 */
export interface RuleManagerOptions {
	readonly rules?: readonly Rule[]
	readonly on?: EmitterHooks<RuleManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a symbolic definition's
 * `equations` — a self-owning, kind-free collection manager.
 *
 * @remarks
 * Equation order is strongly load-bearing — equations solve strictly in
 * order and each rounded solution feeds forward. `remove` is the batch family:
 * no argument removes every equation, one id removes that equation, an id list
 * removes those equations and returns true only when every named id existed. It
 * emits one `remove` per equation actually removed — an id naming no equation
 * emits nothing and returns false.
 */
export interface EquationManagerInterface {
	readonly emitter: EmitterInterface<EquationManagerEventMap>
	/**
	 * Returns the one equation carrying an id, or `undefined` when none does.
	 */
	equation(id: string): Equation | undefined
	/**
	 * Lists every equation in solve order.
	 */
	equations(): readonly Equation[]
	/**
	 * Inserts an equation at the end, or after `target`, removing a same-id equation first.
	 */
	append(equation: Equation, target?: string): void
	/**
	 * Inserts an equation at the start, or before `target`, removing a same-id equation first.
	 */
	prepend(equation: Equation, target?: string): void
	/**
	 * Swaps a same-id equation in place, appending it when the collection carries none.
	 */
	replace(equation: Equation): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes equations: every equation with no argument, one equation by id, or the equations
	 * an id list names; the id forms report whether every named id existed.
	 */
	remove(ids: readonly string[]): boolean
	remove(id: string): boolean
	remove(): void
	/**
	 * Replaces the whole collection in one silent call — the owning builder's bulk re-seat
	 * channel.
	 */
	seat(equations: readonly Equation[]): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/** Represents the push observation surface of an {@link EquationManagerInterface}. */
export type EquationManagerEventMap = {
	/** Fires when an equation is appended — carries its id. */
	readonly append: readonly [id: string]
	/** Fires when an equation is prepended — carries its id. */
	readonly prepend: readonly [id: string]
	/** Fires when an equation is replaced in place — carries its id. */
	readonly replace: readonly [id: string]
	/** Fires when an equation is removed — carries its id. */
	readonly remove: readonly [id: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createEquationManager` / the `EquationManager` constructor.
 *
 * @remarks
 * `equations` — the initial collection. Default: `[]`. `on` — initial
 * event listeners. `error` — the emitter's listener-error handler.
 */
export interface EquationManagerOptions {
	readonly equations?: readonly Equation[]
	readonly on?: EmitterHooks<EquationManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a deductive
 * definition's `facts` — a self-owning, kind-free collection manager.
 *
 * @remarks
 * `remove` is the batch family: no argument removes every fact, one id removes
 * that fact, an id list removes those facts and returns true only when every
 * named id existed. It emits one `remove` per fact actually removed — an id
 * naming no fact emits nothing and returns false.
 */
export interface FactManagerInterface {
	readonly emitter: EmitterInterface<FactManagerEventMap>
	/**
	 * Returns the one fact carrying an id, or `undefined` when none does.
	 */
	fact(id: string): Fact | undefined
	/**
	 * Lists every fact in order.
	 */
	facts(): readonly Fact[]
	/**
	 * Inserts a fact at the end, or after `target`, removing a same-id fact first.
	 */
	append(fact: Fact, target?: string): void
	/**
	 * Inserts a fact at the start, or before `target`, removing a same-id fact first.
	 */
	prepend(fact: Fact, target?: string): void
	/**
	 * Swaps a same-id fact in place, appending it when the collection carries none.
	 */
	replace(fact: Fact): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes facts: every fact with no argument, one fact by id, or the facts an id list
	 * names; the id forms report whether every named id existed.
	 */
	remove(ids: readonly string[]): boolean
	remove(id: string): boolean
	remove(): void
	/**
	 * Replaces the whole collection in one silent call — the owning builder's bulk re-seat
	 * channel.
	 */
	seat(facts: readonly Fact[]): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/** Represents the push observation surface of a {@link FactManagerInterface}. */
export type FactManagerEventMap = {
	/** Fires when a fact is appended — carries its id. */
	readonly append: readonly [id: string]
	/** Fires when a fact is prepended — carries its id. */
	readonly prepend: readonly [id: string]
	/** Fires when a fact is replaced in place — carries its id. */
	readonly replace: readonly [id: string]
	/** Fires when a fact is removed — carries its id. */
	readonly remove: readonly [id: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createFactManager` / the `FactManager` constructor.
 *
 * @remarks
 * `facts` — the initial collection. Default: `[]`. `on` — initial event
 * listeners. `error` — the emitter's listener-error handler.
 */
export interface FactManagerOptions {
	readonly facts?: readonly Fact[]
	readonly on?: EmitterHooks<FactManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a deductive
 * definition's `deductions` — a self-owning, kind-free collection manager.
 *
 * @remarks
 * Deduction order is load-bearing — the backward strategy answers with the earliest
 * declared deduction that derived a fact. `remove` is the batch family: no
 * argument removes every deduction, one id removes that deduction, an id list
 * removes those deductions and returns true only when every named id existed.
 * It emits one `remove` per deduction actually removed — an id naming no
 * deduction emits nothing and returns false.
 */
export interface DeductionManagerInterface {
	readonly emitter: EmitterInterface<DeductionManagerEventMap>
	/**
	 * Returns the one deduction carrying an id, or `undefined` when none does.
	 */
	deduction(id: string): Deduction | undefined
	/**
	 * Lists every deduction in order.
	 */
	deductions(): readonly Deduction[]
	/**
	 * Inserts a deduction at the end, or after `target`, removing a same-id deduction first.
	 */
	append(deduction: Deduction, target?: string): void
	/**
	 * Inserts a deduction at the start, or before `target`, removing a same-id deduction
	 * first.
	 */
	prepend(deduction: Deduction, target?: string): void
	/**
	 * Swaps a same-id deduction in place, appending it when the collection carries none.
	 */
	replace(deduction: Deduction): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes deductions: every deduction with no argument, one deduction by id, or the
	 * deductions an id list names; the id forms report whether every named id existed.
	 */
	remove(ids: readonly string[]): boolean
	remove(id: string): boolean
	remove(): void
	/**
	 * Replaces the whole collection in one silent call — the owning builder's bulk re-seat
	 * channel.
	 */
	seat(deductions: readonly Deduction[]): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/** Represents the push observation surface of a {@link DeductionManagerInterface}. */
export type DeductionManagerEventMap = {
	/** Fires when a deduction is appended — carries its id. */
	readonly append: readonly [id: string]
	/** Fires when a deduction is prepended — carries its id. */
	readonly prepend: readonly [id: string]
	/** Fires when a deduction is replaced in place — carries its id. */
	readonly replace: readonly [id: string]
	/** Fires when a deduction is removed — carries its id. */
	readonly remove: readonly [id: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createDeductionManager` / the `DeductionManager` constructor.
 *
 * @remarks
 * `deductions` — the initial collection. Default: `[]`. `on` — initial
 * event listeners. `error` — the emitter's listener-error handler.
 */
export interface DeductionManagerOptions {
	readonly deductions?: readonly Deduction[]
	readonly on?: EmitterHooks<DeductionManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Declares the {@link DefinitionBuilderInterface} manager over a symbolic definition's
 * `variables` — a name-keyed unordered record, so `add` / `remove` are the
 * only write verbs (no placement). A self-owning, kind-free manager.
 *
 * @remarks
 * The record is keyed by name, so `remove`'s batch family is over names: no
 * argument removes every variable, one name removes that variable, a name list
 * removes those variables and returns true only when every named variable
 * existed. It emits one `remove` per variable actually removed — a name
 * matching nothing emits nothing and returns false.
 */
export interface VariableManagerInterface {
	readonly emitter: EmitterInterface<VariableManagerEventMap>
	/**
	 * Returns the one variable's value carrying a name, or `undefined` when none does.
	 */
	variable(name: string): number | undefined
	/**
	 * Returns the whole name-keyed record.
	 */
	variables(): Readonly<Record<string, number>>
	/**
	 * Upserts one entry and emits the `add` event with the variable name.
	 */
	add(name: string, value: number): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes variables: every variable with no argument, one variable by name, or the
	 * variables a name list names; the name forms report whether every named variable existed.
	 *
	 * @remarks
	 * Each removal omits the key rather than setting it to `undefined`, and emits the `remove`
	 * event carrying the variable name.
	 */
	remove(names: readonly string[]): boolean
	remove(name: string): boolean
	remove(): void
	/**
	 * Replaces the whole record in one silent call — the owning builder's bulk re-seat channel.
	 */
	seat(variables: Readonly<Record<string, number>>): void
	/**
	 * Tears the manager down idempotently — emits the `destroy` event, then destroys the
	 * emitter last.
	 */
	destroy(): void
}

/**
 * Represents the push observation surface of a {@link VariableManagerInterface}.
 *
 * @remarks
 * `variables` is a name-keyed record with no placement, so the honest verbs
 * are `add` / `remove` — each carries the variable name.
 */
export type VariableManagerEventMap = {
	/** Fires when a variable is upserted — carries its name. */
	readonly add: readonly [name: string]
	/** Fires when a variable is removed — carries its name. */
	readonly remove: readonly [name: string]
	/** Fires when the manager is destroyed. */
	readonly destroy: readonly []
}

/**
 * Configures `createVariableManager` / the `VariableManager` constructor.
 *
 * @remarks
 * `variables` — the initial record. Default: `{}`. `on` — initial event
 * listeners. `error` — the emitter's listener-error handler.
 */
export interface VariableManagerOptions {
	readonly variables?: Readonly<Record<string, number>>
	readonly on?: EmitterHooks<VariableManagerEventMap>
	readonly error?: EmitterErrorHandler
}

// === Definitions & subjects capability layer — entities

/**
 * Represents the scalar-only projection of each definition kind — the {@link DefinitionBuilderInterface}
 * implementation's private envelope holds the non-collection fields; `build()` re-composes
 * the kind's collections from the managers' plural accessors.
 */
export type DefinitionEnvelope =
	| Omit<QuantitativeDefinition, 'groups'>
	| Omit<LogicalDefinition, 'rules'>
	| Omit<SymbolicDefinition, 'equations' | 'variables'>
	| Omit<DeductiveDefinition, 'facts' | 'deductions'>

/**
 * Names the optional {@link QuantitativeDefinition} fields `clearQuantitativeDefinition`
 * (and a quantitative {@link DefinitionBuilderInterface}'s `clear`) can delete.
 */
export type QuantitativeClearKey = 'description' | 'base' | 'bounds' | 'precision' | 'shape'

/**
 * Names the optional {@link LogicalDefinition} fields `clearLogicalDefinition` (and a
 * logical {@link DefinitionBuilderInterface}'s `clear`) can delete.
 */
export type LogicalClearKey = 'description' | 'depth' | 'shape'

/**
 * Names the optional {@link SymbolicDefinition} fields `clearSymbolicDefinition` (and
 * a symbolic {@link DefinitionBuilderInterface}'s `clear`) can delete.
 */
export type SymbolicClearKey = 'description' | 'precision' | 'shape'

/**
 * Names the optional {@link DeductiveDefinition} fields
 * `clearDeductiveDefinition` (and a deductive
 * {@link DefinitionBuilderInterface}'s `clear`) can delete.
 */
export type DeductiveClearKey = 'description' | 'depth' | 'shape'

/**
 * Represents what one chaining of the `DeductiveReasoner` answers — the facts it derived
 * plus the proof, when it produced one.
 *
 * @remarks
 * `proof` is produced only by the backward strategy, and only when a deduction derived a
 * fact.
 */
export interface DeductiveChainResult {
	readonly derived: readonly Fact[]
	readonly proof?: readonly DeductiveStep[]
}

/**
 * Represents the push observation surface of a {@link DefinitionBuilderInterface} — the
 * builder-level lifecycle events; per-element mutation
 * events live on the individual managers' own emitters.
 *
 * @remarks
 * `merge` carries the definition's `reasoning`; `clear` carries the cleared
 * key; `destroy` fires once on teardown.
 */
export type DefinitionBuilderEventMap = {
	/** Fires when the definition is reconciled with an incoming definition — carries the reasoning. */
	readonly merge: readonly [reasoning: Reasoning]
	/** Fires when an optional field is cleared — carries the field key. */
	readonly clear: readonly [key: string]
	/** Fires when the entity is destroyed. */
	readonly destroy: readonly []
}

/**
 * Declares a stateful workspace builder accumulating a {@link Definition}
 * through always-present self-owning manager properties: a private scalar
 * envelope plus one manager per collection.
 *
 * @remarks
 * `build()` is total, deterministic, and returns a fresh plain
 * {@link Definition} each call (the scalar envelope composed with the kind's
 * collections, read from the relevant managers' plural accessors — off-kind
 * managers are ignored). `merge(incoming)` requires the same `reasoning`,
 * distributes incoming scalars into the envelope and collections into the
 * managers through the matching `merge*` helper (a cross-reasoning `incoming`
 * throws `ReasonError('MISMATCH', …)`). `clear(key)` is the uniform
 * optional-key selector over the scalar envelope; a `key` that
 * is not a clearable optional field for the current kind throws
 * `ReasonError('MISMATCH', …, { key, reasoning })`. `destroy()` cascades to
 * every manager, emits `destroy`, then tears the builder emitter down last;
 * it is idempotent, and post-destroy mutation / build throws
 * `ReasonError('DESTROYED', …)` — only the `emitter` / manager getters and
 * `destroy` keep working.
 */
export interface DefinitionBuilderInterface {
	readonly [DEFINITION_BUILDER_BRAND]: true
	readonly id: string
	readonly reasoning: Reasoning
	readonly emitter: EmitterInterface<DefinitionBuilderEventMap>
	readonly groups: GroupManagerInterface
	readonly factors: FactorManagerInterface
	readonly rules: RuleManagerInterface
	readonly equations: EquationManagerInterface
	readonly variables: VariableManagerInterface
	readonly facts: FactManagerInterface
	readonly deductions: DeductionManagerInterface
	/**
	 * Returns a fresh plain `Definition` snapshot — the envelope plus the kind's managers —
	 * total and deterministic on every call.
	 */
	build(): Definition
	/**
	 * Reconciles with an incoming plain `Definition` of the same `reasoning`, distributing
	 * scalars into the envelope and collections into the managers.
	 */
	merge(incoming: Definition): void
	/**
	 * Deletes one optional envelope field for the instance's `reasoning`; a key the reasoning
	 * cannot clear throws `MISMATCH`.
	 */
	clear(key: string): void
	/**
	 * Tears the builder down idempotently — cascades `destroy` to every manager, then destroys
	 * the builder emitter last.
	 */
	destroy(): void
}

/**
 * Configures `createDefinitionBuilder` / the `DefinitionBuilder` constructor.
 *
 * @remarks
 * `id` — overrides the seed definition's `id`. Default: `seed.id`. Every
 * manager slot takes the manager the caller supplies, or one constructed and
 * seeded from the seed's matching collection. `on` — initial event listeners.
 * `error` — the emitter's listener-error handler.
 */
export interface DefinitionBuilderOptions {
	readonly id?: string
	readonly groups?: GroupManagerInterface
	readonly factors?: FactorManagerInterface
	readonly rules?: RuleManagerInterface
	readonly equations?: EquationManagerInterface
	readonly variables?: VariableManagerInterface
	readonly facts?: FactManagerInterface
	readonly deductions?: DeductionManagerInterface
	readonly on?: EmitterHooks<DefinitionBuilderEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Represents the push observation surface of a {@link SubjectBuilderInterface} — the
 * verb-named `set`, `remove`, `merge`, `clear`, and `destroy` events, no generic
 * `change` / `status`.
 */
export type SubjectBuilderEventMap = {
	/** Fires when a field is upserted — carries its key and new value. */
	readonly set: readonly [key: string, value: unknown]
	/** Fires when a field is removed — carries its key. */
	readonly remove: readonly [key: string]
	/** Fires when the subject is reconciled with an incoming subject — carries the incoming record. */
	readonly merge: readonly [incoming: Subject]
	/** Fires when every non-id field is removed. */
	readonly clear: readonly []
	/** Fires when the entity is destroyed. */
	readonly destroy: readonly []
}

/**
 * Declares a stateful workspace builder accumulating a {@link Subject} — one
 * flat key-value collection, no managers.
 *
 * @remarks
 * `id` is optional on the entity (`options?.id ?? seed.id`). When present,
 * the builder is id-ful — `build()`'s output carries that `id` and `clear()`
 * restores it. When absent, the builder is anonymous — `.id` is `undefined`,
 * `build()`'s output carries no `id` key, and `clear()` empties the record
 * entirely. `field` / `fields` are the singular / plural accessor pair over
 * top-level keys only. `set(key, value)` delegates to `assignField`; setting
 * `id` throws, because the id is immutable through the entity, id-ful or
 * anonymous alike. `remove` is the batch family: no argument removes every
 * non-id field and emits one `remove` per key in the builder's key order, one
 * key removes that field, and a key list removes those fields and returns true
 * only when every named key existed. The array form is declared first.
 * `merge(incoming)` delegates to `mergeSubjects` (incoming-wins, base `id`
 * preserved — plain {@link Subject} data only). `clear()` removes every
 * non-id field. `repeat(count)` returns `count`
 * deterministic minted-id clones as plain payloads — a pure read that emits
 * nothing. `build(): Subject` is total, deterministic, and returns a fresh
 * durable payload each call — `fields()` returns the live record and `build()`
 * returns a fresh copy of it. Post-destroy
 * mutation throws `ReasonError('DESTROYED', …)`; `destroy()` is idempotent
 * and tears the emitter down last.
 */
export interface SubjectBuilderInterface {
	readonly [SUBJECT_BUILDER_BRAND]: true
	readonly id: string | undefined
	readonly emitter: EmitterInterface<SubjectBuilderEventMap>
	/**
	 * Reads one top-level field by key.
	 */
	field(key: string): unknown
	/**
	 * Reads the whole current record live.
	 */
	fields(): Subject
	/**
	 * Upserts one field; setting `id` throws, because the id is immutable for an id-ful and
	 * an anonymous builder alike.
	 *
	 * @remarks
	 * The write goes through the exported `assignField` helper, so the builder and the pure
	 * helper family agree on what a field write is.
	 */
	set(key: string, value: unknown): void
	// Array overload first so a list resolves to the batch form.
	/**
	 * Removes non-id fields: every field with no argument, one field by key, or the fields a
	 * key list names; the keyed forms report whether every named key existed.
	 *
	 * @remarks
	 * The no-argument form emits one `remove` event per key, in the builder's key order.
	 */
	remove(keys: readonly string[]): boolean
	remove(key: string): boolean
	remove(): void
	/**
	 * Reconciles with an incoming plain `Subject`; the incoming record wins and the base `id`
	 * is kept.
	 */
	merge(incoming: Subject): void
	/**
	 * Removes every non-id field.
	 */
	clear(): void
	/**
	 * Produces `count` deterministic minted-id clones as plain payloads — a pure read that
	 * emits nothing.
	 */
	repeat(count: number): readonly Subject[]
	/**
	 * Returns a fresh durable payload snapshot of the current state — total and deterministic
	 * on every call.
	 */
	build(): Subject
	/**
	 * Tears the builder down idempotently — destroys the emitter last.
	 */
	destroy(): void
}

/**
 * Configures `createSubjectBuilder` / the `SubjectBuilder` constructor.
 *
 * @remarks
 * `id` — overrides the seed subject's `id`. Default: `seed.id`. It is optional
 * — when neither `options.id` nor a string `seed.id` is present the builder
 * is anonymous (`.id` is `undefined`, `build()` emits no `id` key). `on` —
 * initial event listeners. `error` — the emitter's listener-error handler.
 */
export interface SubjectBuilderOptions {
	readonly id?: string
	readonly on?: EmitterHooks<SubjectBuilderEventMap>
	readonly error?: EmitterErrorHandler
}

// === Score calibration

/**
 * Names the binary admission outcome emitted by {@link ScoreCalibratorInterface.decide}.
 */
export type CalibrationDecision = 'admit' | 'escalate'

/**
 * Pairs a raw scalar model score with its observed binary ground-truth outcome (`0` or `1`).
 */
export interface CalibrationPoint {
	readonly score: number
	readonly outcome: 0 | 1
}

/**
 * Configures {@link ScoreCalibrator} split-conformal miscoverage target `alpha`.
 */
export interface CalibrationOptions {
	readonly alpha?: number
}

/**
 * Summarizes a Venn-Abers probability interval, minimax probability, interval width, and
 * split-conformal admission decision for one query score.
 */
export interface CalibrationEstimate {
	readonly lower: number
	readonly upper: number
	readonly probability: number
	readonly width: number
	readonly decision: CalibrationDecision
}

/**
 * Calibrates binary decision scores using Pool-Adjacent-Violators isotonic regression,
 * Venn-Abers probability bounds, and finite-sample split-conformal thresholds.
 */
export interface ScoreCalibratorInterface {
	readonly count: number
	readonly alpha: number
	readonly threshold: number
	/** Fits calibration points and recomputes the split-conformal admission threshold. */
	fit(points: readonly CalibrationPoint[]): void
	/** Computes Venn-Abers probability bounds and the split-conformal admission decision for `score`. */
	estimate(score: number): CalibrationEstimate
	/** Returns `'admit'` when `score` meets the split-conformal threshold, else `'escalate'`. */
	decide(score: number): CalibrationDecision
}

// === Online drift detection

/**
 * Names the two-sided CUSUM stability state reported by {@link DriftMonitorInterface}.
 */
export type DriftStatus = 'stable' | 'shifted'

/**
 * Configures Welford baseline warmup and two-sided CUSUM slack (`allowance`) and alarm
 * (`threshold`) parameters for {@link DriftMonitor}.
 */
export interface DriftMonitorOptions {
	readonly threshold?: number
	readonly allowance?: number
	readonly warmup?: number
}

/**
 * Captures the online Welford statistics, two-sided CUSUM accumulators, and drift status after
 * observing a stream sample.
 */
export interface DriftSnapshot {
	readonly count: number
	readonly mean: number
	readonly variance: number
	readonly upper: number
	readonly lower: number
	readonly status: DriftStatus
}

/**
 * Monitors a scalar stream in `O(1)` memory with Welford online mean/variance and two-sided
 * CUSUM change-point detection.
 */
export interface DriftMonitorInterface {
	readonly count: number
	readonly status: DriftStatus
	readonly snapshot: DriftSnapshot
	/** Records one finite scalar observation, updates Welford statistics, locks warmup baseline, and advances CUSUM state. */
	observe(value: number): DriftSnapshot
	/** Clears all observed samples, Welford accumulators, locked baseline, and CUSUM state. */
	clear(): void
}

// === Exact rational dimensional quantities

/**
 * Encodes the seven SI base-unit exponents in order:
 * `[length, mass, time, current, temperature, amount, luminous]`.
 */
export type DimensionVector = readonly [number, number, number, number, number, number, number]

/**
 * Defines a rational unit conversion factor relative to its dimension's canonical base unit,
 * with an optional opaque tag (such as `'USD'`) that refuses incompatible arithmetic.
 */
export interface RationalUnit {
	readonly symbol: string
	readonly dimensions: DimensionVector
	readonly numerator: bigint
	readonly denominator: bigint
	readonly tag?: string
}

/**
 * Represents an exact canonical `bigint` rational scalar paired with a 7-exponent SI dimension
 * vector and optional opaque domain tag.
 */
export interface QuantityInterface {
	readonly numerator: bigint
	readonly denominator: bigint
	readonly dimensions: DimensionVector
	readonly tag?: string
	readonly value: number
}

// === Compact linear heads (relayed from @orkestrel/infer)

/**
 * Names whether a {@link CompactHeadInterface} selects the lowest or highest class score.
 */
export type CompactHeadPolarity = 'min' | 'max'

/**
 * Scores and classifies fixed-width numeric feature vectors through a folded linear head.
 */
export interface CompactHeadInterface {
	/** Lists the class labels in score-row order. */
	readonly labels: readonly string[]
	/** Holds the expected length of each input feature vector. */
	readonly width: number
	/** Selects whether `classify` picks the lowest (`'min'`) or highest (`'max'`) score. */
	readonly polarity: CompactHeadPolarity
	/** Computes one linear score per class for `features`. */
	score(features: ArrayLike<number>): Float64Array
	/** Returns the label selected by `polarity` for `features`. */
	classify(features: ArrayLike<number>): string
}

/**
 * Configures a {@link CompactHeadInterface} from a direct weight matrix or a compact ASCII
 * codebook, with an optional linear projection basis, class bias, and selection polarity.
 */
export interface CompactHeadOptions {
	/** Lists the unique non-empty class labels in score-row order. */
	readonly labels: readonly string[]
	/** Holds the expected length of each input feature vector. */
	readonly width: number
	/** Supplies a row-major `[labels.length * width]` weight matrix when not using `codebook`. */
	readonly matrix?: Float64Array
	/** Supplies a printable ASCII codebook expanded into raw weights when `matrix` is absent. */
	readonly codebook?: string
	/** Overrides the modular power exponent used to expand `codebook`; defaults to `COMPACT_HEAD_EXPONENT`. */
	readonly exponent?: number
	/** Supplies an optional row-major `[rawWidth * width]` linear basis folded into the matrix. */
	readonly basis?: Float64Array
	/** Supplies an optional `[labels.length]` offset vector added to each class score. */
	readonly bias?: Float64Array
	/** Selects whether `classify` picks `'min'` or `'max'`; defaults to `'max'`. */
	readonly polarity?: CompactHeadPolarity
}

// === Temporal intervals and Allen relations

/**
 * Names the closed interval relation emitted by `compareTemporalIntervals`.
 */
export type AllenRelation =
	| 'before'
	| 'meets'
	| 'overlaps'
	| 'starts'
	| 'inside'
	| 'finishes'
	| 'equals'
	| 'contains'
	| 'after'

/**
 * Configures fiscal-year alignment when parsing fiscal year or quarter labels.
 */
export interface TemporalIntervalOptions {
	/** Holds the 1-based month (`1..12`) that starts the fiscal year; defaults to `1` (January). */
	readonly fiscal?: number
}

/**
 * Represents a half-open UTC epoch-day span `[start, end)` (`start < end`, zero DST drift).
 */
export interface TemporalInterval {
	/** Holds the inclusive UTC epoch-day start (`0` = `1970-01-01`). */
	readonly start: number
	/** Holds the exclusive UTC epoch-day end (`end > start`). */
	readonly end: number
	/** Holds the trimmed input label from which the interval was parsed. */
	readonly label: string
}

// === Anytime-valid sequential evidence monitoring

/**
 * Names the sequential `e`-process decision status reported by {@link EvidenceMonitorInterface}.
 */
export type EvidenceStatus = 'open' | 'rejected'

/**
 * Configures an anytime-valid sequential `e`-process {@link EvidenceMonitorInterface}.
 */
export interface EvidenceMonitorOptions {
	/** Holds the null hypothesis expected rate `mu` in `(0, 1)`; defaults to `EVIDENCE_DEFAULT_BASELINE`. */
	readonly baseline?: number
	/** Holds the Type-I error bound `alpha` in `(0, 1)`; defaults to `EVIDENCE_DEFAULT_ALPHA`. */
	readonly alpha?: number
	/** Holds the maximum fraction of `1 / baseline` allowed for predictable bets; defaults to `0.95`. */
	readonly fraction?: number
}

/**
 * Captures the sequential `e`-process wealth, rejection threshold, sample count, and status.
 */
export interface EvidenceSnapshot {
	/** Holds the number of observations processed since creation or the last `clear`. */
	readonly count: number
	/** Holds the nonnegative martingale wealth `E_t`. */
	readonly wealth: number
	/** Holds the rejection threshold `1 / alpha`. */
	readonly threshold: number
	/** Reports whether the null hypothesis stays `'open'` or has been `'rejected'`. */
	readonly status: EvidenceStatus
}

/**
 * Monitors sequential bounded `[0, 1]` samples with an anytime-valid nonnegative supermartingale
 * (`e`-process) that preserves Type-I error `<= alpha` under continuous peeking.
 */
export interface EvidenceMonitorInterface {
	/** Holds the number of observations processed since creation or the last `clear`. */
	readonly count: number
	/** Holds the current martingale wealth `E_t`. */
	readonly wealth: number
	/** Holds the rejection threshold `1 / alpha`. */
	readonly threshold: number
	/** Holds the current decision status (`'open'` or `'rejected'`). */
	readonly status: EvidenceStatus
	/** Returns a frozen snapshot of the current evidence state. */
	readonly snapshot: EvidenceSnapshot
	/** Records one sample in `[0, 1]`, updates wealth using a predictable bet, and returns the snapshot. */
	observe(sample: number): EvidenceSnapshot
	/** Clears all observed samples, wealth, and status back to initial state. */
	clear(): void
}

// === Finite-domain constraint solving

/**
 * Names the termination outcome of {@link ConstraintSolverInterface.solve}.
 */
export type ConstraintOutcome = 'satisfied' | 'unsatisfiable' | 'exhausted'

/**
 * Names the scalar comparison operators supported inside finite-domain constraints.
 */
export type ConstraintRelation = 'equals' | 'not' | 'above' | 'below' | 'from' | 'to'

/**
 * Declares a named finite-domain variable and its candidate numeric values.
 */
export interface ConstraintDomain {
	/** Names the variable uniquely inside a {@link ConstraintProblem}. */
	readonly name: string
	/** Lists the finite candidate values for this variable. */
	readonly values: readonly number[]
}

/**
 * Enforces `left + (offset ?? 0) <relation> right` across two domain variables.
 */
export interface PairConstraint {
	readonly form: 'pair'
	readonly left: string
	readonly right: string
	readonly relation: ConstraintRelation
	readonly offset?: number
}

/**
 * Enforces `sum(variables) <relation> target` across one or more domain variables.
 */
export interface SumConstraint {
	readonly form: 'sum'
	readonly variables: readonly string[]
	readonly relation: ConstraintRelation
	readonly target: number
}

/**
 * Represents one finite-domain constraint discriminated by `form`.
 */
export type Constraint = PairConstraint | SumConstraint

/**
 * Bundles finite variable domains and constraints handed to {@link ConstraintSolverInterface.solve}.
 */
export interface ConstraintProblem {
	readonly domains: readonly ConstraintDomain[]
	readonly constraints: readonly Constraint[]
}

/**
 * Configures the search node budget for {@link ConstraintSolverInterface}.
 */
export interface ConstraintOptions {
	/** Holds the maximum search nodes explored before returning `'exhausted'`; defaults to `CONSTRAINT_NODE_LIMIT`. */
	readonly limit?: number
}

/**
 * Reports the solver outcome, optional satisfying assignment, and explored search node count.
 */
export interface ConstraintResult {
	readonly outcome: ConstraintOutcome
	readonly assignment?: Readonly<Record<string, number>>
	readonly nodes: number
}

/**
 * Solves bounded finite-domain CSPs using AC-3 arc consistency, linear-sum bounds propagation,
 * and MRV backtracking search.
 */
export interface ConstraintSolverInterface {
	/** Holds the maximum search node budget per `solve` call. */
	readonly limit: number
	/** Solves `problem` deterministically within `limit` search nodes. */
	solve(problem: ConstraintProblem): ConstraintResult
}

/**
 * Classifies exact printed-decimal total verification into `'exact'`, `'rounded'` (within half-unit
 * bounds across lines and printed total), or `'mismatch'` (outside the half-unit bound).
 *
 * @example
 * ```ts
 * const status: TotalStatus = 'rounded'
 * ```
 */
export type TotalStatus = 'exact' | 'rounded' | 'mismatch'

/**
 * Represents one printed base-10 decimal value as an exact `bigint` mantissa paired with its
 * fractional digit count (`scale` in `[0, PRINTED_DECIMAL_MAX_SCALE]`).
 *
 * @remarks
 * A negative value is encoded either with a negative `mantissa` or with a non-negative `mantissa`
 * and `negative: true` (preserving `-0.00`). Passing `negative: true` with a negative `mantissa`
 * is refused as ambiguous (`ReasonError` `'INVALID'`).
 *
 * @example
 * ```ts
 * const share: PrintedDecimal = { mantissa: 3333n, scale: 2 } // 33.33
 * const credit: PrintedDecimal = { mantissa: 4500n, scale: 2, negative: true } // -45.00
 * ```
 */
export interface PrintedDecimal {
	/** Holds the base-10 integer mantissa at `scale` decimal places. */
	readonly mantissa: bigint
	/** Holds the count of printed fractional digits (`0..PRINTED_DECIMAL_MAX_SCALE`). */
	readonly scale: number
	/** Flags a negative sign when `mantissa` is non-negative (including `-0.00`); refused if paired with a negative `mantissa`. */
	readonly negative?: boolean
}

/**
 * Reports exact `bigint` half-unit interval verification of printed line items against a printed
 * total at `scale = max(total.scale, ...lines.map((line) => line.scale)) + 1`.
 *
 * @remarks
 * Storing values at `maxScale + 1` represents every half-unit tolerance `0.5 * 10^(-d)` as the
 * exact integer `5n * 10n ** BigInt(scale - d - 1)`. `difference` is `|sum - total|`, and `bound`
 * is the sum of each line's half-unit tolerance plus the printed total's half-unit tolerance.
 *
 * @example
 * ```ts
 * const result: TotalResult = {
 * 	status: 'rounded',
 * 	sum: 99990n,
 * 	total: 100000n,
 * 	difference: 10n,
 * 	bound: 20n,
 * 	scale: 3,
 * }
 * ```
 */
export interface TotalResult {
	/** Classifies the comparison as `'exact'`, `'rounded'`, or `'mismatch'`. */
	readonly status: TotalStatus
	/** Holds the exact sum of `lines` scaled to `scale`. */
	readonly sum: bigint
	/** Holds the printed `total` scaled to `scale`. */
	readonly total: bigint
	/** Holds the non-negative absolute residual `|sum - total|` at `scale`. */
	readonly difference: bigint
	/** Holds the exact summed half-unit rounding bound across `lines` and `total` at `scale`. */
	readonly bound: bigint
	/** Holds the working base-10 scale (`maxScale + 1`). */
	readonly scale: number
}

// === Median-slope trend estimation & outlier scanning

/**
 * Pairs one finite independent coordinate `x` with its finite observed value `y` for
 * {@link computeRobustTrend}.
 */
export interface TrendPoint {
	/** Holds the finite independent coordinate. */
	readonly x: number
	/** Holds the finite observed value. */
	readonly y: number
}

/**
 * Configures {@link computeRobustTrend} input limits.
 */
export interface TrendOptions {
	/** Holds the maximum accepted point count guarding pairwise memory; defaults to `TREND_POINT_LIMIT`. */
	readonly limit?: number
}

/**
 * Summarizes a Theil-Sen median-slope line fit across non-vertical point pairs.
 */
export interface TrendEstimate {
	/** Holds the median pairwise slope `(y_j - y_i) / (x_j - x_i)`. */
	readonly slope: number
	/** Holds the standard Theil-Sen intercept `median(y_i - slope * x_i)`. */
	readonly intercept: number
	/** Holds the total input point count. */
	readonly count: number
	/** Holds the count of distinct-`x` point pairs that contributed slopes. */
	readonly pairs: number
}

/**
 * Configures modified-z MAD outlier scanning in {@link scanOutliers}.
 */
export interface OutlierOptions {
	/** Holds the positive modified-z alarm multiplier; defaults to `OUTLIER_DEFAULT_CUTOFF`. */
	readonly cutoff?: number
	/** Holds the non-negative minimum dispersion floor guarding against MAD collapse; defaults to `0`. */
	readonly floor?: number
}

/**
 * Summarizes the median center, scaled MAD spread, per-index scores, and flagged indices from
 * {@link scanOutliers}.
 *
 * @remarks
 * A zero `spread` indicates a degenerate sample with no positive floor; `scores` and `indices`
 * are both empty in that case.
 */
export interface OutlierScan {
	/** Holds the sample median. */
	readonly center: number
	/** Holds `max(OUTLIER_MAD_SCALE * MAD, floor)`. */
	readonly spread: number
	/** Holds per-element `|value - center| / spread`, or an empty list when `spread === 0`. */
	readonly scores: readonly number[]
	/** Holds ascending indices whose score strictly exceeds `cutoff`. */
	readonly indices: readonly number[]
}
