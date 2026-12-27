# Prime Video 字幕付きPiP

Prime Videoをピクチャーインピクチャー（PiP）で見るときに、字幕も一緒に表示するChrome拡張です。

## しくみ

Chromeの普通のPiPは `<video>` の映像だけを別窓に出します。Prime Videoの字幕は映像の上に重ねた文字なので、普通のPiPには映りません。
この拡張は Document Picture-in-Picture でPiP窓を開き、動画をその窓へ移して、ページに出ている字幕の文字を写して重ねます。

- 権限（`permissions`・`host_permissions`）は使いません。
- 外部との通信はしません。`content.js` だけで動き、サーバーやほかのサイトにはつながりません。
- 動くのは manifest.json の `matches` にあるPrime Videoのページだけです。
- 字幕はふりがなと改行を残し、文字以外（リンク・画像・スクリプト・色などの属性）は写しません。

## 入れ方

1. Chromeで `chrome://extensions` を開く
2. 右上の「デベロッパー モード」をオンにする
3. 「パッケージ化されていない拡張機能を読み込む」を押し、この `prime-video-pip` フォルダを選ぶ

リポジトリの一番上のフォルダはYouTube用の拡張です。Prime Video用はこのフォルダを選んでください。

## 使い方

- Prime Videoで再生中にマウスを動かすと、画面右上にPiPのボタンが出ます。押すと字幕付きのPiP窓が開きます。
- キーボードの Alt+P（MacはOption+P）でも開け閉めできます。
- PiP窓の中でクリックするかスペースキーを押すと、一時停止・再生を切り替えます。
- PiP窓を閉じると、動画は元のページに戻ります。
- 字幕はPrime Videoの画面で選んだ言語のものが出ます。字幕をオフにしていると何も出ません。

## 気をつけること

- Prime Videoが画面の作りを変えると、字幕が写らなくなることがあります（字幕の要素 `.atvwebplayersdk-captions-text` を読んでいます）。
- 次のエピソードに移ったときなどにPiP窓が閉じることがあります。そのときはもう一度開いてください。
