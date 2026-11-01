# next-prompt-core

The host-independent logic of next-prompt suggestions: after an agent's turn,
predict what the user would type next. It holds the prompt, the transcript
excerpt, reply parsing and an eval. A host calls its own model and draws its own
interface.

Hosts: a Claude Code mod, a Telegram relay and
[bb-plugin-next-prompt](https://github.com/CrazyCoder/bb-plugin-next-prompt).

```ts
import { SYSTEM_PROMPT, SUGGESTION_DEFAULTS, buildSuggestionPrompt, normalizeSuggestions } from "./vendor/next-prompt-core.ts";

const prompt = buildSuggestionPrompt(messages, SUGGESTION_DEFAULTS.maxContextChars);
if (prompt) {
	const reply = await callYourModel({ system: SYSTEM_PROMPT, prompt });
	show(normalizeSuggestions(reply));
}
```

- [docs/integration.md](docs/integration.md): how to connect a host, and what
  stays in it.
- [docs/display.md](docs/display.md): how suggestions behave on screen.

## Design

The model decides what to suggest, from the rules in the prompt. The code checks
form only: the reply is JSON, and a suggestion is a non-empty string that fits
one row. It holds no word lists, so it behaves the same in every language. A bad
suggestion costs little: it is a button nobody has to press. Fix one in the prompt
and add an eval case.

`suggest.ts` is one file with no imports and no Node APIs, because every host
holds a generated copy of it: a Claude Code mod cannot install a package, and a
git dependency depends on the npm in use.

## Development

```bash
npm test
npm run typecheck
npm run build
```

`dist/` is what the package exports. Run `npm run build` after changing
`suggest.ts`; a test fails when `dist/` is behind.

```bash
node scripts/eval.ts [--baseline <rev>] [--model <id>] [--repeats <n>] [--complete <module>]
```

The eval sends the conversations in `eval/cases.json` to the model and scores the
replies. Each request bills like a real suggestion, so run it when the prompt
changes, not on every commit. A test pins the text of `SYSTEM_PROMPT`.

## License

MIT
