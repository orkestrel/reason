# DriftMonitor

How `DriftMonitor` transitions across `warmup`, `stable`, and `shifted` states while guarding finite inputs, locking the Welford baseline at `warmup`, detecting two-sided CUSUM shifts, and clearing state.

## Reading

- Each row evaluates flat subject fields `{ phase, event, input, excursion }`.
- Blank condition cells impose no check on that column; `|` matches any listed scalar.
- Every active row concludes `to`, `baseline`, `status`, and `errorCode`.
- All active rows hold against today's `DriftMonitor` implementation with zero pairwise conflicts.

## Axes

| column    | part      | from                                                                                                              |
| --------- | --------- | ----------------------------------------------------------------------------------------------------------------- |
| phase     | condition | Current monitor phase before the event (`warmup`, `stable`, or `shifted`)                                         |
| event     | condition | Public method invoked (`observe` or `clear`)                                                                      |
| input     | condition | Input class (`valid`, `negativeZero`, or `nonFinite`)                                                             |
| excursion | condition | Whether the observation completes warmup or crosses threshold (`"none"`, `warmupEnd`, `within`, `above`, `below`) |
| to        | outcome   | Monitor phase after the call (`warmup`, `stable`, or `shifted`)                                                   |
| baseline  | outcome   | Whether the warmup baseline is locked (`open` or `locked`)                                                        |
| status    | outcome   | Reported `DriftMonitor.status` (`stable` or `shifted`)                                                            |
| errorCode | outcome   | Thrown `ReasonError.code` (`INVALID` or `ok`)                                                                     |

## Transitions

| id              | phase             | event   | input                 | excursion | to      | baseline | status  | errorCode | why                                                                                            | state | today |
| --------------- | ----------------- | ------- | --------------------- | --------- | ------- | -------- | ------- | --------- | ---------------------------------------------------------------------------------------------- | ----- | ----- |
| driftMonitor-1  | warmup            | observe | valid \| negativeZero | "none"    | warmup  | open     | stable  | ok        | Observing a valid or negativeZero sample before warmupEnd keeps phase in warmup and open.      | holds |       |
| driftMonitor-2  | warmup            | observe | valid \| negativeZero | warmupEnd | stable  | locked   | stable  | ok        | Observing the valid or negativeZero warmupEnd sample locks baseline and moves phase to stable. | holds |       |
| driftMonitor-3  | warmup            | observe | nonFinite             |           | warmup  | open     | stable  | INVALID   | Observing a nonFinite input in warmup throws INVALID and leaves baseline open.                 | holds |       |
| driftMonitor-4  | stable            | observe | valid \| negativeZero | within    | stable  | locked   | stable  | ok        | Observing a valid or negativeZero sample within threshold in stable keeps status stable.       | holds |       |
| driftMonitor-5  | stable            | observe | valid                 | above     | shifted | locked   | shifted | ok        | Observing a valid sample above threshold in stable raises status to shifted.                   | holds |       |
| driftMonitor-6  | stable            | observe | valid                 | below     | shifted | locked   | shifted | ok        | Observing a valid sample below threshold in stable raises status to shifted.                   | holds |       |
| driftMonitor-7  | stable            | observe | nonFinite             |           | stable  | locked   | stable  | INVALID   | Observing a nonFinite input in stable throws INVALID and keeps status stable.                  | holds |       |
| driftMonitor-8  | shifted           | observe | valid                 | above     | shifted | locked   | shifted | ok        | Observing a valid sample above threshold in shifted keeps status shifted with baseline locked. | holds |       |
| driftMonitor-9  | shifted           | observe | nonFinite             |           | shifted | locked   | shifted | INVALID   | Observing a nonFinite input in shifted throws INVALID and keeps status shifted.                | holds |       |
| driftMonitor-10 | warmup            | clear   |                       |           | warmup  | open     | stable  | ok        | Clearing in warmup keeps phase in warmup and baseline open.                                    | holds |       |
| driftMonitor-11 | stable \| shifted | clear   |                       |           | warmup  | open     | stable  | ok        | Clearing from stable or shifted reopens baseline and returns phase to warmup.                  | holds |       |
