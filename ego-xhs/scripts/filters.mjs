// Adapted from OpenCLI search.js and suggest.js at 03f01ac95bee1a3d444377537507d8b763eb7f64, Apache-2.0. Only filter and DOM extraction routines.
const XHS_WEB_HOST = 'www.xiaohongshu.com'
const FILTER_SETTLE_SECONDS = 8

const SEARCH_FILTERS = [
  {
    arg: 'sort',
    group: '排序依据',
    defaultValue: 'comprehensive',
    options: {
      comprehensive: '综合',
      latest: '最新',
      'most-liked': '最多点赞',
      'most-commented': '最多评论',
      'most-collected': '最多收藏',
    },
  },
  {
    arg: 'note-type',
    group: '笔记类型',
    defaultValue: 'all',
    options: { all: '不限', video: '视频', image: '图文' },
  },
  {
    arg: 'publish-time',
    group: '发布时间',
    defaultValue: 'anytime',
    options: { anytime: '不限', day: '一天内', week: '一周内', 'half-year': '半年内' },
  },
]
export function matchesSearch(location, webHost, query) {
  if (location.origin !== 'https://' + webHost) return false
  const ai = location.pathname === '/search_result_ai'
  if (!ai && location.pathname !== '/search_result') return false
  const values = new URLSearchParams(location.search).getAll('keyword')
  if (values.length !== 1) return false
  if (values[0] === query) return true
  // The AI search route can encode the keyword twice.
  try {
    return ai && decodeURIComponent(values[0]) === query
  } catch {
    return false
  }
}

function filterLabels(values) {
  return [values].flat().map((label) => label.replace(/\s+/g, '').toLowerCase())
}

