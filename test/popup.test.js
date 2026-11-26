const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("linkedom");

const root = path.resolve(__dirname, "..");
const popupHtml = fs.readFileSync(path.join(root, "popup.html"), "utf8");
const sharedSource = fs.readFileSync(path.join(root, "prime-rank-shared.js"), "utf8");
const popupSource = fs.readFileSync(path.join(root, "popup.js"), "utf8");

async function drainMicrotasks(remaining = 10) {
	if (remaining <= 0) {
		return;
	}

	await Promise.resolve();
	await drainMicrotasks(remaining - 1);
}

async function flushPendingTimers(pendingTimers, remaining = 100) {
	if (remaining <= 0 || pendingTimers.size === 0) {
		return;
	}

	const nextEntry = pendingTimers.entries().next().value;

	if (!nextEntry) {
		return;
	}

	const [id, fn] = nextEntry;
	pendingTimers.delete(id);
	fn();
	await drainMicrotasks();
	await flushPendingTimers(pendingTimers, remaining - 1);
}

function createFakeTimers() {
	let nextTimerId = 1;
	const pendingTimers = new Map();

	function scheduleTimeout(fn) {
		const id = nextTimerId;
		nextTimerId += 1;
		pendingTimers.set(id, fn);
		return id;
	}

	function cancelTimeout(id) {
		pendingTimers.delete(id);
	}

	async function flush() {
		await drainMicrotasks();
		await flushPendingTimers(pendingTimers);
	}

	return {
		pendingTimers,
		scheduleTimeout,
		cancelTimeout,
		flush,
	};
}

function computeChanges(storage, values) {
	const changes = {};

	for (const [key, value] of Object.entries(values)) {
		if (storage[key] !== value) {
			changes[key] = { oldValue: storage[key], newValue: value };
		}
	}

	return changes;
}

function createPopupEnv({ initialStorage = {}, pageStatus = null, whitelistStatus } = {}) {
	const { document, window: domWindow } = parseHTML(popupHtml);
	const timers = createFakeTimers();
	const storage = { ...initialStorage };
	const storageListeners = [];
	const setCalls = [];
	const resolvedWhitelist = whitelistStatus ?? {
		count: 3273,
		source: "bundled",
		fetchedAt: 0,
		syncStatus: "idle",
		lastError: "",
	};

	const mockBrowser = {
		storage: {
			local: {
				async get(defaults) {
					return { ...defaults, ...storage };
				},
				async set(values) {
					setCalls.push(values);
					const changes = computeChanges(storage, values);
					Object.assign(storage, values);
					if (Object.keys(changes).length > 0) {
						for (const listener of storageListeners) {
							listener(changes, "local");
						}
					}
				},
			},
			onChanged: {
				addListener(listener) {
					storageListeners.push(listener);
				},
			},
		},
		tabs: {
			async query() {
				return [{ id: 1 }];
			},
			async sendMessage(_tabId, message) {
				if (message?.type === "prime-rank-filter:get-page-status") {
					return pageStatus;
				}
				return null;
			},
		},
		runtime: {
			async sendMessage(message) {
				if (message?.type === "prime-rank-filter:get-whitelist-status") {
					return resolvedWhitelist;
				}
				if (message?.type === "prime-rank-filter:refresh-brand-whitelist") {
					return resolvedWhitelist;
				}
				return null;
			},
		},
	};

	const context = vm.createContext({
		document,
		window: domWindow,
		browser: mockBrowser,
		console,
		Intl,
		Date,
		Event: domWindow.Event,
		setTimeout: (fn) => timers.scheduleTimeout(fn),
		clearTimeout: (id) => {
			timers.cancelTimeout(id);
		},
	});
	context.globalThis = context;
	context.addEventListener = (type, fn) => {
		domWindow.addEventListener(type, fn);
	};

	vm.runInContext(sharedSource, context, { filename: "prime-rank-shared.js" });
	vm.runInContext(popupSource, context, { filename: "popup.js" });

	return {
		document,
		domWindow,
		timers,
		storage,
		storageListeners,
		setCalls,
		browser: mockBrowser,
		async ready() {
			await drainMicrotasks();
		},
	};
}

test("popup renders paused state, collapsible whitelist, and active preset", async () => {
	const env = createPopupEnv({
		initialStorage: { enabled: false, minimumRatings: 250, useBrandWhitelist: false },
	});
	await env.ready();

	const dependentControls = env.document.getElementById("dependentControls");
	const whitelistDetails = env.document.getElementById("whitelistDetails");
	const badge = env.document.getElementById("whitelistCountBadge");
	const preset250 = env.document.querySelector('[data-preset="250"]');
	const preset100 = env.document.querySelector('[data-preset="100"]');

	assert.equal(dependentControls.classList.contains("is-paused"), true);
	assert.equal(whitelistDetails.open, false);
	assert.equal(badge.textContent, "3,273");
	assert.equal(preset250.getAttribute("aria-pressed"), "true");
	assert.equal(preset100.getAttribute("aria-pressed"), "false");
});

