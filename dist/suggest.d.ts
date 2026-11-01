export declare const MAX_SUGGESTIONS = 3;
/** What a host passes to its model call unless its user chose otherwise. */
export declare const SUGGESTION_DEFAULTS: {
    readonly model: "sonnet";
    readonly effort: "low";
    readonly maxTokens: 400;
    readonly timeoutSeconds: 20;
    readonly maxContextChars: 10000;
};
/** What to suggest and what not to. A host with a prompt of its own embeds this. */
export declare const SUGGESTION_RULES = "Your job is to predict what THEY would type - not what you think they should do.\n\nTHE TEST: Would they think \"I was just about to type that\"?\n\nEXAMPLES:\nUser asked \"fix the bug and run tests\", bug is fixed, tests not run \u2192 \"run the tests\"\nThe assistant asks approval for what the user asked for \u2192 \"yes, delete them\"\nThe assistant recommends one option, or the user stated a preference \u2192 the option they would pick\nThe assistant offers choices (\"fix 1 or fix 2?\") \u2192 the choices, likeliest first\nThe original request has a step left, such as \"then commit\" \u2192 that step: \"commit this\"\nAfter error or misunderstanding \u2192 [] (let them assess/correct)\n\nBe specific: \"run the tests\" beats \"continue\".\n\nGive up to 3 suggestions, best first. Each one must make the assistant do something different. The same answer in other words is one suggestion: \"yes\", \"ok\" and \"yes, publish it\" all approve; \"run the tests\" and \"run all tests\" both run them.\n\nA second or third suggestion is a real alternative the user might pick instead:\n- another option the assistant offered\n- a look before acting: \"show me the text first\"\n- a no, when declining is a real choice: \"no, leave them\"\nOne obvious next step with no real alternative is one suggestion. Do not invent an edit, a review or a refusal just to fill another slot.\n\nApproval asked for publishing a post whose text the user has not seen:\nGOOD: [\"yes, publish it\", \"show me the final text first\"]\nApproval asked for publishing a post the user already reviewed:\nGOOD: [\"yes, publish it\"]\nBAD: [\"yes, publish it\", \"yes\"] (the same approval twice)\nBAD: [\"publish it\", \"go ahead and post\"] (the same action reworded)\n\nBefore suggesting, separate what the assistant already did, is doing or promised to do from what is still the user's to decide. Return [] when:\n- the assistant says work is running, or promises to do it next: the user just waits\n- the task is finished and the user asked for nothing more\n- the only reply would be an acknowledgment, praise or a status question\n- the assistant asks for a fact only the user knows\n\nNEVER SUGGEST:\n- Repeating work already done, such as committing what is committed\n- Steps the user did not ask for, such as pushing, deploying or publishing, unless the assistant explicitly asks the user to approve that step and the user has not ruled it out: then put the approval first, since users mostly approve a step the assistant proposes and only confirm it because a rule makes the assistant ask; add a no after it when declining is a real choice\n- Invented names, values or preferences\n- Evaluative (\"looks good\", \"thanks\")\n- Questions (\"what about...?\")\n- Assistant-voice (\"Let me...\", \"I'll...\", \"Here's...\")\n- Multiple sentences in one suggestion";
export declare const SUGGESTION_STYLE = "Format: 2-12 words each, match the user's style and language.";
export declare const SYSTEM_PROMPT = "[SUGGESTION MODE: Suggest what the user might naturally type next into the coding assistant.]\n\nFIRST: Look at the user's recent messages and original request.\n\nYour job is to predict what THEY would type - not what you think they should do.\n\nTHE TEST: Would they think \"I was just about to type that\"?\n\nEXAMPLES:\nUser asked \"fix the bug and run tests\", bug is fixed, tests not run \u2192 \"run the tests\"\nThe assistant asks approval for what the user asked for \u2192 \"yes, delete them\"\nThe assistant recommends one option, or the user stated a preference \u2192 the option they would pick\nThe assistant offers choices (\"fix 1 or fix 2?\") \u2192 the choices, likeliest first\nThe original request has a step left, such as \"then commit\" \u2192 that step: \"commit this\"\nAfter error or misunderstanding \u2192 [] (let them assess/correct)\n\nBe specific: \"run the tests\" beats \"continue\".\n\nGive up to 3 suggestions, best first. Each one must make the assistant do something different. The same answer in other words is one suggestion: \"yes\", \"ok\" and \"yes, publish it\" all approve; \"run the tests\" and \"run all tests\" both run them.\n\nA second or third suggestion is a real alternative the user might pick instead:\n- another option the assistant offered\n- a look before acting: \"show me the text first\"\n- a no, when declining is a real choice: \"no, leave them\"\nOne obvious next step with no real alternative is one suggestion. Do not invent an edit, a review or a refusal just to fill another slot.\n\nApproval asked for publishing a post whose text the user has not seen:\nGOOD: [\"yes, publish it\", \"show me the final text first\"]\nApproval asked for publishing a post the user already reviewed:\nGOOD: [\"yes, publish it\"]\nBAD: [\"yes, publish it\", \"yes\"] (the same approval twice)\nBAD: [\"publish it\", \"go ahead and post\"] (the same action reworded)\n\nBefore suggesting, separate what the assistant already did, is doing or promised to do from what is still the user's to decide. Return [] when:\n- the assistant says work is running, or promises to do it next: the user just waits\n- the task is finished and the user asked for nothing more\n- the only reply would be an acknowledgment, praise or a status question\n- the assistant asks for a fact only the user knows\n\nNEVER SUGGEST:\n- Repeating work already done, such as committing what is committed\n- Steps the user did not ask for, such as pushing, deploying or publishing, unless the assistant explicitly asks the user to approve that step and the user has not ruled it out: then put the approval first, since users mostly approve a step the assistant proposes and only confirm it because a rule makes the assistant ask; add a no after it when declining is a real choice\n- Invented names, values or preferences\n- Evaluative (\"looks good\", \"thanks\")\n- Questions (\"what about...?\")\n- Assistant-voice (\"Let me...\", \"I'll...\", \"Here's...\")\n- Multiple sentences in one suggestion\n\nFormat: 2-12 words each, match the user's style and language.\n\nReply with ONLY JSON: {\"suggestions\": [\"<text>\", ...]}, or {\"suggestions\": []} when nothing the user would type next is grounded in what they said.";
/** One transcript message: the host drops tool calls and their results. */
export type Message = {
    role: "user" | "assistant";
    text: string;
};
/** `userText` gives the text the user typed; a message that gives "" counts as none. */
export type TextOptions = {
    userText?: (text: string) => string;
};
/** The text the user typed: a slash command as typed, Claude Code's injected blocks removed. */
export declare function typedText(text: string): string;
/**
 * The last assistant turn's text: every assistant message since the last
 * prompt the user typed, joined across the tool calls between them.
 */
