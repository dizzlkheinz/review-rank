const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const backgroundSource = fs.readFileSync(path.join(root, "background.js"), "utf8");

function createBackgroundHarness({ initialStorage = {}, fetchImpl, existingAlarm = null } = {}) {
	const storage = { ...initialStorage };
	let alarm = existingAlarm;
	/** @type {string[]} */
	const alarmsCleared = [];
	/** @type {Array<{ text: string, tabId?: number }>} */
	const badgeTexts = [];
	/** @type {Array<{ color: string, tabId?: number }>} */
	const badgeColors = [];
	const calls = {
		fetch: 0,
		alarmsCreated: [],
		alarmsCleared,
		sentMessages: [],
		badgeTexts,
		badgeColors,
	};
	const listeners = {
		installed: [],
		startup: [],
		alarm: [],
		storageChanged: [],
		message: [],
	};
	const local = {
		async get(keys) {
			if (keys === null || keys === undefined) {
				return { ...storage };
			}
			if (Array.isArray(keys)) {
				return Object.fromEntries(keys.map((key) => [key, storage[key]]));
			}
			if (typeof keys === "string") {
				return { [keys]: storage[keys] };
			}
			return {
				...keys,
				...Object.fromEntries(
					Object.keys(keys)
						.filter((key) => key in storage)
						.map((key) => [key, storage[key]]),
				),
			};
		},
		async set(values) {
			Object.assign(storage, values);
		},
	};
	const mockBrowser = {
		storage: {
			local,
			onChanged: {
				addListener(fn) {
					listeners.storageChanged.push(fn);
				},
			},
		},
		runtime: {
			onInstalled: {
				addListener(fn) {
					listeners.installed.push(fn);
				},
			},
			onStartup: {
				addListener(fn) {
					listeners.startup.push(fn);
				},
			},
			onMessage: {
				addListener(fn) {
					listeners.message.push(fn);
				},
			},
		},
		alarms: {
			create(name, options) {
				calls.alarmsCreated.push({ name, options });
				alarm = { name, ...options };
			},
			async clear(name) {
				calls.alarmsCleared.push(name);
				alarm = null;
				return true;
			},
			async get(name) {
				return alarm?.name === name ? alarm : undefined;
			},
			onAlarm: {
				addListener(fn) {
					listeners.alarm.push(fn);
				},
			},
		},
		tabs: {
			async sendMessage(tabId, message) {
				calls.sentMessages.push({ tabId, message });
			},
		},
		action: {
			setBadgeText(details) {
				calls.badgeTexts.push(details);
			},
			setBadgeBackgroundColor(details) {
				calls.badgeColors.push(details);
			},
		},
	};
	const context = vm.createContext({
		browser: mockBrowser,
		console: { debug: () => null, error: () => null, warn: () => null, log: () => null },
		AbortController,
		TextDecoder,
		URL,
		Date,
		setTimeout,
		clearTimeout,
		fetch: async (...args) => {
			calls.fetch += 1;
			if (!fetchImpl) {
				throw new Error("Unexpected fetch");
			}
			return fetchImpl(...args);
		},
	});
	context.importScripts = (...files) => {
		for (const file of files) {
			vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, {
				filename: file,
			});
		}
	};
	vm.runInContext(backgroundSource, context, { filename: "background.js" });

	return {
		context,
		storage,
		calls,
		listeners,
		async ready() {
			// Let background.js's fire-and-forget startup initialization settle.
			await new Promise((resolve) => {
				setImmediate(resolve);
			});
			await new Promise((resolve) => {
				setImmediate(resolve);
			});
		},
		async sync(options = {}) {
			return vm.runInContext(`syncBrandWhitelist(${JSON.stringify(options)})`, context);
		},
		async send(message) {
			const [listener] = listeners.message;
			assert.ok(listener, "background message listener registered");
			return new Promise((resolve, reject) => {
				const keepAlive = listener(message, {}, (response) => {
					resolve(response);
				});
				if (keepAlive !== true) {
					reject(new Error("Expected async message response"));
				}
			});
		},
	};
}

const REMOTE_BRANDS = Array.from({ length: 3000 }, (_unused, index) => `Brand ${index}`);

function successfulResponse(text = `${REMOTE_BRANDS.join("\n")}\n`) {
	return new Response(text);
}

async function syncOverExistingBrand(response) {
	const harness = createBackgroundHarness({
		initialStorage: {
			brandWhitelist: ["Existing Brand"],
			brandWhitelistFetchedAt: 1,
			brandWhitelistSource: "remote",
		},
		fetchImpl: async () => response,
	});
	await harness.ready();
	const status = await harness.sync({ force: true });
	return { status, brands: [...harness.storage.brandWhitelist] };
}

