const fs = require('fs');
const http = require('http');
const path = require('path');
const { URL } = require('url');
const { chromium } = require('playwright');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const PROFILE_DIR = path.join(__dirname, '.tiktok-profile');

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// In-memory cache so Step 1 (Search) and Step 2 (Get Stickers) don't re-scrape immediately
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

let contextPromise = null;

function hasSavedLoginProfile() {
  return fs.existsSync(PROFILE_DIR) && fs.readdirSync(PROFILE_DIR).length > 0;
}

async function getBrowserContext() {
  if (!contextPromise) {
    contextPromise = chromium
      .launchPersistentContext(PROFILE_DIR, {
        headless: true,
        channel: 'chromium',
        userAgent: DESKTOP_USER_AGENT,
        viewport: { width: 1440, height: 900 },
        locale: 'en-US',
        args: [
          '--disable-blink-features=AutomationControlled',
          '--no-sandbox',
          '--disable-setuid-sandbox',
        ],
      })
      .then(async (ctx) => {
        await ctx.addInitScript(() => {
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });
        ctx.on('close', () => {
          contextPromise = null;
        });
        return ctx;
      });
  }
  return contextPromise;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        req.destroy();
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function resolveTikTokUrl(inputUrl) {
  let normalized = inputUrl.trim();
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Please enter a valid TikTok URL.');
  }

  if (!parsed.hostname.toLowerCase().includes('tiktok.com')) {
    throw new Error('URL must be a TikTok link.');
  }

  let finalUrl = normalized;
  try {
    const resp = await fetch(normalized, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': DESKTOP_USER_AGENT },
    });
    if (resp.url) {
      finalUrl = resp.url;
    }
  } catch {
    // Fall back to original URL if redirect check fails
  }

  const idMatch = finalUrl.match(/\/(?:video|photo)\/(\d+)/);
  const videoId = idMatch ? idMatch[1] : null;
  return { finalUrl, videoId };
}

async function fetchOEmbed(videoUrl) {
  try {
    const cleanUrl = videoUrl.split('?')[0];
    const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`;
    const resp = await fetch(oembedUrl, {
      headers: { 'User-Agent': DESKTOP_USER_AGENT },
    });
    if (!resp.ok) return { videoTitle: '', thumbnail: null };
    const data = await resp.json();
    return {
      videoTitle: data.title || '',
      thumbnail: data.thumbnail_url || null,
    };
  } catch {
    return { videoTitle: '', thumbnail: null };
  }
}

function extractStickerUrlsFromComment(comment) {
  const urls = [];
  const pushIfValid = (u) => {
    if (typeof u === 'string' && u.startsWith('http')) urls.push(u);
  };

  if (comment?.sticker) {
    pushIfValid(
      comment.sticker.animate_url?.url_list?.[0] ||
        comment.sticker.static_url?.url_list?.[0] ||
        comment.sticker.sticker_url?.url_list?.[0]
    );
  }

  if (Array.isArray(comment?.image_list)) {
    for (const img of comment.image_list) {
      pushIfValid(
        img?.origin_url?.url_list?.[0] ||
          img?.medium_url?.url_list?.[0] ||
          img?.crop_url?.url_list?.[0]
      );
    }
  }

  return urls;
}

function collectCommentsIntoStickers(comments, videoId, seenUrls, stickers) {
  if (!Array.isArray(comments)) return;

  for (const comment of comments) {
    const urls = extractStickerUrlsFromComment(comment);
    for (let idx = 0; idx < urls.length; idx++) {
      const remoteUrl = urls[idx];
      if (!seenUrls.has(remoteUrl)) {
        seenUrls.add(remoteUrl);
        const baseId = String(comment.cid || `${videoId || 'v'}_${stickers.length}`);
        stickers.push({
          id: urls.length > 1 ? `${baseId}_${idx}` : baseId,
          url: `/api/proxy?url=${encodeURIComponent(remoteUrl)}`,
          commentText: comment.text || '',
        });
      }
    }

    if (Array.isArray(comment?.reply_comment)) {
      collectCommentsIntoStickers(comment.reply_comment, videoId, seenUrls, stickers);
    }
  }
}

async function fetchCommentStickersWithPlaywright(finalUrl, videoId) {
  const context = await getBrowserContext();
  const page = await context.newPage();

  const stickers = [];
  const seenUrls = new Set();
  let commentApiHits = 0;
  let emptyCommentResponses = 0;

  await page.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type === 'media' || type === 'font') return route.abort();
    return route.continue();
  });

  page.on('response', async (response) => {
    const url = response.url();
    if (!url.includes('/api/comment/list')) return;
    try {
      const text = await response.text();
      if (!text) {
        emptyCommentResponses += 1;
        return;
      }
      const data = JSON.parse(text);
      commentApiHits += 1;
      collectCommentsIntoStickers(data?.comments, videoId, seenUrls, stickers);
    } catch {
      // Ignore malformed or aborted responses
    }
  });

  try {
    await page.goto(finalUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page
      .waitForSelector(
        '[data-e2e="comment-icon"], [data-e2e="browse-comment-icon"], [data-e2e="comment-level-1"]',
        { timeout: 25000 }
      )
      .catch(() => {});
    await page.waitForTimeout(1500);

    await page.keyboard.press('Escape').catch(() => {});
    const commentBtn = await page.$(
      '[data-e2e="comment-icon"], [data-e2e="browse-comment-icon"]'
    );
    if (commentBtn) {
      await commentBtn.click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    let stableRounds = 0;
    let prevHits = commentApiHits;

    for (let i = 0; i < 15; i++) {
      await page.evaluate(() => {
        window.scrollBy(0, 900);
        const containers = document.querySelectorAll(
          '[class*="DivCommentListContainer"], [data-e2e="comment-list"]'
        );
        for (const el of containers) {
          el.scrollTop = el.scrollHeight;
        }
      });

      await page.waitForTimeout(1500);

      if (commentApiHits === prevHits) {
        stableRounds += 1;
        if (stableRounds >= 3 && i >= 2) break;
      } else {
        stableRounds = 0;
        prevHits = commentApiHits;
      }
    }
  } catch (err) {
    console.warn('Playwright scrape warning:', err.message);
  } finally {
    await page.close().catch(() => {});
  }

  return {
    stickers,
    needsLogin: commentApiHits === 0 && emptyCommentResponses > 0,
  };
}

// Public fallback for comment image attachments when no TikTok login session is saved yet
async function fetchCommentImagesFallback(finalUrl, videoId) {
  const stickers = [];
  const seenUrls = new Set();
  let cursor = 0;
  let hasMore = true;
  const maxPages = 6;

  for (let page = 0; page < maxPages && hasMore; page++) {
    try {
      const apiUrl = `https://www.tikwm.com/api/comment/list?url=${encodeURIComponent(finalUrl)}&count=50&cursor=${cursor}`;
      const resp = await fetch(apiUrl, { headers: { 'User-Agent': DESKTOP_USER_AGENT } });
      if (!resp.ok) break;
      const json = await resp.json();
      if (json.code !== 0 || !json.data) break;

      const comments = Array.isArray(json.data.comments) ? json.data.comments : [];
      for (const comment of comments) {
        const imgs = Array.isArray(comment.images) ? comment.images : [];
        for (let idx = 0; idx < imgs.length; idx++) {
          const remoteUrl = imgs[idx];
          if (typeof remoteUrl === 'string' && remoteUrl.startsWith('http') && !seenUrls.has(remoteUrl)) {
            seenUrls.add(remoteUrl);
            const baseId = String(comment.id || `${videoId || 'v'}_${stickers.length}`);
            stickers.push({
              id: imgs.length > 1 ? `${baseId}_${idx}` : baseId,
              url: `/api/proxy?url=${encodeURIComponent(remoteUrl)}`,
              commentText: comment.text || '',
            });
          }
        }
      }

      hasMore = Boolean(json.data.hasMore) && comments.length > 0;
      cursor = Number(json.data.cursor ?? cursor + 50);
      if (hasMore) {
        await new Promise((r) => setTimeout(r, 1100));
      }
    } catch {
      break;
    }
  }

  return stickers;
}