test("popup prevents form submission reload and persists preset button clicks", async () => {
	const env = createPopupEnv();
	await env.ready();

	const form = env.document.getElementById("controlsForm");
	const submitEvent = new env.domWindow.Event("submit", { cancelable: true });
	form.dispatchEvent(submitEvent);
	assert.equal(submitEvent.defaultPrevented, true);

	env.document.querySelector('[data-preset="1000"]').click();
	await env.timers.flush();

	assert.equal(env.document.getElementById("minimumRatings").value, "1000");
	assert.equal(env.storage.minimumRatings, 1000);
	assert.equal(env.document.getElementById("status").textContent, "Settings saved.");
});

test("popup debounces minimumRatings input and avoids self-triggered storage flicker", async () => {
	const env = createPopupEnv();
	await env.ready();

	const input = env.document.getElementById("minimumRatings");
	input.value = "500";
	input.dispatchEvent(new env.domWindow.Event("input"));

	assert.equal(env.setCalls.length, 0, "input should debounce before writing storage");

	await env.timers.flush();
	assert.equal(env.setCalls.length, 1);
	assert.equal(env.storage.minimumRatings, 500);
	assert.equal(env.document.getElementById("status").textContent, "Settings saved.");

	// Simulate an external update changing a setting from another tab/context
	env.storage.minimumRatings = 750;
	for (const listener of env.storageListeners) {
		listener({ minimumRatings: { oldValue: 500, newValue: 750 } }, "local");
	}
	await env.timers.flush();
	assert.equal(env.document.getElementById("minimumRatings").value, "750");
	assert.equal(env.document.getElementById("status").textContent, "Settings updated.");
});

test("popup auto-opens whitelist section when enabled or when refresh has an error", async () => {
	const enabledEnv = createPopupEnv({
		initialStorage: { useBrandWhitelist: true },
	});
	await enabledEnv.ready();
	assert.equal(enabledEnv.document.getElementById("whitelistDetails").open, true);

	const errorEnv = createPopupEnv({
		initialStorage: { useBrandWhitelist: false },
		whitelistStatus: {
			count: 3273,
			source: "bundled",
			fetchedAt: 1000,
			syncStatus: "error",
			lastError: "offline",
		},
	});
	await errorEnv.ready();
	assert.equal(errorEnv.document.getElementById("whitelistDetails").open, true);
	assert.match(errorEnv.document.getElementById("whitelistError").textContent, /offline/u);
});

test("popup renders stat chips and status across active, warning, and disabled pages", async () => {
	const activeEnv = createPopupEnv({
		pageStatus: {
			enabled: true,
			supportedPage: true,
			visibleCount: 12,
			hiddenCount: 8,
			hiddenBySponsored: 3,
			hiddenSponsoredModules: 1,
			hiddenByRatings: 5,
			hiddenByBrand: 0,
			primeStatus: "enforced",
			minimumRatings: 100,
		},
	});
	await activeEnv.ready();
	const activeChips = [...activeEnv.document.querySelectorAll(".stat-chip")].map(
		(node) => node.textContent,
	);
	assert.deepEqual(activeChips, [
		"12 shown",
		"8 hidden",
		"3 sponsored",
		"1 ad modules",
		"5 low-review",
	]);
	assert.equal(activeEnv.document.getElementById("pageStatus").dataset.status, "active");

	const warningEnv = createPopupEnv({
		pageStatus: {
			enabled: true,
			supportedPage: true,
			visibleCount: 4,
			hiddenCount: 0,
			hiddenBySponsored: 0,
			hiddenSponsoredModules: 0,
			hiddenByRatings: 0,
			hiddenByBrand: 0,
			primeStatus: "missing-token",
			minimumRatings: 100,
		},
	});
	await warningEnv.ready();
	assert.equal(warningEnv.document.getElementById("pageStatus").dataset.status, "warning");

	const disabledEnv = createPopupEnv({
		pageStatus: {
			enabled: false,
			supportedPage: true,
			totalCount: 24,
		},
	});
	await disabledEnv.ready();
	assert.equal(disabledEnv.document.getElementById("pageStatus").dataset.status, "disabled");
	assert.deepEqual(
		[...disabledEnv.document.querySelectorAll(".stat-chip")].map((node) => node.textContent),
		["24 total", "Paused"],
	);
});
