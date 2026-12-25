import * as astro from 'eslint-plugin-astro';
import globals from 'globals';

import js from '@eslint/js';
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

export default [
  js.configs.recommended,
  ...astro.configs['flat/recommended'],
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' }
    },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      ...tsPlugin.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }]
    }
  },
  {
    files: ['src/**/*.{astro,js,ts,tsx}', 'public/**/*.js'],
    languageOptions: {
      globals: globals.browser
    }
  },
  {
    // Tipo global de Astro (astro/client) para metadatos de imágenes importadas
    files: ['**/*.astro'],
    languageOptions: {
      globals: { ImageMetadata: 'readonly' }
    }
  },
  {
    files: ['scripts/**/*.{js,mjs,cjs}', '*.config.{js,mjs,ts}', 'tests/**'],
    languageOptions: {
      globals: globals.node
    }
  },
  {
    ignores: ['dist', 'node_modules', '.astro', '.astro/**']
  },
  {
    // Temporal: archivos administrados por el plugin sdd-tdd-loop 0.4.0 (no editables).
    // Quitar este bloque al actualizar el plugin a la versión que corrige sus errores de lint.
    ignores: ['scripts/agent-loop/**', 'scripts/commit-guard/**', 'scripts/list-workspaces.mjs']
  }
];