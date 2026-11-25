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
	readonly checks?: readonly CheckResult[] // present whenever the factor declared checks and they ran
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
	| 'malformed' // an injected or borrowed part's result contradicts its contract
	| 'silent' // a part failed and named no cause; the packages above reason emit it
	| 'unread' // a part could not read a value the run itself supplies; the packages above reason emit it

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

/** Represents one deduction applied once: the fact it derived and the fact each premise matched, in premise order. */
export interface DeductiveStep {
	readonly fact: Fact
	readonly deduction: string
	readonly premises: readonly Fact[]
}

// DeductiveResult; ProofNode and isProofNode leave
readonly proof?: readonly DeductiveStep[] // the goal's step and each step it rests on, in derivation order, each once, the goal last

// helpers.ts
export function matchFacts(
	pattern: Fact,
	candidate: Fact,
	bindings?: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined // the bindings extended; a variable is read in the pattern alone
```

- **Every result and `SubjectAdmission`:** `refusals: readonly ReasonRefusal[]` replaces `errors`, and `success` is false exactly when `refusals` or `faults` holds an entry. A fault is never repeated as a refusal, so no site compares English again (`Qualifier.ts`, `Rater.ts`, `SymbolicReasoner.ts`).
- **The census's three leftovers:** a fault copied into `errors` goes; the audit's `Subject has N faults or more` is read from `faults.length` against the exported limit; a reasoning with no registered reasoner stays validation text.
- **`SymbolicResult.bindings`:** each variable's value before any equation solved.
- **Malformed parts:** each part is guarded before it runs. A part that isn't its shape (a fact, a premise, or a conclusion with no terms, an equation with no side or an unknown form, a lookup with no table, a null factor, factors that aren't an array) is a `definition` refusal with its id or `index`, and never a throw or a silent drop. One containment for each part is the backstop, and reports `thrown` for a part that passed its guard.
- **An injected evaluator:** a batch of the wrong length, or a result with no state, is a `malformed` refusal with its factor and group; a throw is `thrown`, in the quantitative and the logical reasoner alike.
- **What a refusal's members hold:** a factor's refusal carries its `group`; a variable that is another equation's target goes in `key`, and `field` holds a subject's field path only; an unknown transform is `operator`. An unbound variable that is no target is a fault and never a refusal.
- **Projection:** `refusals` on each result, each step, and each fact get a JSON projection budget of their own.
- **New exports:** `REASON_REFUSAL_CAUSES`, `isReasonRefusal`, `reasonRefusalShape`, and its contract.

### The backward prover

`strategy: 'backward'` answers from the same derivation forward runs, as the logical reasoner's backward strategy already does.

1. Run the forward loop. It appends one `DeductiveStep` to a log it owns for each fact it derives.
2. Matching is one way: a variable is read in the pattern alone, and a `?` string in a stated, subject, or derived fact is a constant, which `validate` warns of in a stated fact. A premise is matched under the bindings so far and never instantiated first, or a bound `?` string would read as a variable again. Both comparisons go through `equalValues`, the equality dedupe uses. One exported leaf, `findPremiseFacts(premises, index, bindings)`, gives the earliest fact each premise matches; `DeductionJoin`, the step's `premises`, and the confidence all use it.
3. The goal is the earliest step, in log order, of the earliest enabled deduction, in declaration order, that has a step.
4. `derived` holds that step's fact alone. With no step, `derived` is empty, no proof is given, and the run still succeeds.
5. `proof` is the goal's step and each step it rests on, collected in one backward pass over the log under the identity ledger dedupe uses. A premise no step derives is a stated or subject fact. Nothing recurses, so no proof outgrows its guard, its projection, the stack, or memory.

Cycles and duplicate answers can't occur, depth is forward's pass count, and confidence is forward's to the digit. Backward answers what forward does: a deduction without premises refuses, a chain that needs more passes than its depth refuses with `depth`, and a refused run keeps the fact and the proof it reached. A conclusion a stated fact holds gives no proof. A goal-directed search with backtracking was refused as the dearer method: a measured definition whose fixpoint is too slow, or doesn't settle while its goal is shallow, reopens it.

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
	readonly message?: ReadonlyArray<string | MessageSlot> // the authored text split at its tokens, no part empty
	readonly checks: readonly CheckResult[] // the rule result's own, empty for a rule that never ran; replaces `premises`
}
export interface Derivation {
	readonly id: string
	readonly value: number
	readonly success: boolean
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[] // the engine's own, with no path of this package's
	readonly faults: readonly AuditFault[] // the pass's own, before expansion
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
	readonly checks: readonly CheckResult[] // empty for a factor that never ran; replaces `evidence`
}
// Step loses `expression`. Worksheet and RatingResult: `refusals` replaces `errors`. A worksheet's are the
// engine's own; the result's carry `path: [line.id, ...path]`.

// program
export interface Determination {
	readonly id: string
	readonly effect: ProgramEffect
	readonly state: CheckState
	readonly scope?: string
	readonly message?: ReadonlyArray<string | MessageSlot>
	readonly checks: readonly CheckResult[]
}
// ProgramResult and AggregateResult: `refusals` replaces `errors`. A refusal's path opens with the part, a member
// of PROGRAM_PARTS: 'qualification', 'rating', 'authority', or 'aggregate'. An authority, a gate, or a factor
// that reads the run's own projection (`outcome.*`, `aggregate.*`) and finds nothing is `unread`.
```

Each package checks what the part below it answers, and fails closed. A wrong `reasoning`, a success beside a refusal, a fault, an unread or omitted enabled rule, or a value that isn't finite, and an authority's `met` rule its definition doesn't hold, are each `malformed`; a part that fails and names nothing is `silent`, checked for each part. reason exports `projectRefusal` beside `projectCheck`, and one leaf that copies refusals with a part's id opening each path; qualifier exports its slot's guard, shape, and projection.

| Package | Leaves | Migration line |
| --- | --- | --- |
| reason | `errors`, `CheckResult.field`, `CheckResult.error`, `ProofNode`, `isProofNode`, the old names | read `refusals`; read `result.check.field`; a proof is its steps; a `?` string in a stated or subject fact is a constant |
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

The shapes follow the family's: `FamilySlot`, `FamilyFinding.checks` and `FamilyWorksheetFactor.checks` as reason's `CheckResult[]`, `refusals` on each `Family*Result`, and `raw`, `actual`, and `fallback` on a worksheet factor. `Lexicon` gains `causes: Readonly<Record<ReasonRefusalCause, string>>`, `NarratorInterface` gains `explain(refusal: ReasonRefusal): string`, and `fact.possible`, `fact.some`, and `supported through` go. A refusal names its cause, a worksheet names the value a lookup read, and a program's limits print whenever no refusal's path opens with `authority`. A factor that didn't apply reads as gated out when one of its checks isn't `met`, and otherwise as having found no value; `findSubjectKey` and `matchesUnboundFact` follow one-way matching.

### Continuing

`interpret(text, { previous })`, `amend(interpretation, { entities, removed })`, `isAccount` with its shape and contract, `isAmendment` with its shape and contract, and `mergeGlossary`. Left out, each with what reopens it: what changed between two accounts, worded (kept ready on the user's word of 2026-11-25, until interpret is in use); copy-on-write helpers over an account's lines (a consumer that composes documents from accounts); merging two interpretations and carrying across recipes (a real pair of recipes where a user repeats a value); accounts in the context (a consumer asking what was said about a subject across turns); adding words to a live narrator (fixed words keep an account reproducible).

## Truth

| # | Rule | Proof |
| --- | --- | --- |
| B1 | A backward run's fact is one forward derives, with the same terms and confidence | seeded differential over generated definitions, `?` strings in stated facts and subjects included; mutation: instantiate premises under the conclusion's bindings alone |
| B2 | Each step's fact follows from its premises through its deduction, its confidence is their product times the deduction's, each premise is a stated or subject fact or an earlier step's fact, and the goal's step is last | a test walker re-derives every step with `matchFacts` and `instantiateFact`; mutations: swap two premises, and leave out a step the goal rests on |
| B3 | `success` is false exactly when `refusals` or `faults` holds an entry | every fixture result |
| B4 | Every refused run names a cause, and every cause reason emits occurs | one fixture for each, under an exhaustive record that names each cause's emitter |
| B5 | A `?` string in a stated, subject, or derived fact is a constant | the subject `{ role: '?x' }` against `has('role', 'admin')` derives nothing, with a second premise that reads the bound value; mutation: instantiate before matching |
| T25 | Every refusal cause has a word, and its sentence states only what the refusal holds | T11's sweep over `REASON_REFUSAL_CAUSES`; real refused runs of each engine |
| T26 | A slot prints the value its finding carries, in its field's unit, and only for a met finding | a real qualifier run; changing one `actual` changes only its slot |
| T27 | A proof's lines are its steps, in order, each naming its deduction, the last stating the result's fact | a real backward run; no text holds `possible` |
| T28–T31 | interpret's continuation (`interpret`'s own design) | as that unit proves them |

### The ownership proof

In each of reason, qualifier, rater, and program, `tests/src/core/integration.test.ts` runs a passing fixture and one refused fixture for each cause the package emits, collects every string in each result outside `trace`, and finds each in the definition, the subject, a field path's segments, a closed vocabulary the package exports or imports, a `faults` or `repairs` entry, or a `thrown` refusal's `message` (asserted equal to the error thrown). The barrel exports no name opening with `render` or `interpolate`. The mutation restores one removed sentence: a pushed sentence in reason, the `pass.id: ` prefix in qualifier, `Step.expression` in rater, and the "failed and said nothing" sentence in program.

## Risks

- One-way matching takes away a stated universal fact, such as `likes(?x, pizza)`. No definition in any checkout states one, and an author writes it as a deduction over a domain predicate.
- A refusal's `actual` is `unknown`, so each JSON projection must project it.
