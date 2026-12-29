// Prime Video 字幕メモ
// 再生中に画面に出た字幕の文字を、動画の時刻と一緒に溜めて、SRTかテキストで保存する。
// 読むのはページに表示された字幕の文字だけ。字幕ファイルの取得や通信はしない。
(() => {
    'use strict';
    if (window.__pvSubtitleMemo) return;
    window.__pvSubtitleMemo = true;

    const TAG = '[Prime Video 字幕メモ]';
    const CAPTION_SELECTOR = '.atvwebplayersdk-captions-text';
    const TITLE_SELECTOR = '.atvwebplayersdk-title-text';
    const SUBTITLE_SELECTOR = '.atvwebplayersdk-subtitle-text';
    const MAX_SPAN = 10; // 1つの字幕がこれより長く出ていたら、シークや一時停止とみなす
    const FALLBACK_SPAN = 3;
    const HIDE_AFTER_MS = 3000;

    // タイトルごとの記録: key -> { title, entries: [{ start, end, text }] }
    const books = new Map();
    let book = null;
    let current = null; // いま画面に出ている字幕 { start, text }
    let lastText = '';

    // ---------- 字幕と時刻を読む ----------

    function textOf(node) {
        if (node.nodeType === Node.TEXT_NODE) return node.data;
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const tag = node.tagName;
        if (tag === 'BR') return '\n';
        if (tag === 'RT' || tag === 'RP' || tag === 'SCRIPT' || tag === 'STYLE') return '';
        if (tag === 'RUBY') {
            let base = '';
            let reading = '';
            for (const child of node.childNodes) {
                if (child.nodeType === Node.ELEMENT_NODE && child.tagName === 'RT') reading += child.textContent;
                else base += textOf(child);
            }
            reading = reading.trim();
            return reading ? `${base}（${reading}）` : base;
        }
        let out = '';
        for (const child of node.childNodes) out += textOf(child);
        return out;
    }

    function readCaption() {
        const lines = [];
        for (const el of document.querySelectorAll(CAPTION_SELECTOR)) {
            for (const line of textOf(el).split('\n')) {
                const t = line.replace(/[ \t\u00a0]+/g, ' ').trim();
                if (t) lines.push(t);
            }
        }
        return lines.join('\n');
    }

    function findVideo() {
        let best = null;
        let bestScore = -1;
        for (const v of document.querySelectorAll('video')) {
            const r = v.getBoundingClientRect();
            const score = r.width * r.height + (v.paused ? 0 : 1e9);
            if (score > bestScore) { best = v; bestScore = score; }
        }
        return best;
    }

    function readTitle() {
        const pick = (sel) => {
            const el = document.querySelector(sel);
            return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
        };
        const title = pick(TITLE_SELECTOR);
        const sub = pick(SUBTITLE_SELECTOR);
        const joined = [title, sub].filter(Boolean).join(' ');
        return joined || document.title.replace(/\s+/g, ' ').trim() || 'Prime Video';
    }

    function bookFor(title) {
        if (!books.has(title)) books.set(title, { title, entries: [] });
        return books.get(title);
    }

    // ---------- 溜める ----------

    function closeCurrent(time) {
        if (!current || !book) return;
        let end = time;
        if (!(end >= current.start) || end - current.start > MAX_SPAN) end = current.start + FALLBACK_SPAN;
        const prev = book.entries[book.entries.length - 1];
        // 同じ文字が一瞬消えてまた出ただけなら、前のものを延ばす
        if (prev && prev.text === current.text && current.start - prev.end >= 0 && current.start - prev.end < 0.3) {
            prev.end = Math.max(prev.end, end);
        } else {
            book.entries.push({ start: current.start, end, text: current.text });
        }
        current = null;
    }

    function onCaptionMaybeChanged() {
        const text = readCaption();
        if (text === lastText) return;
        const video = findVideo();
        if (!video) return;
        const time = Number(video.currentTime) || 0;
        closeCurrent(time);
        lastText = text;
        if (!text) { refreshPanel(); return; }
        book = bookFor(readTitle());
        current = { start: time, text };
        refreshPanel();
    }

    let scheduled = false;
    const observer = new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        Promise.resolve().then(() => {
            scheduled = false;
            try { onCaptionMaybeChanged(); } catch (e) { console.warn(TAG, e); }
        });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

    // ---------- 書き出す ----------

    function cleanEntries(entries) {
        const sorted = entries.slice().sort((a, b) => a.start - b.start);
        const out = [];
        for (const e of sorted) {
            // 巻き戻して見直した部分は、同じ字幕が2回溜まるので1つにする
            const dup = out.some((k) => k.text === e.text && Math.abs(k.start - e.start) < 1);
            if (!dup) out.push({ ...e });
        }
        return out;
    }

    function stamp(sec, sep) {
        const ms = Math.max(0, Math.round(sec * 1000));
        const h = Math.floor(ms / 3600000);
        const m = Math.floor(ms / 60000) % 60;
        const s = Math.floor(ms / 1000) % 60;
        const pad = (n, w = 2) => String(n).padStart(w, '0');
        const base = `${pad(h)}:${pad(m)}:${pad(s)}`;
        return sep ? `${base}${sep}${pad(ms % 1000, 3)}` : base;
    }

    function toSrt(entries) {
        return entries.map((e, i) =>
            `${i + 1}\n${stamp(e.start, ',')} --> ${stamp(Math.max(e.end, e.start + 0.1), ',')}\n${e.text}\n`
        ).join('\n');
    }

    function toTxt(title, entries) {
        const head = `${title}\n（再生した範囲で画面に出た字幕。私的利用のためのメモ）\n\n`;
        return head + entries.map((e) => `[${stamp(e.start)}] ${e.text.replace(/\n/g, ' ')}`).join('\n') + '\n';
    }

    function fileName(title, ext) {
        const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
        return `${safe || 'Prime Video 字幕'}.${ext}`;
    }

    function snapshot() {
        // いま出ている字幕も、ここまでの分として含める
        const target = book || (books.size ? [...books.values()].pop() : null);
        if (!target) return null;
        const entries = target.entries.slice();
        if (current && target === book) {
            const video = findVideo();
            const t = video ? Number(video.currentTime) || 0 : current.start;
            let end = t;
            if (!(end >= current.start) || end - current.start > MAX_SPAN) end = current.start + FALLBACK_SPAN;
            entries.push({ start: current.start, end, text: current.text });
        }
        return { title: target.title, entries: cleanEntries(entries) };
    }

    function save(format) {
        const snap = snapshot();
        if (!snap || !snap.entries.length) { flash('まだ字幕が溜まっていません'); return; }
        const body = format === 'txt' ? toTxt(snap.title, snap.entries) : toSrt(snap.entries);
        const blob = new Blob(['\ufeff' + body], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName(snap.title, format === 'txt' ? 'txt' : 'srt');
        a.style.display = 'none';
        (document.body || document.documentElement).appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        flash(`${snap.entries.length}件を保存しました`);
    }

    function clearCurrentBook() {
        const target = book || (books.size ? [...books.values()].pop() : null);
        if (!target) return;
        if (!window.confirm(`「${target.title}」の溜めた字幕を消しますか？`)) return;
        target.entries.length = 0;
        current = null;
        lastText = '';
        refreshPanel();
    }

    // ---------- 画面のボタン ----------

    let panel = null;
    let label = null;
    let hideTimer = 0;
    let flashTimer = 0;

    function count() {
        const target = book;
        if (!target) return 0;
        return target.entries.length + (current ? 1 : 0);
    }

    function buildPanel() {
        panel = document.createElement('div');
        panel.id = 'pv-subtitle-memo';
        panel.setAttribute('style', [
            'position:fixed', 'top:136px', 'right:24px', 'z-index:2147483647',
            'display:none', 'align-items:center', 'gap:6px', 'padding:6px 8px',
            'background:rgba(0,0,0,.72)', 'color:#fff', 'border-radius:8px',
            'font:13px/1.2 system-ui,sans-serif',
        ].join(';'));
        label = document.createElement('span');
        label.style.marginRight = '4px';
        panel.appendChild(label);
        const mk = (text, title, fn) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = text;
            b.title = title;
            b.setAttribute('style', 'all:unset;cursor:pointer;padding:3px 8px;border-radius:5px;background:rgba(255,255,255,.18)');
            b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); });
            panel.appendChild(b);
            return b;
        };
        mk('SRT', '字幕をSRTファイルで保存（Alt+S）', () => save('srt'));
        mk('TXT', '字幕を時刻付きのテキストで保存', () => save('txt'));
        mk('消す', 'この作品の溜めた字幕を消す', clearCurrentBook);
        for (const type of ['mousedown', 'mouseup', 'dblclick', 'keydown']) {
            panel.addEventListener(type, (ev) => ev.stopPropagation());
        }
        placePanel();
        refreshPanel();
    }

    function placePanel() {
        if (!panel) return;
        const host = document.fullscreenElement || document.body || document.documentElement;
        if (panel.parentNode !== host) host.appendChild(panel);
    }

    function refreshPanel() {
        if (!label || flashTimer) return;
        label.textContent = `字幕 ${count()}件`;
    }

    function flash(msg) {
        if (!panel) buildPanel();
        clearTimeout(flashTimer);
        label.textContent = msg;
        show();
        flashTimer = setTimeout(() => { flashTimer = 0; refreshPanel(); }, 2000);
    }

    function show() {
        if (!panel) buildPanel();
        if (!findVideo() && !count()) return;
        placePanel();
        panel.style.display = 'flex';
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => { panel.style.display = 'none'; }, HIDE_AFTER_MS);
    }

    document.addEventListener('mousemove', show, { passive: true });
    document.addEventListener('fullscreenchange', placePanel);

    document.addEventListener('keydown', (ev) => {
        if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.code !== 'KeyS') return;
        const t = ev.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
        ev.preventDefault();
        ev.stopPropagation();
        save(ev.shiftKey ? 'txt' : 'srt');
    }, true);

    console.info(TAG, '字幕の記録を始めました');
})();
