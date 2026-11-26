# Review Rank

A Firefox extension that cleans up Amazon search results:

- Sorts by review rank and enforces Prime-only results (toggleable)
- Blocks sponsored listings using independent DOM heuristics
- Hides products below a configurable minimum review count
- Optionally filters by brand using the [AmazonBrandFilterList](https://github.com/chris-mosley/AmazonBrandFilterList) allowlist

## Install

Install Review Rank from Mozilla Add-ons:

https://addons.mozilla.org/firefox/addon/review-rank/

Open the listing in Firefox and click **Add to Firefox**.

## Popup Controls

| Setting                | Description                                |
| ---------------------- | ------------------------------------------ |
| Extension enabled      | Master on/off switch                       |
| Prime results only     | Append Amazon's Prime facet to search URLs |
| Minimum review count   | Hide products below this threshold         |
| Hide sponsored results | Block sponsored listings                   |
| Use brand whitelist    | Hide products not matching the allowlist   |

The popup displays live **Current Page** stat chips at the top (visible/hidden counts by reason, Prime enforcement status, and review threshold), quick review-count presets (`50`, `100`, `250`, `1,000`), and a collapsible **Brand Whitelist** section.

## Brand Whitelist

The bundled snapshot from [chris-mosley/AmazonBrandFilterList](https://github.com/chris-mosley/AmazonBrandFilterList) is available immediately on install. When **Use brand whitelist** is enabled, it refreshes from GitHub once per day (and anytime on demand via the **Refresh** button in the popup); fresh installs make zero external network requests while the whitelist is off.

The only external network request the extension makes is to `raw.githubusercontent.com/chris-mosley/AmazonBrandFilterList` for this refresh.

## Prime Enforcement

Prime-only filtering works by adding Amazon's own Prime refinement to the search URL, so Amazon does the filtering server-side.

While the extension is enabled, turning `Prime results only` off removes the Prime facet from open searches and reloads them automatically. Afterward, you can select Prime on Amazon manually; the extension preserves that selection while its Prime setting is off.

Amazon exposes that refinement inconsistently: `amazon.ca` and `amazon.com` use `p_85`, `amazon.com.mx` uses two `p_n_prime_domestic` values, and narrower pages (seller-filtered results, for example) omit the filter from the sidebar entirely. The extension therefore resolves the token in this order:

1. a Prime facet already present in the URL,
2. Amazon's own Prime refinement link on the page — remembered per marketplace once seen,
3. a token measured against the live marketplace and bundled for `amazon.ca`, `amazon.com`, and `amazon.com.mx`.

A token from the wrong marketplace makes Amazon discard every other refinement, so unmeasured marketplaces enforce Prime only after the extension has seen Amazon's own Prime link there. In that case the popup reports `Prime filter unavailable on this page.`

## Development

```bash
npm run verify   # lint + format:check + test
npm run lint     # Oxlint + Biome check
npm test         # node --test
npm run format   # Oxfmt format --write
```

The test suite covers settings sanitization, locale-aware and abbreviated review count parsing, brand matching, sponsored label recognition, URL rewriting, and the popup UI (`test/popup.test.js`). Integration tests execute the shipped content and background scripts to check dynamic results, standalone ads, whitelist refreshes, and alarm scheduling. See [TESTING.md](TESTING.md) for browser checks.
