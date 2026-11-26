import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

// Vendored from the shared githooks Oxlint configuration (githooks/oxlint.config.mjs,
// synced 2026-11-26) so this repo is self-contained without depending on a sibling checkout.
// Project-specific choices follow sharedOverrides. One exception: the shared test
// override does not turn vitest/require-hook on, since tests use node:test.

// Every category except the experimental nursery, and every native plugin, is on
// (`eslint` rules need no plugin flag in the list, but naming it is harmless).
// https://oxc.rs/docs/guide/usage/linter/config.html
const allCategories = {
	correctness: "error",
	pedantic: "error",
	perf: "error",
	restriction: "error",
	style: "error",
	suspicious: "error",
};

const allPlugins = [
	"eslint",
	"import",
	"jsdoc",
	"jsx-a11y",
	"node",
	"oxc",
	"promise",
	"react",
	"react-perf",
	"typescript",
	"unicorn",
	"vitest",
];

// No `nextjs` or `vue` plugin: their rules misfire outside those frameworks. A
// project that uses one adds it to its plugins.

// No `jest` plugin: with Vitest tests it repeats every `vitest` finding. A Jest
// project adds it through `local.plugins`.

// Rules that are off, each with its reason.
const disabledRules = {
	// Reorder whole modules and catch no bugs.
	"import/exports-last": "off",
	"import/group-exports": "off",
	// The complexity and file-length limits cover size.
	"eslint/max-lines-per-function": "off",
	"eslint/max-statements": "off",
	"unicorn/max-nested-calls": "off",
	// Test boilerplate; Vitest has a default timeout.
	"vitest/prefer-expect-assertions": "off",
	"vitest/require-test-timeout": "off",
	// The tags only repeat the TypeScript types.
	"jsdoc/require-param": "off",
	"jsdoc/require-returns": "off",
	// Key order carries meaning, `i++` is clear, an early `continue` is a guard
	// clause, and `new Promise` is how a callback API gets wrapped.
	"eslint/sort-keys": "off",
	"eslint/no-plusplus": "off",
	"eslint/no-continue": "off",
	"promise/avoid-new": "off",
	// Third-party and DOM types are mutable and use null.
	"typescript/prefer-readonly-parameter-types": "off",
	"unicorn/no-null": "off",
	// Normal in Node projects.
	"import/no-nodejs-modules": "off",
	"import/no-relative-parent-imports": "off",
	// Opposes promise-function-async.
	"eslint/require-await": "off",
	"typescript/require-await": "off",
	// Opposes valid-title.
	"vitest/prefer-describe-function-title": "off",
	// Its autofix mangles names and acronyms (`HTTPClient` becomes `hTTPClient`).
	"vitest/prefer-lowercase-title": "off",
	// Their rewrites change behaviour or break type checking.
	"typescript/consistent-type-definitions": "off",
	"unicorn/prefer-dom-node-dataset": "off",
	"unicorn/prefer-dom-node-text-content": "off",
	"unicorn/prefer-number-coercion": "off",
	// landmines/max-file-lines (500, skipping tests and generated files) is the
	// one file-length limit.
	"eslint/max-lines": "off",
	// Separate declarations are easier to read and edit.
	"eslint/one-var": "off",
	// Fires on the continuation lines of wrapped comments.
	"eslint/capitalized-comments": "off",
	// Requires `const f = () =>`, which forces helpers above their callers.
	"eslint/func-style": "off",
	// Rejects declaration files with no imports or exports, and the `export {}`
	// that would satisfy it is rejected by unicorn/require-module-specifiers.
	"import/unambiguous": "off",
	// Its autofix turns getElementById into querySelector, losing the HTMLElement
	// type.
	"unicorn/prefer-query-selector": "off",
	// oxfmt sorts imports (see .oxfmtrc.json) in a different order.
	"eslint/sort-imports": "off",
	// oxfmt writes what these two reject.
	"unicorn/no-nested-ternary": "off",
	"unicorn/number-literal-case": "off",
	// Opposes unicorn/prefer-ternary.
	"eslint/no-ternary": "off",
	// `undefined` is how the language says "no value".
	"eslint/no-undefined": "off",
	// With import/no-default-export, these would ban or force every export shape.
	"import/no-named-export": "off",
	"import/prefer-default-export": "off",
	// Opposes unicorn/prefer-top-level-await.
	"node/no-top-level-await": "off",
	// Ban syntax that prefer-await-to-then, prefer-optional-chain and
	// prefer-object-spread require.
	"oxc/no-async-await": "off",
	"oxc/no-optional-chaining": "off",
	"oxc/no-rest-spread-properties": "off",
	// Pre-React-17 JSX transform only.
	"react/react-in-jsx-scope": "off",
	// Each opposes a sibling rule that stays on.
	"vitest/no-importing-vitest-globals": "off",
	"vitest/prefer-called-once": "off",
	"vitest/prefer-to-be-falsy": "off",
	"vitest/prefer-to-be-truthy": "off",
	// Opposes prefer-object-spread inside `map`.
	"oxc/no-map-spread": "off",
	// An explicit `= undefined` defeats definite-assignment checking.
	"eslint/init-declarations": "off",
	// Rejects `className` and `style`, spreading into UI primitives, literal text
	// without i18n, and ordinary nesting.
	"react/forbid-component-props": "off",
	"react/jsx-props-no-spreading": "off",
	"react/jsx-no-literals": "off",
	"react/jsx-max-depth": "off",
	// A short note beside the code it explains is fine.
	"eslint/no-inline-comments": "off",
	// Flags synchronous callbacks too.
	"promise/prefer-await-to-callbacks": "off",
};

