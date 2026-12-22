if (typeof importScripts === "function") {
	try {
		importScripts("prime-rank-shared.js", "amazon-brand-whitelist.js");
	} catch (error) {
		console.error("Review Rank background imports failed.", error);
	}
}

const extensionApi = globalThis.browser ?? globalThis.chrome;
const {
	BRAND_WHITELIST_MAX_AGE_MS,
	DEFAULT_STORAGE_STATE,
	normalizeBrandWhitelist,
	parseBrandWhitelist,
	shouldRefreshBrandWhitelist,
} = globalThis.PrimeRankShared;

const BRAND_WHITELIST_URL =
	"https://raw.githubusercontent.com/chris-mosley/AmazonBrandFilterList/main/brands.txt";
const BRAND_WHITELIST_ALARM = "prime-rank-filter-refresh-brand-whitelist";

let activeInitPromise = null;
let activeSyncPromise = null;

function getBundledBrandWhitelist() {
	return Array.isArray(globalThis.PRIME_RANK_BRAND_WHITELIST)
		? globalThis.PRIME_RANK_BRAND_WHITELIST
		: [];
}

async function getStoredWhitelistState() {
	return extensionApi.storage.local.get(DEFAULT_STORAGE_STATE);
}

function buildWhitelistStatus(rawState) {
	const whitelist = normalizeBrandWhitelist(rawState.brandWhitelist);

	return {
		count: whitelist.length,
		fetchedAt: Number(rawState.brandWhitelistFetchedAt || 0),
		source: rawState.brandWhitelistSource || (whitelist.length > 0 ? "bundled" : "unavailable"),
		lastAttemptAt: Number(rawState.brandWhitelistLastAttemptAt || 0),
		lastError: String(rawState.brandWhitelistLastError || ""),
		syncStatus: String(rawState.brandWhitelistSyncStatus || "idle"),
		maxAgeMs: BRAND_WHITELIST_MAX_AGE_MS,
	};
}

async function writeBundledWhitelist(options = {}) {
	const loadedAt = Number(options.loadedAt || Date.now());
	const bundledWhitelist = normalizeBrandWhitelist(getBundledBrandWhitelist());

	if (bundledWhitelist.length === 0) {
		throw new Error("Bundled whitelist snapshot is empty.");
	}

	const nextState = {
		brandWhitelist: bundledWhitelist,
		brandWhitelistFetchedAt: loadedAt,
		brandWhitelistSource: "bundled",
		brandWhitelistLastAttemptAt: loadedAt,
		brandWhitelistLastError: options.lastError || "",
		brandWhitelistSyncStatus: options.syncStatus || "idle",
	};

	await extensionApi.storage.local.set(nextState);
	return buildWhitelistStatus(nextState);
}

async function ensureBundledWhitelistFallback() {
	const storedState = await getStoredWhitelistState();
	const currentWhitelist = normalizeBrandWhitelist(storedState.brandWhitelist);

	if (currentWhitelist.length > 0) {
		return buildWhitelistStatus(storedState);
	}

	return writeBundledWhitelist();
}

const WHITELIST_FETCH_TIMEOUT_MS = 30_000;
const WHITELIST_MAX_SIZE_BYTES = 1_048_576;
const MAX_BRAND_LENGTH = 100;
const MARKUP_OR_CONTROL_PATTERN = /[<>{}\p{Cc}]/u;
// A list far smaller than the bundled snapshot is truncated or not a brand list.
const MIN_WHITELIST_SHARE_OF_BUNDLED = 0.5;
const MS_PER_MINUTE = 60_000;
const REFRESH_INTERVAL_MINUTES = BRAND_WHITELIST_MAX_AGE_MS / MS_PER_MINUTE;

function assertWhitelistResponseOk(response) {
	if (!response.ok) {
		throw new Error(`Whitelist fetch failed with status ${response.status}.`);
	}
}

function assertWhitelistResponseSize(response) {
	const contentLength = Number(response.headers.get("content-length") || 0);

	if (contentLength > WHITELIST_MAX_SIZE_BYTES) {
		throw new Error(
			`Whitelist response too large: ${contentLength} bytes (max ${WHITELIST_MAX_SIZE_BYTES}).`,
		);
	}
}

// Content-Length can be missing or describe the compressed size, so count the
// decoded bytes and stop downloading as soon as the cap is passed.
async function readWhitelistBody(response) {
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let receivedBytes = 0;
	let text = "";

	for (;;) {
		// Chunks of one stream can only be read in order.
		// oxlint-disable-next-line no-await-in-loop
		const { done, value } = await reader.read();

		if (done) {
			return text + decoder.decode();
		}

		receivedBytes += value.byteLength;

		if (receivedBytes > WHITELIST_MAX_SIZE_BYTES) {
			void reader.cancel();
			throw new Error(`Whitelist body too large (max ${WHITELIST_MAX_SIZE_BYTES} bytes).`);
		}

		text += decoder.decode(value, { stream: true });
	}
}

