const extensionApi = globalThis.browser ?? globalThis.chrome;
const {
	DEFAULT_SETTINGS,
	DEFAULT_STORAGE_STATE,
	PRIME_TOKEN_KEYS,
	buildBrandIndex,
	buildCanonicalSearchUrl,
	extractPrimeTokensFromText,
	matchWhitelistedBrand,
	matchesSponsoredLabelText,
	normalizeBrandWhitelist,
	normalizePrimeTokenMap,
	parseRatingsCountFromTexts,
	resolvePrimeTokenForHost,
	sanitizeSettings,
} = globalThis.PrimeRankShared;

const RESULTS_CONTAINER_SELECTORS = [
	"div.s-main-slot.s-result-list",
	"div.s-search-results",
	"div.s-main-slot",
];
const RESULTS_CONTAINER_SELECTOR = RESULTS_CONTAINER_SELECTORS.join(", ");
const RESULT_CARD_SELECTOR = [
	"div[data-component-type='s-search-result'][data-asin]",
	"div[data-component-type='s-impression-counter']",
	"div.s-widget-container[data-csa-c-type='item'][data-csa-c-item-id*='.asin']",
].join(", ");
const RESULT_CARD_INNER_SELECTOR = [
	"[data-cy='asin-faceout-container']",
	".puis-card-container.s-card-container",
].join(", ");
const RATING_TEXT_SELECTORS = [
	"a[href*='customerReviews'] .s-underline-text",
	"a[href*='customerReviews'] span[aria-hidden='true']",
	"a[href*='customerReviews'] span",
	"a[href*='customerReviews']",
	"[data-cy='reviews-block'] span",
	"[data-cy='reviews-ratings-slot'] span",
];
const BRAND_TEXT_SELECTORS = [
	"[data-cy='title-recipe'] h2 a span",
	"[data-cy='title-recipe'] h2 span",
	"h2.a-size-mini a span",
	"h2 a span",
	"a[href*='/stores/'] span",
	"[data-cy='byline-recipe'] .a-size-base",
	"[data-cy='brand'] span",
	".a-size-base.a-color-secondary",
];
const PRIME_TOKEN_ATTRIBUTE_NAMES = ["href", "data-url", "data-query", "data-a-modal", "value"];
const PRIME_TOKEN_ATTRIBUTE_SELECTOR = PRIME_TOKEN_KEYS.flatMap((key) => [
	`a[href*='${key}']`,
	`[data-url*='${key}']`,
	`[data-query*='${key}']`,
	`[data-a-modal*='${key}']`,
	`input[value*='${key}']`,
]).join(", ");
const PRIME_TOKEN_URL_SCORE = 100;
const PRIME_TOKEN_ATTRIBUTE_SCORE = 60;
const PRIME_TOKEN_INLINE_SCRIPT_SCORE = 12;
const PRIME_TOKEN_SCRIPT_SCAN_LIMIT = 350_000;
const MAX_SPONSORED_ANCESTOR_DEPTH = 5;
const FILTER_DEBOUNCE_MS = 120;
const SPONSORED_LABEL_SELECTORS = [
	".puis-sponsored-label-text",
	".s-sponsored-label-text",
	".puis-label-popover",
	".s-label-popover",
	".s-label-popover-hover",
];
const SPONSORED_LABEL_SELECTOR = SPONSORED_LABEL_SELECTORS.join(", ");
const SPONSORED_DATA_SELECTORS = ["[data-ad-feedback]", "[data-ad-details]"];
const SPONSORED_STRUCTURAL_SELECTOR = [
	"[data-component-type='sp-sponsored-result']",
	"[data-cel-widget^='sp_']",
	"[data-cel-widget*='sp-sponsored']",
	...SPONSORED_DATA_SELECTORS,
	"[data-ad-id]",
	"[id^='sp_']",
	...SPONSORED_LABEL_SELECTORS,
].join(", ");
const SPONSORED_TEXT_SELECTORS = [...SPONSORED_LABEL_SELECTORS, ...SPONSORED_DATA_SELECTORS].join(
	", ",
);
const SPONSORED_SIGNAL_SELECTOR = [
	"[data-ad-feedback-label-id]",
	"[data-ad-feedback-payload]",
	"[data-is-sponsored-label-active='true']",
	"[data-ad-feedback-payload*='\"slotName\"']",
].join(", ");
const SPONSORED_LINK_SELECTOR = [
	"a[href*='/x/c/']",
	"a[href*='hsa_cr_id=']",
	"a[href*='ref_=sbx_']",
	"a[href*='/sspa/click']",
	"a[href*='/gp/slredirect/']",
].join(", ");
const SPONSORED_MEDIA_PREFIXES = [
	"Sponsored Ad",
	"Gesponserte Anzeige",
	"Annonce sponsorisée",
	"Anuncio patrocinado",
	"Annuncio sponsorizzato",
	"Anúncio patrocinado",
	"スポンサー広告",
	"Gesponsorde advertentie",
];
const SPONSORED_MEDIA_SELECTOR = [
	...SPONSORED_MEDIA_PREFIXES.flatMap((prefix) => [
		`img[alt^='${prefix}']`,
		`[aria-label^='${prefix}']`,
	]),
	"[aria-label*='Sponsored ad']",
].join(", ");
const SPONSORED_ANY_SELECTOR = [
	SPONSORED_SIGNAL_SELECTOR,
	SPONSORED_LINK_SELECTOR,
	SPONSORED_TEXT_SELECTORS,
	SPONSORED_MEDIA_SELECTOR,
].join(", ");
const SPONSORED_HIDE_TARGET_SELECTOR = [
	"[cel_widget_id]",
	".sg-col-inner",
	"div.s-widget-container",
	"div[data-component-type='s-impression-logger']",
	"div[data-component-type='s-impression-counter']",
	"div.s-featured-result-item",
	"li.a-carousel-card",
	"[data-sbtc-carousel-item='true']",
	"[data-asin][data-avar]",
	"div[data-asin]",
].join(", ");
const SPONSORED_LINK_PATTERNS = [
	/\/\/aax-[^/]*amazon\.[^/]+\/x\/c\//iu,
	/\/sspa\/click/iu,
	/[?&]hsa_cr_id=/iu,
	/[?&]ref_=sbx_/iu,
	/\/gp\/slredirect\//iu,
];