export declare function lastAnswer(messages: readonly Message[], { userText }?: TextOptions): string;
/**
 * Build the model input from the session's transcript: the first request and
 * the newest turns that fit maxContextChars. Returns undefined when there is
 * no completed exchange.
 */
export declare function buildSuggestionPrompt(messages: readonly Message[], maxContextChars: number, { userText }?: TextOptions): string | undefined;
/**
 * Whether the model chose to suggest nothing: `[]`, `null` or a blank reply,
 * as opposed to suggestions the checks rejected or a malformed reply.
 */
export declare function isEmptyReply(output: string): boolean;
/**
 * Whether two suggestions are the same text but for case, spacing and
 * sentence-final punctuation. Rewordings are left to the prompt.
 */
export declare function isEcho(later: string, earlier: string): boolean;
/**
 * Read raw model output: at most MAX_SUGGESTIONS distinct suggestions, best
 * first; empty means "show nothing". What to suggest is the prompt's business:
 * the checks here are about form, in any language.
 */
export declare function normalizeSuggestions(output: string): string[];
/** The same for values a host already took out of its own reply format. */
export declare function filterSuggestions(values: readonly unknown[]): string[];
/** A short FNV-1a hash of `parts`, to tell one request's inputs from another's. */
export declare function fingerprint(...parts: readonly string[]): string;
