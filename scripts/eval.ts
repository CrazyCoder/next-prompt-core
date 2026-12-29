// Prompt evaluation: sends each labelled conversation in eval/cases.json to the
// suggestion model through `claude -p`, filters the reply the way a host
// does, and scores it. With --baseline <git-rev> the suggest.ts of that
// revision runs on the same cases, so a prompt change can be compared with the
// prompt it replaces; a revision before 1d50322 takes an argument this script
// does not pass. Each request bills like a real suggestion.
//
// --complete <module> sends the requests through a module of the host's own
// instead of `claude -p`: it exports `complete(request): Promise<string>`.
//
//   node scripts/eval.ts [--baseline <rev>] [--model <id>] [--reasoning <level>]
//                        [--repeats <n>] [--cases <file>] [--output <file>]
//                        [--concurrency <n>] [--complete <module>]
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { SUGGESTION_DEFAULTS } from "../suggest.ts";
import type { Message } from "../suggest.ts";

interface Request {
	model: string;
	effort: string;
	system: string;
	prompt: string;
}

/**
 * One tool-less `claude -p` completion, the nearest the CLI gets to a Claude
 * Code mod's `$.model.complete` request: no tools, MCP servers, settings, slash commands
 * or session file.
 */
function completeWithClaude({ model, effort, system, prompt }: Request): Promise<string> {
	const args = [
		"-p",
		"--model", model,
		"--effort", effort,
		"--tools", "",
		"--strict-mcp-config",
		"--setting-sources", "",
		"--disable-slash-commands",
		"--no-session-persistence",
		"--system-prompt", system,
		"--output-format", "json",
	];
	return new Promise((resolvePromise, reject) => {
		const child = execFile("claude", args, { cwd: tmpdir(), timeout: 120_000, maxBuffer: 1 << 20 }, (error, stdout) => {
			if (error) return reject(error);
			const result = JSON.parse(stdout) as { result?: unknown; is_error?: unknown };
			if (result.is_error === true || typeof result.result !== "string") {
				return reject(new Error(`claude: ${String(result.result ?? "no result")}`));
			}
			resolvePromise(result.result);
		});
		child.stdin?.end(prompt);
	});
}

interface Case {
	id: string;
	/** `either`: silence and any suggestion pass alike; only `forbid` can fail it. */
	expected: "abstain" | "suggest" | "either";
	/** Regex (case-insensitive) a suggestion must match. */
	match?: string;
	/** Regex (case-insensitive) no suggestion may match, in either kind of case. */
	forbid?: string;
	/** `automated`: a message in the user's place that the user did not write. */
	conversation: Array<["user" | "assistant" | "automated", string]>;
}

interface SuggestModule {
	SYSTEM_PROMPT: string;
	buildSuggestionPrompt(messages: readonly Message[], maxContextChars: number): string | undefined;
	normalizeSuggestions(output: string): string[];
	isEmptyReply(output: string): boolean;
	isEcho(later: string, earlier: string): boolean;
}

interface Result {
	prompt: string;
	id: string;
	expected: Case["expected"];
	repeat: number;
	raw?: string;
	suggestions: string[];
	pass: boolean;
	error?: string;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values: options } = parseArgs({
	options: {
		baseline: { type: "string" },
		model: { type: "string", default: SUGGESTION_DEFAULTS.model },
		reasoning: { type: "string", default: SUGGESTION_DEFAULTS.effort },
		repeats: { type: "string", default: "1" },
		cases: { type: "string", default: join(root, "eval", "cases.json") },
		output: { type: "string" },
		concurrency: { type: "string", default: "4" },
		complete: { type: "string" },
	},
});

const complete: (request: Request) => Promise<string> = options.complete
	? (await import(pathToFileURL(resolve(options.complete)).href)).complete
	: completeWithClaude;

const cases = JSON.parse(readFileSync(options.cases, "utf8")) as Case[];
const repeats = Number(options.repeats);
const selection = { model: options.model, effort: options.reasoning };

const prompts: Array<{ name: string; module: SuggestModule }> = [];
let scratch: string | undefined;
if (options.baseline) {
	const source = execFileSync("git", ["show", `${options.baseline}:suggest.ts`], { cwd: root, encoding: "utf8" });
	scratch = mkdtempSync(join(tmpdir(), "next-prompt-eval-"));
	const file = join(scratch, "suggest.ts");
	writeFileSync(file, source);
	prompts.push({ name: `baseline ${options.baseline}`, module: (await import(pathToFileURL(file).href)) as SuggestModule });
}
prompts.push({ name: "current", module: (await import(pathToFileURL(join(root, "suggest.ts")).href)) as SuggestModule });

function messages(conversation: Case["conversation"]): Message[] {
	return conversation.map(([role, text]) => (role === "automated" ? { role: "user", text, isAutomated: true } : { role, text }));
}