const cache = { sponsored: new WeakMap() };

const STATE = {
	settings: { ...DEFAULT_SETTINGS },
	brandWhitelist: normalizeBrandWhitelist(DEFAULT_STORAGE_STATE.brandWhitelist),
	brandWhitelistLoaded: false,
	brandIndex: null,
	applyTimerId: 0,
	isApplying: false,
	rerunRequested: false,
	rerunFullRefresh: false,
	pendingCards: new Set(),
	pendingRemovalCheck: false,
	bootstrapObserver: null,
	observedContainer: null,
	resultsObserver: null,
	locationHref: globalThis.location.href,
	primeTokenHref: "",
	primeTokenValue: "",
	primeTokensByHost: {},
	removePrimeAtUrl: "",
	pageStatus: createDefaultPageStatus(),
};

function isElement(node) {
	return Boolean(node && node.nodeType === 1 && typeof node.matches === "function");
}

function createDefaultPageStatus() {
	return {
		enabled: true,
		supportedPage: false,
		totalCount: 0,
		visibleCount: 0,
		hiddenCount: 0,
		hiddenByRatings: 0,
		hiddenByBrand: 0,
		hiddenBySponsored: 0,
		hiddenSponsoredModules: 0,
		minimumRatings: DEFAULT_SETTINGS.minimumRatings,
		useBrandWhitelist: DEFAULT_SETTINGS.useBrandWhitelist,
		enforcePrime: DEFAULT_SETTINGS.enforcePrime,
		hideSponsoredResults: DEFAULT_SETTINGS.hideSponsoredResults,
		whitelistAvailable: false,
		whitelistCount: 0,
		primeStatus: "idle",
		sortStatus: "idle",
		lastUpdatedAt: 0,
	};
}

function updatePageStatus(partialStatus) {
	STATE.pageStatus = {
		...STATE.pageStatus,
		...partialStatus,
		lastUpdatedAt: Date.now(),
	};
}

function getElementTextCandidate(node) {
	return (
		node.getAttribute("aria-label") ||
		node.getAttribute("data-ad-feedback") ||
		node.textContent ||
		""
	).trim();
}

function collectSelectorTextCandidates(root, selector, seen) {
	const values = [];

	for (const node of root.querySelectorAll(selector)) {
		const text = getElementTextCandidate(node);

		if (!text || seen.has(text)) {
			continue;
		}

		seen.add(text);
		values.push(text);
	}

	return values;
}

function getTextCandidates(root, selectors) {
	const seen = new Set();
	const values = [];
	const normalizedSelectors = Array.isArray(selectors) ? selectors : [selectors];

	for (const selector of normalizedSelectors) {
		if (!selector) {
			continue;
		}

		values.push(...collectSelectorTextCandidates(root, selector, seen));
	}

	return values;
}

function matchesSelectorOrDescendant(root, selector) {
	if (!isElement(root)) {
		return false;
	}

	return root.matches(selector) || Boolean(root.querySelector(selector));
}

function findResultsContainer() {
	for (const selector of RESULTS_CONTAINER_SELECTORS) {
		const container = document.querySelector(selector);

		if (container) {
			return container;
		}
	}

	return null;
}

function getSearchResultCards(root) {
	if (!root) {
		return [];
	}

	const cards = new Set();
	const addCard = (node) => {
		const card = resolveResultCardRoot(node);

		if (card) {
			cards.add(card);
		}
	};

	addCard(root);

	for (const card of root.querySelectorAll(RESULT_CARD_SELECTOR)) {
		addCard(card);
	}

	for (const innerCard of root.querySelectorAll(RESULT_CARD_INNER_SELECTOR)) {
		addCard(innerCard);
	}

	return [...cards];
}

function resolveResultCardRoot(node) {
	if (!isElement(node)) {
		return null;
	}

	return (
		node.closest("div.s-widget-container[data-csa-c-type='item'][data-csa-c-item-id*='.asin']") ||
		node.closest("div[data-component-type='s-search-result'][data-asin]") ||
		node.closest("div[data-component-type='s-impression-counter']") ||
		null
	);
}

function getUniqueCards(cards) {
	return [...new Set(cards.filter(Boolean))];
}

const SEARCH_PATH_PATTERN = /\/s[/?]/u;

function isSearchPageUrl(href = globalThis.location.href) {
	try {
		const url = new URL(href);
		return SEARCH_PATH_PATTERN.test(url.pathname + url.search.slice(0, 1));
	} catch {
		return false;
	}
}

function isFilterableResultsPage(container = findResultsContainer(), cards = null) {
	if (!isSearchPageUrl() || !container) {
		return false;
	}

	const resolvedCards = cards ?? getSearchResultCards(container);
	return resolvedCards.length > 0;
}

function disconnectResultsObserver() {
	if (!STATE.resultsObserver) {
		return;
	}

	STATE.resultsObserver.disconnect();
	STATE.resultsObserver = null;
	STATE.observedContainer = null;
}