async function handleExtract(req, res) {
  try {
    const { url } = await readJsonBody(req);
    if (!url || typeof url !== 'string') {
      return sendJson(res, 400, { error: 'Missing TikTok URL.' });
    }

    const { finalUrl, videoId } = await resolveTikTokUrl(url);
    const cacheKey = videoId || finalUrl;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return sendJson(res, 200, cached.payload);
    }

    const metaPromise = fetchOEmbed(finalUrl);
    let stickers = [];

    if (hasSavedLoginProfile()) {
      const pwResult = await fetchCommentStickersWithPlaywright(finalUrl, videoId);
      stickers = pwResult.stickers;
      if (pwResult.needsLogin) {
        console.warn(
          'TikTok session expired or not logged in. Falling back to public comment images. Run "npm run server:login" to restore animated stickers/GIFs.'
        );
        stickers = await fetchCommentImagesFallback(finalUrl, videoId);
      }
    } else {
      console.warn(
        'No saved TikTok login profile found. Using public fallback (comment images only). Run "npm run server:login" once to unlock all animated stickers & GIFs.'
      );
      stickers = await fetchCommentImagesFallback(finalUrl, videoId);
    }

    const meta = await metaPromise;
    const payload = {
      videoId: videoId || '',
      videoTitle: meta.videoTitle || 'TikTok Video',
      thumbnail: meta.thumbnail,
      stickers,
    };

    cache.set(cacheKey, { ts: Date.now(), payload });
    return sendJson(res, 200, payload);
  } catch (err) {
    return sendJson(res, 400, { error: err.message || 'Extraction failed' });
  }
}

async function handleProxy(req, res, parsedUrl) {
  const target = parsedUrl.searchParams.get('url');
  if (!target || !/^https?:\/\//i.test(target)) {
    return sendJson(res, 400, { error: 'Invalid proxy url' });
  }

  try {
    const upstream = await fetch(target, {
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        Referer: 'https://www.tiktok.com/',
      },
    });
    if (!upstream.ok) {
      return sendJson(res, upstream.status, { error: 'Failed to fetch media' });
    }

    const contentType = upstream.headers.get('content-type') || 'image/gif';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': buffer.length,
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(buffer);
  } catch {
    return sendJson(res, 502, { error: 'Media proxy error' });
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && parsedUrl.pathname === '/health') {
    return sendJson(res, 200, { ok: true, loggedInProfile: hasSavedLoginProfile() });
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/api/extract') {
    return handleExtract(req, res);
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/proxy') {
    return handleProxy(req, res, parsedUrl);
  }

  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`Veylo backend running at http://localhost:${PORT}`);
});

process.on('SIGINT', async () => {
  if (contextPromise) {
    const ctx = await contextPromise.catch(() => null);
    if (ctx) await ctx.close().catch(() => {});
  }
  process.exit(0);
});
