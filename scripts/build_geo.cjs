#!/usr/bin/env node
'use strict';

/**
 * Aurellix Pay P0 + P1 GEO Static Pre-renderer & Dataset Generator
 * Zero external dependencies. Safe to re-run (100% idempotent).
 *
 * Generates for the unified publish directory (build):
 *   - 7 core EN pages + 7 core /zh/ mirrors (all tables/cards statically prerendered)
 *   - compliance.html + zh/compliance.html (Polish EU VASP / RDWW-1395 & KRS public verification)
 *   - partners.html   + zh/partners.html   (Partner Program: referral, API/co-brand & tiered white-label)
 *   - glossary.html   + zh/glossary.html   (16 B2B terms + DefinedTermSet Schema)
 *   - guides/index.html + 6 guides/*.html (+ zh/guides/ mirrors + Article/FAQPage Schema)
 *   - Total: 17 EN + 17 ZH = 34 static HTML pages
 *   - llms.txt, robots.txt, sitemap.xml (34 URLs), data/coverage.{json,csv}
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  POLAND_ENTITY,
  ZH_META_OVERRIDES,
  COMPLIANCE_PAGE,
  PARTNERS_PAGE,
  GLOSSARY_PAGE,
  GLOSSARY_TERMS,
  GUIDES_INDEX_PAGE,
  GUIDE_PAGES,
} = require('./geo_pages_data.cjs');

const BASE_DOMAIN = 'https://rail.aurellix.com';
const RWA_URL = 'https://rwa.aurellix.com/';
const UPDATED_DATE = '2026-12-23';
const SHARE_VERSION = '20261221';
const ASSET_VERSION = '20261223';
const WEBSITE_ROOT = path.resolve(__dirname, '..');

const CORE_PAGES = [
  { file: 'index.html', priority: '1.0', changefreq: 'weekly', crumbEn: 'Home', crumbZh: '首页' },
  { file: 'fx.html', priority: '0.9', changefreq: 'weekly', crumbEn: 'Global FX', crumbZh: '全球收付' },
  { file: 'otc.html', priority: '0.9', changefreq: 'weekly', crumbEn: 'Global Conversion', crumbZh: '全球承兑' },
  { file: 'coverage.html', priority: '0.9', changefreq: 'weekly', crumbEn: 'Global Coverage', crumbZh: '全球覆盖' },
  { file: 'wallet.html', priority: '0.8', changefreq: 'weekly', crumbEn: 'App Wallet', crumbZh: 'App 钱包' },
  { file: 'privacy.html', priority: '0.4', changefreq: 'monthly', crumbEn: 'Privacy Policy', crumbZh: '隐私政策' },
  { file: 'terms.html', priority: '0.4', changefreq: 'monthly', crumbEn: 'Terms of Service', crumbZh: '服务条款' },
];

const ALL_SITEMAP_PAGES = [
  ...CORE_PAGES,
  { file: COMPLIANCE_PAGE.file, priority: COMPLIANCE_PAGE.priority, changefreq: COMPLIANCE_PAGE.changefreq },
  { file: PARTNERS_PAGE.file, priority: PARTNERS_PAGE.priority, changefreq: PARTNERS_PAGE.changefreq },
  { file: GLOSSARY_PAGE.file, priority: GLOSSARY_PAGE.priority, changefreq: GLOSSARY_PAGE.changefreq },
  { file: GUIDES_INDEX_PAGE.file, priority: GUIDES_INDEX_PAGE.priority, changefreq: GUIDES_INDEX_PAGE.changefreq },
  ...GUIDE_PAGES.map((g) => ({ file: `guides/${g.slug}.html`, priority: '0.8', changefreq: 'monthly' })),
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function csvCell(val) {
  const s = val == null ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function extractJsLiteral(src, varName) {
  const re = new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*`, 'g');
  const match = re.exec(src);
  if (!match) throw new Error(`Could not find declaration for "${varName}"`);
  let i = match.index + match[0].length;
  while (i < src.length && /\s/.test(src[i])) i++;
  const opener = src[i];
  if (opener !== '{' && opener !== '[') {
    throw new Error(`Expected object/array literal for "${varName}", got "${opener}"`);
  }
  const closer = opener === '{' ? '}' : ']';
  let depth = 0;
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    const next = src[j + 1];
    if (inLineComment) { if (ch === '\n') inLineComment = false; continue; }
    if (inBlockComment) { if (ch === '*' && next === '/') { inBlockComment = false; j++; } continue; }
    if (inStr) { if (ch === '\\') { j++; continue; } if (ch === inStr) inStr = null; continue; }
    if (ch === '/' && next === '/') { inLineComment = true; j++; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; j++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
    if (ch === opener) depth++;
    else if (ch === closer) {
      depth--;
      if (depth === 0) {
        return vm.runInNewContext(`(${src.slice(i, j + 1)})`, Object.create(null));
      }
    }
  }
  throw new Error(`Unterminated literal for "${varName}"`);
}

function replacePrerenderRegion(html, id, innerHtml) {
  const startMark = `<!-- GEO:PRERENDER:${id}:START -->`;
  const endMark = `<!-- GEO:PRERENDER:${id}:END -->`;
  const markedRe = new RegExp(`${escapeRegExp(startMark)}[\\s\\S]*?${escapeRegExp(endMark)}`);
  const wrapped = `${startMark}${innerHtml}${endMark}`;
  if (markedRe.test(html)) {
    return html.replace(markedRe, () => wrapped);
  }
  const elRe = new RegExp(`(<([a-z0-9]+)\\b[^>]*\\bid="${escapeRegExp(id)}"[^>]*>)[\\s\\S]*?(</\\2>)`, 'i');
  if (!elRe.test(html)) throw new Error(`Prerender container #${id} not found`);
  return html.replace(elRe, (_, open, _tag, close) => `${open}${wrapped}${close}`);
}

function applyStaticI18n(html, dict) {
  const skipRanges = [];
  const skipRe = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi;
  let sm;
  while ((sm = skipRe.exec(html)) !== null) {
    skipRanges.push([sm.index, sm.index + sm[0].length]);
  }
  function inSkipped(idx) {
    for (let k = 0; k < skipRanges.length; k++) {
      if (idx >= skipRanges[k][0] && idx < skipRanges[k][1]) return true;
      if (idx < skipRanges[k][0]) break;
    }
    return false;
  }

  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  let out = '';
  let pos = 0;
  const tagRe = /<([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^'">])*?)>/gi;
  let m;

  while ((m = tagRe.exec(html)) !== null) {
    if (m.index < pos || inSkipped(m.index)) continue;
    const attrs = m[2] || '';
    const keyMatch = attrs.match(/\bdata-i18n\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (!keyMatch) continue;
    const key = keyMatch[1] || keyMatch[2];
    if (!Object.prototype.hasOwnProperty.call(dict, key)) continue;
    const tagName = m[1].toLowerCase();
    if (voidTags.has(tagName) || /\/\s*$/.test(attrs)) continue;

    const openEnd = m.index + m[0].length;
    const innerTagRe = new RegExp(`<(\\/?)${tagName}\\b(?:"[^"]*"|'[^']*'|[^'">])*>`, 'gi');
    innerTagRe.lastIndex = openEnd;
    let depth = 1;
    let closeStart = -1;
    let closeEnd = -1;
    let im;
    while ((im = innerTagRe.exec(html)) !== null) {
      if (inSkipped(im.index)) continue;
      if (im[1] === '/') {
        depth--;
        if (depth === 0) { closeStart = im.index; closeEnd = im.index + im[0].length; break; }
      } else if (!/\/\s*>$/.test(im[0])) {
        depth++;
      }
    }
    if (closeStart < 0) continue;

    const currentInner = html.slice(openEnd, closeStart);
    const keepIconMatch = currentInner.match(/<i\b[^>]*\bdata-keep-icon\s*=\s*["']true["'][^>]*>[\s\S]*?<\/i>/i);
    const newInner = escapeHtml(dict[key]) + (keepIconMatch ? ' ' + keepIconMatch[0] : '');

    out += html.slice(pos, openEnd) + newInner + html.slice(closeStart, closeEnd);
    pos = closeEnd;
    tagRe.lastIndex = closeEnd;
  }

  out += html.slice(pos);
  return out;
}

/* =========================================================================
 * Core page renderers (fx / otc / coverage)
 * ========================================================================= */

