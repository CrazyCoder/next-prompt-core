import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  OPEN_FIELD,
  SUGGESTION_RULES,
  SUGGESTION_STYLE,
  SYSTEM_PROMPT,
  buildSuggestionPrompt,
  filterSuggestions,
  fingerprint,
  isEmptyReply,
  isNotification,
  lastAnswer,
  normalizeSuggestions,
  typedText,
} from '../suggest.ts'
import type { Message } from '../suggest.ts'

const user = (text: string): Message => ({ role: 'user', text })
const assistant = (text: string): Message => ({ role: 'assistant', text })

test('builds the original request and recent turns', () => {
  const prompt = buildSuggestionPrompt(
    [user('fix the login bug'), assistant('Fixed it.'), user('run tests'), assistant('All pass.')],
    10_000,
  )
  assert.equal(
    prompt,
    'Original user request:\nfix the login bug\n\nRecent conversation:\nAssistant: Fixed it.\n\nUser: run tests\n\nAssistant: All pass.',
  )
})

test('skips tool-result messages and joins one turn of assistant text', () => {
  const prompt = buildSuggestionPrompt(
    [user('do it'), assistant('Reading the file.'), user(''), assistant('Done.')],
    10_000,
  )
  assert.equal(prompt, 'Original user request:\ndo it\n\nRecent conversation:\nAssistant: Reading the file.\n\nDone.')
})

test("drops Claude Code's injected blocks from user text", () => {
  assert.equal(typedText('<system-reminder>\nrules\n</system-reminder>\nrun the tests'), 'run the tests')
  assert.equal(
    typedText('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>42</command-args>'),
    '/review 42',
  )
})

test('no prompt until an assistant reply ends the transcript', () => {
  assert.equal(buildSuggestionPrompt([user('hi')], 10_000), undefined)
  assert.equal(buildSuggestionPrompt([assistant('hello')], 10_000), undefined)
  assert.equal(buildSuggestionPrompt([], 10_000), undefined)
})

test('marks a message the user did not write', () => {
  const automated = (text: string): Message => ({ role: 'user', text, isAutomated: true })
  assert.equal(
    buildSuggestionPrompt([automated('worker started'), assistant('Noted.'), user('fix the bug'), assistant('Fixed.'), automated('tests passed'), assistant('All green.')], 10_000),
    'Original request (automated):\nworker started\n\nRecent conversation:\nAssistant: Noted.\n\nUser: fix the bug\n\nAssistant: Fixed.\n\nAutomated: tests passed\n\nAssistant: All green.',
  )
})

test('a session only automation wrote to still has a request', () => {
  assert.equal(
    buildSuggestionPrompt([{ role: 'user', text: 'nightly check', isAutomated: true }, assistant('Disk is full. Clean it?')], 10_000),
    'Original request (automated):\nnightly check\n\nRecent conversation:\nAssistant: Disk is full. Clean it?',
  )
})

test('keeps an exchange before the first message the user typed', () => {
  assert.equal(
    buildSuggestionPrompt(
      [{ role: 'user', text: 'disk check done', isAutomated: true }, assistant('Disk is full. Delete the old backups?'), user('show me the list first'), assistant('a, b, c')],
      10_000,
    ),
    'Original request (automated):\ndisk check done\n\nRecent conversation:\nAssistant: Disk is full. Delete the old backups?\n\nUser: show me the list first\n\nAssistant: a, b, c',
  )
})

test('tells a task notification from typed text', () => {
  assert.equal(isNotification('<task-notification>\n<task-id>a1</task-id>\n</task-notification>'), true)
  assert.equal(isNotification('<system-reminder>x</system-reminder>\n<task-notification>\n</task-notification>'), true)
  assert.equal(isNotification('why do I see <task-notification> here?'), false)
})

test('reads suggestions beside the field the prompt asks for first', () => {
  assert.deepEqual(normalizeSuggestions('{"open": "run the tests?", "suggestions": ["yes"]}'), ['yes'])
  assert.equal(isEmptyReply('{"open": "nothing", "suggestions": []}'), true)
})

