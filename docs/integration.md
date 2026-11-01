# Connecting a host

## What goes where

| In the library | In the host |
|---|---|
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

A host that makes one model call for several things embeds `SUGGESTION_RULES`
and `SUGGESTION_STYLE` in its own prompt, parses its own reply, and passes the
values to `filterSuggestions`.

A custom prompt must still ask for JSON, either `{"suggestions": [...]}` or
`{"suggestion": "..."}`. A reply that is not JSON gives no suggestions.

## Installing

### A Node host

```json
{ "dependencies": { "next-prompt-core": "github:CrazyCoder/next-prompt-core#v0.1.0" } }
```

The package exports the committed `dist/`, so it needs no build step, and it has
no dependencies. Node does not strip types under `node_modules`, which is why
the package exports JavaScript.

### A Claude Code mod

A mod runs with no Node and imports only its own files, so it holds a copy. From
a checkout of this repository at the tag:

```bash
node scripts/vendor.mjs <mod>/hooks/vendor
node scripts/vendor.mjs <mod>/hooks/vendor --check
```

The first command writes `next-prompt-core.ts`, and its first line names the
version and commit. Commit it in the mod. Import it as `./vendor/next-prompt-core`
and never edit it: a change belongs here.

## Running the eval with a host's models

Run the eval from a checkout of this repository, not from `node_modules`, where
Node will not run TypeScript. `--complete` takes a module of your own:

```ts
export async function complete({ model, effort, system, prompt }) {
	return yourBackend({ model, effort, system, prompt }); // the reply text
}
```

```bash
node scripts/eval.ts --complete ./your-backend.ts --model <id>
```