function disconnectBootstrapObserver() {
	if (!STATE.bootstrapObserver) {
		return;
	}

	STATE.bootstrapObserver.disconnect();
	STATE.bootstrapObserver = null;
}

function resetPrimeTokenCache() {
	STATE.primeTokenHref = "";
	STATE.primeTokenValue = "";
}

function addScoredPrimeTokens(scoresByToken, text, score) {
	for (const token of extractPrimeTokensFromText(text)) {
		scoresByToken.set(token, (scoresByToken.get(token) || 0) + score);
	}
}

function addAttributePrimeTokenCandidates(scoresByToken) {
	for (const element of document.querySelectorAll(PRIME_TOKEN_ATTRIBUTE_SELECTOR)) {
		for (const attributeName of PRIME_TOKEN_ATTRIBUTE_NAMES) {
			const attributeValue = element.getAttribute(attributeName);

			if (attributeValue) {
				addScoredPrimeTokens(scoresByToken, attributeValue, PRIME_TOKEN_ATTRIBUTE_SCORE);
			}
		}
	}
}

function addInlineScriptPrimeTokenCandidates(scoresByToken) {
	let scannedCharacters = 0;

	for (const script of document.querySelectorAll("script:not([src])")) {
		const scriptText = script.textContent || "";

		if (!scriptText) {
			continue;
		}

		scannedCharacters += scriptText.length;
		addScoredPrimeTokens(scoresByToken, scriptText, PRIME_TOKEN_INLINE_SCRIPT_SCORE);

		if (scannedCharacters >= PRIME_TOKEN_SCRIPT_SCAN_LIMIT) {
			return;
		}
	}
}

function getHighestScoredPrimeToken(scoresByToken) {
	let resolvedPrimeToken = "";
	let resolvedScore = -1;

	for (const [token, score] of scoresByToken.entries()) {
		if (score > resolvedScore) {
			resolvedPrimeToken = token;
			resolvedScore = score;
		}
	}

	return resolvedPrimeToken;
}

function getPageHostname() {
	try {
		return new URL(globalThis.location.href).hostname;
	} catch {
		return "";
	}
}

async function persistLearnedPrimeTokens(nextTokens) {
	try {
		await extensionApi.storage.local.set({ primeTokensByHost: nextTokens });
	} catch (error) {
		console.warn("Review Rank: failed to persist learned Prime token.", error);
	}
}

// Amazon only renders its Prime refinement link on pages that offer the facet.
// Remembering the token per marketplace lets narrower pages (seller-filtered
// results, for example) keep Prime enforcement instead of silently dropping it.
function learnPrimeToken(token) {
	const host = getPageHostname();

	if (!host || STATE.primeTokensByHost[host] === token) {
		return;
	}

	const nextTokens = normalizePrimeTokenMap({
		...STATE.primeTokensByHost,
		[host]: token,
	});

	if (!nextTokens[host]) {
		return;
	}

	STATE.primeTokensByHost = nextTokens;
	void persistLearnedPrimeTokens(nextTokens);
}

function resolvePrimeToken() {
	if (STATE.primeTokenHref === globalThis.location.href && STATE.primeTokenValue) {
		return STATE.primeTokenValue;
	}

	const scoresByToken = new Map();

	addScoredPrimeTokens(scoresByToken, globalThis.location.href, PRIME_TOKEN_URL_SCORE);
	addAttributePrimeTokenCandidates(scoresByToken);

	if (scoresByToken.size === 0) {
		addInlineScriptPrimeTokenCandidates(scoresByToken);
	}

	const pagePrimeToken = getHighestScoredPrimeToken(scoresByToken);

	if (pagePrimeToken) {
		learnPrimeToken(pagePrimeToken);
	}

	const resolvedPrimeToken =
		pagePrimeToken || resolvePrimeTokenForHost(getPageHostname(), STATE.primeTokensByHost);

	STATE.primeTokenHref = globalThis.location.href;
	STATE.primeTokenValue = resolvedPrimeToken;

	return resolvedPrimeToken;
}

function getPrimeStatus(enforcePrime, canonicalUrl) {
	if (!enforcePrime) {
		return canonicalUrl.primeEnforced ? "page-filtered" : "disabled";
	}

	return canonicalUrl.missingPrimeToken ? "missing-token" : "enforced";
}

function handleNonFilterableCanonicalUrl(removePrime) {
	if (removePrime && isSearchPageUrl()) {
		STATE.removePrimeAtUrl = "";
		const canonicalUrl = buildCanonicalSearchUrl(globalThis.location.href, {
			primeToken: "",
			enforcePrime: false,
			removePrime: true,
		});

		if (canonicalUrl.changed) {
			globalThis.location.replace(canonicalUrl.url);
			return true;
		}
	}

	STATE.removePrimeAtUrl = "";
	updatePageStatus({
		supportedPage: false,
		primeStatus: "not-search-page",
		sortStatus: "not-search-page",
		totalCount: 0,
		visibleCount: 0,
		hiddenCount: 0,
		hiddenByRatings: 0,
		hiddenByBrand: 0,
		hiddenBySponsored: 0,
	});
	return false;
}

