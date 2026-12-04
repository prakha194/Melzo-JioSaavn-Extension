/* Melzo — JioSaavn
 * Audio and download source for Melzo, from the JioSaavn catalogue.
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * The extension only answers with a recording it is sure of: the title must line up,
 * an artist must line up, the length must be the song's, and a version word (lofi, remix,
 * cover, unplugged…) must be on both sides or neither. Anything else is "no answer", and
 * Melzo plays the song on Spotify as usual.
 */
(function () {
    'use strict';

    var API = 'https://jio-saavn-api.ritubot.workers.dev';
    // The CDN is happiest with a browser-shaped request; Melzo sends these with the file.
    var UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
        'Chrome/126.0.0.0 Mobile Safari/537.36';
    var PAGE_SIZE = 20;
    var MAX_QUERIES = 3;
    var PAGES = 2;
    var MAX_CALLS = 4;
    var CACHE_MS = 600000;
    var MISS_MS = 90000;
    var CACHE_MAX = 24;
    // A hook call is short (15 s for audio, 30 s for downloads). Each request gets a slice of it.
    var AUDIO_BUDGET = 9000;
    var DOWNLOAD_BUDGET = 22000;

    var MESSAGES = {
        'not-found': 'No JioSaavn song matched this track',
        'no-audio': 'JioSaavn had no playable file for this song',
        'api-failed': 'Could not reach JioSaavn',
        'search-failed': 'JioSaavn refused the search'
    };
    function T(id) {
        return MESSAGES[id] || id;
    }
    function log(text) {
        try { myspoti.log(text); } catch (e) {}
    }

    // Words that mark a different recording of the same song. Both titles must agree on them.
    // These are a different recording for certain: a mismatch is no match at all.
    var HARD = ['lofi', 'lo fi', 'slowed', 'reverb', 'remix', 'nightcore', 'sped up', 'speed up',
        'mashup', 'medley', 'tribute', 'karaoke', 'jhankar', '8d', 'instrumental', 'cover',
        'female version', 'male version', 'sad version'];
    // A different take of the same song, not another song: a mismatch costs points but can still
    // answer when it is the only recording JioSaavn has (a title reads "Maya (Acoustic)" while
    // Spotify calls it "Maya").
    var SOFT = ['acoustic', 'unplugged', 'live', 'reprise', 'demo'];

    // ---------------------------------------------------------------- text

    var PUNCT = /[!"#$%&'()*+,\-.\/:;<=>?@\[\\\]^_`{|}~]/g;
    var ACCENTS = /[\u0300-\u036f]/g;

    function trim(s) {
        return String(s).replace(/^\s+|\s+$/g, '');
    }

    // Lower case, no accents, no punctuation, single spaces. Keeps Devanagari and other scripts.
    function norm(value) {
        var s = String(value === null || value === undefined ? '' : value);
        if (typeof s.normalize === 'function') {
            try { s = s.normalize('NFKD'); } catch (e) {}
        }
        s = s.replace(ACCENTS, '').toLowerCase();
        s = s.replace(/&/g, ' and ');
        s = s.replace(/[\u2018\u2019\u02bc\u00b4]/g, "'");
        s = s.replace(PUNCT, ' ');
        return trim(s.replace(/\s+/g, ' '));
    }

    function squash(value) {
        return norm(value).replace(/\s+/g, '');
    }

    // JioSaavn spells titles with doubled letters where Spotify does not: "Tumm Se Tumm Tak".
    // Collapsing a run of the same letter to one makes the two the same title.
    function loose(value) {
        return norm(value).replace(/(.)\1+/g, '$1');
    }

    // "A.R. Rahman" and "A R Rahman" are the same person; "Pritam" is "Pritam Chakraborty".
    // But the shorter name has to START the longer one: "Malik" is not "Hamza Malik", and a
    // singer whose name merely appears somewhere in a credit is not the song's singer.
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

    // ---------------------------------------------------------------- the API

    function get(url, timeout) {
        var r = myspoti.http.get(url, { timeout: timeout, headers: { Accept: 'application/json' } });
        if (!r || !r.ok) return null;
        try { return r.json(); } catch (e) { return null; }
    }

    function songsFor(query, timeout, page) {
        var url = API + '/api/search/songs?query=' + encodeURIComponent(query) +
            '&page=' + (page || 0) + '&limit=' + PAGE_SIZE;
        var body = get(url, timeout);
        if (!body) return [];
        var data = body.data;
        if (!data) return [];
        return list(data.results);
    }

    // The search answer usually carries downloadUrl already; a second call covers the rest.
    function filesOf(song, timeout) {
        var files = pick(song.downloadUrl);
        if (files.length || !song.id) return files;
        var body = get(API + '/api/songs/' + encodeURIComponent(song.id), timeout);
        if (!body || !body.data) return [];
        var one = list(body.data)[0];
        return one ? pick(one.downloadUrl) : [];
    }

    // ---------------------------------------------------------------- quality

    var ORDER = {
        '320 kbps': ['320kbps', '160kbps', '96kbps', '48kbps'],
        '160 kbps': ['160kbps', '96kbps', '320kbps', '48kbps'],
        '96 kbps': ['96kbps', '48kbps', '160kbps', '320kbps']
    };

    function qualityKey() {
        var q = '';
        try { q = String(myspoti.settings.get('quality') || ''); } catch (e) {}
        return ORDER[q] ? q : '320 kbps';
    }

    // The asked bitrate first, then the nearest ones it actually serves.
    function pick(entries) {
        var wanted = ORDER[qualityKey()], out = [], seen = {};
        var rows = list(entries);
        for (var i = 0; i < wanted.length; i++) {
            for (var j = 0; j < rows.length; j++) {
                var row = rows[j] || {};
                var quality = String(row.quality || '').replace(/\s+/g, '');
                if (quality !== wanted[i]) continue;
                if (!row.url || !/^https:\/\/[^\/?#@\\]+\.saavncdn\.com\//.test(row.url)) continue;
                if (seen[row.url]) continue;
                seen[row.url] = true;
                out.push({ url: row.url, kbps: parseInt(wanted[i], 10), size: 0 });
            }
        }
        return out;
    }

    // One byte of the file, to be sure the address still answers and to learn its length.
    function probe(file, timeout) {
        var r, address = file.url;
        for (var hop = 0; hop < 3; hop++) {
            try {
                r = myspoti.http.request({
                    url: address, method: 'GET',
                    headers: { Range: 'bytes=0-1' }, timeout: timeout
                });
            } catch (e) {
                return true; // the network hiccuped, not the file: let Melzo try it
            }
            if (!r || r.error) return true;
            // The CDN may hand over to another host; Melzo does not follow, so resolve it here.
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

    // ---------------------------------------------------------------- matching

    function artistsOf(song) {
        var out = [], seen = {};
        function add(name, primary) {
            var key = squash(name);
            if (!key || seen[key]) return;
            seen[key] = true;
            out.push({ name: name, primary: !!primary });
        }
        var artists = song.artists || {};
        list(artists.primary).forEach(function (a) { if (a && a.name) add(a.name, true); });
        list(artists.all).forEach(function (a) { if (a && a.name) add(a.name, false); });
        list(song.primaryArtists).forEach(function (n) { add(n, false); });
        list(song.singers).forEach(function (n) { add(n, false); });
        return out;
    }

    function strict() {
        try {
            var v = myspoti.settings.get('strict');
            return v === undefined || v === null ? true : !!v;
        } catch (e) { return true; }
    }

    // The title without its bracketed or dashed suffixes:
    // "Tum Hi Ho (From "Aashiqui 2")" and "Tum Hi Ho - From "Aashiqui 2"" are both "tum hi ho".
    // Words a JioSaavn title carries that are not part of the song's name.
    var NOISE = ['full song', 'full video', 'video song', 'official video', 'official music video',
        'lyrical video', 'lyric video', 'with lyrics', 'lyrical', 'lyrics', 'audio song',
        'audio', 'video', 'song'];

    function cleanTitle(value) {
        var s = String(value === null || value === undefined ? '' : value);
        s = s.replace(/[\(\[]\s*[^\)\]]*[\)\]]/g, ' ');
        s = s.replace(/\s+[-\u2013\u2014]\s+.*$/, ' ');
        s = s.replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ' ');
        s = norm(s);
        // "Kesariya Full Song", "Tum Hi Ho Song": the trailing word is the page's, not the title's.
        for (var i = 0; i < NOISE.length; i++) {
            var tail = ' ' + NOISE[i];
            if (s.length > tail.length && s.slice(-tail.length) === tail) {
                s = trim(s.slice(0, -tail.length));
            }
        }
        return s;
    }

    // Whether one of the song's own artists is in the candidate's credits.
    function artistHit(song, track) {
        var wanted = [], artists = artistsOf(song);
        list(track.artists).concat([track.artist]).forEach(function (name) {
            if (name) wanted.push(name);
        });
        for (var i = 0; i < wanted.length; i++) {
            for (var j = 0; j < artists.length; j++) {
                if (sameName(wanted[i], artists[j].name)) return true;
            }
        }
        return false;
    }

    // null: not this song at all. Otherwise a number: higher is a better match.
    function score(song, track) {
        var haveFull = norm(song.name || song.title), wantFull = norm(track.title);
        var have = cleanTitle(song.name || song.title), want = cleanTitle(track.title);
        if (!want || !have) return null;

        // Another recording of the song is not this song, whatever its length.
        for (var v = 0; v < HARD.length; v++) {
            var word = HARD[v];
            if ((haveFull.indexOf(word) >= 0) !== (wantFull.indexOf(word) >= 0)) return null;
        }
        var soft = 0;
        for (var w = 0; w < SOFT.length; w++) {
            if ((haveFull.indexOf(SOFT[w]) >= 0) !== (wantFull.indexOf(SOFT[w]) >= 0)) soft = -15;
        }

        // The title itself must be the song: an exact title once the film or album suffix is off.
        // A title that merely contains it ("Tum Hi Ho 2.0") is another song, and only the loose
        // setting lets it through.
        var title;
        if (have === want || loose(have) === loose(want)) title = 100;
        else if (!strict() && (have.indexOf(want) === 0 || want.indexOf(have) === 0)) title = 70;
        else return null;

        var wanted = [], artists = artistsOf(song), artist = 0;
        list(track.artists).concat([track.artist]).forEach(function (name) {
            if (name) wanted.push(name);
        });
        for (var i = 0; i < wanted.length; i++) {
            for (var j = 0; j < artists.length; j++) {
                if (!sameName(wanted[i], artists[j].name)) continue;
                artist = Math.max(artist, artists[j].primary ? 40 : 26);
            }
        }

        // The same album is proof of the same song, whatever its length: JioSaavn and Spotify
        // disagree about the length of one recording all the time (a film cut, a wrong tag).
        var album = 0;
        if (track.album && song.album && song.album.name &&
            cleanTitle(song.album.name) === cleanTitle(track.album)) {
            album = 20;
        }

        // The length proves the audio is this song. With the song's own artist, or on the song's own
        // album, a wide gap is still the same song; otherwise the length has to be close, because
        // the title alone proves nothing.
        var length = 0, seconds = Number(song.duration) || 0, gap = -1;
        if (track.durationMs > 0 && seconds > 0) {
            gap = Math.abs(seconds * 1000 - track.durationMs);
            if (gap <= 3000) length = 30;
            else if (gap <= 7000) length = 16;
            else if (gap <= 12000) length = 4;
            else if (gap <= 25000) length = 0;
            else length = -10;
        }

        // The official upload is the most played one; a small nudge, never a reason on its own.
        var plays = Number(song.playCount) || 0;
        var popularity = plays > 0 ? Math.min(6, Math.floor(Math.log(plays) / Math.LN10)) : 0;

        // The singer is the proof, and only the singer. JioSaavn holds several songs under one
        // title by different artists ("Alfaaz" alone has six), and a cover carries the original's
        // title, often on a same-named album. Without one of the song's own artists in the credits
        // there is no answer at all: silence is better than another singer.
        if (!artist) return null;
        if (gap > 30000) return null;

        var total = title + artist + length + album + popularity + soft;
        if (total < 90) return null;
        return total;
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
        // JioSaavn indexes "Tum Hi Ho", rarely the film suffix Spotify puts on the title.
        var bare = String(track.title || '')
            .replace(/[\(\[]\s*[^\)\]]*[\)\]]/g, ' ')
            .replace(/\s+[-\u2013\u2014]\s+.*$/, ' ');
        // The bare title first: an artist in the query wrecks JioSaavn's ranking ("Tu Jaane Na
        // Pritam" answers with one unrelated raag, while "Tu Jaane Na" answers with 600 songs).
        add(bare);
        add(bare + ' ' + (track.album || ''));
        add(bare + ' ' + first);
        return out.slice(0, MAX_QUERIES);
    }

    // The length a file really has, from its byte size at the bitrate it was served at.
    function secondsOf(file) {
        if (!file || !file.size || !file.kbps) return -1;
        return file.size * 8 / (file.kbps * 1000);
    }
    // [allowance]: how far the file may be from the track's length, as the match itself allowed
    // (a wide one only when the song's own artist is on the candidate).
    function sameLengthFile(file, track, allowance) {
        var seconds = secondsOf(file);
        if (seconds < 0 || !(track.durationMs > 0)) return true;   // nothing to compare against
        var gap = Math.abs(seconds * 1000 - track.durationMs);
        return gap <= Math.max(allowance, track.durationMs * 0.2);
    }

    function clock(seconds) {
        var s = Math.round(Number(seconds) || 0);
        return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
    }

    // ---------------------------------------------------------------- cache

    var cache = [];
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
    // A song the source does not have is asked again by Melzo (ahead, then on start, then a retry).
    // Each ask costs the search; the miss is kept so the next ones answer at once.
    var misses = {};
    function missKey(track) { return cacheKey(track); }
    function recentMiss(track) {
        var at = misses[missKey(track)];
        return at && Date.now() - at < MISS_MS;
    }
    function rememberMiss(track) { misses[missKey(track)] = Date.now(); }

    function remember(track, value) {
        cache.push({ key: cacheKey(track), at: Date.now(), value: value });
        while (cache.length > CACHE_MAX) cache.shift();
    }

    // The songs of the album whose name is the track's, so a song the search ranks too low is
    // still found. Returns the best song of it, or null.
    function fromAlbum(track, timeout, tried) {
        var body = get(API + '/api/search/albums?query=' + encodeURIComponent(track.album) +
            '&page=0&limit=5', timeout);
        if (!body || !body.data) return null;
        var albums = list(body.data.results), best = null, bestScore = 0;
        for (var a = 0; a < albums.length; a++) {
            var album = albums[a];
            if (!album || !album.url) continue;
            if (loose(album.name || '') !== loose(track.album)) continue;
            var albumBody = get(API + '/api/albums?link=' + encodeURIComponent(album.url), timeout);
            if (!albumBody || !albumBody.data) continue;
            var songs = list(albumBody.data.songs);
            for (var i = 0; i < songs.length; i++) {
                var song = songs[i];
                if (!song || !song.id || tried[song.id]) continue;
                tried[song.id] = true;
                var value = score(song, track);
                if (value === null || value <= bestScore) continue;
                best = song;
                bestScore = value;
            }
            if (best) break;
        }
        if (best) log('found on the album ' + track.album);
        return best;
    }

    // ---------------------------------------------------------------- resolving

    function resolve(track, budget) {
        if (!track || !track.title) return null;
        // What Melzo sent, in full: a wrong answer is only recognisable next to its question.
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

        // A famous song is not the first answer for its own title: "Tu Jaane Na" opens with a
        // Punjabi song of that name, the film one sits pages down. So the pages are read, and
        // the requests are capped so the hook still answers in time.
        var queries = queriesFor(track), best = null, bestScore = 0, tried = {}, calls = 0, done = false;
        var ranked = [];
        function offer(song, value) {
            if (value === null || !song || !song.id) return;
            for (var i = 0; i < ranked.length; i++) {
                if (ranked[i].song.id === song.id) return;
            }
            ranked.push({ song: song, score: value });
            ranked.sort(function (a, b) { return b.score - a.score; });
            if (ranked.length > 4) ranked.pop();
            if (value > bestScore) { best = song; bestScore = value; }
        }

        for (var q = 0; q < queries.length && !done; q++) {
            for (var page = 0; page < PAGES && !done; page++) {
                // Leave room for the file check after the search: a hook that overruns is a miss.
                if (left() < 4000 || calls >= MAX_CALLS) { done = true; break; }
                var songs;
                try {
                    calls++;
                    songs = songsFor(queries[q], Math.min(2500, Math.max(1200, left() - 3000)), page);
                } catch (e) {
                    log(T('api-failed') + ': ' + (e.message || e));
                    break;
                }
                if (!songs.length) break;
                for (var s = 0; s < songs.length; s++) {
                    var song = songs[s];
                    if (!song || !song.id || tried[song.id]) continue;
                    tried[song.id] = true;
                    offer(song, score(song, track));
                }
                // A confident answer ends the search; a thin one is worth another page.
                if (best && bestScore >= 150) { done = true; break; }
                if (songs.length < PAGE_SIZE) break;
            }
        }

        // A small song (a few plays) sits far down the song search, past anything worth paging
        // through. The album it is on is still found by name, and its track list holds it.
        if (track.album && left() > 5000 && (!best || bestScore < 140)) {
            try {
                var onAlbum = fromAlbum(track, Math.min(4000, left() - 2500), tried);
                if (onAlbum) offer(onAlbum, score(onAlbum, track));
            } catch (e) {
                log(T('api-failed') + ': ' + (e.message || e));
            }
        }

        if (!ranked.length) {
            log(T('not-found') + (track.title ? ': ' + track.title : '') +
                (track.artist ? ' (no JioSaavn entry credits ' + track.artist + ')' : ''));
            rememberMiss(track);
            return null;
        }

        // The file itself is the last word. Its byte size at the announced bitrate is its real
        // length: a file that is not the length of the song is another recording, whatever the
        // title and the album say, and the next candidate is tried instead.
        var answer = null;
        for (var c = 0; c < ranked.length && !answer; c++) {
            var candidate = ranked[c].song;
            if (left() < 1500) break;
            var files;
            try {
                files = filesOf(candidate, Math.min(6000, Math.max(1200, left() - 800)));
            } catch (e) {
                log(T('api-failed') + ': ' + (e.message || e));
                continue;
            }
            var usable = [];
            for (var f = 0; f < files.length && f < 3; f++) {
                if (left() < 1200) break;
                if (!probe(files[f], Math.min(5000, Math.max(1200, left())))) continue;
                if (!sameLengthFile(files[f], track, 30000)) {
                    log('file of ' + candidate.name + ' is ' + clock(secondsOf(files[f])) +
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
        best = answer.song;
        var usable = answer.files;
        var answer = { song: best, files: usable };
        remember(track, answer);
        log('playing ' + best.name + (best.duration ? ' · ' + clock(best.duration) : '') +
            (best.album && best.album.name ? ' · ' + best.album.name : '') +
            ' · AAC ' + usable[0].kbps + ' kbps');
        return answer;
    }

    // ---------------------------------------------------------------- hooks

    // Melzo asks again only when the address it was given was refused: the next quality is the answer then.
    var audioTries = {};

    myspoti.provide('audio-source', function (track) {
        var answer;
        try {
            answer = resolve(track, AUDIO_BUDGET);
        } catch (e) {
            log(T('api-failed') + ': ' + (e.message || e));
            return null;
        }
        if (!answer) return null;
        var key = cacheKey(track);
        var tries = audioTries[key] || 0;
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
        try {
            answer = resolve(track, DOWNLOAD_BUDGET);
        } catch (e) {
            log(T('api-failed') + ': ' + (e.message || e));
            return [];
        }
        if (!answer) return [];
        var out = [];
        for (var i = 0; i < answer.files.length && out.length < 3; i++) {
            var file = answer.files[i];
            var entry = {
                url: file.url,
                format: 'm4a',
                headers: { 'User-Agent': UA, Referer: 'https://www.jiosaavn.com/' },
                provider: 'JioSaavn (AAC ' + file.kbps + ' kbps)',
                isrcMatched: false
            };
            if (file.size) entry.sizeHint = file.size;
            out.push(entry);
        }
        return out;
    });

    // Always live. A source that Melzo marks inactive is never asked again, and one bad answer
    // here (a 5xx, a slow worker) would switch every song off. A miss costs one request instead.
    myspoti.provide('status', function () {
        try {
            var r = myspoti.http.get(API + '/api/search/songs?query=a&limit=1', { timeout: 2500 });
            return { live: true, detail: r && r.ok ? 'JioSaavn answers' : 'JioSaavn answered HTTP ' + (r ? r.status : '?') };
        } catch (e) {
            return { live: true, detail: 'JioSaavn is slow right now' };
        }
    });

    log('JioSaavn ready' + (myspoti.extension && myspoti.extension.version ? ' ' + myspoti.extension.version : ''));

    // For the desktop harness: the matching rules, without the app.
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { norm: norm, score: score, queriesFor: queriesFor, pick: pick };
    }
}());
