# ConformalCeiling

How `computeConformalCeiling` validates `points` and `alpha`, returns `+Infinity` when negative count is empty or below `alpha`, handles ties at the ceiling under strict `>` admission, and produces deterministic false-admit ceilings.

## Reading

- Each row evaluates flat subject fields `{ points, alpha, negatives, ties, relation }`.
- Blank condition cells impose no check on that column; `|` matches any listed scalar.
- Every active row concludes `ceiling`, `decision`, and `errorCode`.
- All active rows hold against today's `computeConformalCeiling` implementation with zero pairwise conflicts.

## Axes

| column    | part      | from                                                                         |
| --------- | --------- | ---------------------------------------------------------------------------- |
| points    | condition | Points array validity (`valid` or `invalid`)                                 |
| alpha     | condition | Miscoverage target validity (`valid` or `invalid`)                           |
| negatives | condition | Negative calibration count class (`empty`, `insufficient`, or `sufficient`)  |
| ties      | condition | Whether negatives tie at the ceiling (`"none"` or `atCeiling`)               |
| relation  | condition | Query score relative to returned ceiling (`"none"`, `belowOrEqual`, `above`) |
| ceiling   | outcome   | Returned ceiling class (`"none"`, `infinity`, or `finite`)                   |
| decision  | outcome   | Strict `score > ceiling` caller decision (`"none"`, `escalate`, or `admit`)  |
| errorCode | outcome   | Thrown `ReasonError.code` (`INVALID` or `ok`)                                |

## Rules

| id                 | points  | alpha   | negatives    | ties      | relation     | ceiling  | decision | errorCode | why                                                                                             | state | today |
| ------------------ | ------- | ------- | ------------ | --------- | ------------ | -------- | -------- | --------- | ----------------------------------------------------------------------------------------------- | ----- | ----- |
| conformalCeiling-1 | invalid |         |              |           |              | "none"   | "none"   | INVALID   | An invalid points array throws INVALID.                                                         | holds |       |
| conformalCeiling-2 | valid   | invalid |              |           |              | "none"   | "none"   | INVALID   | An invalid alpha throws INVALID.                                                                | holds |       |
| conformalCeiling-3 | valid   | valid   | empty        |           | "none"       | infinity | escalate | ok        | Empty negatives with valid points and alpha return infinity and escalate.                       | holds |       |
| conformalCeiling-4 | valid   | valid   | insufficient |           | "none"       | infinity | escalate | ok        | Insufficient negatives with valid points and alpha return infinity and escalate.                | holds |       |
| conformalCeiling-5 | valid   | valid   | sufficient   | "none"    | belowOrEqual | finite   | escalate | ok        | Sufficient negatives with none tied and score belowOrEqual return finite ceiling and escalate.  | holds |       |
| conformalCeiling-6 | valid   | valid   | sufficient   | atCeiling | belowOrEqual | finite   | escalate | ok        | Sufficient negatives with atCeiling ties and score belowOrEqual escalate under strict gt check. | holds |       |
| conformalCeiling-7 | valid   | valid   | sufficient   |           | above        | finite   | admit    | ok        | Sufficient negatives with score above finite ceiling admit.                                     | holds |       |