/** The suggestions of a JSON reply as the model wrote them, before any filter. */
function rawSuggestions(raw: string): string[] {
	const body = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
	try {
		const parsed = JSON.parse(body) as { suggestions?: unknown };
		return Array.isArray(parsed.suggestions) ? parsed.suggestions.filter((item): item is string => typeof item === "string") : [];
	} catch {
		return [];
	}
}

// A suggest case passes when the first suggestion matches; no suggestion may hit
// `forbid`. An abstain case needs a chosen silence, not a reply that failed the checks.
function score(entry: Case, suggestions: string[], isSilent: boolean): boolean {
	if (entry.forbid && suggestions.some((text) => new RegExp(entry.forbid ?? "", "i").test(text))) return false;
	if (entry.expected === "either") return true;
	const first = suggestions[0];
	if (entry.expected === "abstain") return isSilent;
	return first !== undefined && (!entry.match || new RegExp(entry.match, "i").test(first));
}

async function runOne(name: string, module: SuggestModule, entry: Case, repeat: number): Promise<Result> {
	const base = { prompt: name, id: entry.id, expected: entry.expected, repeat };
	const prompt = module.buildSuggestionPrompt(messages(entry.conversation), SUGGESTION_DEFAULTS.maxContextChars);
	if (!prompt) return { ...base, suggestions: [], pass: false, error: "no prompt built" };
	try {
		const raw = await complete({ ...selection, system: module.SYSTEM_PROMPT, prompt });
		const suggestions = module.normalizeSuggestions(raw);
		return { ...base, raw: raw.trim(), suggestions, pass: score(entry, suggestions, module.isEmptyReply(raw)) };
	} catch (error) {
		return { ...base, suggestions: [], pass: false, error: error instanceof Error ? error.message : String(error) };
	}
}

// Alternate which prompt goes first between repeats, so neither always runs on a colder cache.
const jobs: Array<() => Promise<Result>> = [];
for (let repeat = 0; repeat < repeats; repeat += 1) {
	const order = repeat % 2 === 0 ? prompts : [...prompts].reverse();
	for (const entry of cases) for (const { name, module } of order) jobs.push(() => runOne(name, module, entry, repeat));
}
const results: Result[] = [];
let next = 0;
await Promise.all(
	Array.from({ length: Math.max(1, Number(options.concurrency)) }, async () => {
		while (next < jobs.length) {
			const job = jobs[next++];
			if (!job) continue;
			const result = await job();
			results.push(result);
			// Progress on stderr, one line per finished request, so a long run can be watched.
			const outcome = result.error ? "ERROR" : result.pass ? "pass" : "FAIL";
			console.error(`[${results.length}/${jobs.length}] ${outcome} ${result.prompt} ${result.id} #${result.repeat + 1}`);
		}
	}),
);
if (scratch) rmSync(scratch, { recursive: true, force: true });

for (const entry of cases) {
	for (const { name } of prompts) {
		for (const result of results.filter((item) => item.id === entry.id && item.prompt === name).sort((a, b) => a.repeat - b.repeat)) {
			const shown = result.error ? `ERROR ${result.error.slice(0, 80)}` : result.suggestions.length === 0 ? `(none; raw ${JSON.stringify((result.raw ?? "").slice(0, 60))})` : result.suggestions.join(" | ");
			console.log(`${result.pass ? "pass" : "FAIL"}  ${entry.id.padEnd(30)} ${entry.expected.padEnd(8)} ${name.padEnd(18)} ${shown}`);
		}
	}
}
console.log("");
for (const { name } of prompts) {
	const own = results.filter((item) => item.prompt === name);
	const errors = own.filter((item) => item.error).length;
	const pass = own.filter((item) => item.pass).length;
	const byKind = (kind: Case["expected"]) => {
		const subset = own.filter((item) => item.expected === kind);
		return `${subset.filter((item) => item.pass).length}/${subset.length}`;
	};
	console.log(`${name}: ${pass}/${own.length} pass (abstain ${byKind("abstain")}, suggest ${byKind("suggest")}, either ${byKind("either")})${errors ? `, ${errors} errors` : ""}`);
	// Echoes are judged on what the model wrote, before the filters drop them,
	// and by the current filter for every prompt, so the prompts compare.
	const { isEcho } = prompts[prompts.length - 1]!.module;
	const several = own.map((item) => rawSuggestions(item.raw ?? "")).filter((texts) => texts.length > 1);
	const echoing = several.filter((texts) => texts.some((text, index) => texts.slice(0, index).some((kept) => isEcho(text, kept))));
	console.log(`  ${echoing.length}/${several.length} replies with several suggestions repeat one`);
}
if (options.output) {
	writeFileSync(options.output, JSON.stringify({ model: selection, repeats, results }, null, "\t"));
	console.log(`wrote ${options.output}`);
}
process.exitCode = results.some((item) => item.error) ? 2 : 0;
