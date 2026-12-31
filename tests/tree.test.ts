import { describe, expect, it } from 'vitest'
import {
	appendMatrixConflict,
	collectMatrixOwed,
	dropMatrixRow,
	executeScenarios,
	renderMatrixOwed,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixConflicts,
	scanMatrixIdle,
	scanMatrixReason,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { REASONINGS } from '@src/core'
import {
	assertReasonState,
	buildReasonScenarios,
	collectConformalCeilingCases,
	collectDriftMonitorCases,
	collectReasonCases,
	collectRobustStatsCases,
	CONFORMAL_CEILING_ALPHAS,
	CONFORMAL_CEILING_NEGATIVES,
	CONFORMAL_CEILING_POINTS,
	CONFORMAL_CEILING_RELATIONS,
	CONFORMAL_CEILING_SPOKEN,
	CONFORMAL_CEILING_SUBJECTS,
	CONFORMAL_CEILING_TIES,
	createRealMatrixReasonEngine,
	createReasonScenarioContext,
	DRIFT_MONITOR_EVENTS,
	DRIFT_MONITOR_EXCURSIONS,
	DRIFT_MONITOR_INPUTS,
	DRIFT_MONITOR_PHASES,
	DRIFT_MONITOR_SPOKEN,
	DRIFT_MONITOR_SUBJECTS,
	readConformalCeilingMatrix,
	readDriftMonitorMatrix,
	readReasonMatrix,
	readRobustStatsMatrix,
	REASON_ADMISSIONS,
	REASON_BOOLEANS,
	REASON_DEFINITIONS,
	REASON_EVENTS_LIST,
	REASON_GUARDS,
	REASON_PRESENCE,
	REASON_SPOKEN,
	REASON_STATES,
	REASON_SUBJECTS,
	ROBUST_STATS_EXCURSIONS,
	ROBUST_STATS_FLOORS,
	ROBUST_STATS_INPUTS,
	ROBUST_STATS_LENGTHS,
	ROBUST_STATS_MADS,
	ROBUST_STATS_OPTIONS,
	ROBUST_STATS_SPOKEN,
	ROBUST_STATS_SUBJECTS,
	toFlatConformalCeilingSubject,
	toFlatDriftMonitorSubject,
	toFlatReasonSubject,
	toFlatRobustStatsSubject,
} from './setupServer.js'

describe('reason decision and transition matrix', () => {
	it('holds sound structure and zero pairwise conflicts across ruled and today views', () => {
		const matrix = readReasonMatrix()

		expect(matrix.findings).toEqual([])
		expect(scanMatrixConflicts(matrix.rows, 'ruled')).toEqual([])
		expect(scanMatrixConflicts(matrix.rows, 'today')).toEqual([])
		expect(scanMatrix(matrix)).toEqual([])
	})

	it('carries zero owed matrix rows', () => {
		const matrix = readReasonMatrix()
		const owed = collectMatrixOwed([matrix])

		expect(owed).toEqual([])
		expect(renderMatrixOwed(owed)).toBe('')
	})

	it('proves state-transition completeness, determinism, terminal immutability, reachability, and sink freedom', () => {
		const matrix = readReasonMatrix()

		expect(
			scanMatrixTransitions(matrix, {
				states: REASON_STATES,
				events: REASON_EVENTS_LIST,
				initial: ['active'],
				terminal: ['destroyed'],
				guards: REASON_GUARDS,
				time: 'ruled',
			}),
		).toEqual([])
		expect(
			scanMatrixTransitions(matrix, {
				states: REASON_STATES,
				events: REASON_EVENTS_LIST,
				initial: ['active'],
				terminal: ['destroyed'],
				guards: REASON_GUARDS,
				time: 'today',
			}),
		).toEqual([])
	})

	it('covers every declared catalog value across all condition columns', () => {
		const matrix = readReasonMatrix()

		expect(scanMatrixUnlisted(matrix, 'from', REASON_STATES)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'event', REASON_EVENTS_LIST)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'reasoning', REASONINGS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'registered', REASON_PRESENCE)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'definition', REASON_DEFINITIONS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'bail', REASON_BOOLEANS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'validate', REASON_BOOLEANS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'admission', REASON_ADMISSIONS)).toEqual([])
	})

	it('matches every real Reason, Evaluator, SubjectDoor, and SymbolicState observation across 3840 subjects', () => {
		const matrix = readReasonMatrix()
		const cases = collectReasonCases()

		expect(cases).toHaveLength(3840)
		expect(scanMatrixCases(matrix, cases, 'today')).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'ruled')).toEqual([])
	})

	it(
		'verifies full rule parity via scanMatrixReason against real createReason and createLogicalReasoner',
		{ timeout: 30_000 },
		() => {
			const matrix = readReasonMatrix()
			const subjects = REASON_SUBJECTS.map(toFlatReasonSubject)
			const engine = createRealMatrixReasonEngine()

			expect(scanMatrixReason(matrix, subjects, engine, 'today')).toEqual([])
			expect(scanMatrixReason(matrix, subjects, engine, 'ruled')).toEqual([])
			engine.destroy()
		},
	)

	it('answers every required outcome key for every real subject', () => {
		const matrix = readReasonMatrix()
		const subjects = REASON_SUBJECTS.map(toFlatReasonSubject)

		expect(scanMatrixSilent(matrix, subjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'registry', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'verdict', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'evaluation', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'door', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'symbolicState', 'today')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'errorCode', 'today')).toEqual([])
	})

	it('reaches every active matrix row with real subjects', () => {
		const matrix = readReasonMatrix()
		const subjects = REASON_SUBJECTS.map(toFlatReasonSubject)

		expect(scanMatrixIdle(matrix, subjects, 'today')).toEqual([])
		expect(scanMatrixIdle(matrix, subjects, 'ruled')).toEqual([])
	})

	it('grounds every domain concept in why prose with its condition column', () => {
		const matrix = readReasonMatrix()

		expect(scanMatrixSpoken(matrix, REASON_SPOKEN)).toEqual([])
	})

	it('executes sequential StateScenario doors against fresh real Reason engines', async () => {
		await expect(
			executeScenarios(buildReasonScenarios(), createReasonScenarioContext),
		).resolves.toBeUndefined()
	})
})

