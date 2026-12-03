(function () {

    var BASE = manifest.baseUrl;
    var TMDB_IMG_W342 = 'https://image.tmdb.org/t/p/w342';
    var TMDB_IMG_W500 = 'https://image.tmdb.org/t/p/w500';
    var TMDB_IMG_ORIG = 'https://image.tmdb.org/t/p/original';
    var TMDB_IMG_W185 = 'https://image.tmdb.org/t/p/w185';
    var TMDB_IMG_W300 = 'https://image.tmdb.org/t/p/w300';
    var UA = 'okhttp/4.12.0';
    var CDN_REFERER = 'https://e2e.majorplay.net/';
    var JSON_HDR = {
        'User-Agent': UA,
        'Accept': 'application/json',
        'Referer': BASE + '/',
        'Origin': BASE
    };

    function headers(extra) {
        var h = {};
        var k;
        for (k in JSON_HDR) h[k] = JSON_HDR[k];
        if (extra) for (k in extra) h[k] = extra[k];
        return h;
    }

    // ─── Helpers ──────────────────────────────────────────────────────────────

    function getBody(res) {
        if (!res) return '';
        if (typeof res === 'string') return res;
        return typeof res.body === 'string' ? res.body : JSON.stringify(res.body);
    }

    function parseJSON(res) {
        try {
            var b = getBody(res);
            return typeof b === 'string' ? JSON.parse(b) : b;
        } catch (e) { console.error('Idlix: gagal parse JSON:', e.message); return null; }
    }

    function fail(code, message) {
        return { success: false, errorCode: code, message: message, error: message };
    }

    function pluginError(code, message) {
        var err = new Error(message);
        err.errorCode = code;
        return err;
    }

    function describeResponse(res) {
        var body = getBody(res);
        if (body && body.length > 300) body = body.substring(0, 300) + '…';
        if (!body) body = 'HTTP ' + (res && res.status ? res.status : 'error');
        return body;
    }

    function toMs(value) {
        if (value == null) return 0;
        if (typeof value === 'number') return value;
        var numeric = Number(value);
        if (!isNaN(numeric)) return numeric;
        var parsed = Date.parse(value);
        return isNaN(parsed) ? 0 : parsed;
    }

    function absUrl(value) {
        if (!value) return '';
        var s = String(value).trim();
        if (/^https?:\/\//i.test(s)) return s;
        if (s.startsWith('//')) return 'https:' + s;
        if (s.startsWith('/')) return BASE + s;
        return BASE + '/' + s;
    }

    function apiUrl(value) {
        if (!value) return BASE + '/api';
        var s = String(value).trim();
        if (s.startsWith('http')) return s;
        if (s.startsWith('/api/')) return BASE + s;
        if (s.startsWith('/')) return BASE + '/api' + s;
        return BASE + '/api/' + s;
    }

    function magicProxy(url, hdrs) {
        return 'MAGIC_PROXY_v2' + btoa(JSON.stringify({ url: url, headers: hdrs }));
    }

    function sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function readCookies(res) {
        var jar = {};
        if (!res || !res.headers) return jar;
        var raw = res.headers['set-cookie'] || res.headers['Set-Cookie'];
        var list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
        list.forEach(function (line) {
            var pair = String(line).split(';')[0].trim();
            var eq = pair.indexOf('=');
            if (eq > 0) jar[pair.substring(0, eq)] = pair.substring(eq + 1);
        });
        return jar;
    }

    function mergeCookies(jar, extra) {
        var k;
        for (k in extra) jar[k] = extra[k];
        return jar;
    }

    function cookieHeader(jar) {
        return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
    }

    function tmdbImg(path, size) {
        if (!path) return '';
        return path.startsWith('http') ? path : size + path;
    }

    function flatItemToMultimedia(item) {
        if (item.contentType === 'episode') {
            var series = item.series || {};
            var year = (series.firstAirDate || '').split('-')[0];
            return new MultimediaItem({
                title:     (series.title || 'Unknown') + ' E' + item.episodeNumber + (item.name ? ' - ' + item.name : ''),
                url:       BASE + '/api/series/' + series.slug,
                posterUrl: tmdbImg(item.stillPath || series.posterPath, TMDB_IMG_W342),
                type:      'series',
                year:      parseInt(year) || undefined,
                score:     parseFloat(item.voteAverage) || undefined
            });
        }

        var isMovie = item.contentType === 'movie' || (item.contentType == null && item.runtime != null && !item.seasons);
        var apiPath = isMovie ? '/api/movies/' : '/api/series/';
        var year = ((item.releaseDate || item.firstAirDate) || '').split('-')[0];
        return new MultimediaItem({
            title:     item.title || 'Unknown',
            url:       BASE + apiPath + item.slug,
            posterUrl: tmdbImg(item.posterPath, TMDB_IMG_W342),
            type:      isMovie ? 'movie' : 'series',
            year:      parseInt(year) || undefined,
            score:     parseFloat(item.voteAverage) || undefined
        });
    }

    function wrappedItemToMultimedia(entry) {
        var item = entry.content || entry;
        return flatItemToMultimedia(item);
    }

    // ─── getHome ──────────────────────────────────────────────────────────────

    async function getHome(cb) {
        try {
            var json = parseJSON(await http_get(BASE + '/api/homepage', JSON_HDR));
            if (!json) return cb(fail('HOME_FAILED', 'Gagal memuat beranda Idlix.'));

            var data = {};
            var sections = [].concat(json.above || [], json.below || []);

            sections.forEach(function (section) {
                if (!section.data || !section.data.length) return;
                var title = section.title;
                if (!title) return;

                var items;
                if (section.type === 'featured') {
                    items = section.data.map(wrappedItemToMultimedia);
                } else {
                    items = section.data.map(flatItemToMultimedia);
                }

                items = items.filter(function (i) { return i.title && i.url && !i.url.includes('/undefined'); });
                if (items.length) data[title] = items;
            });

            if (!Object.keys(data).length) return cb(fail('HOME_EMPTY', 'Beranda Idlix tidak mengembalikan data.'));
            cb({ success: true, data: data });
        } catch (e) { cb(fail('HOME_ERROR', String(e && e.message ? e.message : e))); }
    }

    // ─── search ───────────────────────────────────────────────────────────────

    async function search(query, cb) {
        try {
            var json = parseJSON(await http_get(
                BASE + '/api/search?q=' + encodeURIComponent(query) + '&page=1&limit=20',
                JSON_HDR
            ));
            var items = (json && json.results ? json.results : []).map(flatItemToMultimedia);
            cb({ success: true, data: items });
        } catch (e) { cb(fail('SEARCH_ERROR', String(e && e.message ? e.message : e))); }
    }

    // ─── load ─────────────────────────────────────────────────────────────────

    async function load(url, cb) {
        try {
            var data = parseJSON(await http_get(url, JSON_HDR));
            if (!data) return cb(fail('LOAD_FAILED', 'Respons detail Idlix tidak valid.'));

            var title    = data.title || 'Unknown';
            var poster   = tmdbImg(data.posterPath, TMDB_IMG_W500);
            var banner   = tmdbImg(data.backdropPath, TMDB_IMG_ORIG);
            var logo     = tmdbImg(data.logoPath, TMDB_IMG_ORIG);
            var year     = parseInt(((data.releaseDate || data.firstAirDate) || '').split('-')[0]) || undefined;
            var score    = parseFloat(data.voteAverage) || undefined;
            var isMovie  = !data.seasons;

            var cast = (data.cast || []).map(function (c) {
                return new Actor({
                    name:  c.name || 'Unknown',
                    role:  c.character || '',
                    image: tmdbImg(c.profilePath, TMDB_IMG_W185)
                });
            });

            var trailers = data.trailerUrl ? [new Trailer({ url: data.trailerUrl })] : [];

            var syncData = {};
            if (data.tmdbId) syncData.tmdb = String(data.tmdbId);

            var recommendations = [];
            try {
                var relPath = (isMovie ? '/api/movies/' : '/api/series/') + data.slug + '/related';
                var relJson = parseJSON(await http_get(BASE + relPath, JSON_HDR));
                recommendations = (relJson && relJson.data ? relJson.data : []).map(flatItemToMultimedia);
            } catch (e) { console.error('Idlix: gagal memuat rekomendasi:', e.message); }

            if (isMovie) {
                cb({
                    success: true,
                    data: new MultimediaItem({
                        title, url, posterUrl: poster, bannerUrl: banner, logoUrl: logo,
                        type: 'movie', year, score,
                        status: data.status || undefined,
                        description: data.overview || '',
                        cast, trailers, recommendations,
                        syncData: Object.keys(syncData).length ? syncData : undefined,
                        episodes: [new Episode({
                            name:    title,
                            url:     JSON.stringify({ id: data.id, type: 'movie', pageUrl: BASE + '/movie/' + data.slug }),
                            season:  1,
                            episode: 1,
                            posterUrl: poster,
                            runtime: data.runtime || undefined
                        })]
                    })
                });
            } else {
                var episodes = [];

                function mapEpisode(ep, seasonNum) {
                    return new Episode({
                        name:        ep.name || ('Episode ' + ep.episodeNumber),
                        url:         JSON.stringify({ id: ep.id, type: 'episode', pageUrl: BASE + '/series/' + data.slug }),
                        season:      seasonNum,
                        episode:     ep.episodeNumber || 1,
                        description: ep.overview || '',
                        airDate:     ep.airDate || '',
                        runtime:     ep.runtime || undefined,
                        posterUrl:   tmdbImg(ep.stillPath, TMDB_IMG_W300)
                    });
                }

                var firstSeasonNum = data.firstSeason && data.firstSeason.seasonNumber;
                if (data.firstSeason && data.firstSeason.episodes) {
                    data.firstSeason.episodes.forEach(function (ep) {
                        if (ep.id) episodes.push(mapEpisode(ep, firstSeasonNum || 1));
                    });
                }

                var otherSeasons = (data.seasons || []).filter(function (s) {
                    return s.seasonNumber && s.seasonNumber !== firstSeasonNum;
                });

                var seasonResults = await Promise.all(otherSeasons.map(async function (s) {
                    try {
                        var sJson = parseJSON(await http_get(
                            BASE + '/api/series/' + data.slug + '/season/' + s.seasonNumber,
                            JSON_HDR
                        ));
                        var season = sJson && sJson.season ? sJson.season : null;
                        if (!season || !season.episodes) return [];
                        return season.episodes
                            .filter(function (ep) { return ep.id; })
                            .map(function (ep) { return mapEpisode(ep, s.seasonNumber); });
                    } catch (e) { console.error('Idlix: gagal memuat season ' + s.seasonNumber + ':', e.message); return []; }
                }));

                seasonResults.forEach(function (eps) { episodes = episodes.concat(eps); });
                episodes.sort(function (a, b) {
                    if (a.season !== b.season) return a.season - b.season;
                    return a.episode - b.episode;
                });

                cb({
                    success: true,
                    data: new MultimediaItem({
                        title, url, posterUrl: poster, bannerUrl: banner, logoUrl: logo,
                        type: 'series', year, score,
                        status: data.status || undefined,
                        description: data.overview || '',
                        cast, trailers, recommendations,
                        syncData: Object.keys(syncData).length ? syncData : undefined,
                        episodes
                    })
                });
            }
        } catch (e) { cb(fail('LOAD_ERROR', String(e && e.message ? e.message : e))); }
    }

    // ─── loadStreams ───────────────────────────────────────────────────────────

    var MAX_ATTEMPTS = 2;
    var STREAM_HEADERS = { Referer: CDN_REFERER, Origin: BASE, 'User-Agent': UA };

    async function fetchPlayInfo(contentType, contentId, jar, hdrs) {
        var res = await http_get(BASE + '/api/watch/play-info/' + contentType + '/' + contentId, hdrs);
        mergeCookies(jar, readCookies(res));
        var info = parseJSON(res);
        if (!info || !info.gateToken) {
            throw pluginError('PLAY_INFO_FAILED', 'Gagal mendapatkan gate token: ' + describeResponse(res));
        }
        return info;
    }

    async function claimSession(gateToken, verificationToken, jar) {
        var claimHeaders = headers({ 'Content-Type': 'application/json' });
        var cookie = cookieHeader(jar);
        if (cookie) claimHeaders['Cookie'] = cookie;

        var body = { gateToken: gateToken };
        if (verificationToken) body.verificationToken = verificationToken;

        var res = await http_post(BASE + '/api/watch/session/claim', claimHeaders, JSON.stringify(body));
        mergeCookies(jar, readCookies(res));
        return { res: res, data: parseJSON(res) };
    }

    async function solveVerification(info, pageUrl) {
        var verification = info.verification || {};
        if (!verification.siteKey) return null;
        if (typeof solveCaptcha !== 'function') {
            throw pluginError('CAPTCHA_UNAVAILABLE', 'Verifikasi Turnstile dibutuhkan tetapi solveCaptcha tidak tersedia.');
        }
        var token;
        try {
            token = await solveCaptcha(verification.siteKey, pageUrl);
        } catch (e) {
            throw pluginError('CAPTCHA_FAILED', 'Verifikasi Turnstile gagal: ' + String(e && e.message ? e.message : e));
        }
        if (!token) throw pluginError('CAPTCHA_FAILED', 'Verifikasi Turnstile tidak menghasilkan token.');
        return token;
    }

    async function openSession(contentType, contentId, pageUrl, jar) {
        var hdrs = headers({ 'Content-Type': 'application/json' });
        var info = await fetchPlayInfo(contentType, contentId, jar, hdrs);

        var waitMs = Math.max(0, toMs(info.unlockAt) - toMs(info.serverNow || Date.now()));
        if (waitMs > 0) await sleep(waitMs + 500);

        var token = await solveVerification(info, pageUrl);

        var last = null;
        for (var attempt = 0; attempt < 2; attempt++) {
            last = await claimSession(info.gateToken, token, jar);
            if (last.data && last.data.claim) return { claim: last.data, info: info };
            if (attempt === 0) await sleep(1200);
        }
        throw pluginError('VERIFICATION_REJECTED',
            'Server menolak verifikasi pemutaran: ' + describeResponse(last && last.res));
    }

    async function loadStreams(url, cb) {
        try {
            var parsed;
            try { parsed = JSON.parse(url); } catch (e) { parsed = null; }
            if (!parsed || !parsed.id) return cb(fail('INVALID_EPISODE', 'URL episode Idlix tidak valid.'));

            var contentType = parsed.type === 'episode' ? 'episode' : 'movie';
            var pageUrl = parsed.pageUrl || (BASE + '/');
            var jar = {};

            var opened = null;
            var lastErr = null;
            for (var attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
                try {
                    opened = await openSession(contentType, parsed.id, pageUrl, jar);
                    break;
                } catch (e) {
                    lastErr = e;
                    if (attempt < MAX_ATTEMPTS) {
                        console.error('Idlix: verifikasi percobaan ' + attempt + ' gagal (' +
                            (e && e.errorCode ? e.errorCode : 'ERROR') + '). Mengulang dengan verifikasi baru.');
                    }
                }
            }
            if (!opened) {
                return cb(fail(
                    (lastErr && lastErr.errorCode) || 'CLAIM_FAILED',
                    (lastErr && lastErr.message) || 'Gagal membuat sesi pemutaran Idlix.'
                ));
            }

            var claim = opened.claim;
            var info = opened.info;

            var redeemHeaders = headers({ 'Content-Type': 'application/json' });
            var cookie = cookieHeader(jar);
            if (cookie) redeemHeaders['Cookie'] = cookie;

            var redeemRes = await http_post(
                apiUrl(claim.redeemUrl || '/watch/session/redeem'),
                redeemHeaders,
                JSON.stringify({ claim: claim.claim, mode: 'browser' })
            );
            var redeem = parseJSON(redeemRes);
            if (!redeem || !redeem.url) {
                return cb(fail('REDEEM_FAILED', 'Gagal membuka stream Idlix: ' + describeResponse(redeemRes)));
            }

            var subtitles = (redeem.subtitles || []).map(function (s) {
                var subUrl = absUrl(s.path || s.url);
                if (!subUrl) return null;
                return {
                    url: magicProxy(subUrl, STREAM_HEADERS),
                    label: s.label || s.lang || 'Subtitle',
                    lang: s.lang || 'und'
                };
            }).filter(function (s) { return !!s; });

            var quality = info.maxHeight ? String(info.maxHeight) + 'p' : 'Auto';
            cb({
                success: true,
                data: [new StreamResult({
                    url:       magicProxy(redeem.url, STREAM_HEADERS),
                    quality:   quality,
                    source:    'Idlix',
                    headers:   STREAM_HEADERS,
                    subtitles: subtitles.length ? subtitles : undefined
                })]
            });
        } catch (e) {
            cb(fail('STREAM_ERROR', String(e && e.message ? e.message : e)));
        }
    }

    // ─── Expose ───────────────────────────────────────────────────────────────
    globalThis.getHome = getHome;
    globalThis.search = search;
    globalThis.load = load;
    globalThis.loadStreams = loadStreams;

})();