# Quick Tab Mover

## 概要
`Quick Tab Mover` は、`Alt + M` で現在タブを別ウィンドウへ移動・分離し、任意のタブへキーボードでジャンプできる Chrome 拡張です。

## 主な特徴
- `Alt + M` で即起動（`commands`）
- **Section A — Move Tab to Window**: 現在タブを別ウィンドウへ移動 / 新規ウィンドウに分離
- **Section B — Jump to Tab**: 全ウィンドウのタブ一覧を表示し、アルファベットキー一発でジャンプ
- 注入不可ページ（`chrome://` など）では自動でポップアップ UI へフォールバック
- Phase 2 機能: ファビコン表示、インクリメンタルサーチ、背景クリック閉じる

## 操作キー

### Section A — ウィンドウ移動
| キー | 動作 |
|---|---|
| `↑` / `↓` | 候補を移動 |
| `1`〜`9` | 候補を直接選択 |
| `Enter` | 選択した移動先へタブを移動 |
| `Esc` | UI を閉じる |

### Section B — タブジャンプ
| キー | 動作 |
|---|---|
| `a`〜`z` | タブ index 0〜25 へジャンプ |
| `A`〜`Z` (Shift+アルファ) | タブ index 26〜51 へジャンプ（最大 52 タブ対応） |
| 検索ボックス入力 | タブをリアルタイムで絞り込み |
| 絞り込み中 `Enter` | 先頭ヒットにジャンプ |

タブ一覧は全ウィンドウを `windowId` 昇順で表示。**現在ウィンドウ**は青、**アクティブタブ**は ★ + 黄色でハイライトされます。

## インストール（開発 / 手元で試す）

### 開発
1. リポジトリを clone します。
2. 背景処理は `background/service-worker.js`、UI は `quickmove/*` / `content/content.js` を編集します。
3. `node --check <ファイル>` で構文チェック可能（ビルドツール不要）。

### 手元で試す
1. Chrome で `chrome://extensions` を開きます。
2. 「デベロッパーモード」を ON にします。
3. 「パッケージ化されていない拡張機能を読み込む」で、この拡張のフォルダ（リポジトリ直下）を選択します。
4. 必要に応じて `chrome://extensions/shortcuts` で `quick-tab-mover` のショートカットを変更します。

## 主要ファイル構成
```text
.
├─ manifest.json
├─ background/
│  └─ service-worker.js      # タブ移動・ジャンプロジック / メッセージルーター
├─ content/
│  └─ content.js             # オーバーレイ UI（Section A + Section B）
└─ quickmove/
   ├─ quickmove.html          # フォールバックポップアップ HTML
   ├─ quickmove.css           # ポップアップスタイル
   └─ quickmove.js            # ポップアップロジック（Section A + Section B）
```

## メッセージ型

| 型 | 用途 |
|---|---|
| `LIST_TARGET_WINDOWS` | 移動先ウィンドウ候補を取得 |
| `MOVE_TAB` | タブを別ウィンドウへ移動 |
| `LIST_ALL_TABS` | 全ウィンドウの全タブ一覧を取得 |
| `JUMP_TO_TAB` | 指定タブへジャンプ（ウィンドウフォーカス + タブアクティブ化） |
| `OPEN_QUICK_MOVE_OVERLAY` | コンテンツスクリプトのオーバーレイを起動 |

## よくある問題と対処
- `Alt + M` が反応しない
  - 他アプリや他拡張とショートカット競合の可能性があります。`chrome://extensions/shortcuts` で再割り当てしてください。
- タブ一覧に 52 件を超えるタブがある
  - キー（`a`〜`z` / `A`〜`Z`）が尽きた分は表示されません。検索ボックスで絞り込んでご利用ください。
- `chrome://` ページでオーバーレイが出ない
  - 仕様です。自動でポップアップ画面が開く実装になっています。

## ライセンス

[MIT License](LICENSE)
