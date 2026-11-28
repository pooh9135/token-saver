# token-saver

Claude Code の会話で使うトークン（使用量）を抑えるための mod です。2つのことをします。

## できること

### 1. 長くなった会話を知らせて、要約ボタンを出す

- 会話が10万トークンを超えると、入力欄の上に会話の大きさと「要約して短くする」ボタンを表示します。
- ボタンを押すと、`/compact` と打ったときと同じように会話を要約して短くします。押さない限り、何も要約しません。
- 最後の返事から45分たつと、残り時間を数え始めます。Claude は1時間たつと会話の内容を覚え直す必要があり、そのとき費用が多くかかるからです。
- 1時間を過ぎると、「次に送ると全部覚え直す」と知らせます。

### 2. コマンドの長い出力を短くして渡す

- Bash や PowerShell の結果が8,000文字を超えたときは、最初と最後の部分だけを Claude に渡します。
- 全文は `ユーザーフォルダ\.claude\mods-logs\saver-*.txt` に保存し、その場所を Claude に伝えます。Claude は必要なら全文を読めます。
- エラー、画像、Claude Code がすでに保存した出力は、そのまま渡します。保存に失敗したときも、そのまま渡します。
- 保存したファイルは、この mod では消しません。たまったら手で消してください。コマンドの出力にパスワードなどが含まれていた場合は、それも保存されるので気をつけてください。

## 使い方

- `/saver` で、これまでに省いた回数と文字数を表示します。
- `/saver off` で両方とも止めます（すべての会話に効きます）。
- `/saver on` で再開します。

## 入れ方

ターミナルで次の2つを順に実行してください。

```
claude plugin marketplace add pooh9135/token-saver
```

```
claude plugin install token-saver@my-mods-token-saver
```

そのあと Claude Code で `/reload-plugins` を実行するか、Claude Code を開き直してください。

外すとき:

```
claude plugin uninstall token-saver@my-mods-token-saver
```

## 動作確認

- Claude Code デスクトップアプリ（Windows）で使っています。
- テスト: `claude plugin test <このフォルダ>`

## ライセンス

MIT
