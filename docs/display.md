# How suggestions behave

This is the behavior a host with a list aims for. The code differs per host; a
host departs from this only where its interface gives it something better, such
as grey text in the input box, or cannot do it: a Telegram host has reply
buttons and no list to collapse or dismiss.

## When a suggestion appears

- After the main agent finishes a turn with an answer. Not after a subagent, an
  error, or an answer too short to act on.
- Not while the agent works, and not while a question is open.
- Nothing appears when the model has nothing to suggest. Silence is a normal
  outcome.
- When the transcript has not changed, the host shows the stored result and
  makes no new request. A suggestion the user dismissed stays dismissed for that
  transcript. A suggestion the user asks for by command always makes a request.
- A reply that arrives after the session moved on is dropped.

## The list

- Up to three suggestions, best first.
- They are numbered from 1 only where typing the number picks one (see Picking).
  Elsewhere a number does nothing and is one more thing to read.
- The best suggestion looks primary, the others secondary.
- Collapsed, the list aims for one row: every suggestion that fits, and at least
  the best one. The fit can be an estimate, and it leans to showing more: a row
  that wraps hides nothing. Where the width is unknown it shows only the best
  one.
- When some do not fit, a toggle expands the list to all of them, wrapping. Its
  state is remembered across sessions. When all fit, there is no toggle.
- A dismiss control is always there.

## Picking

- Nothing is ever sent without the user's action.
- A click sends the suggestion as the user's own prompt.
- Where the input box reaches the host, typing the number of a shown suggestion
  and pressing Enter sends it too. A number of a hidden suggestion is an
  ordinary prompt.

## When the list goes away

A submitted prompt, a new turn, a pick and a dismiss all take the list down.

## Grey text

Where the host can draw grey text in the input box, the best suggestion can go
there. The host decides which key accepts it. By default, a Claude Code terminal
shows grey text instead of the list, and Tab takes it.
