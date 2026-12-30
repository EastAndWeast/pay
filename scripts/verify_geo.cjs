#!/usr/bin/env node
'use strict';

/**
 * Comprehensive Automated GEO Verification Suite for AurellixPay_new_website (unified build/)
 * Verifies all 34 EN+ZH HTML pages, datasets, Schema.org graphs, language routing,
 * relative asset paths at all depths, compliance & privacy redlines, idempotency, and HTTP 200s.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { GUIDE_PAGES } = require('./geo_pages_data.cjs');

const WEBSITE_ROOT = path.resolve(__dirname, '..');
const TARGETS = ['build'];
const CORE_PAGES = ['index.html', 'fx.html', 'otc.html', 'coverage.html', 'wallet.html', 'privacy.html', 'terms.html'];
const SHELL_PAGES = [
  'compliance.html',
  'partners.html',
  'glossary.html',
  'guides/index.html',
  ...GUIDE_PAGES.map((g) => `guides/${g.slug}.html`),
];
const ALL_REL_PAGES = [...CORE_PAGES, ...SHELL_PAGES];
const BASE_DOMAIN = 'https://rail.aurellix.com';
const ASSET_VERSION = '20261230';

let passed = 0;
let failed = 0;

function check(cond, msg) {
  if (cond) passed++;
  else { failed++; console.error('FAIL:', msg); }
}

function getRegion(html, id) {
  const s = `<!-- GEO:PRERENDER:${id}:START -->`;
  const e = `<!-- GEO:PRERENDER:${id}:END -->`;
  const i = html.indexOf(s);
  const j = html.indexOf(e);
  if (i === -1 || j === -1 || j < i) return null;
  return html.slice(i + s.length, j);
}

function stripNonVisible(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<span\b[^>]*hidden[^>]*data-cny-hidden="true"[^>]*>[\s\S]*?<\/span>/gi, ' ')
    .replace(/<div\b[^>]*hidden[^>]*data-cny-hidden="true"[^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function extractJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) blocks.push(m[1].trim());
  return blocks;
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function scanRedlines(text, label, checkOnshoreCny) {
  const sanitized = text.replace(/\botc\.html\b/gi, 'conversion-page');
  const banned = [
    { name: 'Pyvio', re: /\bpyvio\b/i },
    { name: 'MCE', re: /\bmce\b/i },
    { name: 'MetaComp', re: /\bmetacomp\b/i },
    { name: 'StableX', re: /\bstablex\b/i },
    { name: 'Unlimit', re: /\bunlimit\b/i },
    { name: 'GateFi', re: /\bgatefi\b/i },
    { name: 'PYUSD', re: /\bpyusd\b/i },
    { name: 'OTC', re: /\botc\b/i },
    { name: 'old domain pay.tianao1128.xyz', re: /pay\.tianao1128\.xyz/i },
    { name: 'private birthdate 09.06.1966', re: /09\.06\.1966/i },
    { name: 'private person XU MIN', re: /\bxu\s+min\b/i },
    { name: 'private shareholder SILVERHOUSE', re: /\bsilverhouse\b/i },
  ];
  for (const b of banned) {
    check(!b.re.test(sanitized), `[redline:${label}] found banned term "${b.name}"`);
  }
  if (checkOnshoreCny) {
    check(
      !/onshore cny|在岸人民币|人民币\s*\(在岸结汇\)|trade-backed onshore cny|合规阳光结汇|trade cny repatriation/i.test(sanitized),
      `[redline:${label}] leaked hidden onshore CNY settlement`
    );
  }
}

function serveDir(dirPath) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let rel = reqPath === '/' ? '/index.html' : reqPath;
      if (rel.endsWith('/')) rel += 'index.html';
      const filePath = path.normalize(path.join(dirPath, rel));
      if (!filePath.startsWith(dirPath) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200);
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function httpGetStatus(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
}

async function run() {
  const preHashes = {};

  check(!fs.existsSync(path.join(WEBSITE_ROOT, 'build_v2')), 'redundant build_v2 directory must be removed');
  check(fs.existsSync(path.join(WEBSITE_ROOT, 'functions', 'cw', 'api', 'chatwoot.js')), 'missing functions/cw/api/chatwoot.js');
  const commonJsText = fs.readFileSync(path.join(WEBSITE_ROOT, 'build', 'static', 'v2-common.js'), 'utf8');
  check(commonJsText.includes('function initStaticPage(') && commonJsText.includes('initStaticPage,'), 'v2-common.js must define and export initStaticPage');
  const cwIndexText = fs.readFileSync(path.join(WEBSITE_ROOT, 'build', 'cw', 'index.html'), 'utf8');
  check(cwIndexText.includes(`v2.css?v=${ASSET_VERSION}`) && cwIndexText.includes(`cw.css?v=${ASSET_VERSION}`) && cwIndexText.includes(`cw.js?v=${ASSET_VERSION}`), `build/cw/index.html must carry ?v=${ASSET_VERSION}`);
  const cwJsText = fs.readFileSync(path.join(WEBSITE_ROOT, 'build', 'cw', 'cw.js'), 'utf8');
  for (const token of ['cw-visitor-source', '朋友介绍', '小红书', '抖音', '微信视频号/公众号', '记不清/不确定']) {
    check(cwJsText.includes(token), `build/cw/cw.js must include "${token}"`);
  }

  for (const target of TARGETS) {
    const root = path.join(WEBSITE_ROOT, target);
    const expectCw = true;

    for (const rel of ['llms.txt', 'robots.txt', 'sitemap.xml', 'data/coverage.json', 'data/coverage.csv', 'cw/cw.js', 'cw/cw.css']) {
      check(fs.existsSync(path.join(root, rel)), `[${target}] missing ${rel}`);
    }

    const jsonText = fs.readFileSync(path.join(root, 'data', 'coverage.json'), 'utf8');
    const csvText = fs.readFileSync(path.join(root, 'data', 'coverage.csv'), 'utf8');
    const llmsText = fs.readFileSync(path.join(root, 'llms.txt'), 'utf8');
    const robotsText = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
    const sitemapText = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');

    const ds = JSON.parse(jsonText);
    check(ds.local_va_markets.length === 22, `[${target}] JSON VA count === 22`);
    check(ds.fx_currencies.length === 19, `[${target}] JSON FX count === 19`);
    check(ds.mobile_ewallets.length === 11, `[${target}] JSON e-wallet countries === 11`);
    check(ds.mobile_ewallets.reduce((a, b) => a + b.wallets.length, 0) === 29, `[${target}] JSON e-wallet total === 29`);
    check(ds.conversion_currencies.length === 26, `[${target}] JSON conversion count === 26`);
    check(ds.dual_channel_markets.length === 35, `[${target}] JSON dual-channel count === 35`);
    check(ds.acquiring_countries.length === 94, `[${target}] JSON acquiring count === 94`);
    check(ds.regulated_entity && ds.regulated_entity.rdww_number === 'RDWW-1395', `[${target}] JSON regulated_entity RDWW-1395`);

    const csvLines = csvText.trim().split(/\r?\n/);
    check(csvLines[0].startsWith('#'), `[${target}] coverage.csv starts with #`);
    check(csvLines.length === 2 + 22 + 19 + 11 + 26 + 35 + 94, `[${target}] coverage.csv row count === 209`);

    check(robotsText.includes('Disallow: /cw/'), `[${target}] robots.txt disallows /cw/`);
    check((sitemapText.match(/<url>/g) || []).length === 34, `[${target}] sitemap.xml has 34 URLs`);

    scanRedlines(jsonText, `${target}/data/coverage.json`, true);
    scanRedlines(csvText, `${target}/data/coverage.csv`, true);
    scanRedlines(llmsText, `${target}/llms.txt`, true);
    scanRedlines(sitemapText, `${target}/sitemap.xml`, true);
    scanRedlines(robotsText, `${target}/robots.txt`, true);

    for (const relPage of ALL_REL_PAGES) {
      const enPath = path.join(root, relPage);
      const zhPath = path.join(root, 'zh', relPage);
      check(fs.existsSync(enPath), `[${target}] missing ${relPage}`);
      check(fs.existsSync(zhPath), `[${target}] missing zh/${relPage}`);

      preHashes[enPath] = sha256(enPath);
      preHashes[zhPath] = sha256(zhPath);

      const enHtml = fs.readFileSync(enPath, 'utf8');
      const zhHtml = fs.readFileSync(zhPath, 'utf8');

      const enCanon = relPage === 'index.html' ? `${BASE_DOMAIN}/` : `${BASE_DOMAIN}/${relPage}`;
      const zhCanon = relPage === 'index.html' ? `${BASE_DOMAIN}/zh/` : `${BASE_DOMAIN}/zh/${relPage}`;
      const isGuideSub = relPage.startsWith('guides/');
      const enPrefix = isGuideSub ? '../' : '';
      const zhPrefix = isGuideSub ? '../../' : '../';

      check(/<html\s+lang="en"/i.test(enHtml), `[${target}/${relPage}] lang="en"`);
      check(/<html\s+lang="zh-CN"/i.test(zhHtml), `[${target}/zh/${relPage}] lang="zh-CN"`);
      check(enHtml.includes(`rel="canonical" href="${enCanon}"`), `[${target}/${relPage}] canonical EN`);
      check(zhHtml.includes(`rel="canonical" href="${zhCanon}"`), `[${target}/zh/${relPage}] canonical ZH`);
      check(enHtml.includes(`href="${enPrefix}static/v2.css?v=${ASSET_VERSION}"`), `[${target}/${relPage}] asset prefix EN (${enPrefix}static/v2.css?v=${ASSET_VERSION})`);
      check(zhHtml.includes(`href="${zhPrefix}static/v2.css?v=${ASSET_VERSION}"`), `[${target}/zh/${relPage}] asset prefix ZH (${zhPrefix}static/v2.css?v=${ASSET_VERSION})`);
      check(enHtml.includes(`src="${enPrefix}static/v2-common.js?v=${ASSET_VERSION}"`), `[${target}/${relPage}] v2-common.js versioned EN`);
      check(zhHtml.includes(`src="${zhPrefix}static/v2-common.js?v=${ASSET_VERSION}"`), `[${target}/zh/${relPage}] v2-common.js versioned ZH`);
      check(enHtml.includes(`href="${enPrefix}cw/cw.css?v=${ASSET_VERSION}"`), `[${target}/${relPage}] cw.css versioned EN`);
      check(zhHtml.includes(`href="${zhPrefix}cw/cw.css?v=${ASSET_VERSION}"`), `[${target}/zh/${relPage}] cw.css versioned ZH`);
      check(enHtml.includes(`src="${enPrefix}cw/cw.js?v=${ASSET_VERSION}"`) === expectCw, `[${target}/${relPage}] cw.js versioned EN === ${expectCw}`);
      check(zhHtml.includes(`src="${zhPrefix}cw/cw.js?v=${ASSET_VERSION}"`) === expectCw, `[${target}/zh/${relPage}] cw.js versioned ZH === ${expectCw}`);
      check(zhHtml.includes(`${BASE_DOMAIN}/static/share_zh.png`), `[${target}/zh/${relPage}] share_zh.png`);

      // Check Chinese keywords & og:image:alt contain CJK characters
      const kwMatch = zhHtml.match(/<meta\s+name="keywords"\s+content="([^"]*)"/i);
      check(kwMatch && /[\u4e00-\u9fff]/.test(kwMatch[1]), `[${target}/zh/${relPage}] localized Chinese meta keywords`);
      const altMatch = zhHtml.match(/<meta\s+property="og:image:alt"\s+content="([^"]*)"/i);
      check(altMatch && /[\u4e00-\u9fff]/.test(altMatch[1]), `[${target}/zh/${relPage}] localized Chinese og:image:alt`);

      if (SHELL_PAGES.includes(relPage)) {
        check(enHtml.includes("AurellixV2.initStaticPage('en')"), `[${target}/${relPage}] uses AurellixV2.initStaticPage('en')`);
        check(zhHtml.includes("AurellixV2.initStaticPage('zh')"), `[${target}/zh/${relPage}] uses AurellixV2.initStaticPage('zh')`);
      }

      for (const [label, html] of [[relPage, enHtml], [`zh/${relPage}`, zhHtml]]) {
        check(!/docs\.rail\.aurellix\.com\/zh\//i.test(html), `[${target}/${label}] must not link to 404 docs /zh/`);
        const rwaTags = html.match(/<a\b[^>]*\b(?:data-rwa-link="true"|id="group-link")[^>]*>/gi) || [];
        for (const tag of rwaTags) {
          check(/href="https:\/\/rwa\.aurellix\.com\/\?lang=(?:en|zh)"/i.test(tag), `[${target}/${label}] RWA link uses rwa.aurellix.com: ${tag}`);
          check(!/www\.aurellix\.com/i.test(tag), `[${target}/${label}] RWA link must not use old www.aurellix.com: ${tag}`);
        }
        const blocks = extractJsonLdBlocks(html);
        check(blocks.length === 1, `[${target}/${label}] exactly 1 JSON-LD block`);
        if (blocks[0]) {
          const parsed = JSON.parse(blocks[0]);
          const graph = parsed['@graph'] || [];
          const types = graph.map((n) => n['@type']);
          const orgNode = graph.find((n) => n['@type'] === 'Organization');
          check(types.includes('Organization') && types.includes('WebSite'), `[${target}/${label}] Org+WebSite`);
          check(orgNode && orgNode.subOrganization && orgNode.subOrganization.name.includes('EMIDA'), `[${target}/${label}] Org subOrganization EMIDA`);
          if (relPage !== 'index.html') check(types.includes('BreadcrumbList'), `[${target}/${label}] BreadcrumbList`);
          if (relPage === 'index.html' || relPage === 'fx.html' || relPage === 'otc.html' || relPage === 'compliance.html' || relPage === 'partners.html' || (isGuideSub && relPage !== 'guides/index.html')) {
            check(types.includes('FAQPage'), `[${target}/${label}] FAQPage`);
          }
          if (relPage === 'coverage.html') check(types.includes('Dataset'), `[${target}/${label}] Dataset`);
          if (relPage === 'wallet.html') check(types.includes('SoftwareApplication'), `[${target}/${label}] SoftwareApplication`);
          if (relPage === 'glossary.html') {
            const termSet = graph.find((n) => n['@type'] === 'DefinedTermSet');
            check(termSet && Array.isArray(termSet.hasDefinedTerm) && termSet.hasDefinedTerm.length === 16, `[${target}/${label}] DefinedTermSet 16 terms`);
          }
          if (isGuideSub && relPage !== 'guides/index.html') check(types.includes('Article'), `[${target}/${label}] Article`);
          scanRedlines(blocks[0], `${target}/${label} JSON-LD`, true);
        }

        if (relPage === 'compliance.html') {
          check(html.includes('RDWW - 1395') && html.includes('0001116042') && html.includes('8762511559') && html.includes('529159700'), `[${target}/${label}] Polish VASP/KRS numbers present`);
        }

        if (relPage === 'partners.html') {
          check(html.includes('RDWW-1395') && /whitelabel|white-label|独立白标/i.test(html), `[${target}/${label}] partners page includes RDWW-1395 & tiered white-label notice`);
          check(!/底价表|90\s*天试运营|分成比例/.test(stripNonVisible(html)), `[${target}/${label}] partners public page omits private negotiation terms`);
          const faqNode = blocks[0] ? (JSON.parse(blocks[0])['@graph'] || []).find((n) => n['@type'] === 'FAQPage') : null;
          check(faqNode && Array.isArray(faqNode.mainEntity) && faqNode.mainEntity.length === 5, `[${target}/${label}] partners FAQPage has 5 items`);
        }

        if (relPage === 'fx.html') {
          const va = getRegion(html, 'va-tbody');
          const fx = getRegion(html, 'fx-currency-grid');
          check(va && (va.match(/<tr>/g) || []).length === 22, `[${target}/${label}] va-tbody 22 rows`);
          check(fx && (fx.match(/font-900 text-slate-900/g) || []).length === 19 && !/>CNY</.test(fx), `[${target}/${label}] fx-currency-grid 19 non-CNY`);
        } else if (relPage === 'otc.html') {
          const otc = getRegion(html, 'matrix-tbody');
          check(otc && (otc.match(/<tr>/g) || []).length === 26, `[${target}/${label}] matrix-tbody 26 rows`);
        } else if (relPage === 'coverage.html') {
          const dm = getRegion(html, 'dm-tbody');
          const po = getRegion(html, 'cov-payout-grid');
          check(dm && (dm.match(/<tr>/g) || []).length === 35 && !/>CNY</.test(dm), `[${target}/${label}] dm-tbody 35 non-CNY`);
          check(po && (po.match(/id="payout-card-/g) || []).length === 18 && !po.includes('payout-card-cn'), `[${target}/${label}] cov-payout-grid 18 non-CN`);
        }

        scanRedlines(stripNonVisible(html), `${target}/${label} visible HTML`, true);
      }
    }

    // HTTP probe all 32 routes + datasets + static files
    const { server, port } = await serveDir(root);
    try {
      const urls = [
        ...ALL_REL_PAGES.map((p) => (p === 'index.html' ? '/' : `/${p}`)),
        ...ALL_REL_PAGES.map((p) => (p === 'index.html' ? '/zh/' : `/zh/${p}`)),
        '/llms.txt', '/robots.txt', '/sitemap.xml', '/data/coverage.json', '/data/coverage.csv',
        '/static/v2.css', '/static/v2-common.js', '/static/world_map.svg', '/cw/cw.js', '/cw/cw.css',
      ];
      for (const u of urls) {
        const status = await httpGetStatus(`http://127.0.0.1:${port}${u}`);
        check(status === 200, `[${target}] HTTP GET ${u} returned ${status}`);
      }
    } finally {
      server.close();
    }
  }

  // Verify idempotency
  execFileSync(process.execPath, [path.join(__dirname, 'build_geo.cjs')], { stdio: 'pipe' });
  for (const [filePath, expectedHash] of Object.entries(preHashes)) {
    check(sha256(filePath) === expectedHash, `[idempotency] hash changed: ${filePath}`);
  }

  // Verify serve_v2.cjs declares CSV MIME type and serves unified build/
  const serveSrc = fs.readFileSync(path.join(WEBSITE_ROOT, 'serve_v2.cjs'), 'utf8');
  check(serveSrc.includes("'.csv': 'text/csv; charset=utf-8'"), 'serve_v2.cjs has text/csv MIME type');
  check(serveSrc.includes("path.join(__dirname, 'build')"), 'serve_v2.cjs serves unified build/ directory');

  console.log(`\n[verify_geo] PASSED: ${passed}, FAILED: ${failed}`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => { console.error(err); process.exit(1); });
