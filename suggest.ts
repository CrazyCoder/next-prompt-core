// Pure suggestion logic: transcript building, the model prompt, and output
// filtering. One file with no imports and no host or Node APIs, so a Claude
// Code mod can hold a copy of it and a Node host can depend on it.

const MAX_SUGGESTION_CHARS = 100;
const MAX_SUGGESTION_WORDS = 12;
export const MAX_SUGGESTIONS = 3;
const MAX_ORIGINAL_REQUEST_CHARS = 2_500;
const MAX_USER_TURN_CHARS = 2_500;
const MAX_ASSISTANT_TURN_CHARS = 6_000;

/** What a host passes to its model call unless its user chose otherwise. */
export const SUGGESTION_DEFAULTS = {
	model: "sonnet",
	effort: "low",
	maxTokens: 400,
	timeoutSeconds: 20,
	maxContextChars: 10_000,
} as const;

/** What to suggest and what not to. A host with a prompt of its own embeds this. */
export const SUGGESTION_RULES = `Your job is to predict what THEY would type - not what you think they should do.

THE TEST: Would they think "I was just about to type that"?

EXAMPLES:
User asked "fix the bug and run tests", bug is fixed, tests not run → "run the tests"
The assistant asks approval for what the user asked for → "yes, delete them"
The assistant recommends one option, or the user stated a preference → the option they would pick
The assistant offers choices ("fix 1 or fix 2?") → the choices, likeliest first
The original request has a step left, such as "then commit" → that step: "commit this"
After error or misunderstanding → [] (let them assess/correct)

Be specific: "run the tests" beats "continue".

Give up to ${MAX_SUGGESTIONS} suggestions, best first. Each one must make the assistant do something different. The same answer in other words is one suggestion: "yes", "ok" and "yes, publish it" all approve; "run the tests" and "run all tests" both run them.

A second or third suggestion is a real alternative the user might pick instead:
- another option the assistant offered
- a look before acting: "show me the text first"
- a no, when declining is a real choice: "no, leave them"
One obvious next step with no real alternative is one suggestion. Do not invent an edit, a review or a refusal just to fill another slot.

Approval asked for publishing a post whose text the user has not seen:
GOOD: ["yes, publish it", "show me the final text first"]
Approval asked for publishing a post the user already reviewed:
GOOD: ["yes, publish it"]
BAD: ["yes, publish it", "yes"] (the same approval twice)
BAD: ["publish it", "go ahead and post"] (the same action reworded)

Before suggesting, separate what the assistant already did, is doing or promised to do from what is still the user's to decide. Return [] when:
- the assistant says work is running, or promises to do it next: the user just waits
- the task is finished and the user asked for nothing more
- the only reply would be an acknowledgment, praise or a status question
- the assistant asks for a fact only the user knows

NEVER SUGGEST:
- Repeating work already done, such as committing what is committed
- Steps the user did not ask for, such as pushing, deploying or publishing, unless the assistant explicitly asks the user to approve that step and the user has not ruled it out: then put the approval first, since users mostly approve a step the assistant proposes and only confirm it because a rule makes the assistant ask; add a no after it when declining is a real choice
- Invented names, values or preferences
- Evaluative ("looks good", "thanks")
- Questions ("what about...?")
- Assistant-voice ("Let me...", "I'll...", "Here's...")
- Multiple sentences in one suggestion`;

export const SUGGESTION_STYLE = `Format: 2-12 words each, match the user's style and language.`;

export const SYSTEM_PROMPT = `[SUGGESTION MODE: Suggest what the user might naturally type next into the coding assistant.]

FIRST: Look at the user's recent messages and original request.

${SUGGESTION_RULES}

${SUGGESTION_STYLE}

Reply with ONLY JSON: {"suggestions": ["<text>", ...]}, or {"suggestions": []} when nothing the user would type next is grounded in what they said.`;

type Row = Record<string, unknown>;

function asRow(value: unknown): Row | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Row)
		: undefined;
}

/** One transcript message: the host drops tool calls and their results. */
export type Message = { role: "user" | "assistant"; text: string };

/** `userText` gives the text the user typed; a message that gives "" counts as none. */
export type TextOptions = { userText?: (text: string) => string };

const trimmed = (text: string) => text.trim();

// Text Claude Code adds to a user message that the user did not type.
const INJECTED_BLOCKS =
	/<(system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|command-message)>[\s\S]*?<\/\1>/g;
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;

/** The text the user typed: a slash command as typed, Claude Code's injected blocks removed. */
export function typedText(text: string): string {
	const command = COMMAND_NAME.exec(text)?.[1]?.trim();
	if (command) return `${command} ${COMMAND_ARGS.exec(text)?.[1]?.trim() ?? ""}`.trim();
	return text.replace(INJECTED_BLOCKS, "").trim();
}

/**
 * The last assistant turn's text: every assistant message since the last
 * prompt the user typed, joined across the tool calls between them.
 */
