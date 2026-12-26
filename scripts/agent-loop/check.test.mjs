import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatAndLintSteps, isSafePath, shellArgs } from './check.mjs';
import { testCommands } from './tdd.mjs';

const BRACKETS = 'src/pages/blog/tags/[tag].astro';

test('admite corchetes en rutas (rutas dinámicas de Astro)', () => {
  assert.equal(isSafePath(BRACKETS), true);
  assert.equal(isSafePath('src/pages/blog/[...slug].ts'), true);
});

test('sigue rechazando rutas con caracteres del shell', () => {
  for (const bad of [
    'a;b.ts',
    'a&b.ts',
    'a|b.ts',
    'a$b.ts',
    "a'b.ts",
    'a"b.ts',
    'a b.ts',
    'a`b.ts',
    'a%b.ts',
    'a^b.ts',
    'a!b.ts',
    'a\\b.ts',
    'a*b.ts',
    'a?b.ts',
  ]) {
    assert.equal(isSafePath(bad), false, bad);
  }
});

test('entrecomilla solo las rutas con corchetes', () => {
  assert.equal(
    shellArgs(['src/a.ts', BRACKETS]),
    `src/a.ts "${BRACKETS}"`,
  );
});

test('el formato y el lint reciben la ruta con corchetes entrecomillada', () => {
  const steps = formatAndLintSteps(
    ['src/a.ts', 'src/pages/[slug].ts'],
    [{ name: null, location: '.' }],
    'HEAD',
    { format: 'x', lint: 'npm run lint -- {files}' },
  );
  assert.match(steps[0].command, / src\/a\.ts "src\/pages\/\[slug\]\.ts"$/);
  assert.equal(
    steps[1].command,
    'npm run lint -- src/a.ts "src/pages/[slug].ts"',
  );
});

test('los comandos de prueba entrecomillan rutas con corchetes', () => {
  assert.deepEqual(testCommands(['src/[id].test.ts'], 'npm test --'), [
    'npm test -- "src/[id].test.ts"',
  ]);
});