function ensureCanonicalSearchUrl(container = findResultsContainer(), cards = null) {
	const removePrime = STATE.removePrimeAtUrl === globalThis.location.href;

	if (!isFilterableResultsPage(container, cards)) {
		return handleNonFilterableCanonicalUrl(removePrime);
	}

	STATE.removePrimeAtUrl = "";
	const { enforcePrime } = STATE.settings;
	const canonicalUrl = buildCanonicalSearchUrl(globalThis.location.href, {
		primeToken: enforcePrime ? resolvePrimeToken() : "",
		enforcePrime,
		removePrime,
	});

	updatePageStatus({
		supportedPage: true,
		enforcePrime,
		primeStatus: getPrimeStatus(enforcePrime, canonicalUrl),
		sortStatus: "review-rank",
	});

	if (!canonicalUrl.changed) {
		return false;
	}

	globalThis.location.replace(canonicalUrl.url);
	return true;
}

function ensureBrandIndex() {
	if (!STATE.settings.useBrandWhitelist) {
		return null;
	}

	if (STATE.brandIndex) {
		return STATE.brandIndex;
	}

	if (STATE.brandWhitelist.length === 0) {
		return null;
	}

	STATE.brandIndex = buildBrandIndex(STATE.brandWhitelist);
	return STATE.brandIndex;
}

function parseRatingsCount(card) {
	const seen = new Set();

	for (const selector of RATING_TEXT_SELECTORS) {
		const candidates = collectSelectorTextCandidates(card, selector, seen);
		const ratingsCount = parseRatingsCountFromTexts(candidates);

		if (ratingsCount > 0) {
			return ratingsCount;
		}
	}

	return 0;
}

function findMatchedBrand(card, brandIndex) {
	const seen = new Set();

	for (const selector of BRAND_TEXT_SELECTORS) {
		const candidates = collectSelectorTextCandidates(card, selector, seen);
		const matchedBrand = matchWhitelistedBrand(candidates, brandIndex);

		if (matchedBrand) {
			return matchedBrand;
		}
	}

	return "";
}

function scopeContainsSponsoredLink(scope) {
	const links = scope.matches?.("a[href]")
		? [scope, ...scope.querySelectorAll("a[href]")]
		: scope.querySelectorAll?.("a[href]") || [];

	for (const link of links) {
		const href = link.getAttribute("href") || "";

		if (!href) {
			continue;
		}

		if (SPONSORED_LINK_PATTERNS.some((pattern) => pattern.test(href))) {
			return true;
		}
	}

	return false;
}

function isSponsoredCard(card) {
	const cached = cache.sponsored.get(card);

	if (cached !== undefined) {
		return cached;
	}

	const result = isSponsoredCardUncached(card);
	cache.sponsored.set(card, result);
	return result;
}

function scopeHasSponsoredStructure(scope) {
	return Boolean(
		scope.matches?.(SPONSORED_STRUCTURAL_SELECTOR) ||
		scope.querySelector?.(SPONSORED_STRUCTURAL_SELECTOR),
	);
}

function getSponsoredAttributeTexts(scope) {
	return [
		scope.getAttribute?.("data-ad-feedback"),
		scope.getAttribute?.("data-ad-details"),
		scope.getAttribute?.("data-component-type"),
		scope.getAttribute?.("data-cel-widget"),
		scope.getAttribute?.("id"),
		scope.getAttribute?.("aria-label"),
	];
}

function scopeHasSponsoredText(scope) {
	return (
		getSponsoredAttributeTexts(scope).some((text) => matchesSponsoredLabelText(text)) ||
		getTextCandidates(scope, SPONSORED_TEXT_SELECTORS).some((text) =>
			matchesSponsoredLabelText(text),
		)
	);
}

function scopeLooksSponsored(scope) {
	return (
		scopeHasSponsoredStructure(scope) ||
		matchesSelectorOrDescendant(scope, SPONSORED_SIGNAL_SELECTOR) ||
		matchesSelectorOrDescendant(scope, SPONSORED_MEDIA_SELECTOR) ||
		scopeHasSponsoredText(scope) ||
		scopeContainsSponsoredLink(scope)
	);
}

function ancestorOwnAttributesLookSponsored(ancestor) {
	if (
		ancestor.matches?.(SPONSORED_STRUCTURAL_SELECTOR) ||
		ancestor.matches?.(SPONSORED_SIGNAL_SELECTOR) ||
		ancestor.matches?.(SPONSORED_MEDIA_SELECTOR) ||
		ancestor.matches?.(SPONSORED_LINK_SELECTOR)
	) {
		return true;
	}

	return getSponsoredAttributeTexts(ancestor).some((text) => matchesSponsoredLabelText(text));
}

function hasSiblingSponsoredSignalOutsideCard(ancestor, card) {
	for (const signal of ancestor.querySelectorAll(SPONSORED_ANY_SELECTOR)) {
		if (!card.contains(signal)) {
			return true;
		}
	}

	return false;
}

function isSponsoredCardUncached(card) {
	if (scopeLooksSponsored(card)) {
		return true;
	}

	let depth = 1;
	let currentNode = card.parentElement;

	while (currentNode && depth < MAX_SPONSORED_ANCESTOR_DEPTH) {
		if (
			currentNode === STATE.observedContainer ||
			currentNode.matches?.(RESULTS_CONTAINER_SELECTOR) ||
			getSearchResultCards(currentNode).length > 1
		) {
			break;
		}

		if (ancestorOwnAttributesLookSponsored(currentNode)) {
			return true;
		}

		// A page can contain a single result card alongside a sponsored banner.
		// Do not let a signal belonging to that sibling make the product appear
		// sponsored merely because the ancestor currently contains one result.
		if (hasSiblingSponsoredSignalOutsideCard(currentNode, card)) {
			break;
		}

		currentNode = currentNode.parentElement;
		depth += 1;
	}

	return false;
}

