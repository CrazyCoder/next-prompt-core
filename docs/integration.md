# Connecting a host

## What goes where

| In the library | In the host |
| -- | -- |
| The prompt text and its rules | The model call |
| The transcript excerpt from `Message[]` | Reading its own feed into `Message[]` |
| Reply parsing and form checks | When to ask, and when not to |
| The check for repeats | Timers, races, cancelling a stale reply |
| `fingerprint`, to tell one request from another | Storing results |
| Default model call settings | Settings the user can change |
| The eval | The interface |

## The flow

1. Turn the host's transcript into `Message[]`: user and assistant text, without
   tool calls or their results. An empty user message stands for a tool result.
   Set `isAutomated` on a user message the user did not write, such as a report
   from another agent: a question asked before it still waits for the user.
   `isNotification(text)` finds Claude Code's reports on background tasks.
2. `buildSuggestionPrompt(messages, maxContextChars)` gives the model input, or
   `undefined` when there is no finished exchange. Ask nothing then.
3. `fingerprint(system, model, effort, prompt)` tells whether this request was
   already made. Reuse the stored result if it was.
4. Call the model with `SYSTEM_PROMPT` as the system prompt, using
   `SUGGESTION_DEFAULTS` unless the user chose otherwise.
5. Drop the reply if the session moved on while it ran.
6. `normalizeSuggestions(reply)` gives up to `MAX_SUGGESTIONS` suggestions, best
   first. An empty list means show nothing. `isEmptyReply(reply)` tells a model
   that chose silence from a reply that failed the checks.

## Options

Pass `{ userText }` to `buildSuggestionPrompt` and `lastAnswer` when user
messages hold text the user did not type. By default they are only trimmed. A
Claude Code host passes `{ userText: typedText }`, which removes the blocks
Claude Code injects and shows a slash command as typed.

Pass `{ isPartial: true }` to `buildSuggestionPrompt` when the messages do not
reach back to the start of the session. Otherwise the oldest one is presented as
the original request, and the model suggests steps of a task finished long ago.

A host that makes one model call for several things embeds `SUGGESTION_RULES`
and `SUGGESTION_STYLE` in its own prompt, asks for `OPEN_FIELD` right before the
suggestions, parses its own reply, and passes the values to `filterSuggestions`.

A custom prompt must still ask for JSON, either `{"suggestions": [...]}` or
`{"suggestion": "..."}`. Other fields are ignored: the built-in prompt asks for
`open` first, what waits for the user now, which keeps the suggestions on it. A
reply that is not JSON gives no suggestions.

## Installing

A host holds a generated copy of `suggest.ts`. A Claude Code mod has no other
way: it runs with no Node and imports only its own files. A Node host uses the
same copy, because a git dependency depends on the npm in use: npm 12 refuses
git packages by default, and an `allow-scripts` setting can fail the install.

From the host's root, with a checkout of this repository at the tag beside it:

```bash
node ../next-prompt-core/scripts/vendor.mjs <dir>
node ../next-prompt-core/scripts/vendor.mjs <dir> --check
```

The first command writes `<dir>/next-prompt-core.ts`, and its first line names
the version and commit. Commit it in the host and never edit it: a change
belongs here. A mod uses `hooks/vendor` as `<dir>`. Under Node, import the copy
with its `.ts` extension.

## Running the eval with a host's models

Run the eval from a checkout of this repository. `--complete` takes a module of
your own:

```ts
export async function complete({ model, effort, system, prompt }) {
	return yourBackend({ model, effort, system, prompt }); // the reply text
}
```

```bash
node ../next-prompt-core/scripts/eval.ts --complete ./your-backend.ts --model <id>
```