describe('planted negative controls', () => {
	it('catches a planted pairwise conflict via scanMatrix and scanMatrixConflicts', () => {
		const matrix = readReasonMatrix()
		const conflicted = appendMatrixConflict(matrix, 'reason-1', 'to', 'destroyed')

		expect(scanMatrixConflicts(conflicted.rows, 'ruled').map((finding) => finding.rule)).toContain(
			'conflict',
		)
		expect(scanMatrix(conflicted).map((finding) => finding.rule)).toContain('conflict')
	})

	it('catches a planted missing transition cell via scanMatrixTransitions', () => {
		const matrix = readReasonMatrix()
		const missing = dropMatrixRow(matrix, 'reason-7')

		expect(
			scanMatrixTransitions(missing, {
				states: REASON_STATES,
				events: REASON_EVENTS_LIST,
				initial: ['active'],
				terminal: ['destroyed'],
				guards: REASON_GUARDS,
			}).length,
		).toBeGreaterThan(0)
	})

	it('catches a planted unreachable state and non-terminal sink via scanMatrixTransitions', () => {
		const matrix = readReasonMatrix()
		const findings = scanMatrixTransitions(matrix, {
			states: [...REASON_STATES, 'suspended'],
			events: REASON_EVENTS_LIST,
			initial: ['active'],
			terminal: [],
			guards: REASON_GUARDS,
		})

		expect(findings.some((finding) => finding.detail.includes('unreachable'))).toBe(true)
		expect(findings.some((finding) => finding.detail.includes('no outgoing exit'))).toBe(true)
	})

	it('catches a planted illegal terminal exit via scanMatrixTransitions', () => {
		const matrix = readReasonMatrix()
		const exiting = replaceMatrixOutcome(matrix, 'reason-7', 'to', 'active')

		expect(
			scanMatrixTransitions(exiting, {
				states: REASON_STATES,
				events: REASON_EVENTS_LIST,
				initial: ['active'],
				terminal: ['destroyed'],
				guards: REASON_GUARDS,
			}).some((finding) => finding.detail.includes('terminal state transitions to active')),
		).toBe(true)
	})

	it('catches an unlisted catalog value via scanMatrixUnlisted', () => {
		const matrix = readReasonMatrix()

		expect(scanMatrixUnlisted(matrix, 'event', [...REASON_EVENTS_LIST, 'pause'])).toHaveLength(1)
	})

	it('catches an outcome mismatch and an uncovered subject via scanMatrixCases', () => {
		const matrix = readReasonMatrix()
		const [first] = collectReasonCases()
		if (first === undefined) throw new Error('Expected at least one reason case')
		const mismatched = [{ ...first, observed: { ...first.observed, to: 'destroyed' } }]
		const uncovered = [{ ...first, subject: { ...first.subject, event: 'unknown' } }]

		expect(scanMatrixCases(matrix, mismatched, 'today').length).toBeGreaterThan(0)
		expect(scanMatrixCases(matrix, uncovered, 'today').length).toBeGreaterThan(0)
	})

	it('catches invalid definitions and evaluation mismatches via scanMatrixReason', () => {
		const matrix = readReasonMatrix()
		const noPremises = replaceMatrixRow(matrix, 'reason-1', (row) => ({
			...row,
			checks: [
				...row.checks.filter((check) => check.field !== 'reasoning'),
				{ field: 'reasoning', comparison: 'equals', value: 'unreachable' },
			],
		}))
		const emptyChecks = replaceMatrixRow(matrix, 'reason-1', (row) => ({ ...row, checks: [] }))
		const engine = createRealMatrixReasonEngine()
		const [sample] = REASON_SUBJECTS.map(toFlatReasonSubject)
		if (sample === undefined) throw new Error('Expected at least one reason subject')

		expect(scanMatrixReason(emptyChecks, [sample], engine).length).toBeGreaterThan(0)
		expect(
			scanMatrixReason(noPremises, [{ ...sample, to: 'active' }], engine).length,
		).toBeGreaterThan(0)
		engine.destroy()
	})

	it('catches an unanswered outcome key via scanMatrixSilent', () => {
		const matrix = readReasonMatrix()
		const silent = replaceMatrixRow(matrix, 'reason-1', (row) => ({
			...row,
			outcomes: row.outcomes.filter((outcome) => outcome.key !== 'verdict'),
		}))
		const subjects = REASON_SUBJECTS.map(toFlatReasonSubject)

		expect(scanMatrixSilent(silent, subjects, 'verdict', 'today').length).toBeGreaterThan(0)
	})

	it('catches an unreached dead row via scanMatrixIdle', () => {
		const matrix = readReasonMatrix()
		const dead = replaceMatrixRow(matrix, 'reason-1', (row) => ({
			...row,
			checks: [
				...row.checks.filter((check) => check.field !== 'reasoning'),
				{ field: 'reasoning', comparison: 'equals', value: 'unreachable' },
			],
		}))
		const subjects = REASON_SUBJECTS.map(toFlatReasonSubject)

		expect(scanMatrixIdle(dead, subjects, 'today')).toHaveLength(1)
	})

	it('catches ungrounded prose via scanMatrixSpoken', () => {
		const matrix = readReasonMatrix()
		const ungrounded = replaceMatrixWhy(
			matrix,
			'reason-1',
			'Registering ignores bail without checking it.',
		)

		expect(scanMatrixSpoken(ungrounded, REASON_SPOKEN)).toHaveLength(1)
	})

	it('collects planted owed rows via collectMatrixOwed', () => {
		const matrix = readReasonMatrix()
		const owed = collectMatrixOwed([
			replaceMatrixRow(matrix, 'reason-1', (row) => ({
				...row,
				state: 'owed',
				unit: 'next',
				today: 'active',
			})),
		])

		expect(owed).toEqual([{ unit: 'next', ids: ['reason-1'] }])
		expect(renderMatrixOwed(owed)).toBe('owed next: 1 rows, reason-1')
	})

	it('rejects a state expectation mismatch cleanly via assertReasonState', () => {
		const context = createReasonScenarioContext()

		expect(() => assertReasonState(context, 'destroyed')).toThrow(
			'Expected Reason state destroyed, observed active',
		)
		context.engine.destroy()
	})
})