function evaluateCard(card) {
	const ratingsCount = parseRatingsCount(card);
	const sponsored = STATE.settings.hideSponsoredResults ? isSponsoredCard(card) : false;
	const brandIndex = ensureBrandIndex();
	const matchedBrand =
		STATE.settings.useBrandWhitelist && brandIndex ? findMatchedBrand(card, brandIndex) : "";
	const hiddenReasons = [];

	if (STATE.settings.hideSponsoredResults && sponsored) {
		hiddenReasons.push("sponsored");
	}

	if (ratingsCount < STATE.settings.minimumRatings) {
		hiddenReasons.push("low-reviews");
	}

	if (STATE.settings.useBrandWhitelist && brandIndex && !matchedBrand) {
		hiddenReasons.push("brand");
	}

	return {
		keep: hiddenReasons.length === 0,
		hiddenReasons,
		matchedBrand,
		ratingsCount,
		sponsored,
	};
}

function getWhitelistDatasetState(evaluation) {
	if (!STATE.settings.useBrandWhitelist) {
		return "off";
	}

	return evaluation.matchedBrand ? "allowed" : "blocked";
}

function applyEvaluation(card, evaluation) {
	const nextFilter = evaluation.keep ? "visible" : "hidden";
	const nextReasons = evaluation.hiddenReasons.join(",");
	const nextReviewCount = String(evaluation.ratingsCount);
	const nextWhitelistState = getWhitelistDatasetState(evaluation);
	const nextSponsoredState = evaluation.sponsored ? "sponsored" : "organic";

	if (card.dataset.primeRankFilter !== nextFilter) {
		if (evaluation.keep) {
			card.style.removeProperty("display");
			card.removeAttribute("aria-hidden");
		} else {
			card.style.setProperty("display", "none", "important");
			card.setAttribute("aria-hidden", "true");
		}
		card.dataset.primeRankFilter = nextFilter;
	}

	if (card.dataset.primeRankHiddenReasons !== nextReasons) {
		card.dataset.primeRankHiddenReasons = nextReasons;
	}
	if (card.dataset.primeRankReviewCount !== nextReviewCount) {
		card.dataset.primeRankReviewCount = nextReviewCount;
	}
	if (card.dataset.primeRankBrand !== evaluation.matchedBrand) {
		card.dataset.primeRankBrand = evaluation.matchedBrand;
	}
	if (card.dataset.primeRankWhitelist !== nextWhitelistState) {
		card.dataset.primeRankWhitelist = nextWhitelistState;
	}
	if (card.dataset.primeRankSponsored !== nextSponsoredState) {
		card.dataset.primeRankSponsored = nextSponsoredState;
	}
}

function applyProductFiltersToCards(cards) {
	for (const card of getUniqueCards(cards)) {
		applyEvaluation(card, evaluateCard(card));
	}
}

function clearCardState(card) {
	card.style.removeProperty("display");
	card.removeAttribute("aria-hidden");
	delete card.dataset.primeRankFilter;
	delete card.dataset.primeRankHiddenReasons;
	delete card.dataset.primeRankReviewCount;
	delete card.dataset.primeRankBrand;
	delete card.dataset.primeRankWhitelist;
	delete card.dataset.primeRankSponsored;
}

function clearSponsoredModuleState() {
	for (const node of document.querySelectorAll("[data-prime-rank-sponsored-module='hidden']")) {
		if (node.dataset.primeRankFilter !== "hidden") {
			node.style.removeProperty("display");
		}
		delete node.dataset.primeRankSponsoredModule;
	}
}

function resolveSponsoredHideTarget(signalNode) {
	if (!isElement(signalNode)) {
		return null;
	}

	// Sponsored signals inside a product result are handled by the product-card
	// filter. A separate module target here would count and hide the same ad twice.
	if (resolveResultCardRoot(signalNode)) {
		return null;
	}

	const target = signalNode.closest(SPONSORED_HIDE_TARGET_SELECTOR);
	return target &&
		!target.matches(RESULTS_CONTAINER_SELECTOR) &&
		!target.querySelector(RESULTS_CONTAINER_SELECTOR) &&
		getSearchResultCards(target).length === 0
		? target
		: null;
}

function getStandaloneSponsoredBlocks(root = document.body) {
	if (!isElement(root) || !STATE.settings.hideSponsoredResults) {
		return [];
	}

	const blocks = new Set();
	const signalNodes = root.querySelectorAll(SPONSORED_ANY_SELECTOR);

	for (const signalNode of signalNodes) {
		const block = resolveSponsoredHideTarget(signalNode);

		if (block) {
			blocks.add(block);
		}
	}

	// Multiple signals in one ad module can resolve to nested hide targets.
	// Keep one target per overlapping branch so the status badge counts modules,
	// not each nested wrapper carrying a sponsored marker.
	const blockList = [...blocks];
	return blockList.filter(
		(block) => !blockList.some((other) => other !== block && other.contains(block)),
	);
}

function applyStandaloneSponsoredBlocks(root = document.body) {
	const matchedBlocks = new Set(getStandaloneSponsoredBlocks(root));

	// A block may stop matching as soon as Amazon removes its last sponsored
	// signal. Reconcile our markers against the current matches so stale hides
	// are released during both incremental updates and full refreshes.
	for (const node of document.querySelectorAll("[data-prime-rank-sponsored-module='hidden']")) {
		if (matchedBlocks.has(node)) {
			continue;
		}

		if (node.dataset.primeRankFilter !== "hidden") {
			node.style.removeProperty("display");
		}
		delete node.dataset.primeRankSponsoredModule;
	}

	for (const block of matchedBlocks) {
		block.style.setProperty("display", "none", "important");
		block.dataset.primeRankSponsoredModule = "hidden";
	}
}

