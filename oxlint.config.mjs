import { extendGithooks } from "../githooks/oxlint.config.mjs";

export default extendGithooks({
	ignorePatterns: ["amazon-brand-whitelist.js", "web-ext-artifacts/**", "icons/**"],
	globals: {
		browser: "readonly",
		chrome: "readonly",
	},
});