describe('DriftMonitor decision matrix', () => {
	it('passes structure, catalogs, live cases, silent/idle/spoken checks, and @orkestrel/reason parity', () => {
		const matrix = readDriftMonitorMatrix()
		const cases = collectDriftMonitorCases()
		const subjects = DRIFT_MONITOR_SUBJECTS.map(toFlatDriftMonitorSubject)
		const engine = createRealMatrixReasonEngine()

		expect(matrix.findings).toEqual([])
		expect(scanMatrixConflicts(matrix.rows, 'ruled')).toEqual([])
		expect(scanMatrix(matrix)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'phase', DRIFT_MONITOR_PHASES)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'event', DRIFT_MONITOR_EVENTS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'input', DRIFT_MONITOR_INPUTS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'excursion', DRIFT_MONITOR_EXCURSIONS)).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'to', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'baseline', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'status', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'errorCode', 'ruled')).toEqual([])
		expect(scanMatrixIdle(matrix, subjects, 'ruled')).toEqual([])
		expect(scanMatrixSpoken(matrix, DRIFT_MONITOR_SPOKEN)).toEqual([])
		expect(scanMatrixReason(matrix, subjects, engine, 'ruled')).toEqual([])
		engine.destroy()
	})

	it('catches all 5 planted negative controls on driftMonitor.md', () => {
		const matrix = readDriftMonitorMatrix()
		const cases = collectDriftMonitorCases()
		const subjects = DRIFT_MONITOR_SUBJECTS.map(toFlatDriftMonitorSubject)

		expect(
			scanMatrix(appendMatrixConflict(matrix, 'driftMonitor-1', 'to', 'shifted')).length,
		).toBeGreaterThan(0)
		expect(scanMatrixUnlisted(matrix, 'event', [...DRIFT_MONITOR_EVENTS, 'pause'])).toHaveLength(1)
		expect(scanMatrixIdle(matrix, subjects.slice(0, 3), 'ruled').length).toBeGreaterThan(0)
		expect(
			scanMatrixSpoken(
				replaceMatrixWhy(
					matrix,
					'driftMonitor-10',
					'Mentions warmupEnd without checking excursion.',
				),
				DRIFT_MONITOR_SPOKEN,
			).length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixCases(dropMatrixRow(matrix, 'driftMonitor-5'), cases, 'ruled').length,
		).toBeGreaterThan(0)
	})
})