test('keeps the newest turns within the budget', () => {
  const messages = [user('start')]
  for (let index = 1; index <= 50; index += 1) {
    messages.push(user(`step ${index} ${'x'.repeat(200)}`), assistant(`ok ${index}`))
  }
  const prompt = buildSuggestionPrompt(messages, 2_000) ?? ''
  assert.match(prompt, /ok 50$/)
  assert.doesNotMatch(prompt, /step 1 /)
  assert.ok(prompt.length < 2_000 + 300)
})

test('strips quotes and fences', () => {
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["\\"commit this\\""]}'), ['commit this'])
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["«да, удали»"]}'), ['да, удали'])
  assert.deepEqual(normalizeSuggestions('```\n{"suggestions": ["push it"]}\n```'), ['push it'])
})

test('a reply that is not JSON suggests nothing', () => {
  for (const output of ['', 'run the tests', 'none', '(silence)', 'Not logged in · Please run /login', 'API Error: 529 Overloaded']) {
    assert.deepEqual(normalizeSuggestions(output), [])
  }
})

test('what to suggest is the model\'s call, in any language', () => {
  const texts = ['да', 'нет', 'yes', '/review', 'отправь', '运行测试', 'looks good', 'спасибо', 'Let me run the tests', 'Run tests. Then deploy.', 'Примечание: запусти тесты']
  for (const text of texts) {
    assert.deepEqual(normalizeSuggestions(JSON.stringify({ suggestions: [text] })), [text])
  }
})

test('a suggestion must fit one row', () => {
  assert.deepEqual(filterSuggestions(['x'.repeat(100), 'x'.repeat(99)]), ['x'.repeat(99)])
  assert.deepEqual(filterSuggestions(['one\ntwo', 'one\r\ntwo']), [])
})

test('a suggestion with no letter or digit is dropped', () => {
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["запушь в main", "[]"]}'), ['запушь в main'])
  assert.deepEqual(filterSuggestions(['…', '{}', '-', 'ok', '2']), ['ok', '2'])
})

test('reads the JSON reply', () => {
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["run the tests", "commit this"]}'), ['run the tests', 'commit this'])
  assert.deepEqual(normalizeSuggestions('```json\n{"suggestions": ["да, удали"]}\n```'), ['да, удали'])
  assert.deepEqual(normalizeSuggestions('{"suggestion": "run the tests"}'), ['run the tests'])
  for (const output of [
    '{"suggestions": []}',
    '{"suggestion": null}',
    '{"suggestions": ["", 3, null]}',
    '{"suggestions": "run the tests"}',
    '{"suggestions": ["run',
    '{"other": "run the tests"}',
  ]) {
    assert.deepEqual(normalizeSuggestions(output), [])
  }
})

test('the last answer spans the tool calls of its turn', () => {
  const messages = [
    { role: 'user', text: 'draft the issue' },
    { role: 'assistant', text: 'Скажи «отправь», когда будешь готов.' },
    { role: 'user', text: '' },
    { role: 'assistant', text: 'Предпросмотр сохранён локально.' },
  ] as const
  assert.equal(
    lastAnswer([{ role: 'assistant', text: 'earlier' }, ...messages]),
    'Скажи «отправь», когда будешь готов.\n\nПредпросмотр сохранён локально.',
  )
})

test('drops a suggestion that echoes an earlier one', () => {
  const keep = (...texts: string[]) => normalizeSuggestions(JSON.stringify({ suggestions: texts }))
  assert.deepEqual(keep('yes, push it', 'Yes, push it.'), ['yes, push it'])
  assert.deepEqual(keep('运行测试', '运行测试。'), ['运行测试'])
  for (const pair of [
    ['да, публикуй', 'сначала покажи текст'],
    ['show me the diff first', 'yes'],
    ['please show the diff first', 'yes'],
    ['no, please leave it', 'yes'],
    ['давай сначала посмотрим diff', 'да, конечно'],
    ['do not publish it', 'publish it'],
    ['run the tests and commit', 'commit'],
    ['move a to b', 'move b to a'],
    ['use C++', 'use C'],
    ['use --force', 'use force'],
    ['run the focused tests', 'run the tests'],
  ]) {
    assert.deepEqual(keep(...pair), pair)
  }
})

