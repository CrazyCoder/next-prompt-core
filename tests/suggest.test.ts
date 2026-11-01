import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  SUGGESTION_RULES,
  SUGGESTION_STYLE,
  SYSTEM_PROMPT,
  buildSuggestionPrompt,
  filterSuggestions,
  fingerprint,
  isEmptyReply,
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

test('accepts short imperative suggestions and strips quotes and fences', () => {
  assert.deepEqual(normalizeSuggestions('run the tests'), ['run the tests'])
  assert.deepEqual(normalizeSuggestions('"commit this"'), ['commit this'])
  assert.deepEqual(normalizeSuggestions('```\npush it\n```'), ['push it'])
  assert.deepEqual(normalizeSuggestions('yes'), ['yes'])
  assert.deepEqual(normalizeSuggestions('/review'), ['/review'])
})

test('reads the JSON reply', () => {
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["run the tests", "commit this"]}'), ['run the tests', 'commit this'])
  assert.deepEqual(normalizeSuggestions('```json\n{"suggestions": ["да, удали"]}\n```'), ['да, удали'])
  assert.deepEqual(normalizeSuggestions('{"suggestion": "run the tests"}'), ['run the tests'])
  for (const output of [
    '{"suggestions": []}',
    '{"suggestion": null}',
    '{"suggestions": ["Let me run the tests", "", 3, null]}',
    '{"suggestions": "run the tests"}',
    '{"suggestions": ["run',
    '{"other": "run the tests"}',
  ]) {
    assert.deepEqual(normalizeSuggestions(output), [])
  }
})

test('a single word passes when the answer quoted it as the reply to give', () => {
  const output = '{"suggestions": ["отправь"]}'
  assert.deepEqual(normalizeSuggestions(output), [])
  assert.deepEqual(normalizeSuggestions(output, 'Когда поправишь текст, скажи «Отправь».'), ['отправь'])
  assert.deepEqual(normalizeSuggestions(output, 'Say "отправь" when ready.'), ['отправь'])
  assert.deepEqual(normalizeSuggestions(output, 'Я отправлю его, когда отправь будет готово.'), [])
  assert.deepEqual(normalizeSuggestions(output, 'скажи «отправь его»'), [])
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["t"]}', `The token is "don't".`), [])
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["n"]}', "rock'n'roll"), [])
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["go"]}', "Reply 'go' to start."), ['go'])
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["继续"]}', '请回复“继续”以开始。'), ['继续'])
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["$&"]}', 'Type "$&" to start.'), ['$&'])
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
  assert.deepEqual(keep('yes, push it', 'ok'), ['yes, push it'])
  assert.deepEqual(keep('yes', 'okay'), ['yes'])
  // "да" alone passes the single-word filter only when the answer quoted it.
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["да, публикуй", "да"]}', 'Ответь «да», чтобы опубликовать.'), ['да, публикуй'])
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

test('tells an empty reply from one the filters emptied', () => {
  for (const output of ['{"suggestions": []}', '{"suggestion": null}', '', '[]', 'null', '```json\n[]\n```']) {
    assert.equal(isEmptyReply(output), true)
  }
  for (const output of ['{"suggestions": ["Let me run the tests"]}', 'looks good', '{"suggestions": ["run', '{"other": 1}']) {
    assert.equal(isEmptyReply(output), false)
  }
})

test('keeps the good suggestions, drops repeats and stops at three', () => {
  assert.deepEqual(
    normalizeSuggestions('{"suggestions": ["run the tests", "looks good", "Run the tests", "commit this", "push it", "deploy it"]}'),
    ['run the tests', 'commit this', 'push it'],
  )
})

test('a bare yes or no passes in Russian too', () => {
  assert.deepEqual(normalizeSuggestions('{"suggestions": ["да", "нет"]}'), ['да', 'нет'])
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
  assert.match(SUGGESTION_RULES, /^Your job/)
  assert.match(SUGGESTION_RULES, /Multiple sentences in one suggestion$/)
})

test('the prompt text changes only on purpose', () => {
  assert.equal(fingerprint(SYSTEM_PROMPT), 'cb4ffa37')
})

test('the prompt asks for JSON and suggests no push', () => {
  assert.match(SYSTEM_PROMPT, /\{"suggestions": \[\]\}/)
  assert.match(SYSTEM_PROMPT, /up to 3 suggestions/)
  assert.doesNotMatch(SYSTEM_PROMPT, /push it/i)
})

test('filters silence, assistant voice, evaluations and long output', () => {
  for (const output of [
    '',
    'none',
    '(silence)',
    'Let me run the tests',
    'looks good',
    'Run tests. Then deploy.',
    'Suggestion: run tests',
    'Not logged in · Please run /login',
    'word '.repeat(13),
    'maybe',
  ]) {
    assert.deepEqual(normalizeSuggestions(output), [])
  }
})

test('fingerprints differ with any part', () => {
  assert.equal(fingerprint('a', 'b'), fingerprint('a', 'b'))
  assert.notEqual(fingerprint('a', 'b'), fingerprint('a', 'c'))
  assert.notEqual(fingerprint('ab', ''), fingerprint('a', 'b'))
})