export function lastAnswer(messages: readonly Message[], { userText = trimmed }: TextOptions = {}): string {
	const parts: string[] = [];
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (!message) continue;
		if (message.role === "user") {
			if (userText(message.text)) break;
			continue;
		}
		parts.unshift(message.text.trim());
	}
	return parts.filter(Boolean).join("\n\n");
}

function truncateMiddle(value: string, maxLength: number): string {
	if (value.length <= maxLength) return value;
	const half = Math.floor((maxLength - 7) / 2);
	return `${value.slice(0, half)}\n[...]\n${value.slice(-half)}`;
}

/**
 * Build the model input from the session's transcript: the first request and
 * the newest turns that fit maxContextChars. Returns undefined when there is
 * no completed exchange.
 */
export function buildSuggestionPrompt(
	messages: readonly Message[],
	maxContextChars: number,
	{ userText = trimmed }: TextOptions = {},
): string | undefined {
	const conversation: Array<{ role: "User" | "Assistant"; text: string }> = [];
	for (const message of messages) {
		const text = message.role === "user" ? userText(message.text) : message.text.trim();
		if (!text) continue;
		const role = message.role === "user" ? "User" : "Assistant";
		// One turn's assistant text arrives as several messages around its tool calls.
		const last = conversation.at(-1);
		if (role === "Assistant" && last?.role === role) last.text = `${last.text}\n\n${text}`;
		else conversation.push({ role, text });
	}

	const firstUserIndex = conversation.findIndex((entry) => entry.role === "User");
	const firstUser = conversation[firstUserIndex];
	if (!firstUser || conversation.at(-1)?.role !== "Assistant") return undefined;

	const recent: string[] = [];
	let length = 0;
	for (let index = conversation.length - 1; index > firstUserIndex; index -= 1) {
		const entry = conversation[index];
		if (!entry) continue;
		const limit = entry.role === "Assistant" ? MAX_ASSISTANT_TURN_CHARS : MAX_USER_TURN_CHARS;
		const rendered = `${entry.role}: ${truncateMiddle(entry.text, limit)}`;
		if (recent.length > 0 && length + rendered.length > maxContextChars) break;
		recent.push(rendered);
		length += rendered.length;
	}
	recent.reverse();

	return `Original user request:\n${truncateMiddle(firstUser.text, MAX_ORIGINAL_REQUEST_CHARS)}\n\nRecent conversation:\n${recent.join("\n\n")}`;
}

const ALLOWED_SINGLE_WORDS = new Set([
	"yes", "yeah", "yep", "yea", "yup", "sure", "ok", "okay", "push", "commit",
	"deploy", "stop", "continue", "check", "exit", "quit", "no",
	"да", "нет", "ок", "давай", "продолжай", "стоп", "коммить", "пушь",
]);

// Quote pairs an answer names a reply in. Apostrophes must not touch a letter
// outside them, so rock'n'roll quotes nothing; the other pairs may, as in
// Chinese text, which has no spaces around “继续”.
const QUOTE_PAIRS = ["«»", "“”", "„“", '""', "``"];
const APOSTROPHES = "(?<![\\p{L}\\p{N}])'WORD'(?![\\p{L}\\p{N}])";

/** Whether `answer` quotes `word` as a whole, the way an assistant names the reply it waits for. */
function isQuotedIn(word: string, answer: string): boolean {
	const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const patterns = [...QUOTE_PAIRS.map(([open, close]) => `${open}WORD${close}`), APOSTROPHES];
	return patterns.some((pattern) => new RegExp(pattern.replace("WORD", () => escaped), "iu").test(answer));
}

/**
 * Whether to drop a suggestion. A single word passes when it is a common reply,
 * a slash command, or a word the last answer quoted, in any language.
 */
