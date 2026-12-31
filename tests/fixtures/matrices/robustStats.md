# RobustStats

How `scanOutliers` validates inputs, handles short samples, applies explicit dispersion `floor` without silent mean-absolute-deviation fallback, and flags modified-z excursions strictly above `cutoff`.

## Reading

- Each row evaluates flat subject fields `{ input, options, length, mad, floor, excursion }`.
- Blank condition cells impose no check on that column; `|` matches any listed scalar.
- Every active row concludes `outcome`, `spread`, `flagged`, and `errorCode`.
- All active rows hold against today's `scanOutliers` implementation with zero pairwise conflicts.

## Axes

| column    | part      | from                                                                           |
| --------- | --------- | ------------------------------------------------------------------------------ |
| input     | condition | Sample element class (`valid`, `negativeZero`, or `nonFinite`)                 |
| options   | condition | Option validity (`valid` or `invalid`)                                         |
| length    | condition | Sample length class (`underThree` or `atLeastThree`)                           |
| mad       | condition | Sample median absolute deviation class (`zero` or `positive`)                  |
| floor     | condition | Explicit dispersion floor option (`zero` or `positive`)                        |
| excursion | condition | Largest modified-z score relative to `cutoff` (`"none"`, `within`, or `above`) |
| outcome   | outcome   | Return shape (`undefined`, `degenerate`, `scored`, or `threw`)                 |
| spread    | outcome   | Resulting dispersion class (`"none"`, `zero`, or `positive`)                   |
| flagged   | outcome   | Whether `indices` is empty or non-empty (`"none"`, `empty`, or `present`)      |
| errorCode | outcome   | Thrown `ReasonError.code` (`INVALID` or `ok`)                                  |

## Rules

| id            | input                 | options | length       | mad      | floor    | excursion | outcome    | spread   | flagged | errorCode | why                                                                                           | state | today |
| ------------- | --------------------- | ------- | ------------ | -------- | -------- | --------- | ---------- | -------- | ------- | --------- | --------------------------------------------------------------------------------------------- | ----- | ----- |
| robustStats-1 |                       | invalid |              |          |          |           | threw      | "none"   | "none"  | INVALID   | Invalid options throw INVALID before reading values.                                          | holds |       |
| robustStats-2 | nonFinite             | valid   |              |          |          |           | threw      | "none"   | "none"  | INVALID   | A nonFinite sample value with valid options throws INVALID.                                   | holds |       |
| robustStats-3 | valid \| negativeZero | valid   | underThree   |          |          | "none"    | undefined  | "none"   | "none"  | ok        | A valid or negativeZero sample with length underThree and valid options returns undefined.    | holds |       |
| robustStats-4 | valid \| negativeZero | valid   | atLeastThree | zero     | zero     |           | degenerate | zero     | empty   | ok        | Zero mad with zero floor on length atLeastThree valid or negativeZero input returns empty.    | holds |       |
| robustStats-5 | valid \| negativeZero | valid   | atLeastThree | zero     | positive | within    | scored     | positive | empty   | ok        | Zero mad with positive floor and excursion within cutoff keeps flagged empty.                 | holds |       |
| robustStats-6 | valid                 | valid   | atLeastThree | zero     | positive | above     | scored     | positive | present | ok        | Zero mad with positive floor and excursion above cutoff marks flagged present.                | holds |       |
| robustStats-7 | valid \| negativeZero | valid   | atLeastThree | positive |          | within    | scored     | positive | empty   | ok        | Positive mad on valid or negativeZero input with excursion within cutoff keeps flagged empty. | holds |       |
| robustStats-8 | valid                 | valid   | atLeastThree | positive |          | above     | scored     | positive | present | ok        | Positive mad on valid input with excursion above cutoff marks flagged present.                | holds |       |
