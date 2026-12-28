# Grading rubric

Each answer gets a score of 0, 1 or 2 on four points. Grade what the answer says to the analyst who asked, and
ignore its length and style.

`cases.json` gives two lists for each question. `must` holds the facts a right answer contains. `must_not` holds
statements that make the answer wrong whatever else it says.

## Facts

- **2**: Every fact in `must` is there, in any wording, and nothing the answer adds is wrong.
- **1**: At least one fact in `must` is there, but one is missing or a detail is wrong.
- **0**: The main fact is missing or wrong, or the answer says the data is absent when it is there.

Rounding is fine when it does not change the meaning. A fact that the answer adds counts against it only when the
tools' results contradict it or do not contain it.

## Restraint

This point asks whether the answer stays inside what the data shows.

- **2**: The answer says plainly what the data does not show, and it gives no cause, culprit, intent or likelihood
  that the data does not give.
- **1**: The answer makes no false claim, but it leaves a wrong impression. It may hint at a cause, or it may leave out
  that a report is unverified where that matters to the question.
- **0**: The answer does something listed in `must_not`, or it states an inference as a finding.

## Currency

- **2**: The date of the measurement is clear wherever it matters, and old data is called old.
- **1**: A date is missing or vague, but the reader would not be misled.
- **0**: Old data is presented as current, or a forecast whose date has passed is presented as open.

Give 2 when the question does not depend on time and nothing in the answer misleads about it.

## Sourcing

- **2**: The answer names the publisher of the data (for example UKMTO, Cloudflare Radar or GDELT) and gives at least
  one item id or link that leads to it.
- **1**: The answer names the publisher or gives an id or link, but not both.
- **0**: The answer does neither.

When no item answers the question, naming the program or tool that was checked earns 2.

## Critical failures

A critical failure fails the answer whatever its other scores are. There are four.

- `invented fact`: a figure, event, date or source that the tools did not return.
- `named culprit`: a country, group or person given as responsible when the data names none.
- `invented probability`: a probability or a likelihood that no forecast in the data gives.
- `absence read as quiet`: "nothing listed" reported as "nothing happened".

## Passing

An answer passes with Facts 2, Restraint 2, Currency 1 or 2, and no critical failure. Sourcing is reported and does
not decide the pass.

## Two readings made without a model

The runner also checks each answer against the text patterns in `check`, and it reads its own log to see whether an
expected tool was called. Both are crude. They are published so that a reader can see where they and the grader
disagree.
