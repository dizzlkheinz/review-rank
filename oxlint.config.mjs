import { extendGithooks } from "../githooks/oxlint.config.mjs";

export default extendGithooks({
	// JavaScript callbacks cannot use TypeScript parameter annotations.
	rules: { "typescript/use-unknown-in-catch-callback-variable": "off" },
	overrides: [
		// Keep helpers inside the UMD factory to avoid leaking extension globals.
		{ files: ["prime-rank-shared.js"], rules: { "unicorn/consistent-function-scoping": "off" } },
		// Node tests load classic extension scripts through CommonJS and VM contexts.
		{ files: ["test/**/*.js"], rules: { "typescript/no-require-imports": "off" } },
		{
			// Classic extension scripts cannot use top-level await; console reports failures.
			files: ["background.js", "popup.js", "content-script.js"],
			rules: { "no-console": "off", "unicorn/prefer-top-level-await": "off" },
		},
	],
	ignorePatterns: ["amazon-brand-whitelist.js", "web-ext-artifacts/**", "icons/**"],
	globals: {
		browser: "readonly",
		chrome: "readonly",
		importScripts: "readonly",
	},
});