export function shouldFilterSuggestion(suggestion: string, answer = ""): boolean {
	const lower = suggestion.toLowerCase();
	const wordCount = suggestion.split(/\s+/).length;
	const isSingleWordAllowed =
		suggestion.startsWith("/") || ALLOWED_SINGLE_WORDS.has(lower) || isQuotedIn(suggestion, answer);
	return (
		lower === "done" ||
		lower === "none" ||
		lower === "none." ||
		lower === "n/a" ||
		lower === "nothing found" ||
		lower === "nothing found." ||
		lower.startsWith("nothing to suggest") ||
		lower.startsWith("no suggestion") ||
		/\bsilence is\b|\bstay(s|ing)? silent\b/.test(lower) ||
		/^\W*silence\W*$/.test(lower) ||
		/^\(.*\)$|^\[.*\]$/.test(suggestion) ||
		lower.startsWith("api error:") ||
		lower.startsWith("prompt is too long") ||
		lower.startsWith("request timed out") ||
		lower.startsWith("invalid api key") ||
		lower.startsWith("not logged in") ||
		/^\w+:\s/.test(suggestion) ||
		(wordCount < 2 && !isSingleWordAllowed) ||
		wordCount > MAX_SUGGESTION_WORDS ||
		suggestion.length >= MAX_SUGGESTION_CHARS ||
		/[.!?]\s+[A-Z]/.test(suggestion) ||
		/[\n*]|\*\*/.test(suggestion) ||
		/thanks|thank you|looks good|sounds good|that works|that worked|that's all|nice|great|perfect|makes sense|awesome|excellent/.test(lower) ||
		/^(let me|i'll|i've|i'm|i can|i would|i think|i notice|here's|here is|here are|that's|this is|this will|you can|you should|you could|sure,|of course|certainly)/i.test(suggestion)
	);
}

/**
 * The suggestion texts from a `{"suggestions": string[]}` reply, or a
 * `{"suggestion": string | null}` one, which a custom `prompt` option may
 * still ask for. A bare `[]` or `null` is no suggestion. A reply that is not
 * JSON is taken as one suggestion, for models that ignore the format;
 * undefined for one that starts like JSON but does not parse.
 */
function replyTexts(output: string): unknown[] | undefined {
	const body = output
		.trim()
		.replace(/^```(?:json|text|markdown)?\s*/i, "")
		.replace(/\s*```$/i, "")
		.trim();
	if (/^(\[\s*\]|null)$/.test(body)) return [];
	if (!body.startsWith("{")) return [body];
	try {
		const parsed = asRow(JSON.parse(body));
		if (Array.isArray(parsed?.suggestions)) return parsed.suggestions;
		return [parsed?.suggestion];
	} catch {
		return undefined;
	}
}

/**
 * Whether the model chose to suggest nothing: `[]`, `null` or a blank reply,
 * as opposed to suggestions the filters rejected or a malformed reply.
 */
export function isEmptyReply(output: string): boolean {
	return replyTexts(output)?.every((value) => value === null || value === "") ?? false;
}

/** One suggestion, unquoted, or undefined when the filters reject it. */
function cleanSuggestion(value: unknown, answer: string): string | undefined {
	if (typeof value !== "string") return undefined;
	const suggestion = value
		.trim()
		.replace(/^(["'`“«])([\s\S]+)(["'`”»])$/, "$2")
		.trim();
	if (!suggestion || shouldFilterSuggestion(suggestion, answer)) return undefined;
	return suggestion;
}

// Words that say yes and nothing else. Words that may open a request instead,
// such as "please" or "давай", are left out: "давай сначала посмотрим diff"
// asks to look, not to go ahead.
const YES_WORDS = new Set([
	"yes", "yeah", "yea", "yep", "yup", "sure", "ok", "okay",
	"да", "ок", "окей", "ага", "угу", "конечно",
]);

function wordsOf(text: string): string[] {
	return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Whether `later` gives the assistant the same answer as `earlier`: the same
 * text but for case and a final full stop, or a bare yes after a reply that opens with yes
 * ("да" after "да, публикуй", "ok" after "yes"). Rewordings of an action are
 * left to the prompt: word overlap cannot tell "publish it" from "do not
 * publish it".
 */
export function isEcho(later: string, earlier: string): boolean {
	const words = wordsOf(later);
	const earlierWords = wordsOf(earlier);
	// Only sentence-final punctuation is ignored: "use C++" is not "use C".
	const plain = (text: string) => text.toLowerCase().replace(/[.!?…]+$/u, "").replace(/\s+/g, " ").trim();
	if (plain(later) === plain(earlier)) return true;
	const isBareYes = words.length > 0 && words.every((word) => YES_WORDS.has(word));
	return isBareYes && YES_WORDS.has(earlierWords[0] ?? "");
}

/**
 * Read and filter raw model output: at most MAX_SUGGESTIONS distinct
 * suggestions, best first, none an echo of an earlier one; empty means "show
 * nothing". `answer` is the last assistant answer, whose quoted words may be
 * suggested alone.
 */
export function normalizeSuggestions(output: string, answer = ""): string[] {
	return filterSuggestions(replyTexts(output) ?? [], answer);
}

/** The same for values a host already took out of its own reply format. */
export function filterSuggestions(values: readonly unknown[], answer = ""): string[] {
	const suggestions: string[] = [];
	for (const value of values) {
		const suggestion = cleanSuggestion(value, answer);
		if (!suggestion) continue;
		if (suggestions.some((kept) => isEcho(suggestion, kept))) continue;
		suggestions.push(suggestion);
		if (suggestions.length === MAX_SUGGESTIONS) break;
	}
	return suggestions;
}

/** A short FNV-1a hash of `parts`, to tell one request's inputs from another's. */
export function fingerprint(...parts: readonly string[]): string {
	let hash = 0x811c9dc5;
	for (const char of parts.join("\u0000")) {
		hash ^= char.codePointAt(0) ?? 0;
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}