function renderVaRows(vaMarkets, lang) {
  const isZh = lang === 'zh';
  const purposeLabel = (p) => {
    if (p === '02') return isZh ? '货物贸易' : 'Goods (02)';
    if (p === '22') return isZh ? '国际物流' : 'Logistics (22)';
    return isZh ? '广告软件' : 'Ads/Tech (23)';
  };
  return vaMarkets.map((m) => `
                <tr>
                    <td><span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold whitespace-nowrap">${escapeHtml(isZh ? m.region : m.regEn)}</span></td>
                    <td>
                        <div class="flex items-center gap-2.5">
                            <img src="https://flagcdn.com/${escapeAttr(m.flag)}.svg" alt="${escapeAttr(m.nameEn)}" class="w-6 h-4 rounded-sm border border-slate-200 object-cover shrink-0" />
                            <div>
                                <div class="font-extrabold text-slate-900 text-sm">${escapeHtml(isZh ? m.nameZh : m.nameEn)}</div>
                                <div class="text-[0.68rem] font-bold text-slate-500">${escapeHtml(m.code)}</div>
                            </div>
                        </div>
                    </td>
                    <td>
                        <div class="flex flex-wrap gap-1">${m.currencies.map((c) => `<span class="px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-xs font-extrabold">${escapeHtml(c)}</span>`).join('')}</div>
                    </td>
                    <td>
                        <div class="flex flex-wrap gap-1">${m.purposes.map((p) => `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[0.7rem] font-bold">${escapeHtml(purposeLabel(p))}</span>`).join('')}</div>
                    </td>
                    <td class="text-xs font-medium text-slate-700">${escapeHtml(isZh ? m.railZh : m.railEn)}</td>
                    <td><span class="badge-yes"><i class="fa-regular fa-clock" aria-hidden="true"></i><span>${escapeHtml(isZh ? m.slaZh : m.slaEn)}</span></span></td>
                </tr>`).join('');
}

function renderFxCurrencies(currencies, lang) {
  const isZh = lang === 'zh';
  return currencies.filter((c) => !c.hidden).map((c) => `
                <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                    <img src="https://flagcdn.com/${escapeAttr(c.flag)}.svg" alt="${escapeAttr(c.code)}" class="w-7 h-5 rounded-sm border border-slate-200 object-cover shrink-0" />
                    <div class="min-w-0">
                        <div class="text-sm font-900 text-slate-900">${escapeHtml(c.code)}</div>
                        <div class="text-xs text-slate-600 truncate">${escapeHtml(isZh ? c.nameZh : c.nameEn)}</div>
                    </div>
                </div>`).join('');
}

function renderEwallets(ewallets, lang) {
  const isZh = lang === 'zh';
  return ewallets.map((ew) => `
                <div class="bento-card p-6 rounded-2xl flex flex-col justify-between">
                    <div>
                        <div class="flex items-center justify-between gap-2 mb-3">
                            <div class="flex items-center gap-2.5">
                                <img src="https://flagcdn.com/${escapeAttr(ew.flag)}.svg" alt="${escapeAttr(ew.nameEn)}" class="w-6 h-4 rounded-sm border border-slate-200 object-cover" />
                                <h3 class="font-extrabold text-slate-900 text-sm">${escapeHtml(isZh ? ew.nameZh : ew.nameEn)}</h3>
                            </div>
                            <div class="flex items-center gap-1.5">
                                <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[0.65rem] font-bold">${escapeHtml(isZh ? ew.regZh : ew.regEn)}</span>
                                <span class="px-2 py-0.5 rounded bg-purple-50 text-purple-800 border border-purple-200 text-[0.65rem] font-extrabold">${escapeHtml(ew.curr)}</span>
                            </div>
                        </div>
                        <div class="flex flex-wrap gap-1.5 mb-4">
                            ${ew.wallets.map((w) => `<span class="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800">${escapeHtml(w)}</span>`).join('')}
                        </div>
                    </div>
                    <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                        <span><strong class="text-emerald-700">${escapeHtml(isZh ? ew.slaZh : ew.slaEn)}</strong></span>
                        <span>${isZh ? '单笔上限' : 'Max'}: ${escapeHtml(ew.limit)}</span>
                    </div>
                </div>`).join('');
}

function renderKyb(kybEntities, lang) {
  const isZh = lang === 'zh';
  return kybEntities.map((k) => `
                <div class="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                    <div class="flex items-center gap-2.5 mb-3">
                        <img src="https://flagcdn.com/${escapeAttr(k.flag)}.svg" alt="Entity jurisdiction" class="w-6 h-4 rounded-sm border border-slate-200 object-cover" />
                        <h3 class="font-extrabold text-slate-900 text-sm">${escapeHtml(isZh ? k.tZh : k.tEn)}</h3>
                    </div>
                    <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(isZh ? k.dZh : k.dEn)}</p>
                </div>`).join('');
}

function otcCellBadge(status, lang) {
  const isZh = lang === 'zh';
  if (status === 'yes') return `<span class="badge-yes"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span>${isZh ? '支持' : 'Live'}</span></span>`;
  if (status === 'yesOmni') return `<span class="badge-yes"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span>${isZh ? '支持 *' : 'Live *'}</span></span>`;
  if (status === 'pobo') return `<span class="badge-sky"><i class="fa-solid fa-bolt" aria-hidden="true"></i><span>${isZh ? '代付 (POBO)' : 'POBO'}</span></span>`;
  if (status === 'soon') return `<span class="badge-soon"><i class="fa-solid fa-clock" aria-hidden="true"></i><span>${isZh ? '即将支持' : 'Upcoming'}</span></span>`;
  return `<span class="badge-no"><i class="fa-solid fa-minus" aria-hidden="true"></i><span>${isZh ? '暂不支持' : 'N/A'}</span></span>`;
}

function renderOtcRows(currencies, lang) {
  const isZh = lang === 'zh';
  return currencies.map((c) => `
                <tr>
                    <td><span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold whitespace-nowrap">${escapeHtml(isZh ? c.region : c.regEn)}</span></td>
                    <td>
                        <div class="flex items-center gap-2.5">
                            <img src="https://flagcdn.com/${escapeAttr(c.flag)}.svg" alt="${escapeAttr(c.nameEn)}" class="w-6 h-4 rounded-sm border border-slate-200 object-cover shrink-0" />
                            <div>
                                <div class="font-extrabold text-slate-900 text-sm">${escapeHtml(c.code)}</div>
                                <div class="text-xs text-slate-600">${escapeHtml(isZh ? c.nameZh : c.nameEn)}</div>
                            </div>
                        </div>
                    </td>
                    <td>${otcCellBadge(c.gIn, lang)}</td>
                    <td>${otcCellBadge(c.lIn, lang)}</td>
                    <td>${otcCellBadge(c.sOut, lang)}</td>
                    <td>${otcCellBadge(c.lOut, lang)}</td>
                </tr>`).join('');
}

function renderCovVaGrid(markets, lang) {
  const isZh = lang === 'zh';
  return markets.map((m) => `
                <div id="va-card-${escapeAttr(m.code)}" class="bento-card p-4 rounded-2xl cursor-pointer" onmouseenter="hoverCountryList(${JSON.stringify(m.svg).replace(/"/g, '&quot;')}, true)" onmouseleave="hoverCountryList(${JSON.stringify(m.svg).replace(/"/g, '&quot;')}, false)">
                    <div class="flex items-center gap-3 mb-2.5">
                        <img src="https://flagcdn.com/${escapeAttr(m.code)}.svg" alt="${escapeAttr(m.nameEn)}" class="w-7 h-5 object-cover rounded-sm border border-slate-200 shrink-0" />
                        <div class="min-w-0 flex-1">
                            <div class="font-extrabold text-xs text-slate-900 truncate">${escapeHtml(isZh ? m.nameZh : m.nameEn)}</div>
                            <div class="text-[0.65rem] font-black text-[#0052ff]">${escapeHtml(m.curr)}</div>
                        </div>
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-1 text-[0.65rem]">
                        <span class="tag-local px-2 py-0.5 rounded-full font-bold">${escapeHtml(m.rail)}</span>
                        <span class="text-slate-500 font-semibold">${escapeHtml(isZh ? m.slaZh : m.slaEn)}</span>
                    </div>
                </div>`).join('');
}

function renderCovPayoutGrid(markets, lang) {
  const isZh = lang === 'zh';
  return markets.filter((m) => !m.hidden).map((m) => `
                <div id="payout-card-${escapeAttr(m.code)}" class="bento-card p-4 rounded-2xl cursor-pointer" onmouseenter="hoverCountryList(${JSON.stringify(m.svg).replace(/"/g, '&quot;')}, true)" onmouseleave="hoverCountryList(${JSON.stringify(m.svg).replace(/"/g, '&quot;')}, false)">
                    <div class="flex items-center gap-3 mb-2.5">
                        <img src="https://flagcdn.com/${escapeAttr(m.code)}.svg" alt="${escapeAttr(m.nameEn)}" class="w-7 h-5 object-cover rounded-sm border border-slate-200 shrink-0" />
                        <div class="min-w-0 flex-1">
                            <div class="font-extrabold text-xs text-slate-900 truncate">${escapeHtml(isZh ? m.nameZh : m.nameEn)}</div>
                            <div class="text-[0.65rem] font-black text-emerald-600">${escapeHtml(m.curr)} · ${escapeHtml(isZh ? m.slaZh : m.slaEn)}</div>
                        </div>
                    </div>
                    <div class="flex flex-wrap gap-1">
                        ${m.tags.map((t) => `<span class="tag-wallet px-2 py-0.5 rounded-full text-[0.65rem] whitespace-nowrap">${escapeHtml(t)}</span>`).join('')}
                    </div>
                </div>`).join('');
}

function renderDualSummaryPills(markets, lang) {
  const isZh = lang === 'zh';
  const rows = markets.filter((r) => !r.hidden);
  const bothCnt = rows.filter((r) => r.ga !== 'no' && r.fx === 'yes').length;
  const gaCnt = rows.filter((r) => r.ga !== 'no' && r.fx === 'no').length;
  const fxCnt = rows.filter((r) => r.ga === 'no' && r.fx === 'yes').length;
  return `
                    <span class="px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">${isZh ? '双渠道支持' : 'Both'}: ${bothCnt}</span>
                    <span class="px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">${isZh ? '仅全球承兑' : 'Conversion Only'}: ${gaCnt}</span>
                    <span class="px-3 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200">${isZh ? '仅全球收付' : 'FX Only'}: ${fxCnt}</span>`;
}

function covStatusChip(type, text) {
  if (type === 'yes') return `<span class="badge-yes"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span>${escapeHtml(text)}</span></span>`;
  if (type === 'soon') return `<span class="badge-soon"><i class="fa-solid fa-clock" aria-hidden="true"></i><span>${escapeHtml(text)}</span></span>`;
  return `<span class="badge-no"><i class="fa-solid fa-minus" aria-hidden="true"></i><span>${escapeHtml(text)}</span></span>`;
}

function renderDualRows(markets, lang) {
  const isZh = lang === 'zh';
  return markets.filter((r) => !r.hidden).map((r) => `
                <tr>
                    <td><span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold whitespace-nowrap">${escapeHtml(isZh ? r.reg : r.regEn)}</span></td>
                    <td>
                        <div class="flex items-center gap-2.5">
                            <img src="https://flagcdn.com/${escapeAttr(r.flag)}.svg" alt="${escapeAttr(r.nameEn)}" class="w-6 h-4 rounded-sm border border-slate-200 object-cover shrink-0" />
                            <div>
                                <div class="font-extrabold text-slate-900 text-sm">${escapeHtml(isZh ? r.nameZh : r.nameEn)}</div>
                                <div class="text-[0.68rem] font-bold text-slate-500">${escapeHtml(r.curr)}</div>
                            </div>
                        </div>
                    </td>
                    <td>${covStatusChip(r.ga, isZh ? r.gaZh : r.gaEn)}</td>
                    <td>${covStatusChip(r.fx, isZh ? r.fxZh : r.fxEn)}</td>
                </tr>`).join('');
}

function renderAcquiringRegion(countries, region, lang) {
  const isZh = lang === 'zh';
  const filtered = countries
    .filter((c) => c.region === region)
    .sort((a, b) => (b.isCore - a.isCore) || (b.isLocal - a.isLocal));
  return filtered.map((c) => {
    const name = isZh ? c.nameZh : c.nameEn;
    const pms = isZh ? c.pmZh : c.pmEn;
    const tags = pms.map((pm) => {
      const lower = pm.toLowerCase();
      const cls = (lower.includes('cards') || pm.includes('卡'))
        ? 'tag-card'
        : (lower.includes('pay') || pm.includes('钱包')) ? 'tag-wallet' : 'tag-local';
      return `<span class="${cls} px-2 py-0.5 rounded-full text-[0.65rem] whitespace-nowrap">${escapeHtml(pm)}</span>`;
    }).join('');
    return `
                        <div id="dir-card-${escapeAttr(c.code)}" class="bento-card p-4 rounded-2xl cursor-pointer" onmouseenter="hoverCountry('${escapeAttr(c.code)}', true)" onmouseleave="hoverCountry('${escapeAttr(c.code)}', false)">
                            <div class="flex items-center gap-3 mb-2.5">
                                <img src="https://flagcdn.com/${escapeAttr(c.code)}.svg" alt="${escapeAttr(name)}" class="w-7 h-5 object-cover rounded-sm border border-slate-200 shrink-0" />
                                <div class="min-w-0">
                                    <div class="font-extrabold text-xs text-slate-900 truncate">${escapeHtml(name)}</div>
                                    <div class="text-[0.62rem] font-bold text-slate-500 uppercase">${escapeHtml(c.code)}</div>
                                </div>
                            </div>
                            <div class="flex flex-wrap gap-1">${tags}</div>
                        </div>`;
  }).join('');
}

/* =========================================================================
 * Structured Data (JSON-LD @graph)
 * ========================================================================= */

function buildCanonicalUrl(file, lang) {
  if (lang === 'zh') {
    return file === 'index.html' ? `${BASE_DOMAIN}/zh/` : `${BASE_DOMAIN}/zh/${file}`;
  }
  return file === 'index.html' ? `${BASE_DOMAIN}/` : `${BASE_DOMAIN}/${file}`;
}

function buildOrgAndWebsiteNodes() {
  return [
    {
      '@type': 'Organization',
      '@id': `${BASE_DOMAIN}/#organization`,
      name: 'Aurellix Group · Aurellix Pay',
      url: `${BASE_DOMAIN}/`,
      logo: { '@type': 'ImageObject', url: `${BASE_DOMAIN}/static/brand_icon.png` },
      email: 'info@aurellix.com',
      sameAs: ['https://www.aurellix.com/', RWA_URL, 'https://t.me/cs_aurellix'],
      subOrganization: {
        '@type': 'Organization',
        name: POLAND_ENTITY.legalName,
        alternateName: POLAND_ENTITY.shortName,
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'ul. Mickiewicza 39A, lok. 3',
          postalCode: '86-300',
          addressLocality: 'Grudziądz',
          addressCountry: 'PL',
        },
        identifier: [
          { '@type': 'PropertyValue', propertyID: 'Polish RDWW (VASP)', value: POLAND_ENTITY.rdwwCode },
          { '@type': 'PropertyValue', propertyID: 'KRS', value: POLAND_ENTITY.krsNumber },
          { '@type': 'PropertyValue', propertyID: 'NIP', value: POLAND_ENTITY.nip },
          { '@type': 'PropertyValue', propertyID: 'REGON', value: POLAND_ENTITY.regon },
        ],
      },
    },
    {
      '@type': 'WebSite',
      '@id': `${BASE_DOMAIN}/#website`,
      name: 'Aurellix Pay',
      url: `${BASE_DOMAIN}/`,
      inLanguage: ['en', 'zh-CN'],
      publisher: { '@id': `${BASE_DOMAIN}/#organization` },
    },
  ];
}

function buildFaqEntitiesFromDict(pageTrans, lang, prefix, count) {
  const dict = pageTrans[lang];
  const items = [];
  for (let i = 1; i <= count; i++) {
    const q = dict[`${prefix}_q${i}`];
    const a = dict[`${prefix}_a${i}`];
    if (q && a) items.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } });
  }
  return items;
}

function buildFaqEntitiesFromArray(arr) {
  return arr.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  }));
}

function buildCoreJsonLd(pageMetaCfg, lang, pageMeta, pageTrans, summary) {
  const isZh = lang === 'zh';
  const file = pageMetaCfg.file;
  const pageUrl = buildCanonicalUrl(file, lang);
  const homeUrl = buildCanonicalUrl('index.html', lang);
  const inLanguage = isZh ? 'zh-CN' : 'en';
  const graph = buildOrgAndWebsiteNodes();

  if (file !== 'index.html') {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: homeUrl },
        { '@type': 'ListItem', position: 2, name: isZh ? pageMetaCfg.crumbZh : pageMetaCfg.crumbEn, item: pageUrl },
      ],
    });
  }

  if (file === 'index.html') {
    graph.push({
      '@type': 'FinancialService',
      name: 'Aurellix Pay Global Payment & Settlement',
      url: pageUrl,
      inLanguage,
      provider: { '@id': `${BASE_DOMAIN}/#organization` },
      areaServed: 'Global (150+ Countries & Regions)',
      description: pageMeta[lang].desc,
    });
    graph.push({ '@type': 'FAQPage', inLanguage, mainEntity: buildFaqEntitiesFromDict(pageTrans, lang, 'faq', 6) });
  } else if (file === 'fx.html') {
    graph.push({
      '@type': 'FinancialService',
      name: isZh ? 'Aurellix Pay 全球收付' : 'Aurellix Pay Global FX',
      url: pageUrl,
      inLanguage,
      provider: { '@id': `${BASE_DOMAIN}/#organization` },
      areaServed: `${summary.va_markets_count} Local VA Markets · ${summary.fx_currencies_count} FX Currencies · ${summary.ewallet_countries_count} E-Wallet Countries`,
      description: pageMeta[lang].desc,
    });
    graph.push({ '@type': 'FAQPage', inLanguage, mainEntity: buildFaqEntitiesFromDict(pageTrans, lang, 'fx_faq', 4) });
  } else if (file === 'otc.html') {
    graph.push({
      '@type': 'FinancialService',
      name: isZh ? 'Aurellix Pay 全球承兑' : 'Aurellix Pay Global Conversion',
      url: pageUrl,
      inLanguage,
      provider: { '@id': `${BASE_DOMAIN}/#organization` },
      areaServed: `${summary.conversion_currencies_count} Fiat Corridors across 6 Regions`,
      description: pageMeta[lang].desc,
    });
    graph.push({ '@type': 'FAQPage', inLanguage, mainEntity: buildFaqEntitiesFromDict(pageTrans, lang, 'otc_faq', 4) });
  } else if (file === 'coverage.html') {
    graph.push({
      '@type': 'WebPage',
      name: pageMeta[lang].title,
      url: pageUrl,
      inLanguage,
      isPartOf: { '@id': `${BASE_DOMAIN}/#website` },
      description: pageMeta[lang].desc,
    });
    graph.push({
      '@type': 'Dataset',
      '@id': `${BASE_DOMAIN}/coverage.html#dataset`,
      name: isZh ? 'Aurellix Pay 全球支付通道与国家覆盖索引' : 'Aurellix Pay Global Payment Rails & Coverage Index',
      description: isZh
        ? `涵盖 ${summary.va_markets_count} 国本地收款 VA、${summary.fx_currencies_count} 种实时换汇币种、${summary.ewallet_countries_count} 国 ${summary.ewallet_total_count} 种移动电子钱包、${summary.conversion_currencies_count} 种法币⇄稳定币承兑币种、${summary.dual_channel_markets_count} 个双渠道市场及 ${summary.acquiring_countries_count} 个全球收单国家的结构化数据。`
        : `Structured index covering ${summary.va_markets_count} local VA markets, ${summary.fx_currencies_count} real-time FX currencies, ${summary.ewallet_total_count} mobile e-wallets across ${summary.ewallet_countries_count} countries, ${summary.conversion_currencies_count} fiat-to-stablecoin conversion currencies, ${summary.dual_channel_markets_count} dual-channel markets, and ${summary.acquiring_countries_count} merchant acquiring countries.`,
      url: pageUrl,
      inLanguage,
      dateModified: UPDATED_DATE,
      creator: { '@id': `${BASE_DOMAIN}/#organization` },
      publisher: { '@id': `${BASE_DOMAIN}/#organization` },
      isPartOf: { '@id': `${BASE_DOMAIN}/#website` },
      distribution: [
        { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${BASE_DOMAIN}/data/coverage.json` },
        { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${BASE_DOMAIN}/data/coverage.csv` },
      ],
    });
  } else if (file === 'wallet.html') {
    graph.push({
      '@type': 'SoftwareApplication',
      name: 'Aurellix App Wallet',
      operatingSystem: 'iOS, Android',
      applicationCategory: 'FinanceApplication',
      url: pageUrl,
      inLanguage,
      downloadUrl: 'https://download.aurellix.com',
      publisher: { '@id': `${BASE_DOMAIN}/#organization` },
      description: pageMeta[lang].desc,
    });
  } else {
    graph.push({
      '@type': 'WebPage',
      name: pageMeta[lang].title,
      url: pageUrl,
      inLanguage,
      isPartOf: { '@id': `${BASE_DOMAIN}/#website` },
      description: pageMeta[lang].desc,
    });
  }

  return { '@context': 'https://schema.org', '@graph': graph };
}

function injectJsonLd(html, jsonLdObj) {
  const startMark = '<!-- GEO:JSONLD:START -->';
  const endMark = '<!-- GEO:JSONLD:END -->';
  const payload = `${startMark}\n    <script type="application/ld+json">\n${JSON.stringify(jsonLdObj, null, 2)
    .split('\n')
    .map((line) => '    ' + line)
    .join('\n')}\n    </script>\n    ${endMark}`;
  const markedRe = new RegExp(`${escapeRegExp(startMark)}[\\s\\S]*?${escapeRegExp(endMark)}`);
  if (markedRe.test(html)) return html.replace(markedRe, () => payload);
  const scriptRe = /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i;
  if (scriptRe.test(html)) return html.replace(scriptRe, () => payload);
  const iconRe = /(\s*<link\s+rel="icon")/i;
  if (iconRe.test(html)) return html.replace(iconRe, `\n    ${payload}\n$1`);
  throw new Error('Could not find insertion point for JSON-LD');
}

function stampAssetVersions(html) {
  return html.replace(
    /(\b(?:href|src)=")((?:\.\.\/|\.\/)*(?:static\/(?:v2\.css|v2-common\.js)|cw\/(?:cw\.css|cw\.js)))(?:\?v=[^"]*)?(")/g,
    `$1$2?v=${ASSET_VERSION}$3`
  );
}

function rewriteExternalLinksForLang(html, lang) {
  const docsUrl = lang === 'zh' ? 'https://docs.rail.aurellix.com/' : 'https://docs.rail.aurellix.com/en/';
  const rwaUrl = lang === 'zh' ? `${RWA_URL}?lang=zh` : `${RWA_URL}?lang=en`;
  return html.replace(/<a\b[^>]*>/gi, (tag) => {
    if (/\bdata-i18n="nav_api"/.test(tag) || /\bdata-api-link="true"/.test(tag)) {
      return tag.replace(/\bhref="[^"]*"/, `href="${docsUrl}"`);
    }
    if (/\bdata-rwa-link="true"/.test(tag) || /\bid="group-link"/.test(tag)) {
      return tag.replace(/\bhref="[^"]*"/, `href="${rwaUrl}"`);
    }
    return tag;
  });
}

