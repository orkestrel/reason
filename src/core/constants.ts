import type { CompactHeadPolarity, MathOperation } from './types.js'

// Frozen default data for the reasons module — constants are
// UPPER_SNAKE_CASE data, and this is the sole home for module-scope literal
// defaults.

/**
 * Holds the default `bail` for the `Reason` orchestrator — a reasoner throw is rethrown
 * after the `error` emit. Default: `true`.
 *
 * @remarks
 * Named with the domain qualifier so the generic `DEFAULT_BAIL` stays free for
 * other modules' bail defaults on the shared `@src/core` barrel.
 */
export const DEFAULT_REASON_BAIL = true

/**
 * Holds the default `validate` for the `Reason` orchestrator — a definition is validated
 * before it first runs, and remembered by identity. Default: `true`.
 */
export const DEFAULT_VALIDATE = true

/**
 * Holds the default `trace` for reasoners — if `true`, records execution trace lines;
 * if `false`, leaves `trace` empty. Default: `true`.
 */
export const DEFAULT_TRACE = true

/**
 * Holds the default `depth` for chaining definitions — the cap on the passes of the logical
 * and deductive reasoners. Default: `10`.
 */
export const DEFAULT_DEPTH = 10

/**
 * Holds the default `base` added before aggregation, at both group and definition
 * level. Default: `0`.
 */
export const DEFAULT_BASE = 0

/**
 * Holds the default `precision` (decimal places) for quantitative values and symbolic
 * solutions. Default: `4`.
 */
export const DEFAULT_PRECISION = 4

/**
 * Holds the default `confidence` for facts, deductions, and injected subject facts.
 * Default: `1`.
 */
export const DEFAULT_CONFIDENCE = 1

/** Holds the default factor `weight` at group aggregation. Default: `1`. */
export const DEFAULT_WEIGHT = 1

/**
 * Holds the default factor / rule `priority` — evaluation order is ascending and
 * stable. Default: `0`.
 */
export const DEFAULT_PRIORITY = 0

/**
 * Holds the decimal places a derived fact's confidence is rounded to during forward
 * deductive chaining.
 *
 * @remarks
 * Fixed — unlike {@link DEFAULT_PRECISION} it is not overridable per
 * definition, so confidence products stay comparable across derivations.
 */
export const CONFIDENCE_PRECISION = 4

/**
 * Lists the binary arithmetic operations inverted uniformly using `invertLeft` / `invertRight`
 * during single-side isolation (`power` handles domain-checked exponent inversion separately;
 * non-invertible operations fail as `unsolved`).
 */
export const INVERTIBLE_OPERATIONS: ReadonlySet<MathOperation> = Object.freeze(
	new Set<MathOperation>(['add', 'subtract', 'multiply', 'divide']),
)

/** Lists the states a check, a rule, and a conclusion settle on. */
export const CHECK_STATES = ['met', 'unmet', 'unread'] as const

/** Lists the reasoning strategies. */
export const REASONINGS = ['quantitative', 'logical', 'symbolic', 'deductive'] as const

/** Names the predicate of the fact a deductive run injects for a subject field. */
export const SUBJECT_PREDICATE = 'has'

/** Names what opens the id of the fact a deductive run injects for a subject field. */
export const SUBJECT_FACT_PREFIX = 'subject:'

/** Lists why a part of a run refuses. */
export const REASON_REFUSAL_CAUSES = [
	'definition',
	'required',
	'source',
	'value',
	'operator',
	'supplied',
	'conflict',
	'order',
	'comparison',
	'depth',
	'unsolved',
	'thrown',
	'malformed',
	'unread',
	'silent',
] as const

/** Lists how a chaining reasoner walks its rules. */
export const CHAIN_STRATEGIES = ['forward', 'backward'] as const

/** Lists the math operations a transform or a symbolic operation applies. */
export const MATH_OPERATIONS = [
	'add',
	'subtract',
	'multiply',
	'divide',
	'percentage',
	'minimum',
	'maximum',
	'average',
	'power',
	'round',
	'ceil',
	'floor',
	'abs',
] as const

/** Lists how an aggregator reduces a list of numbers to one. */
export const AGGREGATIONS = ['sum', 'product', 'average', 'minimum', 'maximum'] as const

/** Lists the comparisons a check applies. */
export const COMPARISONS = [
	'equals',
	'not',
	'above',
	'below',
	'from',
	'to',
	'any',
	'none',
	'between',
	'outside',
] as const

/** Lists the connectives of a compound expression. */
export const LOGICAL_OPERATORS = ['and', 'or', 'not', 'implies', 'xor'] as const

/**
 * Holds how many objects and arrays one JSON projection walks before it drops the rest, so a
 * value sharing its sub-objects cannot unfold without end.
 */
export const PROJECTION_NODE_LIMIT = 10_000