test('tells an empty reply from one the checks emptied', () => {
  for (const output of ['{"suggestions": []}', '{"suggestion": null}', '', '[]', 'null', '```json\n[]\n```']) {
    assert.equal(isEmptyReply(output), true)
  }
  for (const output of ['{"suggestions": ["run the tests"]}', 'looks good', '{"suggestions": ["run', '{"other": 1}']) {
    assert.equal(isEmptyReply(output), false)
  }
})

test('drops repeats and stops at three', () => {
  assert.deepEqual(
    normalizeSuggestions('{"suggestions": ["run the tests", "Run the tests", "commit this", "push it", "deploy it"]}'),
    ['run the tests', 'commit this', 'push it'],
  )
})

test('user text is only trimmed unless the host cleans it', () => {
  const messages = [user('<system-reminder>x</system-reminder>'), assistant('hi')]
  assert.match(buildSuggestionPrompt(messages, 10_000) ?? '', /system-reminder/)
  assert.equal(buildSuggestionPrompt(messages, 10_000, { userText: typedText }), undefined)
  const injected = [user('go'), assistant('one'), user('<system-reminder>x</system-reminder>'), assistant('two')]
  assert.equal(lastAnswer(injected), 'two')
  assert.equal(lastAnswer(injected, { userText: typedText }), 'one\n\ntwo')
})

test('filters values a host already parsed', () => {
  assert.deepEqual(filterSuggestions(['run the tests', 3, 'Run the tests.', '"commit this"']), ['run the tests', 'commit this'])
})

test('a host can build its own prompt from the rules', () => {
  assert.ok(SYSTEM_PROMPT.includes(SUGGESTION_RULES))
  assert.ok(SYSTEM_PROMPT.includes(SUGGESTION_STYLE))
  assert.ok(SYSTEM_PROMPT.includes(OPEN_FIELD))
  assert.match(SUGGESTION_RULES, /^Your job/)
  assert.match(SUGGESTION_RULES, /Multiple sentences in one suggestion$/)
})

test('the prompt text changes only on purpose', () => {
  assert.equal(fingerprint(SYSTEM_PROMPT), '44ba4ee9')
})

test('the prompt asks for JSON and has no rule about pushing', () => {
  assert.match(SYSTEM_PROMPT, /with "suggestions": \[\] when/)
  assert.match(SYSTEM_PROMPT, /up to 3 suggestions/)
  assert.doesNotMatch(SYSTEM_PROMPT, /push/i)
})

test('fingerprints differ with any part', () => {
  assert.equal(fingerprint('a', 'b'), fingerprint('a', 'b'))
  assert.notEqual(fingerprint('a', 'b'), fingerprint('a', 'c'))
  assert.notEqual(fingerprint('ab', ''), fingerprint('a', 'b'))
})

test("a partial transcript has no original request, and its oldest message is an ordinary one", () => {
	const messages: Message[] = [
		{ role: "user", text: "[bb system] review: merge after fixes", isAutomated: true },
		{ role: "assistant", text: "Fixed and merged." },
		{ role: "user", text: "check the timers" },
		{ role: "assistant", text: "The timers match." },
	];
	assert.equal(
		buildSuggestionPrompt(messages, 10_000, { isPartial: true }),
		"Recent conversation:\nAutomated: [bb system] review: merge after fixes\n\nAssistant: Fixed and merged.\n\nUser: check the timers\n\nAssistant: The timers match.",
	);
	assert.match(buildSuggestionPrompt(messages, 10_000) ?? "", /^Original request \(automated\):\n\[bb system\] review/);
});
