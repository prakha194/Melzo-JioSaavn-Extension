/* Melzo — JioSaavn
 * Audio and download source for Melzo, straight from JioSaavn's own API.
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * No proxy, no worker: the extension calls www.jiosaavn.com itself and decrypts the media
 * address the API returns (DES/ECB, the key JioSaavn's own clients use). Only the song the app
 * asked for is answered, and only when the title, the singer and the length all agree.
 */
(function () {
    'use strict';

    var API = 'https://www.jiosaavn.com/api.php';
    var DES_KEY = '38346591';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
        'Chrome/134.0.0.0 Safari/537.36';
    var HEADERS = {
        'User-Agent': UA,
        Accept: 'application/json',
        'Accept-Language': 'en-IN,en;q=0.9',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://www.jiosaavn.com/',
        Origin: 'https://www.jiosaavn.com'
    };
    var PAGE_SIZE = 40;
    var MAX_QUERIES = 3;
    var MAX_CALLS = 3;
    var CACHE_MS = 600000;
    var MISS_MS = 90000;
    var CACHE_MAX = 24;
    var AUDIO_BUDGET = 12500;
    var DOWNLOAD_BUDGET = 22000;

    var MESSAGES = {
        'not-found': 'No JioSaavn song matched this track',
        'no-audio': 'JioSaavn had no playable file for this song',
        'api-failed': 'Could not reach JioSaavn'
    };
    function T(id) { return MESSAGES[id] || id; }
    function log(text) { try { myspoti.log(text); } catch (e) {} }

    // Words that mark a different recording for certain.
    var HARD = ['lofi', 'lo fi', 'slowed', 'reverb', 'remix', 'nightcore', 'sped up', 'speed up',
        'mashup', 'medley', 'tribute', 'karaoke', 'jhankar', '8d', 'instrumental', 'cover',
        'female version', 'male version', 'sad version'];
    // A different take of the same song: a mismatch costs points, it does not refuse.
    var SOFT = ['acoustic', 'unplugged', 'live', 'reprise', 'demo'];

    // ---------------------------------------------------------------- text

    var PUNCT = /[!"#$%&'()*+,\-.\/:;<=>?@\[\\\]^_`{|}~]/g;
    var ACCENTS = /[\u0300-\u036f]/g;

    function trim(s) { return String(s).replace(/^\s+|\s+$/g, ''); }

    function norm(value) {
        var s = String(value === null || value === undefined ? '' : value);
        if (typeof s.normalize === 'function') { try { s = s.normalize('NFKD'); } catch (e) {} }
        s = s.replace(ACCENTS, '').toLowerCase();
        s = s.replace(/&/g, ' and ');
        s = s.replace(/[\u2018\u2019\u02bc\u00b4]/g, "'");
        s = s.replace(PUNCT, ' ');
        return trim(s.replace(/\s+/g, ' '));
    }
    function squash(value) { return norm(value).replace(/\s+/g, ''); }
    function loose(value) { return norm(value).replace(/(.)\1+/g, '$1'); }

    // "A.R. Rahman" is "A R Rahman"; "Pritam" starts "Pritam Chakraborty"; "Malik" is not "Hamza Malik".
    function sameName(a, b) {
        var x = norm(a), y = norm(b);
        if (!x || !y) return false;
        if (x === y) return true;
        if (squash(a) === squash(b)) return true;
        var short = x.length <= y.length ? x : y, long = x.length <= y.length ? y : x;
        return long.indexOf(short + ' ') === 0;
    }

    function list(value) {
        if (value === null || value === undefined) return [];
        return Object.prototype.toString.call(value) === '[object Array]' ? value : [value];
    }

    var NOISE = ['full song', 'full video', 'video song', 'official video', 'official music video',
        'lyrical video', 'lyric video', 'with lyrics', 'lyrical', 'lyrics', 'audio song',
        'audio', 'video', 'song'];

    function cleanTitle(value) {
        var s = String(value === null || value === undefined ? '' : value);
        s = s.replace(/[\(\[]\s*[^\)\]]*[\)\]]/g, ' ');
        s = s.replace(/\s+[-\u2013\u2014]\s+.*$/, ' ');
        s = s.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ' ');
        s = norm(s);
        for (var i = 0; i < NOISE.length; i++) {
            var tail = ' ' + NOISE[i];
            if (s.length > tail.length && s.slice(-tail.length) === tail) s = trim(s.slice(0, -tail.length));
        }
        return s;
    }

    function clock(seconds) {
        var s = Math.round(Number(seconds) || 0);
        return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
    }
    // ---------------------------------------------------------------- DES (JioSaavn's media address)

    var PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
    var PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
    var SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
    var IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
    var FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
    var EXP = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
    var PERM = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
    var SBOX = [
     [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
     [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
     [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
     [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
     [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
     [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
     [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
     [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]
    ];

    function toBits(bytes) {
        var out = [];
        for (var i = 0; i < bytes.length; i++) for (var b = 7; b >= 0; b--) out.push((bytes[i] >> b) & 1);
        return out;
    }
    function toBytes(bitsArr) {
        var out = [];
        for (var i = 0; i < bitsArr.length; i += 8) {
            var v = 0;
            for (var j = 0; j < 8; j++) v = (v << 1) | bitsArr[i + j];
            out.push(v);
        }
        return out;
    }
    function permute(input, table) {
        var out = [];
        for (var i = 0; i < table.length; i++) out.push(input[table[i] - 1]);
        return out;
    }
    function rotl(a, n) { return a.slice(n).concat(a.slice(0, n)); }
    function subkeys(keyBytes) {
        var k = permute(toBits(keyBytes), PC1), c = k.slice(0, 28), d = k.slice(28), out = [];
        for (var i = 0; i < 16; i++) {
            c = rotl(c, SHIFTS[i]); d = rotl(d, SHIFTS[i]);
            out.push(permute(c.concat(d), PC2));
        }
        return out;
    }
    function feistel(r, k) {
        var x = permute(r, EXP), s = [];
        for (var i = 0; i < 48; i++) x[i] = x[i] ^ k[i];
        for (var b = 0; b < 8; b++) {
            var chunk = x.slice(b * 6, b * 6 + 6);
            var row = (chunk[0] << 1) | chunk[5];
            var col = (chunk[1] << 3) | (chunk[2] << 2) | (chunk[3] << 1) | chunk[4];
            var v = SBOX[b][row * 16 + col];
            s.push((v >> 3) & 1, (v >> 2) & 1, (v >> 1) & 1, v & 1);
        }
        return permute(s, PERM);
    }
    function desBlock(block, keys) {
        var b = permute(toBits(block), IP), l = b.slice(0, 32), r = b.slice(32);
        for (var i = 15; i >= 0; i--) {
            var t = r;
            r = l.map(function (v, j) { return v ^ feistel(t, keys[i])[j]; });
            l = t;
        }
        return toBytes(permute(r.concat(l), FP));
    }
    function base64Bytes(s) {
        var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        var out = [], buf = 0, bits = 0;
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            if (c === '=') break;
            var v = A.indexOf(c);
            if (v < 0) continue;
            buf = (buf << 6) | v; bits += 6;
            if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xff); }
        }
        return out;
    }
    function desDecrypt(text) {
        if (!text) return '';
        var keys = subkeys(DES_KEY.split('').map(function (c) { return c.charCodeAt(0); }));
        var data = base64Bytes(text), out = [];
        for (var i = 0; i + 8 <= data.length; i += 8) out = out.concat(desBlock(data.slice(i, i + 8), keys));
        var pad = out[out.length - 1];
        if (pad >= 1 && pad <= 8) out = out.slice(0, out.length - pad);
        var url = '';
        for (var j = 0; j < out.length; j++) url += String.fromCharCode(out[j]);
        return trim(url).replace(/^http:\/\//, 'https://');
    }

    // ---------------------------------------------------------------- JioSaavn

    function get(url, timeout) {
        var r = myspoti.http.get(url, { timeout: timeout, headers: HEADERS });
        if (!r || !r.ok) return null;
        try { return r.json(); } catch (e) { return null; }
    }

    function searchSongs(query, timeout) {
        var body = get(API + '?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=wap6dot0&q=' +
            encodeURIComponent(query) + '&p=1&n=' + PAGE_SIZE, timeout);
        if (!body) return [];
        var results = body.results;
        if (results && results.results) results = results.results;
        return list(results).filter(function (s) { return s && s.id; });
    }

    function detailsOf(id, timeout) {
        var body = get(API + '?__call=song.getDetails&_format=json&_marker=0&api_version=4&ctx=android&pids=' +
            encodeURIComponent(id), timeout);
        if (!body) return null;
        if (body[id]) return body[id];
        var songs = body.songs;
        if (songs && songs[id]) return songs[id];
        var keys = Object.keys(body);
        for (var i = 0; i < keys.length; i++) {
            var v = body[keys[i]];
            if (v && typeof v === 'object' && (v.more_info || v.encrypted_media_url)) return v;
        }
        return null;
    }

    function info(song) { return (song && song.more_info) || {}; }
    function titleOf(song) { return song.title || song.song || ''; }
    function albumOf(song) { return info(song).album || song.album || ''; }
    function durationOf(song) {
        var d = Number(info(song).duration || song.duration || 0);
        return d > 0 ? d : 0;
    }
    function has320(song) {
        var v = info(song)['320kbps'] || song['320kbps'];
        return String(v).toLowerCase() === 'true';
    }
    function artistNames(song) {
        var out = [], map = info(song).artistMap || {};
        list(map.primary_artists).concat(list(map.featured_artists)).forEach(function (a) {
            if (a && a.name) out.push(String(a.name));
        });
        list(info(song).primary_artists).concat(list(info(song).singers)).forEach(function (v) {
            String(v || '').split(',').forEach(function (name) { if (trim(name)) out.push(trim(name)); });
        });
        return out;
    }

    // ---------------------------------------------------------------- matching

    function strict() {
        try {
            var v = myspoti.settings.get('strict');
            return v === undefined || v === null ? true : !!v;
        } catch (e) { return true; }
    }

    // Whether one of the song's own artists is in the candidate's credits.
    function artistHit(song, track) {
        var wanted = [], names = artistNames(song);
        list(track.artists).concat([track.artist]).forEach(function (name) { if (name) wanted.push(name); });
        for (var i = 0; i < wanted.length; i++) {
            for (var j = 0; j < names.length; j++) {
                if (sameName(wanted[i], names[j])) return true;
            }
        }
        return false;
    }

    // null: not this song. Otherwise a number: higher is a better match.
    function score(song, track) {
        var have = cleanTitle(titleOf(song)), want = cleanTitle(track.title);
        var haveFull = norm(titleOf(song)), wantFull = norm(track.title);
        if (!want || !have) return null;

        for (var v = 0; v < HARD.length; v++) {
            if ((haveFull.indexOf(HARD[v]) >= 0) !== (wantFull.indexOf(HARD[v]) >= 0)) return null;
        }
        var soft = 0;
        for (var w = 0; w < SOFT.length; w++) {
            if ((haveFull.indexOf(SOFT[w]) >= 0) !== (wantFull.indexOf(SOFT[w]) >= 0)) soft = -15;
        }

        var title;
        if (have === want || loose(have) === loose(want)) title = 100;
        else if (!strict() && (have.indexOf(want) === 0 || want.indexOf(have) === 0)) title = 70;
        else return null;

        // The singer is the proof: JioSaavn holds many songs under one title by other artists.
        if (!artistHit(song, track)) return null;

        var album = 0;
        if (track.album && albumOf(song) && cleanTitle(albumOf(song)) === cleanTitle(track.album)) album = 20;

        var seconds = durationOf(song), length = 0, gap = -1;
        if (track.durationMs > 0 && seconds > 0) {
            gap = Math.abs(seconds * 1000 - track.durationMs);
            if (gap > 30000) return null;
            if (gap <= 3000) length = 30;
            else if (gap <= 7000) length = 16;
            else if (gap <= 12000) length = 4;
        }

        var plays = Number(song.play_count || 0);
        var popularity = plays > 0 ? Math.min(6, Math.floor(Math.log(plays) / Math.LN10)) : 0;

        return title + 40 + length + album + popularity + soft;
    }

    function queriesFor(track) {
        var out = [], seen = {};
        function add(q) {
            q = trim(String(q || '').replace(/\s+/g, ' '));
            if (q.length < 2 || q.length > 120) return;
            var key = squash(q);
            if (!key || seen[key]) return;
            seen[key] = true;
            out.push(q);
        }
        var artists = list(track.artists);
        var first = artists[0] || track.artist || '';
        var bare = String(track.title || '')
            .replace(/[\(\[]\s*[^\)\]]*[\)\]]/g, ' ')
            .replace(/\s+[-\u2013\u2014]\s+.*$/, ' ');
        add(bare + ' ' + first);
        add(bare);
        add(bare + ' ' + (track.album || ''));
        return out.slice(0, MAX_QUERIES);
    }

    // ---------------------------------------------------------------- the file

    var ORDER = {
        '320 kbps': [320, 160, 96],
        '160 kbps': [160, 96, 320],
        '96 kbps': [96, 160, 320]
    };
    function qualityKbps() {
        var q = '';
        try { q = String(myspoti.settings.get('quality') || ''); } catch (e) {}
        return ORDER[q] || ORDER['320 kbps'];
    }

    // The decrypted address carries its bitrate in the name; swap it for the one asked.
    function rendition(url, kbps, supports320) {
        var target = kbps === 320 && !supports320 ? 160 : kbps;
        var out = String(url || '');
        if (!/^https:\/\/[^\/?#@\\]+\.saavncdn\.com\//.test(out)) return '';
        var m = /_(12|48|96|160|320)\.(mp4|aac|mp3)(?=[?#]|$)/i.exec(out);
        if (!m) return out;
        return out.replace(m[0], '_' + target + '.' + m[2]);
    }

    function probe(file, timeout) {
        var r, address = file.url;
        for (var hop = 0; hop < 2; hop++) {
            try {
                r = myspoti.http.request({
                    url: address, method: 'GET',
                    headers: { 'User-Agent': UA, Referer: 'https://www.jiosaavn.com/', Range: 'bytes=0-1' },
                    timeout: timeout
                });
            } catch (e) {
                return true;
            }
            if (!r || r.error) return true;
            var next = String((r.headers || {}).location || '');
            if (r.status >= 300 && r.status < 400 && /^https:\/\/[^\/?#@\\]+\.saavncdn\.com\//.test(next)) {
                address = next;
                continue;
            }
            break;
        }
        if (!r || r.status !== 200 && r.status !== 206) return false;
        var headers = r.headers || {};
        var type = String(headers['content-type'] || '');
        if (type && !/^(audio|video)\//i.test(type)) return false;
        var total = /\/(\d+)\s*$/.exec(String(headers['content-range'] || ''));
        if (total) file.size = Number(total[1]);
        else if (r.status === 200 && headers['content-length']) file.size = Number(headers['content-length']);
        file.url = address;
        log('file ' + r.status + ' ' + (type || 'untyped') + ' ' + (file.size ? Math.round(file.size / 1024) + ' KB' : 'size unknown'));
        return true;
    }

    function secondsOf(file) {
        if (!file || !file.size || !file.kbps) return -1;
        return file.size * 8 / (file.kbps * 1000);
    }
    function sameLengthFile(file, track) {
        var seconds = secondsOf(file);
        if (seconds < 0 || !(track.durationMs > 0)) return true;
        var gap = Math.abs(seconds * 1000 - track.durationMs);
        return gap <= Math.max(30000, track.durationMs * 0.2);
    }

    // ---------------------------------------------------------------- cache

    var cache = [], misses = {};
    function cacheKey(track) {
        return String(track.uri || track.id || '') + '|' + norm(track.title) + '|' + norm(track.artist);
    }
    function cached(track) {
        var key = cacheKey(track), now = Date.now();
        for (var i = 0; i < cache.length; i++) {
            if (cache[i].key === key && now - cache[i].at < CACHE_MS) return cache[i].value;
        }
        return null;
    }
    function remember(track, value) {
        cache.push({ key: cacheKey(track), at: Date.now(), value: value });
        while (cache.length > CACHE_MAX) cache.shift();
    }
    function recentMiss(track) {
        var at = misses[cacheKey(track)];
        return at && Date.now() - at < MISS_MS;
    }
    function rememberMiss(track) { misses[cacheKey(track)] = Date.now(); }

    // ---------------------------------------------------------------- resolving

    function resolve(track, budget) {
        if (!track || !track.title) return null;
        log('asked: ' + track.title + (track.artist ? ' — ' + track.artist : '') +
            (track.album ? ' · ' + track.album : ' · no album') +
            (track.durationMs > 0 ? ' · ' + clock(track.durationMs / 1000) : ' · no length'));

        var hit = cached(track);
        if (hit) return hit;
        if (recentMiss(track)) {
            log('no JioSaavn song for ' + track.title + ' (asked a moment ago)');
            return null;
        }

        var end = Date.now() + budget;
        function left() { return end - Date.now(); }

        var queries = queriesFor(track), ranked = [], tried = {}, calls = 0, best = 0, done = false, askedAt = 0;
        function offer(song, value) {
            if (value === null || !song || !song.id) return;
            for (var i = 0; i < ranked.length; i++) if (ranked[i].song.id === song.id) return;
            ranked.push({ song: song, score: value });
            ranked.sort(function (a, b) { return b.score - a.score; });
            if (ranked.length > 4) ranked.pop();
            if (value > best) best = value;
        }

        for (var q = 0; q < queries.length && !done; q++) {
            if (left() < 4000 || calls >= MAX_CALLS) break;
            var songs;
            try {
                calls++;
                askedAt = Date.now();
                songs = searchSongs(queries[q], Math.min(calls === 1 ? 7000 : 4000, Math.max(2000, left() - 3000)));
            } catch (e) {
                log(T('api-failed') + ': ' + (e.message || e));
                break;
            }
            log('search "' + queries[q] + '": ' + songs.length + ' songs in ' + (Date.now() - askedAt) + ' ms');
            for (var s = 0; s < songs.length; s++) offer(songs[s], score(songs[s], track));
            if (best >= 150) done = true;
        }

        if (!ranked.length) {
            log(T('not-found') + (track.title ? ': ' + track.title : '') +
                (track.artist ? ' (no JioSaavn entry credits ' + track.artist + ')' : ''));
            rememberMiss(track);
            return null;
        }

        var answer = null;
        for (var c = 0; c < ranked.length && !answer; c++) {
            var candidate = ranked[c].song;
            if (left() < 1500) break;
            var enc = info(candidate).encrypted_media_url || candidate.encrypted_media_url || '';
            if (!enc && left() > 2500) {
                var more = detailsOf(candidate.id, Math.min(3000, Math.max(1200, left() - 1000)));
                if (more) {
                    candidate = more;
                    enc = info(more).encrypted_media_url || '';
                }
            }
            if (!enc) continue;
            var files = [];
            var q2 = qualityKbps();
            for (var k = 0; k < q2.length && files.length < 3; k++) {
                var url = rendition(desDecrypt(enc), q2[k], has320(candidate));
                if (url) files.push({ url: url, kbps: q2[k], size: 0 });
            }
            var usable = [];
            for (var f = 0; f < files.length; f++) {
                if (left() < 1200) break;
                if (!probe(files[f], Math.min(4000, Math.max(1200, left())))) continue;
                if (!sameLengthFile(files[f], track)) {
                    log('file of ' + titleOf(candidate) + ' is ' + clock(secondsOf(files[f])) +
                        ', not ' + clock(track.durationMs / 1000) + ': another recording');
                    continue;
                }
                usable.push(files[f]);
            }
            if (usable.length) answer = { song: candidate, files: usable };
        }

        if (!answer) {
            log(T('no-audio') + ': ' + track.title);
            rememberMiss(track);
            return null;
        }
        remember(track, answer);
        log('playing ' + titleOf(answer.song) + ' · ' + clock(durationOf(answer.song)) +
            (albumOf(answer.song) ? ' · ' + albumOf(answer.song) : '') +
            ' · AAC ' + answer.files[0].kbps + ' kbps');
        return answer;
    }

    // ---------------------------------------------------------------- hooks

    var audioTries = {};

    myspoti.provide('audio-source', function (track) {
        var answer;
        try { answer = resolve(track, AUDIO_BUDGET); }
        catch (e) { log(T('api-failed') + ': ' + (e.message || e)); return null; }
        if (!answer) return null;
        var key = cacheKey(track), tries = audioTries[key] || 0;
        audioTries[key] = tries + 1;
        var file = answer.files[tries % answer.files.length];
        if (tries) log('retry ' + tries + ': AAC ' + file.kbps + ' kbps');
        return {
            url: file.url,
            headers: { 'User-Agent': UA, Referer: 'https://www.jiosaavn.com/' },
            mimeType: 'audio/mp4',
            durationMs: track.durationMs,
            expiresInMs: 600000,
            source: 'JioSaavn · AAC ' + file.kbps + ' kbps'
        };
    });

    myspoti.provide('download-source', function (track) {
        var answer;
        try { answer = resolve(track, DOWNLOAD_BUDGET); }
        catch (e) { log(T('api-failed') + ': ' + (e.message || e)); return []; }
        if (!answer) return [];
        var out = [];
        for (var i = 0; i < answer.files.length && out.length < 3; i++) {
            var file = answer.files[i], entry = {
                url: file.url, format: 'm4a',
                headers: { 'User-Agent': UA, Referer: 'https://www.jiosaavn.com/' },
                provider: 'JioSaavn (AAC ' + file.kbps + ' kbps)',
                isrcMatched: false
            };
            if (file.size) entry.sizeHint = file.size;
            out.push(entry);
        }
        return out;
    });

    // Always live: Melzo never sets the extension aside over one bad answer.
    myspoti.provide('status', function () {
        try {
            var r = myspoti.http.get(API + '?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=wap6dot0&q=a&p=1&n=1',
                { timeout: 2500, headers: HEADERS });
            return { live: true, detail: r && r.ok ? 'JioSaavn answers' : 'JioSaavn answered HTTP ' + (r ? r.status : '?') };
        } catch (e) {
            return { live: true, detail: 'JioSaavn is slow right now' };
        }
    });

    log('JioSaavn ready' + (myspoti.extension && myspoti.extension.version ? ' ' + myspoti.extension.version : ''));

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { desDecrypt: desDecrypt, score: score, queriesFor: queriesFor, rendition: rendition, cleanTitle: cleanTitle };
    }
}());