test("background initializes fallback while disabled and does not fetch", async () => {
	const harness = createBackgroundHarness();
	await harness.ready();
	assert.ok(harness.storage.brandWhitelist.length > 0, "bundled whitelist is stored");
	assert.equal(harness.storage.brandWhitelistSource, "bundled");
	assert.equal(harness.calls.fetch, 0);
	assert.deepEqual(harness.calls.alarmsCleared, ["prime-rank-filter-refresh-brand-whitelist"]);
	const status = await harness.send({
		type: "prime-rank-filter:get-whitelist-status",
	});
	assert.equal(status.source, "bundled");
	assert.equal(status.count, harness.storage.brandWhitelist.length);
});

test("enabling whitelist schedules a daily refresh and starts a sync; disabling clears it", async () => {
	const harness = createBackgroundHarness({
		fetchImpl: async () => successfulResponse(),
	});
	await harness.ready();
	const [changeListener] = harness.listeners.storageChanged;
	harness.storage.brandWhitelistFetchedAt = 1;
	harness.storage.useBrandWhitelist = true;
	changeListener({ useBrandWhitelist: { oldValue: false, newValue: true } }, "local");
	await harness.ready();
	assert.equal(harness.calls.alarmsCreated.length, 1);
	assert.deepEqual(structuredClone(harness.calls.alarmsCreated[0]), {
		name: "prime-rank-filter-refresh-brand-whitelist",
		options: { delayInMinutes: 1440, periodInMinutes: 1440 },
	});
	assert.equal(harness.calls.fetch, 1);

	harness.storage.useBrandWhitelist = false;
	changeListener({ useBrandWhitelist: { oldValue: true, newValue: false } }, "local");
	await harness.ready();
	assert.equal(harness.calls.alarmsCleared.at(-1), "prime-rank-filter-refresh-brand-whitelist");
});

test("concurrent refresh requests share one remote request", async () => {
	let releaseFetch = null;
	const fetchGate = new Promise((resolve) => {
		releaseFetch = resolve;
	});
	const harness = createBackgroundHarness({
		fetchImpl: async () => {
			await fetchGate;
			return successfulResponse();
		},
	});
	await harness.ready();
	const first = harness.sync({ force: true });
	const second = harness.sync({ force: true });
	await new Promise((resolve) => {
		setImmediate(resolve);
	});
	assert.equal(harness.calls.fetch, 1);
	releaseFetch();
	const [firstStatus, secondStatus] = await Promise.all([first, second]);
	assert.deepEqual(firstStatus, secondStatus);
	assert.equal(firstStatus.source, "remote");
	assert.deepEqual([...harness.storage.brandWhitelist], REMOTE_BRANDS);
});

test("failed refresh preserves a stored whitelist and records failure status", async () => {
	const harness = createBackgroundHarness({
		initialStorage: {
			brandWhitelist: ["Existing Brand"],
			brandWhitelistFetchedAt: Date.now(),
			brandWhitelistSource: "remote",
		},
		fetchImpl: async () => {
			throw new Error("offline");
		},
	});
	await harness.ready();
	const status = await harness.sync({ force: true });
	assert.deepEqual(harness.storage.brandWhitelist, ["Existing Brand"]);
	assert.equal(status.source, "remote");
	assert.equal(status.syncStatus, "error");
	assert.equal(status.lastError, "offline");
	assert.ok(status.lastAttemptAt > 0);
});

test("truncated or non-brand responses do not replace a stored whitelist", async () => {
	for (const text of ["Acme\nGlobex\n", "<p>Service unavailable</p>\n".repeat(3000), ""]) {
		// oxlint-disable-next-line no-await-in-loop
		const { status, brands } = await syncOverExistingBrand(successfulResponse(text));
		assert.deepEqual(brands, ["Existing Brand"]);
		assert.equal(status.syncStatus, "error");
		assert.match(status.lastError, /looks incomplete/u);
	}
});

test("implausible entries are dropped from an otherwise valid whitelist", async () => {
	const text = [...REMOTE_BRANDS, "<script>", "x".repeat(101)].join("\n");
	const { status, brands } = await syncOverExistingBrand(successfulResponse(text));
	assert.equal(status.syncStatus, "idle");
	assert.deepEqual(brands, REMOTE_BRANDS);
});