function resetProductFilters() {
	const container = findResultsContainer();
	const cards = getSearchResultCards(container || document.body);

	for (const card of cards) {
		clearCardState(card);
	}

	clearSponsoredModuleState();

	const whitelistCount = STATE.brandWhitelist.length;

	updatePageStatus({
		enabled: false,
		supportedPage: isFilterableResultsPage(container, cards),
		minimumRatings: STATE.settings.minimumRatings,
		useBrandWhitelist: STATE.settings.useBrandWhitelist,
		hideSponsoredResults: STATE.settings.hideSponsoredResults,
		whitelistAvailable: whitelistCount > 0,
		whitelistCount,
		primeStatus: "disabled",
		sortStatus: "disabled",
		...summarizeResults(container, cards),
	});

	notifyBadgeCount();
}

function summarizeResults(container = findResultsContainer(), cards = null) {
	const resolvedCards = cards ?? getSearchResultCards(container);
	const summary = {
		totalCount: resolvedCards.length,
		visibleCount: 0,
		hiddenCount: 0,
		hiddenByRatings: 0,
		hiddenByBrand: 0,
		hiddenBySponsored: 0,
		hiddenSponsoredModules: document.querySelectorAll("[data-prime-rank-sponsored-module='hidden']")
			.length,
	};

	for (const card of resolvedCards) {
		addCardToSummary(summary, card);
	}

	return summary;
}

function addCardToSummary(summary, card) {
	const hiddenByModule = Boolean(card.closest("[data-prime-rank-sponsored-module='hidden']"));
	const hiddenReasons = new Set(
		(card.dataset.primeRankHiddenReasons || "").split(",").filter(Boolean),
	);
	const isVisible = card.dataset.primeRankFilter !== "hidden" && !hiddenByModule;

	if (isVisible) {
		summary.visibleCount += 1;
		return;
	}

	summary.hiddenCount += 1;

	if (hiddenReasons.has("low-reviews")) {
		summary.hiddenByRatings += 1;
	}

	if (hiddenReasons.has("brand")) {
		summary.hiddenByBrand += 1;
	}

	if (hiddenByModule || hiddenReasons.has("sponsored")) {
		summary.hiddenBySponsored += 1;
	}
}

async function postBadgeCountUpdate(payload) {
	try {
		await extensionApi.runtime.sendMessage(payload);
	} catch (error) {
		console.debug?.("Review Rank: badge update skipped.", error);
	}
}

function notifyBadgeCount() {
	void postBadgeCountUpdate({
		type: "prime-rank-filter:update-badge",
		hiddenCount: STATE.pageStatus.hiddenCount + STATE.pageStatus.hiddenSponsoredModules,
		enabled: STATE.settings.enabled,
		supportedPage: STATE.pageStatus.supportedPage,
	});
}

function refreshPageSummary(container = findResultsContainer(), cards = null) {
	const whitelistCount = STATE.brandWhitelist.length;

	updatePageStatus({
		enabled: STATE.settings.enabled,
		supportedPage: isFilterableResultsPage(container, cards),
		minimumRatings: STATE.settings.minimumRatings,
		enforcePrime: STATE.settings.enforcePrime,
		useBrandWhitelist: STATE.settings.useBrandWhitelist,
		hideSponsoredResults: STATE.settings.hideSponsoredResults,
		whitelistAvailable: whitelistCount > 0,
		whitelistCount,
		...summarizeResults(container, cards),
	});

	notifyBadgeCount();
}

function scheduleApply(options = {}) {
	const fullRefresh = options.fullRefresh === true;

	if (fullRefresh) {
		STATE.rerunFullRefresh = true;
	}

	globalThis.clearTimeout(STATE.applyTimerId);
	STATE.applyTimerId = globalThis.setTimeout(() => {
		void applyFilters();
	}, FILTER_DEBOUNCE_MS);
}

function mutationAddsStandaloneSponsoredModule(mutation) {
	for (const node of mutation.addedNodes) {
		if (!isElement(node)) {
			continue;
		}

		if (matchesSelectorOrDescendant(node, SPONSORED_ANY_SELECTOR)) {
			return true;
		}
	}

	return false;
}

function mutationAddsResultsContainer(mutation) {
	for (const node of mutation.addedNodes) {
		if (isElement(node) && matchesSelectorOrDescendant(node, RESULTS_CONTAINER_SELECTOR)) {
			return true;
		}
	}

	return false;
}

function rememberChangedCard(node, changedCards) {
	if (!isElement(node)) {
		return null;
	}

	const owningCard = resolveResultCardRoot(node);

	if (!owningCard) {
		return null;
	}

	cache.sponsored.delete(owningCard);
	changedCards.add(owningCard);
	return owningCard;
}

function rememberCardsInNode(node, changedCards) {
	if (!isElement(node)) {
		return;
	}

	for (const card of getSearchResultCards(node)) {
		cache.sponsored.delete(card);
		changedCards.add(card);
	}
}

function getMutationElementTarget(mutation) {
	const target =
		mutation.type === "characterData" ? mutation.target.parentElement : mutation.target;

	return isElement(target) ? target : null;
}

function collectChildListMutation(mutation, changedCards) {
	rememberChangedCard(mutation.target, changedCards);

	if (mutationAddsResultsContainer(mutation) || mutationAddsStandaloneSponsoredModule(mutation)) {
		return true;
	}

	for (const node of mutation.addedNodes) {
		rememberCardsInNode(node, changedCards);
	}

	return false;
}