function convertHtmlToZhMirror(html, pageMetaCfg, zhMeta) {
  const enCanon = buildCanonicalUrl(pageMetaCfg.file, 'en');
  const zhCanon = buildCanonicalUrl(pageMetaCfg.file, 'zh');
  const zhShareImg = `${BASE_DOMAIN}/static/share_zh.png?v=${SHARE_VERSION}`;
  const zhOver = ZH_META_OVERRIDES[pageMetaCfg.file];

  html = html.replace(/<html\s+lang="en">/i, '<html lang="zh-CN">');
  html = html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, `<title id="page-title">${escapeHtml(zhMeta.title)}</title>`);
  html = html.replace(/(<meta\s+name="description"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhMeta.desc)}$2`);
  if (zhOver && zhOver.keywords) {
    if (/<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i.test(html)) {
      html = html.replace(/(<meta\s+name="keywords"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhOver.keywords)}$2`);
    } else {
      html = html.replace(/(<meta\s+name="description"\s+content="[^"]*"\s*\/?>)/i, `$1\n    <meta name="keywords" content="${escapeAttr(zhOver.keywords)}" />`);
    }
  }
  if (zhOver && zhOver.ogImageAlt) {
    html = html.replace(/(<meta\s+property="og:image:alt"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhOver.ogImageAlt)}$2`);
  }
  html = html.replace(/(<link\s+rel="canonical"\s+href=")[^"]*(")/i, `$1${zhCanon}$2`);
  html = html.replace(/(<meta\s+property="og:url"\s+content=")[^"]*(")/i, `$1${zhCanon}$2`);
  html = html.replace(/(<meta\s+property="og:locale"\s+id="og-locale"\s+content=")[^"]*(")/i, `$1zh_CN$2`);
  html = html.replace(/(<meta\s+property="og:locale:alternate"\s+content=")[^"]*(")/i, `$1en_US$2`);
  html = html.replace(/(<meta\s+property="og:title"\s+id="og-title"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhMeta.title)}$2`);
  html = html.replace(/(<meta\s+property="og:description"\s+id="og-desc"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhMeta.desc)}$2`);
  html = html.replace(/(<meta\s+property="og:image"\s+id="og-image"\s+content=")[^"]*(")/i, `$1${zhShareImg}$2`);
  html = html.replace(/(<meta\s+property="og:image:secure_url"\s+id="og-image-secure"\s+content=")[^"]*(")/i, `$1${zhShareImg}$2`);
  html = html.replace(/(<meta\s+name="twitter:title"\s+id="tw-title"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhMeta.title)}$2`);
  html = html.replace(/(<meta\s+name="twitter:description"\s+id="tw-desc"\s+content=")[^"]*(")/i, `$1${escapeAttr(zhMeta.desc)}$2`);
  html = html.replace(/(<meta\s+name="twitter:image"\s+id="tw-image"\s+content=")[^"]*(")/i, `$1${zhShareImg}$2`);

  html = html.replace(/(<link\s+rel="alternate"\s+hreflang="en"\s+href=")[^"]*(")/i, `$1${enCanon}$2`);
  html = html.replace(/(<link\s+rel="alternate"\s+hreflang="zh-CN"\s+href=")[^"]*(")/i, `$1${zhCanon}$2`);
  html = html.replace(/(<link\s+rel="alternate"\s+hreflang="x-default"\s+href=")[^"]*(")/i, `$1${enCanon}$2`);

  if (pageMetaCfg.file === 'privacy.html' || pageMetaCfg.file === 'terms.html') {
    html = html.replace(/<section\s+id="content-en"\s+class="pb-20"(?:\s+hidden)?>/i, '<section id="content-en" class="pb-20" hidden>');
    html = html.replace(/<section\s+id="content-zh"\s+class="pb-20"(?:\s+hidden)?>/i, '<section id="content-zh" class="pb-20">');
  }

  html = html.replace(/\b(href|src)="static\//g, '$1="../static/');
  html = html.replace(/\b(href|src)="cw\//g, '$1="../cw/');
  html = html.replace(/\bhref="data\//g, 'href="../data/');
  html = html.replace(/\bhref="llms\.txt"/g, 'href="../llms.txt"');
  html = html.replace(/fetch\('static\/world_map\.svg'\)/g, "fetch('../static/world_map.svg')");
  html = html.replace(/(<span\s+id="current-lang-label"[^>]*>)EN(<\/span>)/, '$1中文$2');

  return html;
}

/* =========================================================================
 * Shared shell template for generated P1 pages (compliance, glossary, guides)
 * ========================================================================= */

function renderShellPage({ file, lang, meta, jsonLd, assetPrefix, pagePrefix, includeCw, commonDict, bodyHtml }) {
  const isZh = lang === 'zh';
  const enCanon = buildCanonicalUrl(file, 'en');
  const zhCanon = buildCanonicalUrl(file, 'zh');
  const selfCanon = isZh ? zhCanon : enCanon;
  const shareImg = `${BASE_DOMAIN}/static/${isZh ? 'share_zh.png' : 'share_en.png'}?v=${SHARE_VERSION}`;
  const docsUrl = isZh ? 'https://docs.rail.aurellix.com/' : 'https://docs.rail.aurellix.com/en/';
  const rwaUrl = isZh ? `${RWA_URL}?lang=zh` : `${RWA_URL}?lang=en`;
  const p = (rel) => `${pagePrefix}${rel}`;
  const a = (rel) => `${assetPrefix}${rel}`;
  const t = (k) => escapeHtml(commonDict[k] || k);

  const cwCss = includeCw ? `\n    <link rel="stylesheet" href="${a('cw/cw.css')}?v=${ASSET_VERSION}">` : '';
  const cwJs = includeCw ? `\n    <script type="module" src="${a('cw/cw.js')}?v=${ASSET_VERSION}"></script>` : '';

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title id="page-title">${escapeHtml(meta.title)}</title>
    <meta name="description" content="${escapeAttr(meta.desc)}" />
    <meta name="keywords" content="${escapeAttr(meta.keywords)}" />
    <meta name="robots" content="index, follow" />
    <meta name="theme-color" content="#0052ff" />
    <link rel="canonical" href="${selfCanon}" />
    <link rel="alternate" hreflang="en" href="${enCanon}" />
    <link rel="alternate" hreflang="zh-CN" href="${zhCanon}" />
    <link rel="alternate" hreflang="x-default" href="${enCanon}" />

    <!-- Open Graph / Telegram / WhatsApp -->
    <meta property="og:type" content="${file.startsWith('guides/') && file !== 'guides/index.html' ? 'article' : 'website'}" />
    <meta property="og:url" content="${selfCanon}" />
    <meta property="og:locale" id="og-locale" content="${isZh ? 'zh_CN' : 'en_US'}" />
    <meta property="og:locale:alternate" content="${isZh ? 'en_US' : 'zh_CN'}" />
    <meta property="og:title" id="og-title" content="${escapeAttr(meta.title)}" />
    <meta property="og:description" id="og-desc" content="${escapeAttr(meta.desc)}" />
    <meta property="og:image" id="og-image" content="${shareImg}" />
    <meta property="og:image:secure_url" id="og-image-secure" content="${shareImg}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeAttr(meta.ogImageAlt || meta.title)}" />
    <meta property="og:site_name" content="Aurellix Group · Aurellix Pay" />

    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" id="tw-title" content="${escapeAttr(meta.title)}" />
    <meta name="twitter:description" id="tw-desc" content="${escapeAttr(meta.desc)}" />
    <meta name="twitter:image" id="tw-image" content="${shareImg}" />

    <!-- GEO:JSONLD:START -->
    <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2).split('\n').map((l) => '    ' + l).join('\n')}
    </script>
    <!-- GEO:JSONLD:END -->

    <link rel="icon" href="${a('static/brand_icon.png')}" />
    <script src="https://cdn.tailwindcss.com"></script>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
    <link rel="stylesheet" href="${a('static/v2.css')}?v=${ASSET_VERSION}">${cwCss}
</head>
<body class="bg-slate-50">
    <!-- Grouped Dropdown Navbar -->
    <header class="fixed top-0 inset-x-0 z-50 glass-nav">
        <div class="max-w-7xl mx-auto px-5 lg:px-8">
            <div class="flex h-16 items-center gap-4">
                <a href="${p('index.html')}" class="flex items-center gap-2.5 shrink-0" aria-label="Aurellix Pay Home">
                    <img src="${a('static/headerLogo.png')}" alt="Aurellix Pay" class="h-7 w-auto" />
                </a>

                <nav class="hidden lg:flex items-center gap-5 xl:gap-7 ml-6 xl:ml-8" aria-label="Primary">
                    <a href="${p('index.html')}" class="nav-link" data-i18n="nav_home">${t('nav_home')}</a>

                    <div class="nav-dropdown">
                        <button type="button" class="nav-dropdown-trigger" aria-expanded="false">
                            <span data-i18n="nav_products">${t('nav_products')}</span>
                            <i class="fa-solid fa-chevron-down text-[0.65rem] opacity-60 nav-chevron" aria-hidden="true"></i>
                        </button>
                        <div class="nav-popover">
                            <a href="${p('fx.html#fx-va-matrix')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-sky-50 text-sky-600"><i class="fa-solid fa-building-columns" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_prod_collect">${t('nav_prod_collect')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_prod_collect_desc">${t('nav_prod_collect_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('fx.html#fx-wallets')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-emerald-50 text-emerald-600"><i class="fa-solid fa-paper-plane" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_prod_payout">${t('nav_prod_payout')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_prod_payout_desc">${t('nav_prod_payout_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('otc.html')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-amber-50 text-amber-600"><i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_prod_otc">${t('nav_prod_otc')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_prod_otc_desc">${t('nav_prod_otc_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('index.html#acquiring')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-indigo-50 text-indigo-600"><i class="fa-solid fa-credit-card" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_prod_acq">${t('nav_prod_acq')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_prod_acq_desc">${t('nav_prod_acq_desc')}</span>
                                </span>
                            </a>
                        </div>
                    </div>

                    <div class="nav-dropdown">
                        <button type="button" class="nav-dropdown-trigger" aria-expanded="false">
                            <span data-i18n="nav_solutions">${t('nav_solutions')}</span>
                            <i class="fa-solid fa-chevron-down text-[0.65rem] opacity-60 nav-chevron" aria-hidden="true"></i>
                        </button>
                        <div class="nav-popover">
                            <a href="${p('fx.html#fx-b2b')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-blue-50 text-[#0052ff]"><i class="fa-solid fa-ship" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_sol_b2b">${t('nav_sol_b2b')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_sol_b2b_desc">${t('nav_sol_b2b_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('otc.html#solution')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-amber-50 text-amber-600"><i class="fa-solid fa-coins" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_sol_otc">${t('nav_sol_otc')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_sol_otc_desc">${t('nav_sol_otc_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('index.html#scenarios')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-purple-50 text-purple-600"><i class="fa-solid fa-bag-shopping" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_sol_ecom">${t('nav_sol_ecom')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_sol_ecom_desc">${t('nav_sol_ecom_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('index.html#rwa')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-emerald-50 text-emerald-600"><i class="fa-solid fa-gem" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_sol_rwa">${t('nav_sol_rwa')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_sol_rwa_desc">${t('nav_sol_rwa_desc')}</span>
                                </span>
                            </a>
                        </div>
                    </div>

                    <a href="${p('coverage.html')}" class="nav-link" data-i18n="nav_coverage">${t('nav_coverage')}</a>
                    <a href="${rwaUrl}" data-rwa-link="true" target="_blank" rel="noopener noreferrer" class="nav-link inline-flex items-center gap-1" data-i18n="nav_rwa">${t('nav_rwa')} <i class="fa-solid fa-arrow-up-right-from-square text-[0.55rem] opacity-60" data-keep-icon="true" aria-hidden="true"></i></a>

                    <div class="nav-dropdown">
                        <button type="button" class="nav-dropdown-trigger" aria-expanded="false">
                            <span data-i18n="nav_resources">${t('nav_resources')}</span>
                            <i class="fa-solid fa-chevron-down text-[0.65rem] opacity-60 nav-chevron" aria-hidden="true"></i>
                        </button>
                        <div class="nav-popover">
                            <a href="${docsUrl}" data-api-link="true" target="_blank" rel="noopener noreferrer" class="nav-popover-item">
                                <span class="nav-popover-icon bg-slate-100 text-slate-700"><i class="fa-solid fa-code" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_api">${t('nav_api')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_api_desc">${t('nav_api_desc')}</span>
                                </span>
                            </a>
                            <a href="https://demo.rail.aurellix.com" target="_blank" rel="noopener noreferrer" class="nav-popover-item">
                                <span class="nav-popover-icon bg-blue-50 text-[#0052ff]"><i class="fa-solid fa-flask" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_demo">${t('nav_demo')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_demo_desc">${t('nav_demo_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('compliance.html')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-emerald-50 text-emerald-600"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_partners">${t('nav_partners')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_partners_desc">${t('nav_partners_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('wallet.html')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-indigo-50 text-indigo-600"><i class="fa-solid fa-wallet" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_wallet">${t('nav_wallet')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_wallet_desc">${t('nav_wallet_desc')}</span>
                                </span>
                            </a>
                            <a href="${p('partners.html')}" class="nav-popover-item">
                                <span class="nav-popover-icon bg-blue-50 text-[#0052ff]"><i class="fa-solid fa-handshake" aria-hidden="true"></i></span>
                                <span>
                                    <span class="block text-xs font-extrabold text-slate-900" data-i18n="nav_partner_program">${t('nav_partner_program')}</span>
                                    <span class="block text-[0.7rem] text-slate-500 mt-0.5" data-i18n="nav_partner_program_desc">${t('nav_partner_program_desc')}</span>
                                </span>
                            </a>
                        </div>
                    </div>
                </nav>

                <div class="flex-1"></div>

                <div class="hidden lg:flex items-center gap-3">
                    <div class="relative group">
                        <button type="button" class="flex items-center gap-1.5 text-slate-600 hover:text-slate-900 text-xs font-bold px-2.5 py-2 rounded-lg hover:bg-slate-100/80 transition" aria-label="Switch language">
                            <i class="fa-solid fa-globe text-slate-400" aria-hidden="true"></i>
                            <span id="current-lang-label">${isZh ? '中文' : 'EN'}</span>
                            <i class="fa-solid fa-chevron-down text-[0.55rem] text-slate-400" aria-hidden="true"></i>
                        </button>
                        <div class="absolute right-0 top-full pt-2 w-28 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-all duration-150 z-50">
                            <div class="bg-white rounded-xl shadow-xl border border-slate-100 p-1">
                                <button type="button" class="lang-option w-full text-left px-3 py-2 text-xs font-bold rounded-lg hover:bg-slate-50 transition" data-lang="en" onclick="changeLang('en')">English</button>
                                <button type="button" class="lang-option w-full text-left px-3 py-2 text-xs font-bold rounded-lg hover:bg-slate-50 transition" data-lang="zh" onclick="changeLang('zh')">简体中文</button>
                            </div>
                        </div>
                    </div>
                    <a href="https://t.me/cs_aurellix" target="_blank" rel="noopener noreferrer" class="btn-contact px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5" data-i18n="nav_contact">${t('nav_contact')} <i class="fa-brands fa-telegram text-sm" data-keep-icon="true" aria-hidden="true"></i></a>
                    <a href="https://merchant.rail.aurellix.com/" target="_blank" rel="noopener noreferrer" class="btn-primary px-5 py-2.5 rounded-xl text-xs tracking-wide" data-i18n="nav_portal">${t('nav_portal')}</a>
                </div>

                <button type="button" id="mobile-menu-btn" onclick="AurellixV2.toggleMobileMenu()" class="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-xl transition" aria-label="Toggle Menu" aria-expanded="false">
                    <i id="menu-icon" class="fa-solid fa-bars text-xl" aria-hidden="true"></i>
                </button>
            </div>
        </div>
    </header>

    <!-- Mobile Drawer -->
    <div id="mobile-menu" class="mobile-menu fixed inset-0 z-40 bg-white pt-20 px-6 pb-8 flex flex-col overflow-y-auto lg:hidden" aria-hidden="true">
        <nav class="flex flex-col space-y-4 text-sm font-extrabold text-slate-800" aria-label="Mobile Primary">
            <a href="${p('index.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_home">${t('nav_home')}</a>
            <div class="border-b border-slate-100 pb-3 space-y-2.5">
                <div class="text-[0.65rem] uppercase tracking-widest text-slate-400 font-black" data-i18n="nav_products">${t('nav_products')}</div>
                <div class="grid grid-cols-2 gap-2 text-xs font-bold">
                    <a href="${p('fx.html#fx-va-matrix')}" onclick="AurellixV2.toggleMobileMenu(true)" class="p-2.5 rounded-xl bg-slate-50 text-slate-800" data-i18n="nav_prod_collect">${t('nav_prod_collect')}</a>
                    <a href="${p('fx.html#fx-wallets')}" onclick="AurellixV2.toggleMobileMenu(true)" class="p-2.5 rounded-xl bg-slate-50 text-slate-800" data-i18n="nav_prod_payout">${t('nav_prod_payout')}</a>
                    <a href="${p('otc.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="p-2.5 rounded-xl bg-slate-50 text-slate-800" data-i18n="nav_prod_otc">${t('nav_prod_otc')}</a>
                    <a href="${p('index.html#acquiring')}" onclick="AurellixV2.toggleMobileMenu(true)" class="p-2.5 rounded-xl bg-slate-50 text-slate-800" data-i18n="nav_prod_acq">${t('nav_prod_acq')}</a>
                </div>
            </div>
            <a href="${p('coverage.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_coverage">${t('nav_coverage')}</a>
            <a href="${p('compliance.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_compliance">${t('nav_compliance')}</a>
            <a href="${p('guides/index.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_guides">${t('nav_guides')}</a>
            <a href="${p('glossary.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_glossary">${t('nav_glossary')}</a>
            <a href="${p('wallet.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_wallet">${t('nav_wallet')}</a>
            <a href="${p('partners.html')}" onclick="AurellixV2.toggleMobileMenu(true)" class="border-b border-slate-100 pb-3" data-i18n="nav_partner_program">${t('nav_partner_program')}</a>
            <a href="${rwaUrl}" data-rwa-link="true" target="_blank" rel="noopener noreferrer" class="border-b border-slate-100 pb-3 flex items-center justify-between" data-i18n="nav_rwa">${t('nav_rwa')} <i class="fa-solid fa-arrow-up-right-from-square text-xs text-slate-400" data-keep-icon="true" aria-hidden="true"></i></a>
        </nav>
        <div class="mt-6 pt-5 border-t border-slate-100 flex flex-col gap-3">
            <div class="text-xs font-bold text-slate-500 text-center" data-i18n="mobile_lang_label">${t('mobile_lang_label')}</div>
            <div class="grid grid-cols-2 gap-3">
                <button type="button" onclick="changeLang('en'); AurellixV2.toggleMobileMenu(true);" class="py-2.5 rounded-xl border border-slate-200 text-xs font-bold">English</button>
                <button type="button" onclick="changeLang('zh'); AurellixV2.toggleMobileMenu(true);" class="py-2.5 rounded-xl border border-slate-200 text-xs font-bold">简体中文</button>
            </div>
            <a href="https://merchant.rail.aurellix.com/" target="_blank" rel="noopener noreferrer" class="btn-primary py-3 rounded-xl text-center text-xs uppercase tracking-wider" data-i18n="nav_portal">${t('nav_portal')}</a>
        </div>
    </div>

    <main class="pt-16">
${bodyHtml}
    </main>

    <!-- Footer -->
    <footer class="bg-gradient-to-br from-[#1e3a5f] via-[#1a2f4a] to-[#0f1f35] text-white">
        <div class="max-w-7xl mx-auto px-6 pt-14 pb-8">
            <div class="grid grid-cols-1 md:grid-cols-12 gap-10 mb-10">
                <div class="md:col-span-5">
                    <img src="${a('static/logo.png')}" alt="Aurellix Pay" style="width: 126px; margin-bottom: 16px;" />
                    <p class="text-white/70 text-[0.8rem] leading-relaxed max-w-xs mb-5" data-i18n="footer_desc">${t('footer_desc')}</p>
                    <div class="flex flex-wrap items-center gap-2.5">
                        <a href="${p('index.html')}" id="pay-site-link" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white/80 hover:text-white text-xs transition">
                            <i class="fa-solid fa-credit-card text-white/60 text-[0.65rem]" aria-hidden="true"></i>
                            <span data-i18n="footer_pay_site">${t('footer_pay_site')}</span>
                        </a>
                        <a href="${rwaUrl}" data-rwa-link="true" target="_blank" rel="noopener noreferrer" id="group-link" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white/80 hover:text-white text-xs transition">
                            <i class="fa-solid fa-gem text-white/60 text-[0.65rem]" aria-hidden="true"></i>
                            <span data-i18n="footer_group">${t('footer_group')}</span>
                            <i class="fa-solid fa-arrow-up-right-from-square text-[0.5rem] text-white/50" aria-hidden="true"></i>
                        </a>
                    </div>
                </div>
                <div class="md:col-span-3">
                    <h4 class="text-[0.68rem] uppercase tracking-[0.2em] font-black text-white/50 mb-5" data-i18n="footer_product">${t('footer_product')}</h4>
                    <ul class="space-y-3 text-[0.82rem]">
                        <li><a href="${p('index.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_home">${t('nav_home')}</a></li>
                        <li><a href="${p('fx.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_fx">${t('nav_fx')}</a></li>
                        <li><a href="${p('otc.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_otc">${t('nav_otc')}</a></li>
                        <li><a href="${p('index.html#acquiring')}" class="text-white/80 hover:text-white transition" data-i18n="nav_acquiring">${t('nav_acquiring')}</a></li>
                        <li><a href="${p('coverage.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_coverage">${t('nav_coverage')}</a></li>
                        <li><a href="${rwaUrl}" data-rwa-link="true" target="_blank" rel="noopener noreferrer" class="text-white/80 hover:text-white transition inline-flex items-center gap-1" data-i18n="nav_rwa">${t('nav_rwa')} <i class="fa-solid fa-arrow-up-right-from-square text-[0.55rem] text-white/50" data-keep-icon="true" aria-hidden="true"></i></a></li>
                    </ul>
                </div>
                <div class="md:col-span-2">
                    <h4 class="text-[0.68rem] uppercase tracking-[0.2em] font-black text-white/50 mb-5" data-i18n="footer_resources">${t('footer_resources')}</h4>
                    <ul class="space-y-3 text-[0.82rem]">
                        <li><a href="${docsUrl}" data-api-link="true" target="_blank" rel="noopener noreferrer" class="text-white/80 hover:text-white transition inline-flex items-center gap-1" data-i18n="nav_api">${t('nav_api')} <i class="fa-solid fa-arrow-up-right-from-square text-[0.55rem] text-white/50" data-keep-icon="true" aria-hidden="true"></i></a></li>
                        <li><a href="https://demo.rail.aurellix.com" target="_blank" rel="noopener noreferrer" class="text-white/80 hover:text-white transition inline-flex items-center gap-1" data-i18n="nav_demo">${t('nav_demo')} <i class="fa-solid fa-arrow-up-right-from-square text-[0.55rem] text-white/50" data-keep-icon="true" aria-hidden="true"></i></a></li>
                        <li><a href="https://merchant.rail.aurellix.com/" target="_blank" rel="noopener noreferrer" class="text-white/80 hover:text-white transition" data-i18n="nav_portal">${t('nav_portal')}</a></li>
                        <li><a href="${p('wallet.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_wallet">${t('nav_wallet')}</a></li>
                        <li><a href="${p('compliance.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_compliance">${t('nav_compliance')}</a></li>
                        <li><a href="${p('partners.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_partner_program">${t('nav_partner_program')}</a></li>
                        <li><a href="${p('guides/index.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_guides">${t('nav_guides')}</a></li>
                        <li><a href="${p('glossary.html')}" class="text-white/80 hover:text-white transition" data-i18n="nav_glossary">${t('nav_glossary')}</a></li>
                    </ul>
                </div>
                <div class="md:col-span-2">
                    <h4 class="text-[0.68rem] uppercase tracking-[0.2em] font-black text-white/50 mb-5" data-i18n="nav_contact">${t('nav_contact')}</h4>
                    <a href="https://t.me/cs_aurellix" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white/90 hover:text-white text-xs font-bold transition">
                        <i class="fa-brands fa-telegram text-[#38bdf8] text-sm" aria-hidden="true"></i>
                        <span>@cs_aurellix</span>
                    </a>
                </div>
            </div>
            <div class="border-t border-white/10 pt-6 flex flex-col items-center gap-3 text-center">
                <p class="text-white/50 text-xs" data-i18n="copyright">${t('copyright')}</p>
                <div class="flex items-center gap-4 text-xs">
                    <a href="${p('privacy.html')}" class="text-white/60 hover:text-white transition" data-i18n="footer_privacy">${t('footer_privacy')}</a>
                    <span class="text-white/25">|</span>
                    <a href="${p('terms.html')}" class="text-white/60 hover:text-white transition" data-i18n="footer_terms">${t('footer_terms')}</a>
                </div>
            </div>
        </div>
    </footer>

    <script src="${a('static/v2-common.js')}?v=${ASSET_VERSION}"></script>
    <script>
        function changeLang(lang) {
            AurellixV2.applyLang(lang, {}, {});
        }
        window.addEventListener('DOMContentLoaded', () => {
            AurellixV2.initStaticPage('${lang}');
        });
    </script>${cwJs}
</body>
</html>
`;
}

function renderFaqSection(faqs, title, tag) {
  return `
        <section class="py-14 bg-white border-t border-slate-100">
            <div class="max-w-4xl mx-auto px-5 lg:px-8">
                <div class="text-center mb-8">
                    <span class="inline-block px-3 py-1 rounded-full bg-blue-50 text-[#0052ff] text-xs font-extrabold uppercase tracking-widest mb-2">${escapeHtml(tag)}</span>
                    <h2 class="text-2xl sm:text-3xl font-900 text-slate-900 tracking-tight">${escapeHtml(title)}</h2>
                </div>
                <div class="space-y-3">
                    ${faqs.map((item, idx) => `
                    <details class="ax-accordion"${idx === 0 ? ' open' : ''}>
                        <summary>
                            <span>${escapeHtml(item.q)}</span>
                            <i class="fa-solid fa-chevron-down ax-acc-chevron" aria-hidden="true"></i>
                        </summary>
                        <div class="ax-accordion-body">
                            <p class="text-sm text-slate-600 leading-relaxed">${escapeHtml(item.a)}</p>
                        </div>
                    </details>`).join('')}
                </div>
            </div>
        </section>`;
}

function buildComplianceBody(lang) {
  const isZh = lang === 'zh';
  const e = POLAND_ENTITY;
  const faqs = COMPLIANCE_PAGE.faqs[lang];
  return `
        <section class="hero-mesh py-14 lg:py-20 border-b border-slate-100">
            <div class="max-w-5xl mx-auto px-5 lg:px-8">
                <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-extrabold mb-4">
                    <img src="https://flagcdn.com/pl.svg" alt="Poland" class="w-4 h-3 rounded-xs object-cover" />
                    <span>${isZh ? '欧盟波兰 VASP 公开登记核验' : 'Independently Verifiable EU VASP Registration'}</span>
                </div>
                <h1 class="text-3xl sm:text-4xl lg:text-5xl font-900 text-slate-900 tracking-tight leading-tight mb-4">
                    ${isZh ? '合规资质与主体公开核验' : 'Compliance, Licensing &amp; Entity Verification'}
                </h1>
                <p class="text-base text-slate-600 max-w-3xl leading-relaxed">
                    ${isZh
                      ? '本页披露 Aurellix 集团旗下欧盟虚拟货币登记主体 EMIDA Sp. z o.o. 的官方公开登记编号与查询入口，并说明平台执行的 KYB、AML/CFT、实时链上 KYT 与资金隔离控制标准。最新有效状态请以官方登记册实时记录为准。'
                      : 'Public, independently verifiable registration details for EMIDA Sp. z o.o. — a regulated EU VASP entity within the Aurellix Group — alongside Aurellix Pay’s corporate KYB, AML/CFT, real-time KYT, and payout controls. Always verify live filing status in the official government registries.'}
                </p>
            </div>
        </section>

        <section class="py-14 bg-white">
            <div class="max-w-5xl mx-auto px-5 lg:px-8 space-y-10">
                <!-- Key Disclosures Grid -->
                <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200">
                        <div class="flex items-center gap-3 mb-4">
                            <span class="w-10 h-10 rounded-xl bg-blue-50 text-[#0052ff] flex items-center justify-center"><i class="fa-solid fa-building-shield" aria-hidden="true"></i></span>
                            <div>
                                <div class="text-xs font-extrabold uppercase tracking-wider text-[#0052ff]">${isZh ? '波兰 VASP / 虚拟货币业务登记' : 'Polish VASP / Virtual Currency Register'}</div>
                                <h2 class="text-lg font-900 text-slate-900">${escapeHtml(e.rdwwNumber)}</h2>
                            </div>
                        </div>
                        <dl class="space-y-2.5 text-sm">
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '登记主体' : 'Entity'}</dt><dd class="font-bold text-slate-900 text-right">${escapeHtml(e.legalName)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '证书编号' : 'Certificate No.'}</dt><dd class="font-bold text-slate-900 text-right tabular-nums">${escapeHtml(e.certificateNumber)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '登记生效日' : 'Effective Date'}</dt><dd class="font-bold text-slate-900 text-right">${escapeHtml(e.rdwwEffectiveDate)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '签发机关' : 'Authority'}</dt><dd class="font-semibold text-slate-800 text-right">${escapeHtml(isZh ? e.rdwwAuthorityZh : e.rdwwAuthorityEn)}</dd></div>
                            <div class="pt-1 text-xs text-slate-600 leading-relaxed">${escapeHtml(isZh ? e.rdwwLegalBasisZh : e.rdwwLegalBasisEn)}</div>
                        </dl>
                    </div>

                    <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200">
                        <div class="flex items-center gap-3 mb-4">
                            <span class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center"><i class="fa-solid fa-landmark" aria-hidden="true"></i></span>
                            <div>
                                <div class="text-xs font-extrabold uppercase tracking-wider text-emerald-700">${isZh ? '波兰国家法院商业登记 (KRS)' : 'Polish National Court Register (KRS)'}</div>
                                <h2 class="text-lg font-900 text-slate-900">KRS ${escapeHtml(e.krsNumber)}</h2>
                            </div>
                        </div>
                        <dl class="space-y-2.5 text-sm">
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '定位说明' : 'Group Role'}</dt><dd class="font-bold text-slate-900 text-right">${escapeHtml(isZh ? e.roleZh : e.roleEn)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '税务编号 NIP' : 'NIP (Tax ID)'}</dt><dd class="font-bold text-slate-900 text-right tabular-nums">${escapeHtml(e.nip)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '统计编号 REGON' : 'REGON'}</dt><dd class="font-bold text-slate-900 text-right tabular-nums">${escapeHtml(e.regon)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '注册日期' : 'Registration Date'}</dt><dd class="font-bold text-slate-900 text-right">${escapeHtml(e.krsRegistrationDate)}</dd></div>
                            <div class="flex justify-between gap-4 border-b border-slate-200/70 pb-2"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '主营代码 PKD' : 'Primary PKD'}</dt><dd class="font-semibold text-slate-800 text-right">${escapeHtml(e.pkdCode)}</dd></div>
                            <div class="flex justify-between gap-4"><dt class="text-slate-500 whitespace-nowrap shrink-0">${isZh ? '注册地址' : 'Registered Office'}</dt><dd class="font-semibold text-slate-800 text-right">${escapeHtml(e.address)}</dd></div>
                        </dl>
                    </div>
                </div>

                <!-- Verification Portal Strip -->
                <div class="p-6 rounded-2xl bg-blue-50/70 border border-blue-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                        <h3 class="text-base font-900 text-slate-900 mb-1">${isZh ? '官方独立核验渠道' : 'Official Independent Verification'}</h3>
                        <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(isZh ? e.swornTranslationNoteZh : e.swornTranslationNoteEn)}</p>
                    </div>
                    <div class="flex flex-wrap gap-2.5 shrink-0">
                        <a href="${e.krsPortalUrl}" target="_blank" rel="noopener noreferrer" class="btn-primary px-4 py-2.5 rounded-xl text-xs inline-flex items-center gap-1.5">
                            <span>${isZh ? '查询波兰 KRS (prs.ms.gov.pl)' : 'Verify KRS (prs.ms.gov.pl)'}</span>
                            <i class="fa-solid fa-arrow-up-right-from-square text-[0.65rem]" aria-hidden="true"></i>
                        </a>
                        <a href="${e.rdwwPortalUrl}" target="_blank" rel="noopener noreferrer" class="btn-contact px-4 py-2.5 rounded-xl text-xs inline-flex items-center gap-1.5">
                            <span>${isZh ? '卡托维兹税务管理厅' : 'Katowice Fiscal Chamber'}</span>
                            <i class="fa-solid fa-arrow-up-right-from-square text-[0.65rem]" aria-hidden="true"></i>
                        </a>
                    </div>
                </div>

                <!-- Controls Framework -->
                <div>
                    <h2 class="text-2xl font-900 text-slate-900 tracking-tight mb-5">${isZh ? '四层机构级安全与合规风控体系' : 'Four-Layer Security &amp; Compliance Controls'}</h2>
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div class="bento-card p-5 rounded-2xl">
                            <div class="w-10 h-10 rounded-xl bg-blue-50 text-[#0052ff] flex items-center justify-center mb-3"><i class="fa-solid fa-id-card-clip" aria-hidden="true"></i></div>
                            <h3 class="text-sm font-900 text-slate-900 mb-1.5">${isZh ? '强制企业 KYB 准入' : 'Mandatory Corporate KYB'}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${isZh ? '仅向完成注册、章程、经营场景及贸易凭证核验的 6 类合规 B2B 主体开放通道。' : 'Institutional access is restricted strictly to verified B2B entities across 6 eligible corporate types.'}</p>
                        </div>
                        <div class="bento-card p-5 rounded-2xl">
                            <div class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mb-3"><i class="fa-solid fa-radar" aria-hidden="true"></i></div>
                            <h3 class="text-sm font-900 text-slate-900 mb-1.5">${isZh ? '实时链上 KYT 监控' : 'Real-Time On-Chain KYT'}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${isZh ? '对 TRC20 / ERC20 的 USDT 与 USDC 充提实施实时风险地址与受制裁名单筛查。' : 'Every TRC20 and ERC20 USDT/USDC inflow and outflow undergoes real-time sanctions and risk screening.'}</p>
                        </div>
                        <div class="bento-card p-5 rounded-2xl">
                            <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mb-3"><i class="fa-solid fa-lock" aria-hidden="true"></i></div>
                            <h3 class="text-sm font-900 text-slate-900 mb-1.5">${isZh ? '同名与白名单出金' : 'Whitelisted Payout Only'}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${isZh ? '所有法币提现与链上出金均须绑定审核通过的企业同名银行户或预登记白名单地址。' : 'Fiat and stablecoin withdrawals are restricted to verified corporate bank accounts and whitelisted addresses.'}</p>
                        </div>
                        <div class="bento-card p-5 rounded-2xl">
                            <div class="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center mb-3"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i></div>
                            <h3 class="text-sm font-900 text-slate-900 mb-1.5">${isZh ? 'PCI DSS 数据安全' : 'PCI DSS &amp; Encryption'}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${isZh ? '全站通信加密并遵循 PCI DSS 支付数据保护框架，严格控制企业敏感数据访问权限。' : 'Transport encryption, PCI DSS controls, and strict access governance safeguard merchant data.'}</p>
                        </div>
                    </div>
                </div>
            </div>
        </section>
        ${renderFaqSection(faqs, isZh ? '合规与核验常见问题' : 'Compliance & Verification FAQ', isZh ? '常见问题' : 'FAQ')}
        <section class="py-12 bg-slate-50 border-t border-slate-200">
            <div class="max-w-5xl mx-auto px-5 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
                <p class="text-xs text-slate-600">${isZh ? '如需合规问卷或尽调材料，请联系官方邮箱 info@aurellix.com。' : 'For institutional compliance questionnaires or KYB onboarding guidance, contact info@aurellix.com.'}</p>
                <div class="flex gap-2.5 shrink-0">
                    <a href="privacy.html" class="btn-contact px-4 py-2 rounded-xl text-xs">${isZh ? '隐私政策' : 'Privacy Policy'}</a>
                    <a href="terms.html" class="btn-contact px-4 py-2 rounded-xl text-xs">${isZh ? '服务条款' : 'Terms of Service'}</a>
                </div>
            </div>
        </section>`;
}

function buildGlossaryBody(lang) {
  const isZh = lang === 'zh';
  return `
        <section class="hero-mesh py-14 lg:py-20 border-b border-slate-100">
            <div class="max-w-5xl mx-auto px-5 lg:px-8">
                <span class="inline-block px-3 py-1 rounded-full bg-blue-50 text-[#0052ff] text-xs font-extrabold uppercase tracking-widest mb-4">${isZh ? 'B2B 跨境支付知识库 · 16 核心术语' : 'B2B Payments Reference · 16 Core Terms'}</span>
                <h1 class="text-3xl sm:text-4xl lg:text-5xl font-900 text-slate-900 tracking-tight mb-4">${isZh ? '跨境支付与本地清算术语库' : 'Cross-Border Payment &amp; Clearing Glossary'}</h1>
                <p class="text-base text-slate-600 max-w-3xl leading-relaxed">${isZh
                  ? '精选企业外贸收款、多币种换汇、本地银行/电子钱包下发与合规风控中最常用的 16 个术语，提供清晰客观的中文定义与站内通道指引。'
                  : 'Clear, concise definitions of 16 essential terms spanning local virtual accounts, emerging-market real-time rails, payout models, and institutional compliance.'}</p>
            </div>
        </section>

        <section class="py-14 bg-white">
            <div class="max-w-6xl mx-auto px-5 lg:px-8">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
                    ${GLOSSARY_TERMS.map((item) => `
                    <article id="${escapeAttr(item.id)}" class="bento-card p-6 rounded-2xl flex flex-col justify-between">
                        <div>
                            <div class="flex items-center justify-between gap-2 mb-3">
                                <span class="px-2.5 py-0.5 rounded-full bg-blue-50 text-[#0052ff] text-[0.68rem] font-extrabold">${escapeHtml(isZh ? item.categoryZh : item.categoryEn)}</span>
                                <span class="text-[0.68rem] font-black text-slate-400 tracking-wider">${escapeHtml(item.code)}</span>
                            </div>
                            <h2 class="text-lg font-900 text-slate-900 mb-2">${escapeHtml(isZh ? item.termZh : item.termEn)}</h2>
                            <p class="text-sm text-slate-600 leading-relaxed mb-3">${escapeHtml(isZh ? item.defZh : item.defEn)}</p>
                            <p class="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-xl p-3 leading-relaxed">${escapeHtml(isZh ? item.useZh : item.useEn)}</p>
                        </div>
                        <div class="mt-4 pt-3 border-t border-slate-100">
                            <a href="${escapeAttr(item.link)}" class="text-xs font-extrabold text-[#0052ff] hover:underline inline-flex items-center gap-1.5">
                                <span>${escapeHtml(isZh ? item.linkLabelZh : item.linkLabelEn)}</span>
                                <i class="fa-solid fa-arrow-right text-[0.62rem]" aria-hidden="true"></i>
                            </a>
                        </div>
                    </article>`).join('')}
                </div>
            </div>
        </section>`;
}

function buildGuidesIndexBody(lang) {
  const isZh = lang === 'zh';
  return `
        <section class="hero-mesh py-14 lg:py-20 border-b border-slate-100">
            <div class="max-w-5xl mx-auto px-5 lg:px-8">
                <span class="inline-block px-3 py-1 rounded-full bg-blue-50 text-[#0052ff] text-xs font-extrabold uppercase tracking-widest mb-4">${isZh ? '走廊与实操指南 · 6 大专题' : 'Corridor Guides · 6 In-Depth Playbooks'}</span>
                <h1 class="text-3xl sm:text-4xl lg:text-5xl font-900 text-slate-900 tracking-tight mb-4">${isZh ? '全球跨境支付走廊与清结算指南' : 'Global Payment Corridor &amp; Settlement Guides'}</h1>
                <p class="text-base text-slate-600 max-w-3xl leading-relaxed">${isZh
                  ? '基于 Aurellix Pay 实际维护的 22 国本地 VA、19 币种换汇、11 国 29 种电子钱包与 26 币种承兑数据编写，帮助企业快速对比各区域清算网络、时效与合规要求。'
                  : 'Fact-based guides built directly from Aurellix Pay’s structured 22-country VA, 19-currency FX, 11-country e-wallet, and 26-fiat conversion corridor data.'}</p>
            </div>
        </section>

        <section class="py-14 bg-white">
            <div class="max-w-6xl mx-auto px-5 lg:px-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                ${GUIDE_PAGES.map((g) => `
                <a href="${g.slug}.html" class="bento-card p-6 rounded-2xl flex flex-col justify-between group block">
                    <div>
                        <span class="inline-block px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 text-[0.68rem] font-extrabold mb-3">${escapeHtml(isZh ? g.badgeZh : g.badgeEn)}</span>
                        <h2 class="text-lg font-900 text-slate-900 group-hover:text-[#0052ff] transition mb-2.5 leading-snug">${escapeHtml(isZh ? g.h1Zh : g.h1En)}</h2>
                        <p class="text-xs text-slate-600 leading-relaxed mb-4">${escapeHtml(isZh ? g.summaryZh : g.summaryEn)}</p>
                    </div>
                    <span class="text-xs font-extrabold text-[#0052ff] inline-flex items-center gap-1.5">
                        <span>${isZh ? '阅读完整指南' : 'Read Guide'}</span>
                        <i class="fa-solid fa-arrow-right text-[0.65rem]" aria-hidden="true"></i>
                    </span>
                </a>`).join('')}
            </div>
        </section>`;
}

function renderGuideDataTable(view, sources, lang) {
  const isZh = lang === 'zh';
  const wrap = (title, headers, rowsHtml) => `
            <div>
                <h2 class="text-xl sm:text-2xl font-900 text-slate-900 mb-4">${escapeHtml(title)}</h2>
                <div tabindex="0" role="region" class="table-wrapper">
                    <table>
                        <thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            </div>`;

  if (view === 'brazil') {
    const va = sources.vaMarkets.filter((m) => m.code === 'BR');
    const ew = sources.ewallets.filter((w) => w.flag === 'br');
    const cv = sources.otcCurrencies.filter((c) => c.code === 'BRL');
    return wrap(
      isZh ? '巴西（BRL）各业务线通道对照' : 'Brazil (BRL) Rail Overview',
      isZh ? ['业务线', '清算网络 / 钱包', '币种', '状态 / 限额', '到账时效'] : ['Business Line', 'Rail / Wallets', 'Currency', 'Status / Limit', 'Arrival SLA'],
      [
        ...va.map((m) => `<tr><td class="font-bold">${isZh ? '全球收款 (VA)' : 'Local VA Collection'}</td><td>${escapeHtml(isZh ? m.railZh : m.railEn)}</td><td>BRL</td><td>${isZh ? '货物贸易 (02)' : 'Goods Trade (02)'}</td><td>${escapeHtml(isZh ? m.slaZh : m.slaEn)}</td></tr>`),
        ...ew.map((w) => `<tr><td class="font-bold">${isZh ? '电子钱包下发' : 'Mobile Wallet Payout'}</td><td>${escapeHtml(w.wallets.join(' / '))}</td><td>${escapeHtml(w.curr)}</td><td>${isZh ? '单笔上限 ' : 'Max '}${escapeHtml(w.limit)}</td><td>${escapeHtml(isZh ? w.slaZh : w.slaEn)}</td></tr>`),
        ...cv.map((c) => `<tr><td class="font-bold">${isZh ? '全球承兑 (USDT/USDC)' : 'Global Conversion'}</td><td>${isZh ? '本地归集收款* / 本地付款' : 'Local Omnibus In* / Local Out'}</td><td>BRL</td><td>${isZh ? '无 SWIFT 通道' : 'No SWIFT rail'}</td><td>T+0</td></tr>`),
      ].join('')
    );
  }

  if (view === 'sea') {
    const codes = ['SG', 'ID', 'TH', 'MY', 'VN', 'PH'];
    const rows = sources.vaMarkets.filter((m) => codes.includes(m.code)).map((m) => {
      const ew = sources.ewallets.find((w) => w.flag === m.flag);
      return `<tr>
        <td class="font-extrabold text-slate-900">${escapeHtml(isZh ? m.nameZh : m.nameEn)} (${escapeHtml(m.currencies.join('/'))})</td>
        <td class="text-xs">${escapeHtml(isZh ? m.railZh : m.railEn)}</td>
        <td class="text-xs">${ew ? escapeHtml(ew.wallets.join(', ')) : (isZh ? '银行 FAST / 电汇' : 'Bank FAST / Wire')}</td>
        <td class="text-xs">${ew ? escapeHtml(ew.limit) : '—'}</td>
        <td class="text-xs font-bold text-emerald-700">${escapeHtml(isZh ? m.slaZh : m.slaEn)}</td>
      </tr>`;
    }).join('');
    return wrap(
      isZh ? '东南亚 6 国收款网络与电子钱包对比表' : 'Southeast Asia 6-Market Rails & E-Wallets',
      isZh ? ['国家 / 币种', '本地 VA 清算网络', '支持电子钱包下发', '单笔钱包上限', 'VA 到账时效'] : ['Market / Currency', 'Local VA Rail', 'E-Wallet Payouts', 'Wallet Limit', 'VA Arrival SLA'],
      rows
    );
  }

  if (view === 'africa') {
    const codes = ['NG', 'GH', 'KE', 'UG', 'CI'];
    const rows = sources.vaMarkets.filter((m) => codes.includes(m.code)).map((m) => {
      const ew = sources.ewallets.find((w) => w.flag === m.flag);
      return `<tr>
        <td class="font-extrabold text-slate-900">${escapeHtml(isZh ? m.nameZh : m.nameEn)} (${escapeHtml(m.currencies.join('/'))})</td>
        <td class="text-xs">${escapeHtml(isZh ? m.railZh : m.railEn)}</td>
        <td class="text-xs">${ew ? escapeHtml(ew.wallets.join(', ')) : (isZh ? '银行转账' : 'Bank Transfer')}</td>
        <td class="text-xs">${ew ? escapeHtml(ew.limit) : '—'}</td>
        <td class="text-xs font-bold text-emerald-700">${escapeHtml(isZh ? m.slaZh : m.slaEn)}</td>
      </tr>`;
    }).join('');
    return wrap(
      isZh ? '非洲 5 国本地收款账户与移动钱包汇总' : 'Africa 5-Market Local VA & Mobile Money Summary',
      isZh ? ['国家 / 币种', '本地清算网络', '移动钱包下发', '单笔钱包上限', 'VA 到账时效'] : ['Market / Currency', 'Local Clearing Rail', 'Mobile Money', 'Wallet Limit', 'VA Arrival SLA'],
      rows
    );
  }

  if (view === 'latam') {
    const codes = ['MX', 'BR', 'CL', 'CO', 'PE'];
    const rows = sources.vaMarkets.filter((m) => codes.includes(m.code)).map((m) => `<tr>
      <td class="font-extrabold text-slate-900">${escapeHtml(isZh ? m.nameZh : m.nameEn)}</td>
      <td>${escapeHtml(m.currencies.join(' / '))}</td>
      <td class="text-xs">${escapeHtml(isZh ? m.railZh : m.railEn)}</td>
      <td class="text-xs">${escapeHtml(m.purposes.join(', '))}</td>
      <td class="text-xs font-bold text-emerald-700">${escapeHtml(isZh ? m.slaZh : m.slaEn)}</td>
    </tr>`).join('');
    return wrap(
      isZh ? '拉美 5 国本地收款账户明细' : 'Latin America 5-Market Local VA Matrix',
      isZh ? ['国家', '支持币种', '本土清算网络', '贸易类型代码', '到账时效'] : ['Market', 'Currencies', 'Domestic Rail', 'Trade Codes', 'Arrival SLA'],
      rows
    );
  }

  if (view === 'conversion') {
    const regions = [...new Set(sources.otcCurrencies.map((c) => (isZh ? c.region : c.regEn)))];
    const rows = regions.map((reg) => {
      const items = sources.otcCurrencies.filter((c) => (isZh ? c.region : c.regEn) === reg);
      return `<tr>
        <td class="font-extrabold text-slate-900 whitespace-nowrap">${escapeHtml(reg)}</td>
        <td>${items.length}</td>
        <td class="text-xs font-semibold">${escapeHtml(items.map((x) => x.code).join(', '))}</td>
      </tr>`;
    }).join('');
    return wrap(
      isZh ? '全球承兑 6 大地理区域 26 币种分布' : '26 Fiat Corridors Across 6 Regions',
      isZh ? ['地理区域', '币种数量', '支持法币列表'] : ['Region', 'Count', 'Supported Fiats'],
      rows
    );
  }

  // va-compare
  return wrap(
    isZh ? '本地虚拟收款账户（VA）vs 传统 SWIFT 电汇核心对比' : 'Local Virtual Account (VA) vs SWIFT Wire Comparison',
    isZh ? ['对比维度', '22 国本地 VA 账户', '传统 SWIFT 国际电汇'] : ['Dimension', '22-Country Local VA', 'Traditional SWIFT Wire'],
    [
      `<tr><td class="font-bold">${isZh ? '覆盖范围' : 'Coverage'}</td><td>${isZh ? '22 个主流与新兴本土清算市场' : '22 domestic clearing markets'}</td><td>${isZh ? '全球跨行电汇网络' : 'Global correspondent network'}</td></tr>`,
      `<tr><td class="font-bold">${isZh ? '典型到账时效' : 'Arrival SLA'}</td><td>${isZh ? '实时 – T+1 工作日' : 'Instant – T+1 business day'}</td><td>${isZh ? '通常 1–3+ 工作日' : 'Typically 1–3+ business days'}</td></tr>`,
      `<tr><td class="font-bold">${isZh ? '中间行扣费' : 'Intermediary Fees'}</td><td>${isZh ? '本土清算直收，0 中间行扣费' : 'Direct domestic rail, 0 wire deductions'}</td><td>${isZh ? '可能产生代理行/电报费' : 'Correspondent & cable fees may apply'}</td></tr>`,
      `<tr><td class="font-bold">${isZh ? '开户/管理费' : 'Account Fees'}</td><td>${isZh ? '0 开户费 · 0 管理费' : '0 opening & 0 monthly fee'}</td><td>${isZh ? '依合作银行账户体系而定' : 'Varies by bank relationship'}</td></tr>`,
      `<tr><td class="font-bold">${isZh ? '开户证明信' : 'Bank Letter'}</td><td>${isZh ? '支持开具官方银行开户证明信' : 'Official bank confirmation letter included'}</td><td>${isZh ? '常规银行账户证明' : 'Standard bank reference'}</td></tr>`,
    ].join('')
  );
}

function buildGuideArticleBody(guide, sources, lang) {
  const isZh = lang === 'zh';
  const points = isZh ? guide.keyPointsZh : guide.keyPointsEn;
  const faqs = guide.faqs[lang];
  const relatedGuides = guide.related
    .map((slug) => GUIDE_PAGES.find((g) => g.slug === slug))
    .filter(Boolean);

  return `
        <section class="hero-mesh py-14 lg:py-20 border-b border-slate-100">
            <div class="max-w-4xl mx-auto px-5 lg:px-8">
                <nav class="text-xs font-bold text-slate-500 mb-4 flex items-center gap-2" aria-label="Breadcrumb">
                    <a href="../index.html" class="hover:text-[#0052ff]">${isZh ? '首页' : 'Home'}</a>
                    <span>/</span>
                    <a href="index.html" class="hover:text-[#0052ff]">${isZh ? '走廊与指南' : 'Guides'}</a>
                    <span>/</span>
                    <span class="text-slate-800">${escapeHtml(isZh ? guide.badgeZh : guide.badgeEn)}</span>
                </nav>
                <span class="inline-block px-3 py-1 rounded-full bg-blue-50 text-[#0052ff] text-xs font-extrabold uppercase tracking-wider mb-3">${escapeHtml(isZh ? guide.badgeZh : guide.badgeEn)}</span>
                <h1 class="text-3xl sm:text-4xl font-900 text-slate-900 tracking-tight leading-tight mb-4">${escapeHtml(isZh ? guide.h1Zh : guide.h1En)}</h1>
                <p class="text-base text-slate-600 leading-relaxed mb-4">${escapeHtml(isZh ? guide.summaryZh : guide.summaryEn)}</p>
                <div class="text-xs text-slate-500 font-semibold">${isZh ? `更新日期：${UPDATED_DATE} · 数据来源：Aurellix Pay 公开通道索引` : `Updated: ${UPDATED_DATE} · Source: Aurellix Pay Public Rail Index`}</div>
            </div>
        </section>

        <section class="py-12 bg-white">
            <div class="max-w-4xl mx-auto px-5 lg:px-8 space-y-10">
                <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200">
                    <h2 class="text-lg font-900 text-slate-900 mb-4">${isZh ? '核心要点速览' : 'Key Takeaways'}</h2>
                    <ul class="space-y-2.5 text-sm text-slate-700 leading-relaxed">
                        ${points.map((pt) => `<li class="flex items-start gap-2.5"><i class="fa-solid fa-circle-check text-[#0052ff] mt-1 shrink-0" aria-hidden="true"></i><span>${escapeHtml(pt)}</span></li>`).join('')}
                    </ul>
                </div>

                ${renderGuideDataTable(guide.dataView, sources, lang)}

                <div class="p-5 rounded-2xl bg-blue-50/60 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div class="text-xs text-slate-700 leading-relaxed">
                        ${isZh ? '所有通道均须完成企业 KYB 审核后按业务范围开通。实际费率与限额以商户后台展示为准。' : 'All corridors require corporate KYB verification. Final availability, limits, and pricing are confirmed in the Merchant Portal.'}
                    </div>
                    <div class="flex gap-2.5 shrink-0">
                        <a href="../coverage.html" class="btn-contact px-4 py-2 rounded-xl text-xs">${isZh ? '查看覆盖全景图' : 'Open Coverage Map'}</a>
                        <a href="https://t.me/cs_aurellix" target="_blank" rel="noopener noreferrer" class="btn-primary px-4 py-2 rounded-xl text-xs">${isZh ? '咨询开通' : 'Contact Desk'}</a>
                    </div>
                </div>
            </div>
        </section>

        ${renderFaqSection(faqs, isZh ? '本专题常见问题' : 'Frequently Asked Questions', isZh ? '常见问题' : 'FAQ')}

        <section class="py-12 bg-slate-50 border-t border-slate-200">
            <div class="max-w-4xl mx-auto px-5 lg:px-8">
                <h2 class="text-base font-900 text-slate-900 mb-4">${isZh ? '延伸阅读' : 'Related Guides'}</h2>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    ${relatedGuides.map((rg) => `
                    <a href="${rg.slug}.html" class="bento-card p-4 rounded-xl block">
                        <div class="text-[0.65rem] font-extrabold text-[#0052ff] mb-1">${escapeHtml(isZh ? rg.badgeZh : rg.badgeEn)}</div>
                        <div class="text-xs font-900 text-slate-900 leading-snug">${escapeHtml(isZh ? rg.h1Zh : rg.h1En)}</div>
                    </a>`).join('')}
                </div>
            </div>
        </section>`;
}

/* =========================================================================
 * Partner Program body renderer (public GEO landing page — NO private rates)
 * ========================================================================= */

function buildPartnersBody(lang) {
  const isZh = lang === 'zh';
  const toneClass = {
    indigo: 'bg-indigo-50 text-indigo-600',
    sky: 'bg-sky-50 text-sky-600',
    amber: 'bg-amber-50 text-amber-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    blue: 'bg-blue-50 text-[#0052ff]',
  };
  return `
        <section class="hero-mesh py-14 lg:py-20 border-b border-slate-100">
            <div class="max-w-6xl mx-auto px-5 lg:px-8">
                <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0052ff] text-xs font-extrabold mb-4">
                    <i class="fa-solid fa-handshake" aria-hidden="true"></i>
                    <span>${isZh ? 'Aurellix Pay 渠道与生态合作计划' : 'Aurellix Pay Partner Program'}</span>
                </div>
                <h1 class="text-3xl sm:text-4xl lg:text-5xl font-900 text-slate-900 tracking-tight leading-tight max-w-4xl mb-4">
                    ${isZh ? '携手拓展全球 B2B 跨境收付、承兑与合规清结算网络' : 'Build Global B2B Payment &amp; Settlement Together'}
                </h1>
                <p class="text-base text-slate-600 max-w-3xl leading-relaxed mb-7">
                    ${isZh
                      ? '面向支付顾问、区域渠道商（ISO）、出海服务机构与 SaaS/ERP 平台开放五大模块化能力。主推渠道引荐与联合品牌/API 生态集成，定向支持符合条件的战略合作方探讨独立白标定制。'
                      : 'Five modular payment capabilities open to payment consultants, regional ISOs, service providers, and SaaS/ERP platforms. Primary tracks focus on Channel Referral and Co-Branded & API integration, with selective Enterprise White-Label customization.'}
                </p>
                <div class="flex flex-wrap gap-3">
                    <a href="https://t.me/cs_aurellix" target="_blank" rel="noopener noreferrer" class="btn-primary px-6 py-3 rounded-xl text-xs uppercase tracking-wider inline-flex items-center gap-2">
                        <span>${isZh ? '申请渠道合作对接' : 'Apply via Institutional Desk'}</span>
                        <i class="fa-brands fa-telegram text-sm" aria-hidden="true"></i>
                    </a>
                    <a href="mailto:info@aurellix.com" class="btn-contact px-6 py-3 rounded-xl text-xs inline-flex items-center gap-2">
                        <i class="fa-regular fa-envelope" aria-hidden="true"></i>
                        <span>info@aurellix.com</span>
                    </a>
                    <a href="compliance.html" class="px-5 py-3 rounded-xl bg-white border border-slate-200 hover:border-[#0052ff] text-slate-700 hover:text-[#0052ff] text-xs font-extrabold transition inline-flex items-center gap-2">
                        <i class="fa-solid fa-shield-halved text-emerald-600" aria-hidden="true"></i>
                        <span>${isZh ? '核验欧盟 VASP (RDWW-1395)' : 'Verify EU VASP (RDWW-1395)'}</span>
                    </a>
                </div>
            </div>
        </section>

        <!-- 5 Modular Capabilities -->
        <section class="py-14 bg-white border-b border-slate-100">
            <div class="max-w-6xl mx-auto px-5 lg:px-8">
                <div class="mb-8">
                    <span class="text-xs font-black uppercase tracking-widest text-[#0052ff]">${isZh ? '五大产品模块' : 'Modular Capabilities'}</span>
                    <h2 class="text-2xl sm:text-3xl font-900 text-slate-900 tracking-tight mt-1">${isZh ? '按业务场景灵活组合对接' : 'Five Payment &amp; Settlement Modules'}</h2>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    ${PARTNERS_PAGE.modules.map((m) => `
                    <a href="${escapeAttr(m.href)}" class="bento-card p-6 rounded-2xl flex flex-col justify-between group block">
                        <div>
                            <div class="flex items-center justify-between gap-2 mb-4">
                                <span class="w-10 h-10 rounded-xl ${toneClass[m.tone] || 'bg-blue-50 text-[#0052ff]'} flex items-center justify-center"><i class="fa-solid ${escapeAttr(m.icon)}" aria-hidden="true"></i></span>
                                <span class="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[0.68rem] font-extrabold">${escapeHtml(isZh ? m.metricZh : m.metricEn)}</span>
                            </div>
                            <h3 class="text-lg font-900 text-slate-900 group-hover:text-[#0052ff] transition mb-2">${escapeHtml(isZh ? m.titleZh : m.titleEn)}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(isZh ? m.descZh : m.descEn)}</p>
                        </div>
                        <span class="mt-4 pt-3 border-t border-slate-100 text-xs font-extrabold text-[#0052ff] inline-flex items-center gap-1.5">
                            <span>${isZh ? '查看能力详情' : 'Explore Module'}</span>
                            <i class="fa-solid fa-arrow-right text-[0.62rem]" aria-hidden="true"></i>
                        </span>
                    </a>`).join('')}
                </div>
            </div>
        </section>

        <!-- 3 Collaboration Tiers -->
        <section class="py-14 bg-slate-50 border-b border-slate-100">
            <div class="max-w-6xl mx-auto px-5 lg:px-8">
                <div class="mb-8 text-center max-w-2xl mx-auto">
                    <span class="text-xs font-black uppercase tracking-widest text-[#0052ff]">${isZh ? '合作模式分层' : 'Collaboration Models'}</span>
                    <h2 class="text-2xl sm:text-3xl font-900 text-slate-900 tracking-tight mt-1">${isZh ? '主推引荐与联合品牌/API，定向开放白标定制' : 'Referral &amp; Co-Brand First; Selective White-Label'}</h2>
                </div>
                <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    ${PARTNERS_PAGE.tiers.map((tier) => `
                    <div class="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
                        <div>
                            <span class="inline-block px-2.5 py-0.5 rounded-full border text-[0.68rem] font-extrabold mb-4 ${tier.badgeClass}">${escapeHtml(isZh ? tier.badgeZh : tier.badgeEn)}</span>
                            <h3 class="text-xl font-900 text-slate-900 mb-2">${escapeHtml(isZh ? tier.titleZh : tier.titleEn)}</h3>
                            <p class="text-xs text-slate-500 leading-relaxed mb-5">${escapeHtml(isZh ? tier.targetZh : tier.targetEn)}</p>
                            <ul class="space-y-2.5 text-xs text-slate-700 leading-relaxed">
                                ${(isZh ? tier.pointsZh : tier.pointsEn).map((pt) => `<li class="flex items-start gap-2"><i class="fa-solid fa-circle-check text-[#0052ff] mt-0.5 shrink-0" aria-hidden="true"></i><span>${escapeHtml(pt)}</span></li>`).join('')}
                            </ul>
                        </div>
                        <div class="mt-6 pt-4 border-t border-slate-100">
                            <a href="https://t.me/cs_aurellix" target="_blank" rel="noopener noreferrer" class="text-xs font-extrabold text-[#0052ff] hover:underline inline-flex items-center gap-1.5">
                                <span>${isZh ? '咨询该模式准入条件' : 'Discuss Eligibility'}</span>
                                <i class="fa-solid fa-arrow-right text-[0.62rem]" aria-hidden="true"></i>
                            </a>
                        </div>
                    </div>`).join('')}
                </div>
                <p class="mt-6 text-xs text-slate-500 text-center max-w-3xl mx-auto leading-relaxed">
                    ${isZh
                      ? '说明：具体商务条件、结算周期与接入范围均在双方签署保密协议后 1v1 沟通确认，本公开页不披露内部报价结构。'
                      : 'Note: Specific commercial terms, settlement schedules, and onboarding scopes are discussed privately under NDA. Wholesale pricing is not published online.'}
                </p>
            </div>
        </section>

        <!-- Partner Safeguards & 4-Step Process -->
        <section class="py-14 bg-white">
            <div class="max-w-6xl mx-auto px-5 lg:px-8 space-y-12">
                <div>
                    <h2 class="text-2xl sm:text-3xl font-900 text-slate-900 tracking-tight mb-6">${isZh ? '合规护航与伙伴保障' : 'Governance &amp; Partner Support'}</h2>
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                        ${PARTNERS_PAGE.pillars.map((pl) => `
                        <div class="bento-card p-5 rounded-2xl">
                            <div class="w-10 h-10 rounded-xl bg-blue-50 text-[#0052ff] flex items-center justify-center mb-3"><i class="fa-solid ${escapeAttr(pl.icon)}" aria-hidden="true"></i></div>
                            <h3 class="text-sm font-900 text-slate-900 mb-1.5">${escapeHtml(isZh ? pl.titleZh : pl.titleEn)}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(isZh ? pl.descZh : pl.descEn)}</p>
                        </div>`).join('')}
                    </div>
                </div>

                <div class="pt-4">
                    <h2 class="text-2xl font-900 text-slate-900 tracking-tight mb-6">${isZh ? '四步启动合作' : 'How to Become a Partner'}</h2>
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                        ${PARTNERS_PAGE.steps.map((st) => `
                        <div class="p-5 rounded-2xl bg-slate-50 border border-slate-200">
                            <div class="text-xs font-black text-[#0052ff] mb-1">${escapeHtml(st.num)}</div>
                            <h3 class="text-sm font-900 text-slate-900 mb-1.5">${escapeHtml(isZh ? st.titleZh : st.titleEn)}</h3>
                            <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(isZh ? st.descZh : st.descEn)}</p>
                        </div>`).join('')}
                    </div>
                </div>
            </div>
        </section>

        ${renderFaqSection(PARTNERS_PAGE.faqs[lang], isZh ? '渠道合作常见问题' : 'Partner Program FAQ', isZh ? '常见问题' : 'FAQ')}

        <section class="py-14 bg-gradient-to-r from-[#003cc2] via-[#0052ff] to-[#0284c7] text-white">
            <div class="max-w-4xl mx-auto px-5 lg:px-8 text-center">
                <h2 class="text-2xl sm:text-3xl font-900 tracking-tight mb-3">${isZh ? '获取专属渠道合作方案' : 'Request a Tailored Partner Proposal'}</h2>
                <p class="text-sm text-sky-100 mb-7">${isZh ? '联系我们的机构合作团队，基于您的目标市场与产品模块定制 1v1 保密方案。' : 'Connect with our partnership desk for a confidential 1-on-1 collaboration scope tailored to your target corridors.'}</p>
                <div class="flex flex-wrap justify-center gap-3">
                    <a href="https://t.me/cs_aurellix" target="_blank" rel="noopener noreferrer" class="px-6 py-3 rounded-xl bg-white text-[#0052ff] font-extrabold text-xs uppercase tracking-wider hover:bg-slate-100 transition inline-flex items-center gap-2">
                        <span>${isZh ? 'Telegram 对接 @cs_aurellix' : 'Message @cs_aurellix'}</span>
                        <i class="fa-brands fa-telegram text-sm" aria-hidden="true"></i>
                    </a>
                    <a href="mailto:info@aurellix.com" class="px-6 py-3 rounded-xl bg-white/15 border border-white/30 text-white font-extrabold text-xs hover:bg-white/25 transition inline-flex items-center gap-2">
                        <i class="fa-regular fa-envelope" aria-hidden="true"></i>
                        <span>info@aurellix.com</span>
                    </a>
                </div>
            </div>
        </section>`;
}

/* =========================================================================
 * Datasets, llms.txt, robots.txt, sitemap.xml
 * ========================================================================= */

function buildCoverageDataset(sources) {
  const vaMarkets = sources.vaMarkets.map((m) => ({
    region_en: m.regEn, region_zh: m.region, code: m.code, country_en: m.nameEn, country_zh: m.nameZh,
    currencies: m.currencies, trade_types: m.purposes, clearing_rail_en: m.railEn, clearing_rail_zh: m.railZh,
    sla_en: m.slaEn, sla_zh: m.slaZh,
  }));
  const fxCurrencies = sources.fxCurrencies.filter((c) => !c.hidden).map((c) => ({ code: c.code, name_en: c.nameEn, name_zh: c.nameZh }));
  const ewallets = sources.ewallets.map((ew) => ({
    region_en: ew.regEn, region_zh: ew.regZh, country_en: ew.nameEn, country_zh: ew.nameZh,
    currency: ew.curr, wallets: ew.wallets, sla_en: ew.slaEn, sla_zh: ew.slaZh, single_limit: ew.limit,
  }));
  const ewalletTotal = ewallets.reduce((acc, item) => acc + item.wallets.length, 0);
  const conversionCurrencies = sources.otcCurrencies.map((c) => ({
    tier: c.type, region_en: c.regEn, region_zh: c.region, code: c.code, market_en: c.nameEn, market_zh: c.nameZh,
    global_va_swift_in: c.gIn, local_va_in: c.lIn, swift_payout: c.sOut, local_rail_payout: c.lOut,
  }));
  const dualChannelMarkets = sources.channelMarkets.filter((r) => !r.hidden).map((r) => ({
    region_en: r.regEn, region_zh: r.reg, market_en: r.nameEn, market_zh: r.nameZh, currency: r.curr,
    global_conversion_status: r.ga, global_conversion_en: r.gaEn, global_conversion_zh: r.gaZh,
    global_fx_status: r.fx, global_fx_en: r.fxEn, global_fx_zh: r.fxZh,
  }));
  const acquiringCountries = sources.countriesData.map((c) => ({
    region: c.region, code: c.code.toUpperCase(), country_en: c.nameEn, country_zh: c.nameZh,
    is_core: Boolean(c.isCore), has_local_apm: Boolean(c.isLocal),
    payment_methods_en: c.pmEn, payment_methods_zh: c.pmZh,
  }));

  return {
    dataset: 'Aurellix Pay Global Payment Rails & Coverage Index',
    publisher: 'Aurellix Group · Aurellix Pay',
    homepage: `${BASE_DOMAIN}/coverage.html`,
    pages: { en: `${BASE_DOMAIN}/coverage.html`, zh: `${BASE_DOMAIN}/zh/coverage.html` },
    schema_version: '1.1',
    updated: UPDATED_DATE,
    regulated_entity: {
      legal_name: POLAND_ENTITY.legalName,
      short_name: POLAND_ENTITY.shortName,
      role: POLAND_ENTITY.roleEn,
      jurisdiction: POLAND_ENTITY.jurisdiction,
      rdww_number: POLAND_ENTITY.rdwwCode,
      certificate_number: POLAND_ENTITY.certificateNumber,
      effective_date: POLAND_ENTITY.rdwwEffectiveDate,
      krs_number: POLAND_ENTITY.krsNumber,
      nip: POLAND_ENTITY.nip,
      regon: POLAND_ENTITY.regon,
      official_krs_portal: POLAND_ENTITY.krsPortalUrl,
    },
    scope_note: 'Public B2B payment corridor index covering local Virtual Accounts (VA), real-time FX, local bank and mobile e-wallet payouts, fiat-to-stablecoin conversion, dual-channel markets, and global merchant acquiring. Actual corridor availability, limits, and pricing depend on corporate KYB onboarding.',
    summary_metrics: {
      va_markets_count: vaMarkets.length,
      fx_currencies_count: fxCurrencies.length,
      ewallet_countries_count: ewallets.length,
      ewallet_total_count: ewalletTotal,
      conversion_currencies_count: conversionCurrencies.length,
      dual_channel_markets_count: dualChannelMarkets.length,
      acquiring_countries_count: acquiringCountries.length,
    },
    local_va_markets: vaMarkets,
    fx_currencies: fxCurrencies,
    mobile_ewallets: ewallets,
    conversion_currencies: conversionCurrencies,
    dual_channel_markets: dualChannelMarkets,
    acquiring_countries: acquiringCountries,
  };
}

function buildCoverageCsv(dataset) {
  const lines = [
    `# ${dataset.dataset} | Publisher: ${dataset.publisher} | Source: ${dataset.homepage} | Updated: ${dataset.updated}`,
    ['business_line', 'region_en', 'market_or_country_en', 'code_or_currency', 'channels_or_methods', 'status_or_tier', 'sla_or_limit'].join(','),
  ];
  for (const m of dataset.local_va_markets) {
    lines.push(['global_collection_va', m.region_en, m.country_en, `${m.code} (${m.currencies.join('/')})`, m.clearing_rail_en, `trade_types:${m.trade_types.join('/')}`, m.sla_en].map(csvCell).join(','));
  }
  for (const c of dataset.fx_currencies) {
    lines.push(['global_fx_currency', 'Global', c.name_en, c.code, '7x24 Interbank FX (60s Lock, 0 Fee)', 'live', 'Real-time'].map(csvCell).join(','));
  }
  for (const ew of dataset.mobile_ewallets) {
    lines.push(['global_payout_ewallet', ew.region_en, ew.country_en, ew.currency, ew.wallets.join(' / '), 'live', `${ew.sla_en} | Max ${ew.single_limit}`].map(csvCell).join(','));
  }
  for (const cv of dataset.conversion_currencies) {
    lines.push(['global_conversion_fiat', cv.region_en, cv.market_en, cv.code, `global_in:${cv.global_va_swift_in}; local_in:${cv.local_va_in}; swift_out:${cv.swift_payout}; local_out:${cv.local_rail_payout}`, cv.tier, 'T+0'].map(csvCell).join(','));
  }
  for (const dm of dataset.dual_channel_markets) {
    lines.push(['dual_channel_matrix', dm.region_en, dm.market_en, dm.currency, `conversion:${dm.global_conversion_en} | fx:${dm.global_fx_en}`, `conversion=${dm.global_conversion_status}; fx=${dm.global_fx_status}`, 'Subject to KYB'].map(csvCell).join(','));
  }
  for (const ac of dataset.acquiring_countries) {
    lines.push(['global_acquiring', ac.region.toUpperCase(), ac.country_en, ac.code, ac.payment_methods_en.join(' / '), ac.is_core ? 'core_verified' : (ac.has_local_apm ? 'local_apm_live' : 'cards_live'), 'Real-time / Portal SLA'].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

function buildLlmsTxt(summary) {
  return `# Aurellix Group · Aurellix Pay

> Institutional B2B cross-border payment, settlement, and treasury infrastructure under Aurellix Group. Covers ${summary.va_markets_count}-country local Virtual Accounts (VA), ${summary.fx_currencies_count}-currency zero-fee live FX, 33+ currency local bank payouts, ${summary.ewallet_total_count} mobile e-wallets across ${summary.ewallet_countries_count} countries, ${summary.conversion_currencies_count}-fiat ⇄ USDT/USDC bi-directional conversion (TRC20/ERC20), ${summary.acquiring_countries_count}-country merchant acquiring, and the Aurellix App Wallet & RWA ecosystem. Corporate KYB verification is required.

- Official contact: info@aurellix.com
- Institutional desk (Telegram): https://t.me/cs_aurellix
- Regulated EU VASP entity: ${POLAND_ENTITY.legalName} (${POLAND_ENTITY.shortName}) — Polish Register of Virtual Currency Activities ${POLAND_ENTITY.rdwwCode}, KRS ${POLAND_ENTITY.krsNumber}, NIP ${POLAND_ENTITY.nip}, REGON ${POLAND_ENTITY.regon}
- Independent KRS lookup: ${POLAND_ENTITY.krsPortalUrl}
- Updated: ${UPDATED_DATE}

## Official & Compliance Pages (English & Simplified Chinese)
- Home (EN / ZH): ${BASE_DOMAIN}/ · ${BASE_DOMAIN}/zh/
- Compliance & EU VASP Verification (EN / ZH): ${BASE_DOMAIN}/compliance.html · ${BASE_DOMAIN}/zh/compliance.html
- Partner Program — Referral, API & Co-Brand (EN / ZH): ${BASE_DOMAIN}/partners.html · ${BASE_DOMAIN}/zh/partners.html
- Global FX — B2B Collection, FX & Payout (EN / ZH): ${BASE_DOMAIN}/fx.html · ${BASE_DOMAIN}/zh/fx.html
- Global Conversion — ${summary.conversion_currencies_count} Fiats ⇄ USDT/USDC Settlement (EN / ZH): ${BASE_DOMAIN}/otc.html · ${BASE_DOMAIN}/zh/otc.html
- Global Coverage Map & Channel Matrix (EN / ZH): ${BASE_DOMAIN}/coverage.html · ${BASE_DOMAIN}/zh/coverage.html
- App Wallet — Multi-Asset Payment & RWA (EN / ZH): ${BASE_DOMAIN}/wallet.html · ${BASE_DOMAIN}/zh/wallet.html
- B2B Payment Glossary — 16 Terms (EN / ZH): ${BASE_DOMAIN}/glossary.html · ${BASE_DOMAIN}/zh/glossary.html
- Privacy Policy (EN / ZH): ${BASE_DOMAIN}/privacy.html · ${BASE_DOMAIN}/zh/privacy.html
- Terms of Service (EN / ZH): ${BASE_DOMAIN}/terms.html · ${BASE_DOMAIN}/zh/terms.html

## Corridor Guides & Playbooks (EN / ZH)
- Guides Hub: ${BASE_DOMAIN}/guides/index.html · ${BASE_DOMAIN}/zh/guides/index.html
${GUIDE_PAGES.map((g) => `- ${g.h1En}: ${BASE_DOMAIN}/guides/${g.slug}.html · ${BASE_DOMAIN}/zh/guides/${g.slug}.html`).join('\n')}

## Key Coverage Metrics
- Local Buyer Virtual Accounts (VA): ${summary.va_markets_count} markets (zero opening/monthly fees, official bank confirmation letters).
- Real-Time FX: ${summary.fx_currencies_count} currencies, 7×24 interbank live rates, 60-second lock, 0 FX fee.
- Global Payouts: 33+ local bank clearing currencies (ACH, Fedwire, SEPA Instant, FPS, SPEI, PIX, SWIFT POBO) and ${summary.ewallet_total_count} mobile e-wallets across ${summary.ewallet_countries_count} countries.
- Global Conversion (Fiat ⇄ Stablecoin): ${summary.conversion_currencies_count} fiats across 6 geographic regions paired with USDT and USDC (TRC20 / ERC20), T+0 settlement.
- Dual-Channel Matrix: ${summary.dual_channel_markets_count} markets comparing Global Conversion vs Global FX.
- Global Merchant Acquiring: ${summary.acquiring_countries_count} countries/regions (APAC 26, Europe & UK 32, LatAm 17, Others 19).

## Machine-Readable Datasets
- JSON dataset: ${BASE_DOMAIN}/data/coverage.json
- CSV dataset: ${BASE_DOMAIN}/data/coverage.csv
- Sitemap (34 URLs): ${BASE_DOMAIN}/sitemap.xml

## Ecosystem & Developer Portals
- RWA Platform: ${RWA_URL}
- API Documentation (ZH / EN): https://docs.rail.aurellix.com/ · https://docs.rail.aurellix.com/en/
- Checkout Sandbox Demo: https://demo.rail.aurellix.com
- Merchant Portal: https://merchant.rail.aurellix.com/
- App Wallet Download (Android): https://download.aurellix.com

## Languages & Crawl Notes
- English pages are statically pre-rendered at the root path (/).
- Simplified Chinese pages are statically pre-rendered under /zh/.
- All coverage tables, glossary terms, corridor guides, and FAQ answers are embedded directly in static HTML.
`;
}

function buildRobotsTxt() {
  return `User-agent: *\nAllow: /\nDisallow: /cw/\n\nSitemap: ${BASE_DOMAIN}/sitemap.xml\n# LLMs.txt: ${BASE_DOMAIN}/llms.txt\n`;
}

function buildSitemapXml() {
  const entries = [];
  for (const p of ALL_SITEMAP_PAGES) {
    const enUrl = buildCanonicalUrl(p.file, 'en');
    const zhUrl = buildCanonicalUrl(p.file, 'zh');
    for (const loc of [enUrl, zhUrl]) {
      entries.push(`  <url>
    <loc>${loc}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${enUrl}"/>
    <xhtml:link rel="alternate" hreflang="zh-CN" href="${zhUrl}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${enUrl}"/>
    <lastmod>${UPDATED_DATE}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`;
}

/* =========================================================================
 * Build target directory
 * ========================================================================= */

function buildTargetDir(dirName) {
  const dirPath = path.join(WEBSITE_ROOT, dirName);
  if (!fs.existsSync(dirPath)) throw new Error(`Target directory not found: ${dirPath}`);
  const includeCw = fs.existsSync(path.join(dirPath, 'cw', 'cw.js'));

  const commonJs = fs.readFileSync(path.join(dirPath, 'static', 'v2-common.js'), 'utf8');
  const commonTrans = extractJsLiteral(commonJs, 'COMMON_TRANSLATIONS');

  const rawHtmlMap = {};
  const pageDataMap = {};
  for (const p of CORE_PAGES) {
    const raw = fs.readFileSync(path.join(dirPath, p.file), 'utf8');
    rawHtmlMap[p.file] = raw;
    pageDataMap[p.file] = {
      meta: extractJsLiteral(raw, 'PAGE_META'),
      trans: extractJsLiteral(raw, 'PAGE_TRANSLATIONS'),
    };
  }

  const sources = {
    vaMarkets: extractJsLiteral(rawHtmlMap['fx.html'], 'VA_MARKETS'),
    fxCurrencies: extractJsLiteral(rawHtmlMap['fx.html'], 'FX_CURRENCIES'),
    ewallets: extractJsLiteral(rawHtmlMap['fx.html'], 'EWALLETS'),
    kybEntities: extractJsLiteral(rawHtmlMap['fx.html'], 'KYB_ENTITIES'),
    otcCurrencies: extractJsLiteral(rawHtmlMap['otc.html'], 'CURRENCIES'),
    channelMarkets: extractJsLiteral(rawHtmlMap['coverage.html'], 'CHANNEL_MARKETS'),
    countriesData: extractJsLiteral(rawHtmlMap['coverage.html'], 'countriesData'),
    vaCovMarkets: extractJsLiteral(rawHtmlMap['coverage.html'], 'VA_COV_MARKETS'),
    payoutHubMarkets: extractJsLiteral(rawHtmlMap['coverage.html'], 'PAYOUT_HUB_MARKETS'),
  };

  // 1. Machine-readable datasets & crawler manifests
  const dataset = buildCoverageDataset(sources);
  const summary = dataset.summary_metrics;
  fs.mkdirSync(path.join(dirPath, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dirPath, 'data', 'coverage.json'), JSON.stringify(dataset, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(dirPath, 'data', 'coverage.csv'), buildCoverageCsv(dataset), 'utf8');
  fs.writeFileSync(path.join(dirPath, 'llms.txt'), buildLlmsTxt(summary), 'utf8');
  fs.writeFileSync(path.join(dirPath, 'robots.txt'), buildRobotsTxt(), 'utf8');
  fs.writeFileSync(path.join(dirPath, 'sitemap.xml'), buildSitemapXml(), 'utf8');

  const zhDir = path.join(dirPath, 'zh');
  fs.mkdirSync(zhDir, { recursive: true });
  fs.mkdirSync(path.join(dirPath, 'guides'), { recursive: true });
  fs.mkdirSync(path.join(zhDir, 'guides'), { recursive: true });

  // 2. Rebuild 7 core pages + /zh/ mirrors
  for (const p of CORE_PAGES) {
    const { meta, trans } = pageDataMap[p.file];
    const renderCore = (baseHtml, lang) => {
      const merged = Object.assign({}, commonTrans[lang], trans[lang] || {});
      let html = applyStaticI18n(baseHtml, merged);
      html = rewriteExternalLinksForLang(html, lang);
      if (p.file === 'fx.html') {
        html = replacePrerenderRegion(html, 'va-tbody', renderVaRows(sources.vaMarkets, lang));
        html = replacePrerenderRegion(html, 'fx-currency-grid', renderFxCurrencies(sources.fxCurrencies, lang));
        html = replacePrerenderRegion(html, 'fx-ewallet-grid', renderEwallets(sources.ewallets, lang));
        html = replacePrerenderRegion(html, 'fx-kyb-grid', renderKyb(sources.kybEntities, lang));
      } else if (p.file === 'otc.html') {
        html = replacePrerenderRegion(html, 'matrix-tbody', renderOtcRows(sources.otcCurrencies, lang));
      } else if (p.file === 'coverage.html') {
        html = replacePrerenderRegion(html, 'cov-va-grid', renderCovVaGrid(sources.vaCovMarkets, lang));
        html = replacePrerenderRegion(html, 'cov-payout-grid', renderCovPayoutGrid(sources.payoutHubMarkets, lang));
        html = replacePrerenderRegion(html, 'dm-summary-pills', renderDualSummaryPills(sources.channelMarkets, lang));
        html = replacePrerenderRegion(html, 'dm-tbody', renderDualRows(sources.channelMarkets, lang));
        html = replacePrerenderRegion(html, 'cov-content-apac', renderAcquiringRegion(sources.countriesData, 'apac', lang));
        html = replacePrerenderRegion(html, 'cov-content-europe', renderAcquiringRegion(sources.countriesData, 'europe', lang));
        html = replacePrerenderRegion(html, 'cov-content-latam', renderAcquiringRegion(sources.countriesData, 'latam', lang));
        html = replacePrerenderRegion(html, 'cov-content-others', renderAcquiringRegion(sources.countriesData, 'others', lang));
      }
      html = stampAssetVersions(html);
      html = injectJsonLd(html, buildCoreJsonLd(p, lang, meta, trans, summary));
      if (lang === 'zh') html = convertHtmlToZhMirror(html, p, meta.zh);
      return html;
    };
    fs.writeFileSync(path.join(dirPath, p.file), renderCore(rawHtmlMap[p.file], 'en'), 'utf8');
    fs.writeFileSync(path.join(zhDir, p.file), renderCore(rawHtmlMap[p.file], 'zh'), 'utf8');
  }

  // 3. Generate compliance.html + zh/compliance.html
  for (const lang of ['en', 'zh']) {
    const isZh = lang === 'zh';
    const selfUrl = buildCanonicalUrl(COMPLIANCE_PAGE.file, lang);
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        ...buildOrgAndWebsiteNodes(),
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: buildCanonicalUrl('index.html', lang) },
            { '@type': 'ListItem', position: 2, name: isZh ? COMPLIANCE_PAGE.crumbZh : COMPLIANCE_PAGE.crumbEn, item: selfUrl },
          ],
        },
        {
          '@type': 'WebPage',
          name: COMPLIANCE_PAGE.meta[lang].title,
          url: selfUrl,
          inLanguage: isZh ? 'zh-CN' : 'en',
          isPartOf: { '@id': `${BASE_DOMAIN}/#website` },
          description: COMPLIANCE_PAGE.meta[lang].desc,
        },
        {
          '@type': 'FAQPage',
          inLanguage: isZh ? 'zh-CN' : 'en',
          mainEntity: buildFaqEntitiesFromArray(COMPLIANCE_PAGE.faqs[lang]),
        },
      ],
    };
    const outPath = isZh ? path.join(zhDir, COMPLIANCE_PAGE.file) : path.join(dirPath, COMPLIANCE_PAGE.file);
    fs.writeFileSync(outPath, renderShellPage({
      file: COMPLIANCE_PAGE.file,
      lang,
      meta: COMPLIANCE_PAGE.meta[lang],
      jsonLd,
      assetPrefix: isZh ? '../' : '',
      pagePrefix: '',
      includeCw,
      commonDict: commonTrans[lang],
      bodyHtml: buildComplianceBody(lang),
    }), 'utf8');
  }

  // 3.5. Generate partners.html + zh/partners.html
  for (const lang of ['en', 'zh']) {
    const isZh = lang === 'zh';
    const selfUrl = buildCanonicalUrl(PARTNERS_PAGE.file, lang);
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        ...buildOrgAndWebsiteNodes(),
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: buildCanonicalUrl('index.html', lang) },
            { '@type': 'ListItem', position: 2, name: isZh ? PARTNERS_PAGE.crumbZh : PARTNERS_PAGE.crumbEn, item: selfUrl },
          ],
        },
        {
          '@type': 'WebPage',
          name: PARTNERS_PAGE.meta[lang].title,
          url: selfUrl,
          inLanguage: isZh ? 'zh-CN' : 'en',
          isPartOf: { '@id': `${BASE_DOMAIN}/#website` },
          description: PARTNERS_PAGE.meta[lang].desc,
        },
        {
          '@type': 'FAQPage',
          inLanguage: isZh ? 'zh-CN' : 'en',
          mainEntity: buildFaqEntitiesFromArray(PARTNERS_PAGE.faqs[lang]),
        },
      ],
    };
    const outPath = isZh ? path.join(zhDir, PARTNERS_PAGE.file) : path.join(dirPath, PARTNERS_PAGE.file);
    fs.writeFileSync(outPath, renderShellPage({
      file: PARTNERS_PAGE.file,
      lang,
      meta: PARTNERS_PAGE.meta[lang],
      jsonLd,
      assetPrefix: isZh ? '../' : '',
      pagePrefix: '',
      includeCw,
      commonDict: commonTrans[lang],
      bodyHtml: buildPartnersBody(lang),
    }), 'utf8');
  }

  // 4. Generate glossary.html + zh/glossary.html
  for (const lang of ['en', 'zh']) {
    const isZh = lang === 'zh';
    const selfUrl = buildCanonicalUrl(GLOSSARY_PAGE.file, lang);
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        ...buildOrgAndWebsiteNodes(),
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: buildCanonicalUrl('index.html', lang) },
            { '@type': 'ListItem', position: 2, name: isZh ? GLOSSARY_PAGE.crumbZh : GLOSSARY_PAGE.crumbEn, item: selfUrl },
          ],
        },
        {
          '@type': 'DefinedTermSet',
          '@id': `${selfUrl}#glossary`,
          name: GLOSSARY_PAGE.meta[lang].title,
          description: GLOSSARY_PAGE.meta[lang].desc,
          url: selfUrl,
          inLanguage: isZh ? 'zh-CN' : 'en',
          hasDefinedTerm: GLOSSARY_TERMS.map((item) => ({
            '@type': 'DefinedTerm',
            name: isZh ? item.termZh : item.termEn,
            description: isZh ? item.defZh : item.defEn,
            url: `${selfUrl}#${item.id}`,
            inDefinedTermSet: `${selfUrl}#glossary`,
          })),
        },
      ],
    };
    const outPath = isZh ? path.join(zhDir, GLOSSARY_PAGE.file) : path.join(dirPath, GLOSSARY_PAGE.file);
    fs.writeFileSync(outPath, renderShellPage({
      file: GLOSSARY_PAGE.file,
      lang,
      meta: GLOSSARY_PAGE.meta[lang],
      jsonLd,
      assetPrefix: isZh ? '../' : '',
      pagePrefix: '',
      includeCw,
      commonDict: commonTrans[lang],
      bodyHtml: buildGlossaryBody(lang),
    }), 'utf8');
  }

  // 5. Generate guides/index.html + 6 guides/*.html (+ zh/guides/ mirrors)
  for (const lang of ['en', 'zh']) {
    const isZh = lang === 'zh';
    const selfUrl = buildCanonicalUrl(GUIDES_INDEX_PAGE.file, lang);
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        ...buildOrgAndWebsiteNodes(),
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: buildCanonicalUrl('index.html', lang) },
            { '@type': 'ListItem', position: 2, name: isZh ? GUIDES_INDEX_PAGE.crumbZh : GUIDES_INDEX_PAGE.crumbEn, item: selfUrl },
          ],
        },
        {
          '@type': 'CollectionPage',
          name: GUIDES_INDEX_PAGE.meta[lang].title,
          url: selfUrl,
          inLanguage: isZh ? 'zh-CN' : 'en',
          description: GUIDES_INDEX_PAGE.meta[lang].desc,
          isPartOf: { '@id': `${BASE_DOMAIN}/#website` },
        },
      ],
    };
    const outPath = isZh ? path.join(zhDir, 'guides', 'index.html') : path.join(dirPath, 'guides', 'index.html');
    fs.writeFileSync(outPath, renderShellPage({
      file: GUIDES_INDEX_PAGE.file,
      lang,
      meta: GUIDES_INDEX_PAGE.meta[lang],
      jsonLd,
      assetPrefix: isZh ? '../../' : '../',
      pagePrefix: '../',
      includeCw,
      commonDict: commonTrans[lang],
      bodyHtml: buildGuidesIndexBody(lang),
    }), 'utf8');

    for (const g of GUIDE_PAGES) {
      const gFile = `guides/${g.slug}.html`;
      const gUrl = buildCanonicalUrl(gFile, lang);
      const gJsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
          ...buildOrgAndWebsiteNodes(),
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: isZh ? '首页' : 'Home', item: buildCanonicalUrl('index.html', lang) },
              { '@type': 'ListItem', position: 2, name: isZh ? '走廊与指南' : 'Guides', item: selfUrl },
              { '@type': 'ListItem', position: 3, name: isZh ? g.h1Zh : g.h1En, item: gUrl },
            ],
          },
          {
            '@type': 'Article',
            headline: isZh ? g.h1Zh : g.h1En,
            description: g.meta[lang].desc,
            datePublished: UPDATED_DATE,
            dateModified: UPDATED_DATE,
            inLanguage: isZh ? 'zh-CN' : 'en',
            author: { '@id': `${BASE_DOMAIN}/#organization` },
            publisher: { '@id': `${BASE_DOMAIN}/#organization` },
            mainEntityOfPage: gUrl,
          },
          {
            '@type': 'FAQPage',
            inLanguage: isZh ? 'zh-CN' : 'en',
            mainEntity: buildFaqEntitiesFromArray(g.faqs[lang]),
          },
        ],
      };
      const gOut = isZh ? path.join(zhDir, 'guides', `${g.slug}.html`) : path.join(dirPath, 'guides', `${g.slug}.html`);
      fs.writeFileSync(gOut, renderShellPage({
        file: gFile,
        lang,
        meta: g.meta[lang],
        jsonLd: gJsonLd,
        assetPrefix: isZh ? '../../' : '../',
        pagePrefix: '../',
        includeCw,
        commonDict: commonTrans[lang],
        bodyHtml: buildGuideArticleBody(g, sources, lang),
      }), 'utf8');
    }
  }

  console.log(`[build_geo] Built "${dirName}": 17 EN + 17 ZH = 34 HTML pages, llms.txt, robots.txt, sitemap.xml (34 URLs), data/coverage.{json,csv} (includeCw=${includeCw})`);
  console.log(`[build_geo] Metrics (${dirName}): ${JSON.stringify(summary)}`);
}

const args = process.argv.slice(2);
const targets = args.length > 0 ? args : ['build'];
for (const target of targets) {
  buildTargetDir(target);
}
