# Quick Tab Mover

## 概要
`Quick Tab Mover` は、`Alt + M` で現在タブを別ウィンドウへ素早く移動する Chrome 拡張です。既存ウィンドウへの移動と、新規ウィンドウへの分離の両方に対応しています。

## 主な特徴
- `Alt + M` で即起動（`commands`）
- 既存ウィンドウ候補を一覧表示し、キーボード操作で選択
- 注入不可ページ（`chrome://` など）では自動でポップアップUIへフォールバック
- `↑↓` / `1..9` / `Enter` / `Esc` の操作体系

## インストール（開発 / 手元で試す）
### 開発
1. リポジトリを clone します。
2. 背景処理は `background/service-worker.js`、UIは `quickmove/*` / `content/content.js` を編集します。

### 手元で試す
1. Chrome で `chrome://extensions` を開きます。
2. 「デベロッパーモード」をONにします。
3. 「パッケージ化されていない拡張機能を読み込む」で、この拡張のフォルダ（リポジトリ直下）を選択します。
4. 必要に応じて `chrome://extensions/shortcuts` で `quick-tab-mover` のショートカットを変更します。

## 使い方
1. 移動したいタブをアクティブにします。
2. `Alt + M` を押します。
3. 表示された候補から移動先を選びます。
4. `Enter` で実行します。

操作キー:
- `↑↓`: 候補移動
- `1..9`: 候補を直接選択
- `Enter`: 移動実行
- `Esc`: キャンセル

## 主要ファイル構成
```text
.
├─ manifest.json
├─ background/
│  └─ service-worker.js
├─ content/
│  └─ content.js
└─ quickmove/
   ├─ quickmove.html
   ├─ quickmove.css
   └─ quickmove.js
```

## 開発メモ / カスタマイズポイント
- メッセージ種別は `MESSAGE_TYPES` に集約しています。機能追加時はここに定義を追加してください。
- 注入不可URL判定は `background/service-worker.js` の `isNonInjectableUrl` で調整できます。
- フォールバックポップアップのサイズは `openQuickMoverPopup` の `width` / `height` を変更してください。
- オーバーレイUIの表示文言・配色は `content/content.js` 側で変更できます。

## よくある問題と対処
- `Alt + M` が反応しない
  - 他アプリや他拡張とショートカット競合の可能性があります。`chrome://extensions/shortcuts` で再割り当てしてください。
- 移動候補が少ない / ない
  - 現在ウィンドウ以外が存在しない場合、`Create new window` のみ表示されます。
- `chrome://` ページでオーバーレイが出ない
  - 仕様です。自動でポップアップ画面が開く実装になっています。