describe('robustStats decision matrix', () => {
	it('passes structure, catalogs, live cases, silent/idle/spoken checks, and @orkestrel/reason parity', () => {
		const matrix = readRobustStatsMatrix()
		const cases = collectRobustStatsCases()
		const subjects = ROBUST_STATS_SUBJECTS.map(toFlatRobustStatsSubject)
		const engine = createRealMatrixReasonEngine()

		expect(matrix.findings).toEqual([])
		expect(scanMatrixConflicts(matrix.rows, 'ruled')).toEqual([])
		expect(scanMatrix(matrix)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'input', ROBUST_STATS_INPUTS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'options', ROBUST_STATS_OPTIONS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'length', ROBUST_STATS_LENGTHS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'mad', ROBUST_STATS_MADS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'floor', ROBUST_STATS_FLOORS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'excursion', ROBUST_STATS_EXCURSIONS)).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'outcome', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'spread', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'flagged', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'errorCode', 'ruled')).toEqual([])
		expect(scanMatrixIdle(matrix, subjects, 'ruled')).toEqual([])
		expect(scanMatrixSpoken(matrix, ROBUST_STATS_SPOKEN)).toEqual([])
		expect(scanMatrixReason(matrix, subjects, engine, 'ruled')).toEqual([])
		engine.destroy()
	})

	it('catches all 5 planted negative controls on robustStats.md', () => {
		const matrix = readRobustStatsMatrix()
		const cases = collectRobustStatsCases()
		const subjects = ROBUST_STATS_SUBJECTS.map(toFlatRobustStatsSubject)

		expect(
			scanMatrix(appendMatrixConflict(matrix, 'robustStats-4', 'outcome', 'scored')).length,
		).toBeGreaterThan(0)
		expect(scanMatrixUnlisted(matrix, 'floor', [...ROBUST_STATS_FLOORS, 'auto'])).toHaveLength(1)
		expect(scanMatrixIdle(matrix, subjects.slice(0, 3), 'ruled').length).toBeGreaterThan(0)
		expect(
			scanMatrixSpoken(
				replaceMatrixWhy(matrix, 'robustStats-1', 'Mentions above without checking excursion.'),
				ROBUST_STATS_SPOKEN,
			).length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixCases(dropMatrixRow(matrix, 'robustStats-8'), cases, 'ruled').length,
		).toBeGreaterThan(0)
	})
})

