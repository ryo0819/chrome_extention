// Prime Video 字幕付きPiP
//
// Chromeの普通のピクチャーインピクチャーは <video> の映像だけを別窓に出すので、
// Prime Videoが映像の上に重ねて表示している字幕（ページ上の文字）は付いてこない。
// この拡張は Document Picture-in-Picture でPiP窓を開き、<video> をその窓へ移したうえで、
// ページに表示されている字幕の文字を写して映像の上に重ねる。
//
// - 外部との通信はしない（fetch・XMLHttpRequest・外部スクリプトの読み込みを使わない）
// - ページの文字列をHTMLとして読み込まない（字幕は決まった種類のタグと文字だけを写す）
(() => {
    if (!('documentPictureInPicture' in window)) return;

    const LOG = '[Prime Video 字幕付きPiP]';
    // Prime Videoが字幕の文字を入れている要素（2026年12月時点の公開情報による）
    const CAPTION_SELECTOR = '.atvwebplayersdk-captions-text';
    // 本編のプレーヤーとみなす最小の幅（小さな予告編のサムネイル動画などを除く）
    const MIN_WIDTH = 200;
    const BTN_ID = 'pvpip-toggle-button';
    const BTN_SHOW_MS = 3000;

    let pipWindow = null;
    let video = null;
    let placeholder = null;
    let captionBox = null;
    let observer = null;
    let lastCaptionKey = null;
    // 開いている途中かどうか（二重に開かないようにする）
    let opening = false;
    let lastPointerMove = 0;

    const ELEMENT_NODE = 1;
    const TEXT_NODE = 3;

    // 本編の動画を探す。再生中のものを優先し、同じなら画面上で大きいものを選ぶ
    const findVideo = () => {
        let best = null;
        let bestScore = -1;
        for (const v of document.querySelectorAll('video')) {
            const rect = v.getBoundingClientRect();
            if (rect.width < MIN_WIDTH) continue;
            const score = (v.paused ? 0 : 1e9) + rect.width * rect.height;
            if (score > bestScore) {
                best = v;
                bestScore = score;
            }
        }
        return best;
    };

    // ---- 字幕を写す ----

    // ふりがな（ruby）や改行を保つため、この種類のタグだけを作り直す。
    // それ以外のタグは中身の文字だけを残す。属性（class・style・リンクなど）は一切写さない
    const ALLOWED_TAGS = new Set(['br', 'ruby', 'rb', 'rt', 'rp', 'span', 'i', 'b', 'em', 'strong']);
    // 中身が字幕の文字ではないタグは、中身ごと捨てる
    const DROPPED_TAGS = new Set(['script', 'style', 'template', 'noscript', 'svg', 'math']);

    const copyNode = (node, doc) => {
        if (node.nodeType === TEXT_NODE) return doc.createTextNode(node.data);
        if (node.nodeType !== ELEMENT_NODE) return null;
        const tag = node.localName;
        if (DROPPED_TAGS.has(tag)) return null;
        const out = ALLOWED_TAGS.has(tag) ? doc.createElement(tag) : doc.createDocumentFragment();
        for (const child of node.childNodes) {
            const copied = copyNode(child, doc);
            if (copied) out.append(copied);
        }
        return out;
    };

    // 字幕の要素を表示順に集める。入れ子になっている場合は外側だけ使う
    const readCaptionElements = () => {
        const all = Array.from(document.querySelectorAll(CAPTION_SELECTOR));
        return all.filter((el) => !all.some((other) => other !== el && other.contains(el)));
    };

    const renderCaptions = () => {
        if (!captionBox) return;
        const elements = readCaptionElements().filter((el) => el.textContent.trim() !== '');
        // 前回と同じ字幕なら描き直さない
        const key = elements.map((el) => el.textContent).join('\n');
        if (key === lastCaptionKey) return;
        lastCaptionKey = key;

        const doc = captionBox.ownerDocument;
        captionBox.replaceChildren();
        for (const el of elements) {
            const line = doc.createElement('div');
            line.className = 'line';
            const text = doc.createElement('span');
            text.append(copyNode(el, doc));
            line.append(text);
            captionBox.append(line);
        }
    };

    // ---- PiPの開け閉め ----

    // PiPの中身がページの動きで壊れていないかを確かめ、壊れていたら閉じる
    const checkHealth = () => {
        if (!pipWindow || !video) return;
        const pipDoc = pipWindow.document;
        // Prime Video側が動画を引き取った、またはプレーヤーが閉じられて戻す場所が消えた
        if (video.ownerDocument !== pipDoc || !placeholder || !placeholder.isConnected) {
            pipWindow.close();
        }
    };

    const startCaptions = () => {
        lastCaptionKey = null;
        renderCaptions();
        observer = new MutationObserver(() => {
            renderCaptions();
            checkHealth();
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    };

    const stopCaptions = () => {
        if (observer) observer.disconnect();
        observer = null;
    };

    const keepPlaying = (target, wasPlaying) => {
        if (wasPlaying && target.paused) {
            const p = target.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
        }
    };

    // 動画を元の場所へ戻す
    const restore = () => {
        stopCaptions();
        const pipDoc = pipWindow && pipWindow.document;
        try {
            // Prime Video側がすでに動画を引き取っていたら触らない
            const stillInPip = video && pipDoc && video.ownerDocument === pipDoc;
            if (stillInPip && placeholder && placeholder.isConnected) {
                const wasPlaying = !video.paused;
                placeholder.replaceWith(video);
                keepPlaying(video, wasPlaying);
            }
        } finally {
            if (placeholder && placeholder.isConnected) placeholder.remove();
            pipWindow = null;
            video = null;
            placeholder = null;
            captionBox = null;
            lastCaptionKey = null;
            updateButton();
        }
    };

    const PIP_CSS = `
      html, body { margin: 0; padding: 0; width: 100%; height: 100%;
                   background: #000; overflow: hidden; }
      #stage { position: absolute; inset: 0; }
      #stage video { position: absolute !important; inset: 0 !important;
                     width: 100% !important; height: 100% !important;
                     max-width: none !important; max-height: none !important;
                     margin: 0 !important; transform: none !important;
                     object-fit: contain !important; }
      #captions { position: absolute; left: 4%; right: 4%; bottom: 6%;
                  text-align: center; pointer-events: none; z-index: 1;
                  color: #fff; font-family: system-ui, sans-serif; font-weight: 600;
                  font-size: max(14px, 6vh); line-height: 1.35; }
      #captions .line > span { background: rgba(0, 0, 0, .65); padding: .05em .35em;
                               border-radius: .15em; box-decoration-break: clone;
                               -webkit-box-decoration-break: clone; }
      #captions rt { font-size: .5em; }
    `;

    // Alt+P（MacはOption+P）
    const isToggleShortcut = (e) => e.code === 'KeyP' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

    const togglePlay = () => {
        if (!video) return;
        if (video.paused) {
            const p = video.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
        } else {
            video.pause();
        }
    };

    const setupWindow = (win) => {
        const doc = win.document;
        doc.title = 'Prime Video';
        const style = doc.createElement('style');
        style.textContent = PIP_CSS;
        doc.head.append(style);

        const stage = doc.createElement('div');
        stage.id = 'stage';
        captionBox = doc.createElement('div');
        captionBox.id = 'captions';
        doc.body.append(stage, captionBox);

        // PiPの中では、クリックかスペースキーで再生・一時停止、Alt+Pで閉じる
        doc.addEventListener('click', togglePlay);
        doc.addEventListener('keydown', (e) => {
            if (e.code === 'Space' || e.key === ' ') {
                e.preventDefault();
                togglePlay();
            } else if (isToggleShortcut(e)) {
                e.preventDefault();
                win.close();
            }
        });
        return stage;
    };

    const openPip = async () => {
        // 開いている途中の操作は無視する
        if (opening) return;
        if (pipWindow) {
            pipWindow.close();
            return;
        }
        const target = findVideo();
        if (!target) return;

        opening = true;
        let win = null;
        try {
            // 普通のPiPや、別の方法で開かれたPiP窓が残っていたら閉じる
            if (document.pictureInPictureElement && document.exitPictureInPicture) {
                await document.exitPictureInPicture().catch(() => {});
            }
            if (documentPictureInPicture.window) documentPictureInPicture.window.close();

            const rect = target.getBoundingClientRect();
            const ratio = target.videoWidth && target.videoHeight
                ? target.videoHeight / target.videoWidth : 9 / 16;
            const width = 480;
            win = await documentPictureInPicture.requestWindow({
                width,
                height: Math.round(width * ratio),
            });

            // 待っている間に動画がなくなっていたら中止する
            if (!target.isConnected) {
                win.close();
                return;
            }

            pipWindow = win;
            video = target;
            // 途中で閉じられても必ず元に戻せるよう、先に登録しておく
            win.addEventListener('pagehide', restore, { once: true });

            const stage = setupWindow(win);

            // 元の場所には同じ大きさの黒い箱を残し、ページのレイアウト崩れを防ぐ
            placeholder = document.createElement('div');
            placeholder.style.width = `${rect.width}px`;
            placeholder.style.height = `${rect.height}px`;
            placeholder.style.background = '#000';

            const wasPlaying = !video.paused;
            video.replaceWith(placeholder);
            stage.append(video);
            keepPlaying(video, wasPlaying);

            startCaptions();
            updateButton();
        } catch (e) {
            console.warn(LOG, 'PiPウィンドウを開けませんでした', e);
            if (pipWindow) {
                // 途中まで移していたら元に戻してから閉じる
                restore();
            }
            if (win) win.close();
        } finally {
            opening = false;
        }
    };

    // ---- ページ上のボタンとショートカット ----

    // PiPのアイコン（大きな枠の右下に小さな画面）。文字列からHTMLを作らず、要素を1つずつ作る
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const createPipIcon = () => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '24');
        svg.setAttribute('height', '24');
        svg.setAttribute('aria-hidden', 'true');
        const frame = document.createElementNS(SVG_NS, 'path');
        frame.setAttribute('d', 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2v10h16V7H4z');
        frame.setAttribute('fill', 'currentColor');
        frame.setAttribute('fill-rule', 'evenodd');
        const inner = document.createElementNS(SVG_NS, 'rect');
        inner.setAttribute('x', '11');
        inner.setAttribute('y', '11');
        inner.setAttribute('width', '7');
        inner.setAttribute('height', '4.5');
        inner.setAttribute('rx', '0.5');
        inner.setAttribute('fill', 'currentColor');
        svg.append(frame, inner);
        return svg;
    };

    let button = null;

    const createButton = () => {
        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.title = '字幕付きでピクチャーインピクチャー（Alt+P）';
        btn.setAttribute('aria-label', btn.title);
        btn.style.cssText = [
            'position:fixed', 'top:88px', 'right:24px', 'z-index:2147483647',
            'width:44px', 'height:44px', 'padding:0', 'border:none', 'border-radius:8px',
            'background:rgba(0,0,0,.6)', 'color:#fff', 'cursor:pointer',
            'display:none', 'align-items:center', 'justify-content:center',
        ].join(';');
        btn.append(createPipIcon());
        // Prime Videoのプレーヤーにクリックが伝わって一時停止しないようにする
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openPip();
        });
        return btn;
    };

    // ボタンを置く場所（全画面表示中は全画面の要素の中でないと見えない）と表示を整える
    function updateButton() {
        if (!document.body) return;
        if (!button) button = createButton();
        const parent = document.fullscreenElement || document.body;
        if (button.parentNode !== parent) parent.append(button);
        const recentlyMoved = Date.now() - lastPointerMove < BTN_SHOW_MS;
        const visible = Boolean(pipWindow) || (recentlyMoved && Boolean(findVideo()));
        button.style.display = visible ? 'flex' : 'none';
    }

    let moveTimer = null;
    document.addEventListener('pointermove', () => {
        lastPointerMove = Date.now();
        if (moveTimer) return;
        moveTimer = setTimeout(() => {
            moveTimer = null;
            updateButton();
        }, 250);
    }, true);

    // Alt+P（MacはOption+P）でも開け閉めできる
    window.addEventListener('keydown', (e) => {
        if (isToggleShortcut(e)) {
            e.preventDefault();
            e.stopPropagation();
            openPip();
        }
    }, true);

    setInterval(() => {
        updateButton();
        checkHealth();
    }, 1000);
})();
