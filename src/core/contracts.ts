import type { ContractInterface } from '@orkestrel/contract'
import { createContract } from '@orkestrel/contract'
import {
	deductiveDefinitionShape,
	deductiveResultShape,
	logicalResultShape,
	quantitativeDefinitionShape,
	quantitativeResultShape,
	reasonRefusalShape,
	resultShape,
	symbolicResultShape,
} from './shapers.js'

/**
 * Publishes a `QuantitativeDefinition` as a contract. Cross it on `is`.
 *
 * @remarks
 * `is` validates the nested `shape` through the dependency's shape contract.
 */
export const quantitativeDefinitionContract: ContractInterface<unknown> = createContract(
	quantitativeDefinitionShape,
)

/**
 * Publishes a `DeductiveDefinition` as a contract. Cross it on `is`.
 *
 * @remarks
 * `is` validates the nested `shape` through the dependency's shape contract.
 */
export const deductiveDefinitionContract: ContractInterface<unknown> =
	createContract(deductiveDefinitionShape)

/** Publishes a `ReasonRefusal`'s JSON projection as a contract, read through `projectRefusal`. */
export const reasonRefusalContract: ContractInterface<unknown> = createContract(reasonRefusalShape)

/** Publishes any `ReasonResult`'s JSON projection as a contract, read through `projectResult`. */
export const resultContract: ContractInterface<unknown> = createContract(resultShape)

/** Publishes a `QuantitativeResult`'s JSON projection as a contract. */
export const quantitativeResultContract: ContractInterface<unknown> =
	createContract(quantitativeResultShape)

/** Publishes a `LogicalResult`'s JSON projection as a contract. */
export const logicalResultContract: ContractInterface<unknown> = createContract(logicalResultShape)

/** Publishes a `SymbolicResult`'s JSON projection as a contract. */
export const symbolicResultContract: ContractInterface<unknown> =
	createContract(symbolicResultShape)

/** Publishes a `DeductiveResult`'s JSON projection as a contract. */
export const deductiveResultContract: ContractInterface<unknown> =
	createContract(deductiveResultShape)