function isStandaloneSponsoredTarget(target) {
	return Boolean(
		target?.matches(SPONSORED_ANY_SELECTOR) ||
		target?.closest(SPONSORED_ANY_SELECTOR) ||
		target?.closest("[data-prime-rank-sponsored-module='hidden']"),
	);
}

function isIrrelevantAttributeOrTextMutation(mutation, target, owningCard, container) {
	if (owningCard) {
		return false;
	}

	if (mutation.type === "characterData") {
		return !isStandaloneSponsoredTarget(target);
	}

	if (mutation.attributeName === "class" && !container?.contains(target)) {
		return (
			!target?.matches(SPONSORED_LABEL_SELECTOR) &&
			!target?.closest("[data-prime-rank-sponsored-module='hidden']")
		);
	}

	return false;
}

function summarizeObservedMutations(mutations, container) {
	const changedCards = new Set();
	let needsFullRefresh = false;
	let sawRemoval = false;

	for (const mutation of mutations) {
		if (mutation.type === "attributes" || mutation.type === "characterData") {
			const target = getMutationElementTarget(mutation);
			const owningCard = rememberChangedCard(target, changedCards);

			if (isIrrelevantAttributeOrTextMutation(mutation, target, owningCard, container)) {
				continue;
			}

			if (!owningCard && isStandaloneSponsoredTarget(target)) {
				needsFullRefresh = true;
				break;
			}
			continue;
		}

		if (mutation.type !== "childList") {
			continue;
		}

		sawRemoval ||= mutation.removedNodes.length > 0;
		needsFullRefresh = collectChildListMutation(mutation, changedCards);

		if (needsFullRefresh) {
			break;
		}
	}

	return { changedCards, needsFullRefresh, sawRemoval };
}

function handleResultsMutations(mutations, container) {
	if (findResultsContainer() !== container) {
		scheduleApply({ fullRefresh: true });
		return;
	}

	const { changedCards, needsFullRefresh, sawRemoval } = summarizeObservedMutations(
		mutations,
		container,
	);

	if (needsFullRefresh) {
		scheduleApply({ fullRefresh: true });
		return;
	}

	if (changedCards.size > 0) {
		for (const card of changedCards) {
			STATE.pendingCards.add(card);
		}
		scheduleApply();
		return;
	}

	if (sawRemoval) {
		STATE.pendingRemovalCheck = true;
		scheduleApply();
	}
}

function ensureResultsObserver(container) {
	if (!container) {
		disconnectResultsObserver();
		return;
	}

	if (STATE.observedContainer === container && STATE.resultsObserver) {
		return;
	}

	disconnectBootstrapObserver();
	disconnectResultsObserver();
	STATE.observedContainer = container;
	STATE.resultsObserver = new MutationObserver((mutations) => {
		handleResultsMutations(mutations, container);
	});

	STATE.resultsObserver.observe(document.body || container, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: [
			"alt",
			"aria-label",
			"class",
			"data-ad-feedback",
			"data-ad-details",
			"data-ad-id",
			"data-component-type",
			"data-cel-widget",
			"data-is-sponsored-label-active",
			"data-ad-feedback-label-id",
			"data-ad-feedback-payload",
			"href",
			"id",
		],
		characterData: true,
	});
}

function ensureBootstrapObserver() {
	const root = document.body || document.documentElement;

	if (STATE.bootstrapObserver || !isElement(root) || !isSearchPageUrl()) {
		return;
	}

	STATE.bootstrapObserver = new MutationObserver(() => {
		if (!findResultsContainer()) {
			return;
		}

		disconnectBootstrapObserver();
		scheduleApply({ fullRefresh: true });
	});

	STATE.bootstrapObserver.observe(root, {
		childList: true,
		subtree: true,
	});
}

function handleNavigationChange() {
	const locationChanged = globalThis.location.href !== STATE.locationHref;
	const currentContainer = findResultsContainer();

	if (!locationChanged && currentContainer === STATE.observedContainer) {
		return;
	}

	STATE.locationHref = globalThis.location.href;
	cache.sponsored = new WeakMap();
	resetPrimeTokenCache();
	disconnectBootstrapObserver();

	if (currentContainer !== STATE.observedContainer) {
		disconnectResultsObserver();
	}

	scheduleApply({ fullRefresh: true });
}

function observeNavigationChanges() {
	globalThis.addEventListener("popstate", handleNavigationChange);
	globalThis.addEventListener("hashchange", handleNavigationChange);
	globalThis.addEventListener("pageshow", handleNavigationChange);
	globalThis.addEventListener("load", handleNavigationChange, { once: true });
}

function observeSettingsChanges() {
	extensionApi.storage.onChanged.addListener((changes, areaName) => {
		if (areaName !== "local") {
			return;
		}

		const settingsChanged = applyStoredSettingsChanges(changes);
		const whitelistChanged = applyStoredWhitelistChanges(changes);
		const primeTokensChanged = applyStoredPrimeTokenChanges(changes);

		if (!settingsChanged && !whitelistChanged && !primeTokensChanged) {
			return;
		}

		if ("hideSponsoredResults" in changes) {
			cache.sponsored = new WeakMap();
		}

		if (!STATE.settings.useBrandWhitelist) {
			STATE.brandIndex = null;
		}

		scheduleApply({ fullRefresh: true });
	});
}