export function resolveSearchFilters(kwargs, filters = SEARCH_FILTERS) {
  return filters
    .filter(({ arg, defaultValue }) => (kwargs[arg] ?? defaultValue) !== undefined)
    .map((definition) => {
      const value = kwargs[definition.arg] ?? definition.defaultValue
      const option =
        typeof value === 'string' && Object.hasOwn(definition.options, value)
          ? definition.options[value]
          : undefined
      if (!option) {
        throw new Error(
          `--${definition.arg} must be one of: ${Object.keys(definition.options).join(', ')}, got ${JSON.stringify(value)}`,
        )
      }
      return {
        group: filterLabels(definition.group),
        option: filterLabels(option),
        capability:
          value === definition.defaultValue
            ? ''
            : definition.arg === 'location'
              ? 'location'
              : definition.arg === 'scope'
                ? 'account'
                : '',
      }
    })
}
export function buildApplySearchFiltersJs(requestedFilters, webHost, query) {
  return `
      (async () => {
        const requestedFilters = ${JSON.stringify(requestedFilters)};
        const current = () => (${matchesSearch.toString()})(window.location, ${JSON.stringify(webHost)}, ${JSON.stringify(query)});
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const text = (element) => (element?.textContent || '').replace(/\\s+/g, '').trim();
        const visible = (element) => {
          if (!element || element.closest('[aria-hidden="true"], [hidden], [inert]')) return false;
          const rect = element.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          // A measurable box can still be a transparent instrumentation clone.
          // Check ancestors too; retain the unique-match guard for real controls.
          for (let node = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' ||
                (style.opacity !== '' && Number(style.opacity) < 0.01)) return false;
          }
          return true;
        };
        const visibleMatches = (root, selector) =>
          Array.from(root.querySelectorAll(selector)).filter(visible);
        const authBlocked = () => /登录后查看搜索结果/.test(document.body?.innerText || '') ||
          visible(document.querySelector('#login-btn'));
        const locationBlocked = () => /请开启浏览器地理位置权限/.test(document.body?.innerText || '');
        const panels = () => visibleMatches(document, '.search-layout__top > .filter > .filter-panel, .filter.ai-chat-filter > .filter-panel');
        const triggers = () => visibleMatches(document, '.search-layout__top > .filter, .filter.ai-chat-filter');

        const openPanel = async () => {
          let clicked = false;
          for (let attempt = 0; attempt < 16; attempt++) {
            if (authBlocked()) return { status: 'auth', detail: 'login_wall' };
            if (!current()) return { status: 'changed' };
            const currentPanels = panels();
            if (currentPanels.length === 1) return { status: 'ok', panel: currentPanels[0] };
            if (currentPanels.length > 1) return { status: 'layout', detail: 'ambiguous_filter_panel' };
            const currentTriggers = triggers();
            if (currentTriggers.length > 1) return { status: 'layout', detail: 'ambiguous_filter_trigger' };
            if (!clicked && currentTriggers.length === 1) {
              const trigger = currentTriggers[0];
              const labels = visibleMatches(trigger, ':scope > span').filter(el => /^(?:筛选|篩選|filters?)$/i.test(text(el)));
              const targets = labels.length ? labels : visibleMatches(trigger, ':scope > .filter-icon');
              if (targets.length !== 1) return { status: 'layout', detail: 'filter_trigger_target_not_found' };
              const control = targets[0];
              if (typeof control.click === 'function') control.click();
              else control.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
              clicked = true;
            }
            await sleep(100);
          }
          return { status: 'layout', detail: 'filter_panel_not_found' };
        };

        const findOption = (panel, request) => {
          const groups = visibleMatches(panel, '.filters').filter((group) => {
            const label = Array.from(group.children).find((child) => child.tagName === 'SPAN');
            return request.group.includes(text(label).toLowerCase());
          });
          if (groups.length !== 1) {
            return { status: 'layout', detail: groups.length ? 'ambiguous_group' : 'group_not_found' };
          }
          const options = visibleMatches(groups[0], '.tag-container > .tags')
            .filter((option) => request.option.includes(text(option).toLowerCase()));
          if (options.length !== 1) {
            return { status: 'layout', detail: options.length ? 'ambiguous_option' : 'option_not_found' };
          }
          return { status: 'ok', option: options[0] };
        };
        const isActive = (option) => option.classList.contains('active');
        const ready = () => visibleMatches(document, 'section.note-item, section:has(a[href*="/search_result/"]), section:has(a[href*="/explore/"]), .search-empty-wrapper').length > 0;
        const busy = () => visibleMatches(
          document,
          '.search-layout__main [aria-busy="true"], .search-layout__main [class*="skeleton"], .search-layout__main [class*="loading"]',
        ).length > 0;
        const snapshot = () => {
          const rows = visibleMatches(document, 'section.note-item, section:has(a[href*="/search_result/"]), section:has(a[href*="/explore/"])')
            .map((row) => {
              const anchor = row.querySelector('a[href*="/search_result/"], a[href*="/explore/"]');
              return [anchor?.getAttribute('href') || '', text(row)];
            });
          const feed = document.querySelector('.feeds-container');
          return JSON.stringify([
            rows,
            visibleMatches(document, '.search-empty-wrapper').length,
            document.documentElement?.scrollHeight || 0,
            feed ? feed.clientHeight : null,
          ]);
        };

        for (const request of requestedFilters) {
          const opened = await openPanel();
          if (opened.status !== 'ok') return opened;
          let found = findOption(opened.panel, request);
          if (found.status !== 'ok') {
            if (request.capability === 'location') return { status: 'location', detail: found.detail };
            if (request.capability === 'account') return { status: 'capability', detail: found.detail };
            return found;
          }
          if (isActive(found.option)) {
            continue;
          }

          const clickedAt = Date.now();
          if (!current()) return { status: 'changed' };
          found.option.click();
          // The AI layout can dismiss the panel on selection. Reopen it
          // once to read back state, without ever replaying the chip click.
          let reopened = false;
          let becameActive = false;
          while (Date.now() - clickedAt < 2500) {
            if (authBlocked()) return { status: 'auth', detail: 'login_wall' };
            if (!current()) return { status: 'changed' };
            if (locationBlocked()) return { status: 'location', detail: 'geolocation_denied' };
            const currentPanels = panels();
            if (currentPanels.length > 1) return { status: 'layout', detail: 'ambiguous_filter_panel' };
            let panel = currentPanels[0];
            if (!panel && !reopened && Date.now() - clickedAt >= 300) {
              reopened = true;
              const opened = await openPanel();
              if (opened.status !== 'ok') return opened;
              panel = opened.panel;
            }
            if (panel) {
              found = findOption(panel, request);
              if (found.status === 'ok' && isActive(found.option)) {
                becameActive = true;
                break;
              }
            }
            await sleep(100);
          }
          if (!becameActive) {
            if (request.capability === 'location') return { status: 'location', detail: 'chip_not_active' };
            if (request.capability === 'account') return { status: 'capability', detail: 'chip_not_active' };
            return { status: 'inactive', detail: request.group[0] + '/' + request.option[0] };
          }

          let stableSamples = 0;
          let previousSnapshot = '';
          while (Date.now() - clickedAt < ${FILTER_SETTLE_SECONDS * 1000}) {
            const currentSnapshot = snapshot();
            if (Date.now() - clickedAt >= 1500 && ready() && !busy()) {
              stableSamples = currentSnapshot === previousSnapshot ? stableSamples + 1 : 1;
              previousSnapshot = currentSnapshot;
              if (stableSamples >= 3) break;
            }
            else {
              stableSamples = 0;
              previousSnapshot = '';
            }
            await sleep(200);
          }
          if (stableSamples < 3) {
            return { status: 'timeout', detail: request.group[0] + '/' + request.option[0] };
          }
        }
        // A later selection can reset an earlier one. Read back the entire
        // vector once the last change has settled, without repeating a click.
        const finalPanel = await openPanel();
        if (finalPanel.status !== 'ok') return finalPanel;
        for (const request of requestedFilters) {
          const found = findOption(finalPanel.panel, request);
          if (found.status !== 'ok' || !isActive(found.option)) {
            return { status: 'inactive', detail: request.group[0] + '/' + request.option[0] };
          }
        }
        return { status: 'ok' };
      })()
    `
}

