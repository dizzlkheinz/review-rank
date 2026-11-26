const extensionApi = globalThis.browser ?? globalThis.chrome;
const { DEFAULT_SETTINGS, sanitizeSettings } = globalThis.PrimeRankShared;

const INPUT_DEBOUNCE_MS = 250;
const PAGE_STATUS_REFRESH_DELAY_MS = 180;

const elements = {
	controlsForm: document.getElementById("controlsForm"),
	dependentControls: document.getElementById("dependentControls"),
	enabled: document.getElementById("enabled"),
	enforcePrime: document.getElementById("enforcePrime"),
	minimumRatings: document.getElementById("minimumRatings"),
	hideSponsoredResults: document.getElementById("hideSponsoredResults"),
	useBrandWhitelist: document.getElementById("useBrandWhitelist"),
	presetButtons: [...document.querySelectorAll(".preset-button")],
	whitelistDetails: document.getElementById("whitelistDetails"),
	whitelistCountBadge: document.getElementById("whitelistCountBadge"),
	refreshWhitelist: document.getElementById("refreshWhitelist"),
	status: document.getElementById("status"),
	pageStats: document.getElementById("pageStats"),
	pageStatus: document.getElementById("pageStatus"),
	whitelistCount: document.getElementById("whitelistCount"),
	whitelistSource: document.getElementById("whitelistSource"),
	whitelistFetchedAt: document.getElementById("whitelistFetchedAt"),
	whitelistSyncStatus: document.getElementById("whitelistSyncStatus"),
	whitelistError: document.getElementById("whitelistError"),
};

let currentSettings = { ...DEFAULT_SETTINGS };
let refreshInFlight = false;
let inputDebounceTimerId = 0;
let pageStatusTimerId = 0;

const WHITELIST_STATUS_KEYS = [
	"brandWhitelist",
	"brandWhitelistFetchedAt",
	"brandWhitelistSource",
	"brandWhitelistLastError",
	"brandWhitelistSyncStatus",
];

function areSettingsEqual(left, right) {
	return Object.keys(DEFAULT_SETTINGS).every((key) => left[key] === right[key]);
}

function formatTimestamp(timestamp) {
	const numericTimestamp = Number(timestamp || 0);

	if (!numericTimestamp) {
		return "Not yet";
	}

	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(numericTimestamp));
}

function renderPresetButtons(minimumRatings) {
	for (const button of elements.presetButtons) {
		const isSelected = Number(button.dataset.preset) === minimumRatings;
		button.setAttribute("aria-pressed", String(isSelected));
	}
}

function setSwitchChecked(input, checked) {
	input.checked = checked;
	input.setAttribute("aria-checked", String(checked));
}

function renderSettings(settings) {
	setSwitchChecked(elements.enabled, settings.enabled);
	setSwitchChecked(elements.enforcePrime, settings.enforcePrime);
	elements.minimumRatings.value = String(settings.minimumRatings);
	setSwitchChecked(elements.hideSponsoredResults, settings.hideSponsoredResults);
	setSwitchChecked(elements.useBrandWhitelist, settings.useBrandWhitelist);
	elements.dependentControls.classList.toggle("is-paused", !settings.enabled);
	renderPresetButtons(settings.minimumRatings);
}

function renderSettingsStatus(settings, savedMessage = "") {
	if (!settings.enabled) {
		elements.status.textContent = "Extension paused. Amazon pages stay untouched until resumed.";
		return;
	}

	elements.status.textContent = savedMessage;
}

function collectSettings() {
	return sanitizeSettings({
		enabled: elements.enabled.checked,
		enforcePrime: elements.enforcePrime.checked,
		minimumRatings: elements.minimumRatings.value,
		hideSponsoredResults: elements.hideSponsoredResults.checked,
		useBrandWhitelist: elements.useBrandWhitelist.checked,
	});
}

function clearInputDebounce() {
	if (!inputDebounceTimerId) {
		return false;
	}

	globalThis.clearTimeout(inputDebounceTimerId);
	inputDebounceTimerId = 0;
	return true;
}

function scheduleInputPersist() {
	clearInputDebounce();
	inputDebounceTimerId = globalThis.setTimeout(() => {
		inputDebounceTimerId = 0;
		void persistSettings();
	}, INPUT_DEBOUNCE_MS);
}

function schedulePageStatusRefresh() {
	globalThis.clearTimeout(pageStatusTimerId);
	pageStatusTimerId = globalThis.setTimeout(() => {
		pageStatusTimerId = 0;
		void loadPageStatus();
	}, PAGE_STATUS_REFRESH_DELAY_MS);
}

