(() => {
    if (!('documentPictureInPicture' in window)) return;

    const BTN_CLASS = 'docpip-toggle-button';

    let pipWindow = null;
    let player = null;
    let placeholder = null;
    // 開いている途中かどうか（二重に開かないようにする）
    let opening = false;

    const getPlayer = () => document.querySelector('#movie_player');

    // ページのCSSをPiPウィンドウへコピーする（プレーヤーの見た目を保つため）
    const copyStyles = (win) => {
        for (const sheet of Array.from(document.styleSheets)) {
            try {
                const css = Array.from(sheet.cssRules).map((r) => r.cssText).join('');
                const style = win.document.createElement('style');
                style.textContent = css;
                win.document.head.appendChild(style);
            } catch (e) {
                // クロスオリジンのCSSは読めないのでlinkとして読み込ませる
                if (sheet.href) {
                    const link = win.document.createElement('link');
                    link.rel = 'stylesheet';
                    link.href = sheet.href;
                    win.document.head.appendChild(link);
                }
            }
        }

        const own = win.document.createElement('style');
        own.textContent = `
      html, body { margin: 0; padding: 0; width: 100%; height: 100%;
                   background: #000; overflow: hidden; }
      #movie_player { width: 100% !important; height: 100% !important; }
    `;
        win.document.head.appendChild(own);
    };

    // PiPの中での操作をYouTubeに届ける。
    // YouTubeはシークバーを押したあとの「動かす・離す」を元のページで待っているため、
    // PiPの中で指を離しても届かず、シーク中のまま再生が止まってしまう。
    // そこで押している間だけ、PiPで起きた動き・離しを元のページにも送る。
    const PRESS_EVENTS = ['pointerdown', 'mousedown', 'touchstart'];
    const DRAG_EVENTS = ['pointermove', 'mousemove', 'touchmove'];
    const RELEASE_EVENTS = ['pointerup', 'pointercancel', 'mouseup', 'touchend', 'touchcancel'];
    const PROGRESS_BAR = '.ytp-progress-bar-container, .ytp-progress-bar';

    const copyEvent = (e) => {
        if (e.type.startsWith('touch')) {
            return new TouchEvent(e.type, {
                bubbles: true,
                cancelable: true,
                touches: Array.from(e.touches),
                targetTouches: Array.from(e.targetTouches),
                changedTouches: Array.from(e.changedTouches),
            });
        }
        const Ctor = e.type.startsWith('pointer') ? PointerEvent : MouseEvent;
        return new Ctor(e.type, e);
    };

    const forward = (e) => {
        try {
            document.dispatchEvent(copyEvent(e));
        } catch (err) {
            console.warn('[YouTube Document PiP] 操作を元のページへ送れませんでした', err);
        }
    };

    const getVideo = () => player && player.querySelector('video');

    const setupPipBridge = (win) => {
        const pipDoc = win.document;
        // pointer・mouse・touch はそれぞれ別に届くので、押している状態も別々に持つ
        const pressing = { pointer: false, mouse: false, touch: false };
        const kindOf = (e) => (e.type.startsWith('pointer') ? 'pointer' : e.type.startsWith('touch') ? 'touch' : 'mouse');
        let resumeAfterSeek = false;

        const onPress = (e) => {
            const kind = kindOf(e);
            pressing[kind] = true;
            // シークバーを押した時点で再生中だったかを覚えておく
            if (kind !== 'mouse') {
                const onBar = e.target && e.target.closest && e.target.closest(PROGRESS_BAR);
                const video = getVideo();
                resumeAfterSeek = Boolean(onBar && video && !video.paused);
            }
        };
        const onDrag = (e) => {
            if (pressing[kindOf(e)]) forward(e);
        };
        const onRelease = (e) => {
            const kind = kindOf(e);
            if (!pressing[kind]) return;
            pressing[kind] = false;
            forward(e);
            if (kind !== 'mouse' && resumeAfterSeek) {
                resumeAfterSeek = false;
                // 念のため、シーク前に再生していたのに止まったままなら再生し直す
                win.setTimeout(() => {
                    const video = getVideo();
                    if (!video || !video.paused || video.ended) return;
                    if (typeof player.playVideo === 'function') player.playVideo();
                    else video.play().catch(() => {});
                }, 400);
            }
        };

        PRESS_EVENTS.forEach((t) => pipDoc.addEventListener(t, onPress, true));
        DRAG_EVENTS.forEach((t) => pipDoc.addEventListener(t, onDrag, true));
        RELEASE_EVENTS.forEach((t) => pipDoc.addEventListener(t, onRelease, true));
    };

    // プレーヤーを戻す先を探す。仮の箱が消えていたらYouTubeのプレーヤー枠へ戻す
    const findReturnSpot = () => {
        if (placeholder && placeholder.isConnected) return { replace: placeholder };
        const container = document.querySelector('ytd-player #container');
        if (container) return { append: container };
        return null;
    };

    // プレーヤーを元の位置へ戻す
    const restore = () => {
        const pipDoc = pipWindow && pipWindow.document;
        try {
            // YouTube側（ミニプレーヤーなど）がすでにプレーヤーを引き取っていたら触らない
            const stillInPip = player && pipDoc && player.ownerDocument === pipDoc;
            if (stillInPip) {
                const spot = findReturnSpot();
                if (spot && spot.replace) {
                    spot.replace.replaceWith(player);
                } else if (spot && spot.append) {
                    spot.append.prepend(player);
                } else {
                    // 戻す場所がないとプレーヤーが消えたままになるので、ページを読み込み直す
                    console.warn('[YouTube Document PiP] プレーヤーを戻す場所が見つからないため再読み込みします');
                    location.reload();
                    return;
                }
                player.style.width = '';
                player.style.height = '';
                if (typeof player.setSize === 'function') player.setSize();
                // YouTubeにレイアウトを計算し直させる
                window.dispatchEvent(new Event('resize'));
            }
        } finally {
            if (placeholder && placeholder.isConnected) placeholder.remove();
            player = null;
            placeholder = null;
            pipWindow = null;
        }
    };

    const openPip = async (event) => {
        event.stopPropagation();
        event.preventDefault();

        // 開いている途中のクリックは無視する
        if (opening) return;

        if (pipWindow) {
            pipWindow.close();
            return;
        }

        const target = getPlayer();
        if (!target) return;

        opening = true;
        let win = null;
        try {
            // 別の方法で開かれたPiPウィンドウが残っていたら閉じる
            if (documentPictureInPicture.window) documentPictureInPicture.window.close();

            const rect = target.getBoundingClientRect();
            win = await documentPictureInPicture.requestWindow({
                width: Math.round(rect.width) || 640,
                height: Math.round(rect.height) || 360,
            });

            // 待っている間に別の動画ページへ移動していたら中止する
            if (!target.isConnected) {
                win.close();
                return;
            }

            pipWindow = win;
            player = target;
            // 途中で閉じられても必ず元に戻せるよう、先に登録しておく
            win.addEventListener('pagehide', restore, { once: true });

            copyStyles(win);

            // 元の場所には同じ大きさの箱を残し、ページのレイアウト崩れを防ぐ
            placeholder = document.createElement('div');
            placeholder.style.width = `${rect.width}px`;
            placeholder.style.height = `${rect.height}px`;
            placeholder.style.background = '#000';
            player.replaceWith(placeholder);
            win.document.body.append(player);

            const fit = () => {
                if (player && typeof player.setSize === 'function') player.setSize();
            };
            win.addEventListener('resize', fit);
            fit();

            setupPipBridge(win);
        } catch (e) {
            console.warn('[YouTube Document PiP] PiPウィンドウを開けませんでした', e);
            if (pipWindow) {
                // 途中まで移していたら元に戻してから閉じる
                restore();
            }
            if (win) win.close();
        } finally {
            opening = false;
        }
    };

    // PiPのアイコン（大きな枠の右下に小さな画面）。
    // YouTubeは文字列からのHTML作成を禁止しているので、要素を1つずつ作る
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const createPipIcon = () => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '24');
        svg.setAttribute('height', '24');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.display = 'block';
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

    // プレーヤーのコントロール右側にボタンを追加する
    const addButton = () => {
        const controls = document.querySelector('.ytp-right-controls');
        if (!controls || controls.querySelector(`.${BTN_CLASS}`)) return;

        const btn = document.createElement('button');
        btn.className = `ytp-button ${BTN_CLASS}`;
        btn.title = 'ピクチャーインピクチャー（操作ボタン付き）';
        btn.setAttribute('aria-label', btn.title);
        // 文字の記号だと上に寄ってしまうので、アイコンを図形で描き、ボタンの中央に置く
        btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;'
            + 'padding:0;vertical-align:top;opacity:.9;';
        btn.append(createPipIcon());
        btn.addEventListener('click', openPip);
        controls.prepend(btn);
    };

    setInterval(addButton, 1000);
})();