export function buildSuggestExtractJs(query, webHost = XHS_WEB_HOST) {
  const trimmedQuery = String(query ?? '').trim()
  if (!trimmedQuery) {
    throw new Error('Xiaohongshu suggest requires a non-empty query.')
  }
  return `
      (() => {
        const current = () => (${matchesSearch.toString()})(window.location, ${JSON.stringify(webHost)}, ${JSON.stringify(trimmedQuery)});
        if (!current()) return { status: 'changed' };
        const text = (element) => (element?.textContent || '').replace(/\\s+/g, ' ').trim();
        const visible = (element) => {
          if (!element || element.closest('[aria-hidden="true"], [hidden], [inert]')) return false;
          const rect = element.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          const view = element.ownerDocument?.defaultView || window;
          for (let node = element; node; node = node.parentElement) {
            const style = view.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
                (style.opacity !== '' && Number(style.opacity) < 0.01)) return false;
          }
          return true;
        };
        const rows = [];
        const seen = new Set();
        const push = (suggestion, type) => {
          if (!suggestion || seen.has(type + '\\u0000' + suggestion)) return;
          seen.add(type + '\\u0000' + suggestion);
          rows.push({ suggestion, type });
        };
        for (const tab of document.querySelectorAll('.tab-scroll-container .content-container .tab')) {
          // The active tab is the base query ("综合"), not a suggestion.
          if (tab.classList.contains('active') || !visible(tab)) continue;
          push(text(tab), 'refinement');
        }
        for (const item of document.querySelectorAll('.query-note-wrapper .query-note-item')) {
          if (!visible(item)) continue;
          for (const label of item.querySelectorAll('.item-text')) {
            if (!visible(label)) continue;
            push(text(label), 'trending');
          }
        }
        return rows;
      })()
    `
}
