import type { AuditFault, ContractInterface, ContractShape } from '@orkestrel/contract'
import type { ReasonRefusal, Subject, SubjectAdmission, SubjectDoorInterface } from './types.js'
import {
	attempt,
	createContract,
	errorToMessage,
	isRecord,
	isSuccess,
	repairValue,
} from '@orkestrel/contract'
import { findFilledPaths, matchesFrozenTree } from './helpers.js'

/**
 * Admits a subject through a definition's shape before any reasoner reads it.
 *
 * @remarks
 * Uses `repairValue` to repair a lossless leaf and to refuse undeclared keys, ambiguous unions,
 * truncated audits, and lossy repairs. Reports accepted repairs and filled defaults beside the
 * admitted subject. Compiles one contract per shape identity. A malformed shape or untrusted
 * subject refuses without throwing.
 *
 * @example
 * ```ts
 * import { numberShape, objectShape } from '@orkestrel/contract'
 * import { SubjectDoor } from '@orkestrel/reason'
 *
 * const door = new SubjectDoor()
 * const shape = objectShape({ age: numberShape() })
 * door.admit({ age: '30' }, shape).subject // { age: 30 }
 * door.admit({ age: '30.0' }, shape).subject // undefined — the repair would lose the text
 * door.admit({ age: 30, agee: 1 }, shape).faults // [{ reason: 'extra', path: ['agee'] }]
 * ```
 */
export class SubjectDoor implements SubjectDoorInterface {
	readonly #contracts = new WeakMap<ContractShape, ContractInterface<unknown>>()

	admit(subject: Subject, shape?: ContractShape): SubjectAdmission {
		if (shape === undefined) {
			return { subject, faults: [], repairs: [], defaulted: [], refusals: [] }
		}
		const outcome = attempt(() => this.#read(subject, shape))
		if (isSuccess(outcome)) return outcome.value
		return this.#refuse([], [{ cause: 'thrown', message: errorToMessage(outcome.error) }])
	}

	#read(subject: Subject, shape: ContractShape): SubjectAdmission {
		const contract = this.#compile(shape)
		const admitted = repairValue(contract, subject)
		if (!isSuccess(admitted)) {
			const { cause, faults } = admitted.error
			if (cause !== undefined) throw cause
			return this.#refuse(faults, faults.length > 0 ? [] : [{ cause: 'definition' }])
		}
		const { value: parsed, repairs } = admitted.value
		// A shape that does not describe a record.
		if (!isRecord(parsed)) return this.#refuse([], [{ cause: 'definition' }])
		return {
			subject: parsed,
			faults: [],
			repairs,
			defaulted: findFilledPaths(subject, parsed),
			refusals: [],
		}
	}

	#compile(shape: ContractShape): ContractInterface<unknown> {
		const known = this.#contracts.get(shape)
		if (known !== undefined) return known
		const contract = createContract(shape)
		if (matchesFrozenTree(shape)) this.#contracts.set(shape, contract)
		return contract
	}

	#refuse(faults: readonly AuditFault[], refusals: readonly ReasonRefusal[]): SubjectAdmission {
		return { faults, repairs: [], defaulted: [], refusals }
	}
}
