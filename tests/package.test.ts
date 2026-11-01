import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import * as source from '../suggest.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8')
const vendor = (...args: string[]) => spawnSync('node', [join(root, 'scripts', 'vendor.mjs'), ...args], { encoding: 'utf8' })

test('suggest.ts imports nothing, so a mod can hold a copy', () => {
  assert.doesNotMatch(read('suggest.ts'), /^\s*import\b|\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/m)
})

test('dist/ matches suggest.ts', () => {
  assert.equal(read('dist', 'suggest.js'), stripTypeScriptTypes(read('suggest.ts')))
})

test('dist/ exports what suggest.ts exports', async () => {
  const dist = await import(new URL('../dist/suggest.js', import.meta.url).href)
  assert.deepEqual(Object.keys(dist).sort(), Object.keys(source).sort())
  const declarations = read('dist', 'suggest.d.ts')
  for (const name of Object.keys(source)) assert.match(declarations, new RegExp(`\\b${name}\\b`))
})

test('the vendored copy is suggest.ts under a header, and a changed copy fails the check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'next-prompt-core-'))
  try {
    const file = join(dir, 'next-prompt-core.ts')
    assert.equal(vendor(dir, '--check').status, 1)
    assert.equal(vendor(dir).status, 0)
    const copy = readFileSync(file, 'utf8')
    assert.equal(copy.slice(copy.indexOf('\n') + 1), read('suggest.ts'))
    assert.match(copy.slice(0, copy.indexOf('\n')), /^\/\/ next-prompt-core \d+\.\d+\.\d+ \([0-9a-f]+(\+dirty)?\)/)
    assert.equal(vendor(dir, '--check').status, 0)
    writeFileSync(file, copy.replace('MAX_SUGGESTIONS = 3', 'MAX_SUGGESTIONS = 4'))
    assert.equal(vendor(dir, '--check').status, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
