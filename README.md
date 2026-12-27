# chrome_extention

自作のChrome拡張をまとめたリポジトリです。拡張ごとにフォルダを分けています。

| フォルダ | 内容 |
| --- | --- |
| `youtube-pip/` | YouTubeのプレーヤーごとPiPに表示し、広告のスキップボタンなどをPiP上で押せるようにします |
| `prime-video-pip/` | Prime Videoを字幕付きでPiPに表示します（説明は `prime-video-pip/README.md`） |

## 入れ方

1. Chromeで `chrome://extensions` を開く
2. 右上の「デベロッパー モード」をオンにする
3. 「パッケージ化されていない拡張機能を読み込む」を押し、使いたい拡張のフォルダ（`youtube-pip` または `prime-video-pip`）を選ぶ

リポジトリの一番上のフォルダを選んでも読み込めません。拡張ごとのフォルダを選んでください。