describe('conformalCeiling decision matrix', () => {
	it('passes structure, catalogs, live cases, silent/idle/spoken checks, and @orkestrel/reason parity', () => {
		const matrix = readConformalCeilingMatrix()
		const cases = collectConformalCeilingCases()
		const subjects = CONFORMAL_CEILING_SUBJECTS.map(toFlatConformalCeilingSubject)
		const engine = createRealMatrixReasonEngine()

		expect(matrix.findings).toEqual([])
		expect(scanMatrixConflicts(matrix.rows, 'ruled')).toEqual([])
		expect(scanMatrix(matrix)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'points', CONFORMAL_CEILING_POINTS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'alpha', CONFORMAL_CEILING_ALPHAS)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'negatives', CONFORMAL_CEILING_NEGATIVES)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'ties', CONFORMAL_CEILING_TIES)).toEqual([])
		expect(scanMatrixUnlisted(matrix, 'relation', CONFORMAL_CEILING_RELATIONS)).toEqual([])
		expect(scanMatrixCases(matrix, cases, 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'ceiling', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'decision', 'ruled')).toEqual([])
		expect(scanMatrixSilent(matrix, subjects, 'errorCode', 'ruled')).toEqual([])
		expect(scanMatrixIdle(matrix, subjects, 'ruled')).toEqual([])
		expect(scanMatrixSpoken(matrix, CONFORMAL_CEILING_SPOKEN)).toEqual([])
		expect(scanMatrixReason(matrix, subjects, engine, 'ruled')).toEqual([])
		engine.destroy()
	})

	it('catches all 5 planted negative controls on conformalCeiling.md', () => {
		const matrix = readConformalCeilingMatrix()
		const cases = collectConformalCeilingCases()
		const subjects = CONFORMAL_CEILING_SUBJECTS.map(toFlatConformalCeilingSubject)

		expect(
			scanMatrix(appendMatrixConflict(matrix, 'conformalCeiling-6', 'decision', 'admit')).length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixUnlisted(matrix, 'negatives', [...CONFORMAL_CEILING_NEGATIVES, 'clamped']),
		).toHaveLength(1)
		expect(scanMatrixIdle(matrix, subjects.slice(0, 3), 'ruled').length).toBeGreaterThan(0)
		expect(
			scanMatrixSpoken(
				replaceMatrixWhy(matrix, 'conformalCeiling-1', 'Mentions above without checking relation.'),
				CONFORMAL_CEILING_SPOKEN,
			).length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixCases(dropMatrixRow(matrix, 'conformalCeiling-7'), cases, 'ruled').length,
		).toBeGreaterThan(0)
	})
})