// Every rule in https://github.com/interfere-inc/landmines. Listed by name so
// that an upgrade cannot add rules unnoticed.
const landminesRules = Object.fromEntries(
	[
		"colocated-tests",
		"declared-test-inputs",
		"max-exports-per-module",
		"max-file-lines",
		"max-files-per-directory",
		"no-clipboard-read-text",
		"no-cold-import-in-test",
		"no-cold-start-in-test",
		"no-conditional-expect",
		"no-elapsed-time-bound",
		"no-fixed-sleep",
		"no-flake-masking",
		"no-github-scripts",
		"no-imported-mutation",
		"no-inline-hex-encoding",
		"no-parameter-branch",
		"no-prefix-cluster",
		"no-project-max-workers",
		"no-scripts-directory",
		"no-self-container-query",
		"no-shared-signal",
		"no-silent-catch",
		"no-stale-render-assertion",
		"no-styling-class-assertion",
		"no-test-doubles",
		"no-unsignaled-poll",
		"package-exports",
		"package-scripts",
		"strict-msw",
		"test-dir-only-cross-functional",
		"test-file-names",
	].map((name) => [`landmines/${name}`, "error"]),
);

// landmines/no-explicit-return-types is left out: it forbids what
// typescript/explicit-function-return-type requires.
// landmines/no-comments is left out too: comments explaining why are wanted here.
// So is landmines/padding-between-statements: blank lines are the author's call.

// Rules that stay on with an option changed from the default.
const adjustedRules = {
	// The defaults (3 and 10) flag ordinary code.
	"eslint/max-params": ["error", { max: 4 }],
	"import/max-dependencies": ["error", { max: 15, ignoreTypeImports: true }],
	// no-floating-promises asks for `void` on a deliberate fire-and-forget.
	"eslint/no-void": ["error", { allowAsStatement: true }],
	// A name explains a number; these four rarely need one.
	"eslint/no-magic-numbers": ["error", { ignore: [-1, 0, 1, 2] }],
	// A ternary only where it fits on one line.
	"unicorn/prefer-ternary": ["error", "only-single-line"],
	// import/consistent-type-specifier-style requires a separate `import type`.
	"eslint/no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
	// Function declarations are hoisted, so using one before it is safe.
	"eslint/no-use-before-define": ["error", { functions: false }],
	// The default allows only .jsx, which rejects every TypeScript component.
	"react/jsx-filename-extension": ["error", { extensions: [".jsx", ".tsx"] }],
	// The autofix would otherwise write `x.privateMethod`, which TypeScript rejects.
	"typescript/dot-notation": ["error", { allowPrivateClassPropertyAccess: true }],
	// Vitest's expect takes a failure message as a second argument.
	"vitest/valid-expect": ["error", { maxArgs: 2 }],
	// Count assertion helpers such as `assertValid` as assertions.
	"vitest/expect-expect": ["error", { assertFunctionNames: ["expect", "expect*", "assert*"] }],
	// Vitest reads this tag to pick a test file's environment.
	"jsdoc/check-tag-names": ["error", { definedTags: ["vitest-environment"] }],
	// Conventional generic type parameter names.
	"eslint/id-length": ["error", { exceptions: ["A", "B", "C", "D", "E", "K", "T", "U", "V"] }],
	// React components are PascalCase and hooks camelCase.
	"unicorn/filename-case": [
		"error",
		{ cases: { camelCase: true, kebabCase: true, pascalCase: true } },
	],
};