function isPlausibleBrand(brand) {
	return brand.length <= MAX_BRAND_LENGTH && !MARKUP_OR_CONTROL_PATTERN.test(brand);
}

function assertWhitelistCount(brands) {
	const bundledCount = getBundledBrandWhitelist().length;
	const minimum = Math.max(1, Math.ceil(bundledCount * MIN_WHITELIST_SHARE_OF_BUNDLED));

	if (brands.length < minimum) {
		throw new Error(
			`Whitelist looks incomplete: ${brands.length} valid brands (expected at least ${minimum}).`,
		);
	}
}

async function fetchRemoteBrandWhitelist() {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => {
		controller.abort();
	}, WHITELIST_FETCH_TIMEOUT_MS);

	try {
		const response = await fetch(BRAND_WHITELIST_URL, {
			cache: "no-store",
			signal: controller.signal,
		});

		assertWhitelistResponseOk(response);
		assertWhitelistResponseSize(response);
		const text = await readWhitelistBody(response);
		const brands = parseBrandWhitelist(text).filter((brand) => isPlausibleBrand(brand));

		assertWhitelistCount(brands);
		return brands;
	} finally {
		clearTimeout(timeoutId);
	}
}

function shouldSkipWhitelistRefresh(force, state) {
	return (
		!force &&
		!shouldRefreshBrandWhitelist({
			brandWhitelist: state.brandWhitelist,
			brandWhitelistFetchedAt: state.brandWhitelistFetchedAt,
		})
	);
}

async function markWhitelistSyncAttempt(attemptAt) {
	await extensionApi.storage.local.set({
		brandWhitelistLastAttemptAt: attemptAt,
		brandWhitelistLastError: "",
		brandWhitelistSyncStatus: "syncing",
	});
}

function buildRemoteWhitelistState(remoteWhitelist, attemptAt) {
	return {
		brandWhitelist: remoteWhitelist,
		brandWhitelistFetchedAt: attemptAt,
		brandWhitelistSource: "remote",
		brandWhitelistLastAttemptAt: attemptAt,
		brandWhitelistLastError: "",
		brandWhitelistSyncStatus: "idle",
	};
}

async function writeRemoteWhitelist(remoteWhitelist, attemptAt) {
	const nextState = buildRemoteWhitelistState(remoteWhitelist, attemptAt);
	await extensionApi.storage.local.set(nextState);
	return buildWhitelistStatus(nextState);
}

function getErrorMessage(error) {
	return error?.message || String(error);
}

async function recordWhitelistSyncFailure(error, currentWhitelist, attemptAt) {
	const lastError = getErrorMessage(error);

	if (currentWhitelist.length === 0) {
		return writeBundledWhitelist({
			loadedAt: attemptAt,
			lastError,
			syncStatus: "error",
		});
	}

	await extensionApi.storage.local.set({
		brandWhitelistLastAttemptAt: attemptAt,
		brandWhitelistLastError: lastError,
		brandWhitelistSyncStatus: "error",
	});

	return buildWhitelistStatus(await getStoredWhitelistState());
}

async function runBrandWhitelistRefresh(options = {}) {
	const force = options.force === true;
	const attemptAt = Date.now();
	let latestState = await getStoredWhitelistState();
	const currentWhitelist = normalizeBrandWhitelist(latestState.brandWhitelist);

	if (currentWhitelist.length === 0) {
		await ensureBundledWhitelistFallback();
		latestState = await getStoredWhitelistState();
	}

	if (shouldSkipWhitelistRefresh(force, latestState)) {
		return buildWhitelistStatus(latestState);
	}

	await markWhitelistSyncAttempt(attemptAt);

	try {
		return await writeRemoteWhitelist(await fetchRemoteBrandWhitelist(), attemptAt);
	} catch (error) {
		console.error("Review Rank whitelist sync failed.", error);
		return recordWhitelistSyncFailure(error, currentWhitelist, attemptAt);
	}
}

async function syncBrandWhitelist(options = {}) {
	if (activeSyncPromise) {
		return activeSyncPromise;
	}

	activeSyncPromise = (async () => {
		try {
			return await runBrandWhitelistRefresh(options);
		} finally {
			activeSyncPromise = null;
		}
	})();

	return activeSyncPromise;
}

async function recoverStaleSyncStatus() {
	const state = await getStoredWhitelistState();

	if (activeSyncPromise) {
		return;
	}

	if (state.brandWhitelistSyncStatus === "syncing") {
		await extensionApi.storage.local.set({
			brandWhitelistSyncStatus: "error",
			brandWhitelistLastError: "Sync interrupted by service worker restart.",
		});
	}
}

async function isBrandWhitelistEnabled() {
	const stored = await extensionApi.storage.local.get({
		useBrandWhitelist: false,
	});
	return stored.useBrandWhitelist === true;
}

async function runInitWhitelist(options = {}) {
	await recoverStaleSyncStatus();
	await ensureBundledWhitelistFallback();

	if (!options.force && !(await isBrandWhitelistEnabled())) {
		return buildWhitelistStatus(await getStoredWhitelistState());
	}

	return syncBrandWhitelist(options);
}