async function persistSettings() {
	clearInputDebounce();
	const nextSettings = collectSettings();
	renderSettings(nextSettings);

	if (areSettingsEqual(nextSettings, currentSettings)) {
		return;
	}

	currentSettings = nextSettings;
	await extensionApi.storage.local.set(nextSettings);
	renderSettingsStatus(nextSettings, "Settings saved.");
	schedulePageStatusRefresh();
}

function renderWhitelistStatus(status) {
	if (status?.error) {
		elements.whitelistError.textContent = status.error;
		elements.whitelistDetails.open = true;
		return;
	}

	const formattedCount = Number(status?.count || 0).toLocaleString();
	elements.whitelistCount.textContent = formattedCount;
	elements.whitelistCountBadge.textContent = formattedCount;
	elements.whitelistSource.textContent = status?.source || "Unavailable";
	elements.whitelistFetchedAt.textContent = formatTimestamp(status?.fetchedAt);
	elements.whitelistSyncStatus.textContent = status?.syncStatus || "idle";
	elements.whitelistError.textContent = status?.lastError
		? `Last refresh error: ${status.lastError}`
		: "";
	elements.whitelistDetails.open = Boolean(
		currentSettings.useBrandWhitelist || status?.lastError || status?.error,
	);
}

function createStatChip(text, variant = "") {
	const chip = document.createElement("span");
	chip.className = variant ? `stat-chip stat-chip--${variant}` : "stat-chip";
	chip.textContent = text;
	return chip;
}

function renderPageStats(chips) {
	elements.pageStats.replaceChildren(
		...chips.map(({ text, variant }) => createStatChip(text, variant)),
	);
}

function setPageStatus(text, status) {
	elements.pageStatus.textContent = text;
	elements.pageStatus.dataset.status = status;
}

function renderNoPageStatus(status) {
	renderPageStats([]);
	setPageStatus("Open an Amazon search results page to inspect filtering status.", status);
}

function renderDisabledPageStatus(pageStatus) {
	renderPageStats([{ text: `${pageStatus.totalCount} total` }, { text: "Paused" }]);
	setPageStatus("Extension paused on this Amazon results page.", "disabled");
}

function buildActivePageChips(pageStatus) {
	const chips = [
		{ text: `${pageStatus.visibleCount} shown`, variant: "shown" },
		{ text: `${pageStatus.hiddenCount} hidden`, variant: "hidden" },
	];

	if (pageStatus.hiddenBySponsored > 0) {
		chips.push({ text: `${pageStatus.hiddenBySponsored} sponsored` });
	}

	if (pageStatus.hiddenSponsoredModules > 0) {
		chips.push({ text: `${pageStatus.hiddenSponsoredModules} ad modules` });
	}

	if (pageStatus.hiddenByRatings > 0) {
		chips.push({ text: `${pageStatus.hiddenByRatings} low-review` });
	}

	if (pageStatus.hiddenByBrand > 0) {
		chips.push({ text: `${pageStatus.hiddenByBrand} non-whitelist` });
	}

	return chips;
}

function getPrimeStatusText(pageStatus) {
	if (pageStatus.primeStatus === "disabled") {
		return "Prime-only filtering off.";
	}

	if (pageStatus.primeStatus === "page-filtered") {
		return "Prime-only filtering off; Amazon's Prime filter is still in this URL.";
	}

	return pageStatus.primeStatus === "missing-token"
		? "Prime filter unavailable on this page."
		: "Prime filter enforced.";
}

function renderActivePageStatus(pageStatus) {
	renderPageStats(buildActivePageChips(pageStatus));
	const primeText = getPrimeStatusText(pageStatus);
	const status = pageStatus.primeStatus === "missing-token" ? "warning" : "active";

	setPageStatus(`${primeText} Threshold ${pageStatus.minimumRatings}.`, status);
}

function renderPageStatus(pageStatus) {
	if (!pageStatus) {
		renderNoPageStatus("none");
		return;
	}

	if (!pageStatus.enabled && pageStatus.supportedPage) {
		renderDisabledPageStatus(pageStatus);
		return;
	}

	if (!pageStatus.supportedPage) {
		renderNoPageStatus("unsupported");
		return;
	}

	renderActivePageStatus(pageStatus);
}

async function getActiveTabId() {
	if (!extensionApi.tabs?.query) {
		return null;
	}

	const tabs = await extensionApi.tabs.query({
		active: true,
		currentWindow: true,
	});

	return tabs?.[0]?.id ?? null;
}