// Tests are made of literal values, repeated assertions and short names, and
// landmines/no-conditional-expect already catches the conditional that matters.
const sharedOverrides = [
	{
		files: ["**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}", "**/__tests__/**"],
		rules: {
			"eslint/id-length": "off",
			"eslint/no-magic-numbers": "off",
			"vitest/max-expects": "off",
			"vitest/no-conditional-in-test": "off",
		},
	},
	// TypeScript carries the types, so JSDoc need not repeat them.
	{
		files: ["**/*.{ts,tsx,mts,cts}"],
		rules: {
			"jsdoc/require-param-type": "off",
			"jsdoc/require-returns-type": "off",
		},
	},
	// Tools load their config from a default export.
	{
		files: ["**/*.config.{js,ts,mjs,mts,cjs,cts}"],
		rules: { "import/no-default-export": "off" },
	},
];

const ignorePatterns = [
	...new Set([
		...(cloudflare.ignorePatterns ?? []),
		".agent/**",
		".agents/**",
		".claude/**",
		".codex/**",
		".continue/**",
		".cursor/**",
		".gemini/**",
		".opencode/**",
		".pi/**",
		".roo/**",
		".windsurf/**",
		"node_modules/**",
		"dist/**",
		"coverage/**",
		"amazon-brand-whitelist.js",
		"web-ext-artifacts/**",
		"icons/**",
	]),
];

// Project-specific choices over the shared githooks set, each with its reason.
const projectRules = {
	// Plain JavaScript cannot annotate catch callback parameters.
	"typescript/use-unknown-in-catch-callback-variable": "off",
	// Plain JavaScript parameters are inferred as `any` without TypeScript annotations.
	"typescript/strict-boolean-expressions": "off",
	// Plain JavaScript relies on `||` for empty-string fallbacks where `??` would change behavior.
	"typescript/prefer-nullish-coalescing": "off",
	// `verify` and `format:check` are documented in AGENTS.md, README.md, and the release skill.
	"landmines/package-scripts": "off",
	// All tests live under test/ to avoid cluttering the unbundled extension root.
	"landmines/test-dir-only-cross-functional": "off",
	// Uses Node's built-in `node:test`, not Vitest.
	"vitest/no-import-node-test": "off",
	// Uses `node:test` (not Vitest), and the rule misclassifies classic top-level script setup in extension entrypoints.
	"vitest/require-hook": "off",
};

const projectOverrides = [
	// Unbundled UMD module shared by classic extension scripts and CommonJS Node tests.
	{
		files: ["prime-rank-shared.js"],
		rules: {
			"import/no-commonjs": "off",
			"landmines/max-file-lines": "off",
			"unicorn/consistent-function-scoping": "off",
			"unicorn/prefer-module": "off",
		},
	},
	// MV3 classic scripts run in isolated extension/page worlds without ES modules or top-level await; console reports failures.
	{
		files: ["background.js", "popup.js", "content-script.js"],
		rules: {
			"eslint/no-implicit-globals": "off",
			"no-console": "off",
			"unicorn/prefer-top-level-await": "off",
		},
	},
	// Unbundled MV3 content script shipped directly in manifest.json and AMO packages.
	{
		files: ["content-script.js"],
		rules: { "landmines/max-file-lines": "off" },
	},
	// CommonJS `node:test` suites reading classic scripts and fixtures from disk.
	{
		files: ["test/**/*.js"],
		rules: {
			"eslint/no-implicit-globals": "off",
			"import/no-commonjs": "off",
			"node/no-sync": "off",
			"typescript/no-require-imports": "off",
			"typescript/no-var-requires": "off",
			"unicorn/prefer-module": "off",
		},
	},
	// Runs unbundled classic extension scripts inside an isolated scope in the test realm.
	{
		files: ["test/content-script-dom.test.js"],
		rules: {
			"eslint/no-new-func": "off",
			"typescript/no-implied-eval": "off",
		},
	},
	// Black-box CLI tests invoke `.claude/hooks/guard.mjs` via `spawnSync` per payload.
	{
		files: ["test/hooks.test.mjs"],
		rules: {
			"landmines/no-cold-start-in-test": "off",
			"node/no-sync": "off",
		},
	},
];

export default defineConfig({
	categories: allCategories,
	env: { ...cloudflare.env },
	extends: [cloudflare],
	globals: {
		browser: "readonly",
		chrome: "readonly",
		importScripts: "readonly",
	},
	ignorePatterns,
	jsPlugins: [
		{ name: "complexity", specifier: "oxlint-plugin-complexity" },
		{ name: "landmines", specifier: "@interfere/landmines" },
	],
	overrides: [...sharedOverrides, ...projectOverrides],
	plugins: allPlugins,
	rules: {
		"complexity/complexity": ["error", { cognitive: 15, cyclomatic: 20, minLines: 0 }],
		...landminesRules,
		...disabledRules,
		...adjustedRules,
		...projectRules,
	},
});
