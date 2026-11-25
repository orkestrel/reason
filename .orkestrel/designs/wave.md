# Design: the family's wave

One wave across `@orkestrel/reason`, `@orkestrel/qualifier`, `@orkestrel/rater`, `@orkestrel/program`, `@orkestrel/interpret`, and `@orkestrel/brief`. `@orkestrel/interpret` is the family's one owner of wording; the packages below it carry typed state and no sentence of their own. A thrown error's message, `contract`'s fault text, validation text, `trace`, and every text an author wrote stay.

## Names

The model-running sense of these words belongs to the packages that run models, so the family gives them up.

| Package | Was | Is |
| --- | --- | --- |
| reason | `Inference` and its kin; a definition's `inferences` | `Deduction`; `deductions` |
| reason | `'inferential'`, `InferentialDefinition`, and its kin | `'deductive'`, `DeductiveDefinition` |
| reason | `Transformer` and its kin | `Calculator` (`Transform`, the step, stays) |
| program | `Decision`, `DECISIONS`, `ELIGIBILITY_DECISIONS`, `decideEligibility`, `isDecision`, a result's `decision` | `Disposition`, `DISPOSITIONS`, `ELIGIBILITY_DISPOSITIONS`, `eligibilityToDisposition`, `isDisposition`, `disposition`; the `decide` event, an act, stays |
| interpret | `DecisionKey`, the `decisions` table, the `inference.*` frames, `AccountSource.inference`, and the gap part `inference` | `DispositionKey`, `dispositions`, `deduction.*`, `deduction`; the printed word `Decision:` stays, because it's a person's word |
| relation (outside this wave's order) | `Model`, `ModelInterface`, `ModelEventMap`, `manager.model()` | `Repository`, `RepositoryInterface`, `RepositoryEventMap`, `manager.repository()` |

`RangeSource` stays: renaming it would break every saved definition that names its kind.

## reason

```ts
/** Represents one check beside what it read. */
export interface CheckResult {
	readonly check: Check
	readonly state: CheckState
	readonly actual: unknown
}

export interface SourceResult {
	readonly value?: number
	readonly actual?: unknown // what the source read at its field
	readonly fallback: boolean
}

export interface FactorResult {
	readonly id: string
	readonly applied: boolean
	readonly value: number
	readonly raw?: number
	readonly actual?: unknown // absent for a static source and for a factor its checks gated out
	readonly fallback: boolean // true when the factor's fallback supplied `raw`
	readonly checks?: readonly CheckResult[]
}

export type ReasonRefusalCause =
	| 'definition' // a part is malformed or empty and could not run
	| 'required' // a required factor did not apply
	| 'source' // a lookup or range holds no entry for the value read, and no fallback
	| 'value' // a computed value is not a finite number
	| 'operator' // a check or an operation names an operator the engine does not know
	| 'supplied' // the subject holds a key a rule concludes
	| 'conflict' // a rule concluded a second value for a key
	| 'order' // a rule concluded a key that a fired rule read as closed
	| 'comparison' // a rule compares a conclusion in a way its value, or its absence, cannot answer
	| 'depth' // the derivation did not settle within the depth
	| 'unsolved' // an equation could not be solved for its target
	| 'thrown' // a part threw; `message` is the thrown error's own
	| 'malformed' // a borrowed engine's result contradicts its contract
	| 'silent' // a part failed and named no cause

export interface ReasonRefusal {
	readonly cause: ReasonRefusalCause
	readonly path?: readonly string[] // enclosing parts, outermost first: a pass, a rating line
	readonly rule?: string
	readonly group?: string
	readonly factor?: string
	readonly equation?: string
	readonly deduction?: string
	readonly index?: number // a malformed entry that has no id
	readonly key?: string // a conclusion key or an equation target
	readonly operator?: string // as authored
	readonly field?: FieldPath
	readonly actual?: unknown
	readonly depth?: number
	readonly message?: string // only with `thrown`
}

/** Represents one deduction applied once. */
export interface DeductiveStep {
	readonly fact: Fact
	readonly deduction: string
	readonly premises: readonly Fact[]
}

export interface ProofNode {
	readonly fact: Fact // was the fact's id
	readonly deduction?: string
	readonly children?: readonly ProofNode[]
	readonly depth: number
}
```

- **Every result and `SubjectAdmission`:** `refusals: readonly ReasonRefusal[]` replaces `errors`, and `success` is false exactly when `refusals` or `faults` holds an entry. A fault is never repeated as a refusal, so no site compares English again (`Qualifier.ts`, `Rater.ts`, `SymbolicReasoner.ts`).
- **The census's three leftovers:** a fault copied into `errors` goes; the audit's `Subject has N faults or more` is read from `faults.length` against the exported limit; a reasoning with no registered reasoner stays validation text.
- **`SymbolicResult.bindings`:** each variable's value before any equation solved.
- **New exports:** `REASON_REFUSAL_CAUSES`, `isReasonRefusal`, `reasonRefusalShape`, and its contract.

### The backward prover

`strategy: 'backward'` answers from the same derivation forward runs, as the logical reasoner's backward strategy already does.

1. Run the forward loop. It appends one `DeductiveStep` to a log it owns for each fact it derives.
2. The step's `premises` are the facts `computePremiseConfidence` multiplies, so one exported leaf, `findPremiseFacts(premises, index, bindings)`, serves both.
3. The goal is the earliest step, in log order, of the earliest enabled deduction, in declaration order, that has a step.
4. `derived` holds that step's fact alone. With no step, `derived` is empty, no proof is given, and the run still succeeds.
5. `proof` is built by the private recursion `#prove(fact, depth)`. A fact with no step is a leaf; a fact with a step is a node with that deduction and one child per premise fact. The build runs inside `attempt`, and a throw is a `thrown` refusal.

Cycles and duplicate answers can't occur, depth is forward's pass count, and confidence is forward's to the digit. A conclusion a stated fact holds gives no proof. A goal-directed search with backtracking was refused as the dearer method: a measured definition whose fixpoint is too slow, or doesn't settle while its goal is shallow, reopens it.

## qualifier, rater, program

```ts
// qualifier
/** Represents one slot of an authored message: the field its token names and the value read there. */
export interface MessageSlot {
	readonly field: FieldPath
	readonly actual: unknown
}
export interface Finding {
	readonly id: string
	readonly pass: string
	readonly rule: string
	readonly effect: QualificationEffect
	readonly scope?: string
	readonly state: CheckState
	readonly message?: readonly (string | MessageSlot)[] // the authored text split at its tokens
	readonly checks: readonly CheckResult[] // the rule result's own; replaces `premises`
}
export interface Derivation {
	readonly id: string
	readonly value: number
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
}
// QualificationResult: `refusals` replaces `errors`; a pass's refusals carry `path: [pass.id]`.

// rater
export interface WorksheetFactor {
	readonly id: string
	readonly name?: string
	readonly description?: string
	readonly applied: boolean
	readonly value?: number
	readonly raw?: number
	readonly actual?: unknown
	readonly fallback: boolean
	readonly checks: readonly CheckResult[] // replaces `evidence`
}
// Step loses `expression`. Worksheet and RatingResult: `refusals` replaces `errors`; a line's carry `path: [line.id]`.

// program
export interface Determination {
	readonly id: string
	readonly effect: ProgramEffect
	readonly state: CheckState
	readonly scope?: string
	readonly message?: readonly (string | MessageSlot)[]
	readonly checks: readonly CheckResult[]
}
// ProgramResult and AggregateResult: `refusals` replaces `errors`. A refusal's path opens with the part:
// 'qualification', 'rating', 'authority', or 'aggregate'.
```

| Package | Leaves | Migration line |
| --- | --- | --- |
| reason | `errors`, `CheckResult.field`, `CheckResult.error`, the old names | read `refusals`; read `result.check.field`; a proof node's `fact` is the fact |
| qualifier | `Premise`, `renderComparison`, `renderValue`, `renderPremise`, `interpolateMessage`, `checkToPremise`, `ruleToPremises`, the `labels` option; `splitMessage(template, subject)` arrives | read `finding.checks`; hand the result to interpret's `narrate`; put labels in interpret's glossary |
| rater | `Evidence`, `buildEvidence`, `buildEvidenceRows`, `Step.expression`, the `labels` option | read `factor.checks`, `raw`, `actual`, `fallback` |
| program | the `labels` options, filled messages, the `Decision` names | read `determination.checks`; tell the authority's refusals by `path[0]` |
| interpret | `FamilyPremise`, the `possible` wording, the old names | pass the new results unchanged; a refusal's cause is worded |
| brief | nothing of its own | follow the releases |

## Messages with slots

| Hop | Holds | Does |
| --- | --- | --- |
| Definition | `ruling.message`, `notice.message`, an authority rule's `description`, with `{{ path }}` tokens | authored |
| qualifier | `splitMessage` over `MESSAGE_TOKEN`, against the subject the pass read | splits at each token and resolves the raw value; formats nothing |
| program | qualifier's `splitMessage` | the same, for notices and limits |
| Result | `message: readonly (string \| MessageSlot)[]` | carries text and raw values |
| interpret | each string as it stands, each slot through `value(field, actual)` | formats in the field's unit, and prints the `missing` word for an absent value |

qualifier owns the token grammar, and interpret never parses a message. A guide prints only a message that holds no slot.

## interpret

The shapes follow the family's: `FamilySlot`, `FamilyFinding.checks` and `FamilyWorksheetFactor.checks` as reason's `CheckResult[]`, `refusals` on each `Family*Result`, and `raw`, `actual`, and `fallback` on a worksheet factor. `Lexicon` gains `causes: Readonly<Record<ReasonRefusalCause, string>>`, `NarratorInterface` gains `explain(refusal: ReasonRefusal): string`, and `fact.possible`, `fact.some`, and `supported through` go. A refusal names its cause, a worksheet names the value a lookup read, and a program's limits print whenever no refusal's path opens with `authority`.

### Continuing

`interpret(text, { previous })`, `amend(interpretation, { entities, removed })`, `isAccount` with its shape and contract, `isAmendment` with its shape and contract, and `mergeGlossary`. Left out, each with what reopens it: what changed between two accounts, worded (kept ready on the user's word of 2026-11-25, until interpret is in use); copy-on-write helpers over an account's lines (a consumer that composes documents from accounts); merging two interpretations and carrying across recipes (a real pair of recipes where a user repeats a value); accounts in the context (a consumer asking what was said about a subject across turns); adding words to a live narrator (fixed words keep an account reproducible).

## Truth

| # | Rule | Proof |
| --- | --- | --- |
| B1 | A backward run's fact is one forward derives, with the same terms and confidence | seeded differential over generated definitions, stated facts kept ground; mutation: instantiate premises under the conclusion's bindings alone |
| B2 | Each proof node's fact follows from its children through its deduction, and its confidence is their product times the deduction's | a test walker re-derives every node with `matchFacts` and `instantiateFact`; mutation: swap two children |
| B3 | `success` is false exactly when `refusals` or `faults` holds an entry | every fixture result |
| B4 | Every refused run names a cause, and every cause occurs | one fixture for each member of `REASON_REFUSAL_CAUSES`; a removed cause fails the sweep |
| T25 | Every refusal cause has a word, and its sentence states only what the refusal holds | T11's sweep over `REASON_REFUSAL_CAUSES`; real refused runs of each engine |
| T26 | A slot prints the value its finding carries, in its field's unit, and only for a met finding | a real qualifier run; changing one `actual` changes only its slot |
| T27 | A proof's lines are the tree's own facts, each inner line naming its deduction | a real backward run; no text holds `possible` |
| T28–T31 | interpret's continuation (`interpret`'s own design) | as that unit proves them |

### The ownership proof

In each of reason, qualifier, rater, and program, `tests/src/core/integration.test.ts` runs a passing fixture and one refused fixture for each cause the package emits, collects every string in each result outside `trace`, and finds each in the definition, the subject, a field path's segments, a closed vocabulary the package exports or imports, a `faults` or `repairs` entry, or a `thrown` refusal's `message` (asserted equal to the error thrown). The barrel exports no name opening with `render` or `interpolate`. The mutation restores one removed sentence: a pushed sentence in reason, the `pass.id: ` prefix in qualifier, `Step.expression` in rater, and the "failed and said nothing" sentence in program.

## Risks

- A proof unfolds a shared sub-proof once per use, so a tree can outgrow its log.
- `DeductionJoin` merges a stated fact's own variables into the bindings. It's older than this wave, so B1's generator keeps stated facts ground.
- A refusal's `actual` is `unknown`, so each JSON projection must project it.