test("an oversized body without a content length stops downloading at the cap", async () => {
	let sentChunks = 0;
	const body = new ReadableStream({
		pull(controller) {
			sentChunks += 1;
			controller.enqueue(new Uint8Array(256 * 1024).fill(65));
		},
	});
	const { status, brands } = await syncOverExistingBrand(new Response(body));
	assert.deepEqual(brands, ["Existing Brand"]);
	assert.match(status.lastError, /too large/u);
	assert.ok(sentChunks <= 7, `stopped after ${sentChunks} chunks`);
});

test("failed first refresh keeps the bundled fallback available", async () => {
	const harness = createBackgroundHarness({
		fetchImpl: async () => {
			throw new Error("offline");
		},
	});
	await harness.ready();
	const result = await harness.sync({ force: true });
	assert.ok(harness.storage.brandWhitelist.length > 0);
	assert.equal(result.source, "bundled");
	assert.equal(result.syncStatus, "error");
	assert.equal(result.lastError, "offline");
});

test("an alarm refreshes the whitelist even when storage is enabled", async () => {
	const harness = createBackgroundHarness({
		initialStorage: {
			useBrandWhitelist: true,
			brandWhitelist: ["Old Brand"],
			brandWhitelistFetchedAt: Date.now(),
		},
		fetchImpl: async () => successfulResponse(),
	});
	await harness.ready();
	const [alarmListener] = harness.listeners.alarm;
	alarmListener({ name: "unrelated-alarm" });
	await harness.ready();
	assert.equal(harness.calls.fetch, 0);
	alarmListener({ name: "prime-rank-filter-refresh-brand-whitelist" });
	await harness.ready();
	assert.equal(harness.calls.fetch, 1);
	assert.equal(harness.storage.brandWhitelistSource, "remote");
});

test("worker startup preserves an existing daily alarm", async () => {
	const harness = createBackgroundHarness({
		initialStorage: {
			useBrandWhitelist: true,
			brandWhitelist: ["Existing Brand"],
			brandWhitelistFetchedAt: Date.now(),
		},
		existingAlarm: {
			name: "prime-rank-filter-refresh-brand-whitelist",
			scheduledTime: Date.now() + 60_000,
		},
	});
	await harness.ready();
	assert.equal(harness.calls.alarmsCreated.length, 0);
	assert.deepEqual(harness.calls.alarmsCleared, []);
});

test("startup recovery leaves an in-process refresh marked as syncing", async () => {
	let releaseFetch = null;
	const fetchGate = new Promise((resolve) => {
		releaseFetch = resolve;
	});
	const harness = createBackgroundHarness({
		initialStorage: {
			useBrandWhitelist: true,
			brandWhitelist: ["Existing Brand"],
			brandWhitelistFetchedAt: 1,
		},
		fetchImpl: async () => {
			await fetchGate;
			return successfulResponse();
		},
	});
	await new Promise((resolve) => {
		setImmediate(resolve);
	});
	assert.equal(harness.storage.brandWhitelistSyncStatus, "syncing");
	harness.listeners.startup[0]();
	await new Promise((resolve) => {
		setImmediate(resolve);
	});
	assert.equal(harness.storage.brandWhitelistSyncStatus, "syncing");
	releaseFetch();
	await harness.ready();
	assert.equal(harness.storage.brandWhitelistSyncStatus, "idle");
});

test("onInstalled seeds bundled fallback without fetching when whitelist is disabled", async () => {
	const harness = createBackgroundHarness({
		fetchImpl: async () => successfulResponse(),
	});
	await harness.ready();
	harness.listeners.installed[0]();
	await harness.ready();
	assert.equal(harness.calls.fetch, 0);
	assert.equal(harness.storage.brandWhitelistSource, "bundled");
	assert.ok(harness.storage.brandWhitelist.length > 0);
});

test("updateBadge targets tabId 0 and sanitizes invalid hiddenCount", async () => {
	const harness = createBackgroundHarness();
	await harness.ready();
	const [messageListener] = harness.listeners.message;

	messageListener(
		{
			type: "prime-rank-filter:update-badge",
			enabled: true,
			supportedPage: true,
			hiddenCount: -5,
		},
		{ tab: { id: 0 } },
		() => null,
	);
	assert.deepEqual(structuredClone(harness.calls.badgeTexts.at(-1)), {
		text: "\u2713",
		tabId: 0,
	});

	messageListener(
		{
			type: "prime-rank-filter:update-badge",
			enabled: true,
			supportedPage: true,
			hiddenCount: 4.8,
		},
		{ tab: { id: 0 } },
		() => null,
	);
	assert.deepEqual(structuredClone(harness.calls.badgeTexts.at(-1)), {
		text: "4",
		tabId: 0,
	});
});