async function initWhitelist(options = {}) {
	if (activeInitPromise) {
		if (!options.force) {
			return activeInitPromise;
		}
		await activeInitPromise;
	}

	activeInitPromise = (async () => {
		try {
			return await runInitWhitelist(options);
		} finally {
			activeInitPromise = null;
		}
	})();

	return activeInitPromise;
}

async function ensureRefreshAlarm() {
	if (!extensionApi.alarms?.create) {
		return;
	}

	if (await isBrandWhitelistEnabled()) {
		const existingAlarm = await getRefreshAlarm();

		if (existingAlarm) {
			return;
		}

		extensionApi.alarms.create(BRAND_WHITELIST_ALARM, {
			delayInMinutes: REFRESH_INTERVAL_MINUTES,
			periodInMinutes: REFRESH_INTERVAL_MINUTES,
		});
	} else if (extensionApi.alarms?.clear) {
		extensionApi.alarms.clear(BRAND_WHITELIST_ALARM);
	}
}

async function getRefreshAlarm() {
	if (!extensionApi.alarms?.get) {
		return null;
	}

	return extensionApi.alarms.get(BRAND_WHITELIST_ALARM);
}

function getBadgeApi() {
	return extensionApi.action || extensionApi.browserAction;
}

function updateBadge(message, sender) {
	const badgeApi = getBadgeApi();

	if (!badgeApi) {
		return;
	}

	const tabId = sender?.tab?.id;
	const target = typeof tabId === "number" ? { tabId } : {};

	if (!message.enabled || !message.supportedPage) {
		badgeApi.setBadgeText({ text: "", ...target });
		return;
	}

	const hiddenCount = Number.isFinite(message.hiddenCount)
		? Math.max(0, Math.floor(message.hiddenCount))
		: 0;

	if (hiddenCount > 0) {
		badgeApi.setBadgeText({
			text: String(hiddenCount),
			...target,
		});
		badgeApi.setBadgeBackgroundColor({ color: "#c45500", ...target });
	} else {
		badgeApi.setBadgeText({ text: "\u2713", ...target });
		badgeApi.setBadgeBackgroundColor({ color: "#2e7d32", ...target });
	}
}

async function respondWithWhitelistStatus(message, sendResponse) {
	try {
		sendResponse(await handleWhitelistStatusMessage(message));
	} catch (error) {
		sendResponse({
			error: error?.message || String(error),
		});
	}
}

function registerRuntimeHandlers() {
	extensionApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (extensionApi.runtime?.id && sender?.id && sender.id !== extensionApi.runtime.id) {
			return false;
		}

		if (message?.type === "prime-rank-filter:update-badge") {
			updateBadge(message, sender);
			return false;
		}

		if (
			message?.type !== "prime-rank-filter:get-whitelist-status" &&
			message?.type !== "prime-rank-filter:refresh-brand-whitelist"
		) {
			return false;
		}

		void respondWithWhitelistStatus(message, sendResponse);
		return true;
	});
}

async function handleWhitelistStatusMessage(message) {
	switch (message?.type) {
		case "prime-rank-filter:get-whitelist-status": {
			return ensureBundledWhitelistFallback();
		}
		case "prime-rank-filter:refresh-brand-whitelist": {
			return syncBrandWhitelist({
				force: true,
			});
		}
		default: {
			return null;
		}
	}
}

extensionApi.runtime.onInstalled.addListener(() => {
	void initWhitelist();
	void ensureRefreshAlarm();
});

if (extensionApi.runtime.onStartup?.addListener) {
	extensionApi.runtime.onStartup.addListener(() => {
		void initWhitelist();
		void ensureRefreshAlarm();
	});
}

if (extensionApi.alarms?.onAlarm?.addListener) {
	extensionApi.alarms.onAlarm.addListener((alarm) => {
		if (alarm.name !== BRAND_WHITELIST_ALARM) {
			return;
		}

		void syncBrandWhitelist({ force: true });
	});
}

async function notifyNavigationChanged(tabId) {
	try {
		await extensionApi.tabs.sendMessage(tabId, {
			type: "prime-rank-filter:navigation-changed",
		});
	} catch (error) {
		console.debug?.("Review Rank: navigation notification skipped.", error);
	}
}

if (extensionApi.webNavigation?.onHistoryStateUpdated?.addListener) {
	extensionApi.webNavigation.onHistoryStateUpdated.addListener(
		(details) => {
			if (details.frameId !== 0) {
				return;
			}

			void notifyNavigationChanged(details.tabId);
		},
		{
			url: [{ hostContains: ".amazon." }],
		},
	);
}

extensionApi.storage.onChanged.addListener((changes, areaName) => {
	if (areaName !== "local" || !("useBrandWhitelist" in changes)) {
		return;
	}

	void ensureRefreshAlarm();

	if (changes.useBrandWhitelist.newValue === true) {
		void syncBrandWhitelist();
	}
});

registerRuntimeHandlers();
void initWhitelist();
void ensureRefreshAlarm();