function applyStoredSettingsChanges(changes) {
	const nextSettings = { ...STATE.settings };
	const wasEnforcingPrime = STATE.settings.enforcePrime;
	let settingsChanged = false;

	for (const key of Object.keys(DEFAULT_SETTINGS)) {
		if (!(key in changes)) {
			continue;
		}

		nextSettings[key] = changes[key].newValue;
		settingsChanged = true;
	}

	STATE.settings = sanitizeSettings(nextSettings);
	if (
		wasEnforcingPrime &&
		!STATE.settings.enforcePrime &&
		STATE.settings.enabled &&
		isSearchPageUrl()
	) {
		STATE.removePrimeAtUrl = globalThis.location.href;
	} else if (
		("enforcePrime" in changes && STATE.settings.enforcePrime) ||
		!STATE.settings.enabled
	) {
		STATE.removePrimeAtUrl = "";
	}
	return settingsChanged;
}

function applyStoredWhitelistChanges(changes) {
	if (!("brandWhitelist" in changes)) {
		return false;
	}

	STATE.brandWhitelist = normalizeBrandWhitelist(changes.brandWhitelist.newValue);
	STATE.brandWhitelistLoaded = true;
	STATE.brandIndex = null;
	return true;
}

function applyStoredPrimeTokenChanges(changes) {
	if (!("primeTokensByHost" in changes)) {
		return false;
	}

	STATE.primeTokensByHost = normalizePrimeTokenMap(changes.primeTokensByHost.newValue);
	resetPrimeTokenCache();
	return true;
}

function registerMessageHandlers() {
	extensionApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
		if (message?.type === "prime-rank-filter:navigation-changed") {
			queueMicrotask(handleNavigationChange);
			return;
		}

		if (message?.type === "prime-rank-filter:get-page-status") {
			sendResponse({ ...STATE.pageStatus, enabled: STATE.settings.enabled });
		}
	});
}

function disableProductFiltering() {
	STATE.pendingCards.clear();
	STATE.pendingRemovalCheck = false;
	disconnectBootstrapObserver();
	resetProductFilters();
	disconnectResultsObserver();
}

function handleMissingResultsContainer() {
	STATE.pendingCards.clear();
	STATE.pendingRemovalCheck = false;

	if (isSearchPageUrl()) {
		ensureBootstrapObserver();
	} else {
		disconnectBootstrapObserver();
	}

	updatePageStatus({
		enabled: true,
		supportedPage: false,
	});
	notifyBadgeCount();
	disconnectResultsObserver();
}

function drainPendingCards() {
	const cards = [...STATE.pendingCards].filter((card) => card.isConnected);
	STATE.pendingCards.clear();
	return cards;
}

function applyResultsContainerFilters(container, cards, shouldRunFullRefresh) {
	ensureResultsObserver(container);

	const runFullPass = shouldRunFullRefresh || !STATE.pageStatus.lastUpdatedAt;
	const dirtyCards = drainPendingCards();
	const checkStandaloneRemoval = STATE.pendingRemovalCheck;
	STATE.pendingRemovalCheck = false;

	if (runFullPass) {
		applyProductFiltersToCards(cards);
	} else if (dirtyCards.length > 0) {
		applyProductFiltersToCards(dirtyCards);
	}

	if (!STATE.settings.hideSponsoredResults) {
		clearSponsoredModuleState();
	}

	if (runFullPass || dirtyCards.length > 0 || checkStandaloneRemoval) {
		applyStandaloneSponsoredBlocks(document.body);
	}

	refreshPageSummary(container, cards);
}

function finishApplyFilters() {
	STATE.isApplying = false;

	if (STATE.rerunRequested || STATE.rerunFullRefresh) {
		STATE.rerunRequested = false;
		scheduleApply({ fullRefresh: STATE.rerunFullRefresh });
	}
}

async function ensureWhitelistLoaded() {
	if (
		!STATE.settings.enabled ||
		!STATE.settings.useBrandWhitelist ||
		STATE.brandWhitelistLoaded ||
		!isSearchPageUrl()
	) {
		return;
	}

	const stored = await extensionApi.storage.local.get({
		brandWhitelist: DEFAULT_STORAGE_STATE.brandWhitelist,
	});
	STATE.brandWhitelist = normalizeBrandWhitelist(stored.brandWhitelist);
	STATE.brandWhitelistLoaded = true;
	STATE.brandIndex = null;
}

async function applyFilters() {
	if (STATE.isApplying) {
		STATE.rerunRequested = true;
		return;
	}

	STATE.isApplying = true;
	const shouldRunFullRefresh = STATE.rerunFullRefresh;
	STATE.rerunFullRefresh = false;

	try {
		await ensureWhitelistLoaded();

		if (!STATE.settings.enabled) {
			disableProductFiltering();
			return;
		}

		const container = findResultsContainer();
		const cards = container ? getSearchResultCards(container) : [];

		if (ensureCanonicalSearchUrl(container, cards)) {
			return;
		}

		if (!container) {
			handleMissingResultsContainer();
			return;
		}

		applyResultsContainerFilters(container, cards, shouldRunFullRefresh);
	} finally {
		finishApplyFilters();
	}
}

async function init() {
	const storedValues = await extensionApi.storage.local.get({
		...DEFAULT_SETTINGS,
		primeTokensByHost: DEFAULT_STORAGE_STATE.primeTokensByHost,
	});

	STATE.settings = sanitizeSettings(storedValues);
	STATE.primeTokensByHost = normalizePrimeTokenMap(storedValues.primeTokensByHost);

	observeSettingsChanges();
	observeNavigationChanges();
	registerMessageHandlers();

	STATE.rerunFullRefresh = true;
	void applyFilters();
}

async function startContentScript() {
	try {
		await init();
	} catch (error) {
		console.error("Review Rank content script failed to initialize.", error);
	}
}

void startContentScript();