/**
 * Holds how many connectives the published `Expression` shape may nest.
 *
 * @remarks
 * A shape refuses cycles, so the recursive guard stays the authority and this bounds what a
 * schema can say. The schema grows linearly with it.
 */
export const EXPRESSION_SHAPE_DEPTH = 8

/**
 * Holds how many operations the published `SymbolicExpression` shape may nest.
 *
 * @remarks
 * An operation has two sides, so the schema doubles with each level: about 14 KB here against
 * 56 KB at depth 6. A deeper authored expression still runs, because the guard admits it, and
 * cannot cross a boundary on `is`.
 */
export const SYMBOLIC_SHAPE_DEPTH = 4

/** Names the default `id` for an `Evaluator`. */
export const EVALUATOR_ID = 'evaluator'

/** Names the default `id` for a `Calculator`. */
export const CALCULATOR_ID = 'calculator'

/** Names the default `id` for an `Aggregator`. */
export const AGGREGATOR_ID = 'aggregator'

/** Names the default `id` for a `QuantitativeReasoner`. */
export const QUANTITATIVE_ID = 'quantitative'

/** Names the default `id` for a `LogicalReasoner`. */
export const LOGICAL_ID = 'logical'

/** Names the default `id` for a `SymbolicReasoner`. */
export const SYMBOLIC_ID = 'symbolic'

/** Names the default `id` for a `DeductiveReasoner`. */
export const DEDUCTIVE_ID = 'deductive'

/**
 * Holds the `DefinitionBuilder` entity brand — a `unique symbol` key carrying
 * `readonly true` on every `DefinitionBuilderInterface` instance.
 *
 * @remarks
 * Only `isDefinitionBuilder` (`validators.ts`) reads this key, through
 * `Reflect.get`. A module-owned `unique symbol` cannot be produced by
 * `JSON.parse` or written by any consumer that does not import this constant,
 * so plain data can never forge the brand.
 */
export const DEFINITION_BUILDER_BRAND: unique symbol = Symbol('reasons.definitionBuilder')

/**
 * Holds the `SubjectBuilder` entity brand — a `unique symbol` key carrying
 * `readonly true` on every `SubjectBuilderInterface` instance.
 *
 * @remarks
 * Only `isSubjectBuilder` (`validators.ts`) reads this key, through `Reflect.get`.
 * Distinct from {@link DEFINITION_BUILDER_BRAND}, so neither entity can ever
 * match the other's guard.
 */
export const SUBJECT_BUILDER_BRAND: unique symbol = Symbol('reasons.subjectBuilder')

/** Holds the default split-conformal miscoverage target for {@link ScoreCalibrator}. */
export const CALIBRATION_DEFAULT_ALPHA = 0.1

/** Holds the default two-sided CUSUM alarm threshold for {@link DriftMonitor}. */
export const DRIFT_MONITOR_THRESHOLD = 7

/** Holds the default two-sided CUSUM slack allowance for {@link DriftMonitor}. */
export const DRIFT_MONITOR_ALLOWANCE = 0.75

/** Holds the default Welford baseline warmup sample count for {@link DriftMonitor}. */
export const DRIFT_MONITOR_WARMUP = 30

/** Holds the frozen zero-exponent dimensionless SI vector `[0, 0, 0, 0, 0, 0, 0]`. */
export const DIMENSIONLESS_VECTOR: readonly [
	number,
	number,
	number,
	number,
	number,
	number,
	number,
] = Object.freeze([0, 0, 0, 0, 0, 0, 0])

/** Holds the default modular power exponent used to expand a `CompactHead` ASCII codebook. */
export const COMPACT_HEAD_EXPONENT = 11

/** Lists the class-score selection polarities supported by `CompactHead`. */
export const COMPACT_HEAD_POLARITIES: readonly CompactHeadPolarity[] = Object.freeze(['min', 'max'])

/** Holds the default null hypothesis rate `mu` for {@link EvidenceMonitor}. */
export const EVIDENCE_DEFAULT_BASELINE = 0.05

/** Holds the default Type-I error bound `alpha` for {@link EvidenceMonitor}. */
export const EVIDENCE_DEFAULT_ALPHA = 0.05

/** Holds the default predictable-bet fraction ceiling relative to `1 / baseline`. */
export const EVIDENCE_MAX_FRACTION = 0.95

/** Holds the default search node budget for {@link ConstraintSolver}. */
export const CONSTRAINT_NODE_LIMIT = 10000

/** Holds the maximum permitted fractional digit count for {@link PrintedDecimal}. */
export const PRINTED_DECIMAL_MAX_SCALE = 18

/** Holds the default modified-z alarm cutoff for {@link scanOutliers}. */
export const OUTLIER_DEFAULT_CUTOFF = 3.5

/** Holds the Gaussian consistency constant scaling MAD to an asymptotic standard deviation. */
export const OUTLIER_MAD_SCALE = 1.482602218505602

/** Holds the default maximum point count accepted by {@link computeRobustTrend}. */
export const TREND_POINT_LIMIT = 2_048