async function loadPageStatus() {
	if (!extensionApi.tabs?.sendMessage) {
		renderPageStatus(null);
		return;
	}

	try {
		const activeTabId = await getActiveTabId();

		if (typeof activeTabId !== "number") {
			renderPageStatus(null);
			return;
		}

		const pageStatus = await extensionApi.tabs.sendMessage(activeTabId, {
			type: "prime-rank-filter:get-page-status",
		});
		renderPageStatus(pageStatus);
	} catch {
		renderPageStatus(null);
	}
}

async function loadWhitelistStatus() {
	const whitelistStatus = await extensionApi.runtime.sendMessage({
		type: "prime-rank-filter:get-whitelist-status",
	});
	renderWhitelistStatus(whitelistStatus);
}

async function refreshWhitelist() {
	if (refreshInFlight) {
		return;
	}

	refreshInFlight = true;
	elements.refreshWhitelist.disabled = true;
	elements.refreshWhitelist.textContent = "Refreshing";

	try {
		const whitelistStatus = await extensionApi.runtime.sendMessage({
			type: "prime-rank-filter:refresh-brand-whitelist",
		});
		renderWhitelistStatus(whitelistStatus);
	} catch (error) {
		renderWhitelistStatus({
			error: error?.message || String(error),
		});
	} finally {
		refreshInFlight = false;
		elements.refreshWhitelist.disabled = false;
		elements.refreshWhitelist.textContent = "Refresh";
	}
}

function observeStorageChanges() {
	extensionApi.storage.onChanged.addListener((changes, areaName) => {
		if (areaName !== "local") {
			return;
		}

		handleLocalStorageChanges(changes);
	});
}

function collectChangedSettings(changes) {
	const nextSettings = { ...currentSettings };
	let settingsChanged = false;

	for (const key of Object.keys(DEFAULT_SETTINGS)) {
		if (!(key in changes)) {
			continue;
		}

		nextSettings[key] = changes[key].newValue;
		settingsChanged = true;
	}

	return {
		settingsChanged,
		nextSettings,
	};
}

function hasWhitelistStatusChange(changes) {
	return WHITELIST_STATUS_KEYS.some((key) => key in changes);
}

function handleLocalStorageChanges(changes) {
	const { settingsChanged, nextSettings } = collectChangedSettings(changes);

	if (settingsChanged) {
		const sanitized = sanitizeSettings(nextSettings);

		if (!areSettingsEqual(sanitized, currentSettings)) {
			currentSettings = sanitized;
			renderSettings(currentSettings);
			renderSettingsStatus(currentSettings, "Settings updated.");
			elements.whitelistDetails.open = Boolean(
				currentSettings.useBrandWhitelist || elements.whitelistError.textContent,
			);
			schedulePageStatusRefresh();
		}
	}

	if (hasWhitelistStatusChange(changes)) {
		void loadWhitelistStatus();
	}
}

function handlePresetClick(button) {
	elements.minimumRatings.value = String(button.dataset.preset ?? DEFAULT_SETTINGS.minimumRatings);
	void persistSettings();
}

function registerControlListeners() {
	elements.controlsForm.addEventListener("submit", (event) => {
		event.preventDefault();
		void persistSettings();
	});
	elements.enabled.addEventListener("change", () => {
		void persistSettings();
	});
	elements.enforcePrime.addEventListener("change", () => {
		void persistSettings();
	});
	elements.minimumRatings.addEventListener("input", scheduleInputPersist);
	elements.minimumRatings.addEventListener("change", () => {
		void persistSettings();
	});
	elements.minimumRatings.addEventListener("blur", () => {
		void persistSettings();
	});
	elements.hideSponsoredResults.addEventListener("change", () => {
		void persistSettings();
	});
	elements.useBrandWhitelist.addEventListener("change", () => {
		void persistSettings();
	});

	for (const button of elements.presetButtons) {
		button.addEventListener("click", () => {
			handlePresetClick(button);
		});
	}

	elements.refreshWhitelist.addEventListener("click", () => {
		void refreshWhitelist();
	});

	globalThis.addEventListener("pagehide", () => {
		if (clearInputDebounce()) {
			void persistSettings();
		}
	});
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden" && clearInputDebounce()) {
			void persistSettings();
		}
	});
}

async function init() {
	const storedSettings = await extensionApi.storage.local.get(DEFAULT_SETTINGS);
	currentSettings = sanitizeSettings(storedSettings);

	renderSettings(currentSettings);
	renderSettingsStatus(currentSettings);
	elements.whitelistDetails.open = currentSettings.useBrandWhitelist;

	registerControlListeners();
	observeStorageChanges();

	await Promise.all([loadWhitelistStatus(), loadPageStatus()]);
}

async function startPopup() {
	try {
		await init();
	} catch (error) {
		console.error("Review Rank popup failed to initialize.", error);
		elements.status.textContent = "Unable to load extension settings.";
	}
}

void startPopup();
