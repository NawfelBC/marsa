# @marsa/config

Shared TypeScript presets for every package and app.

- `tsconfig.base.json`: strict TypeScript for Node and bundler-consumed packages (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, no emit).
- `tsconfig.react.json`: the base plus DOM libs and the React JSX transform.

ESLint and Prettier configuration live at the repository root (`eslint.config.mjs`, `.prettierrc.json`) so one place defines the dependency rules between packages.
