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

    // プレーヤーのコントロール右側にボタンを追加する
    const addButton = () => {
        const controls = document.querySelector('.ytp-right-controls');
        if (!controls || controls.querySelector(`.${BTN_CLASS}`)) return;

        const btn = document.createElement('button');
        btn.className = `ytp-button ${BTN_CLASS}`;
        btn.title = 'ピクチャーインピクチャー（操作ボタン付き）';
        btn.textContent = '⧉';
        btn.style.cssText = 'font-size:18px;line-height:1;opacity:.9;';
        btn.addEventListener('click', openPip);
        controls.prepend(btn);
    };

    setInterval(addButton, 1000);
})();
