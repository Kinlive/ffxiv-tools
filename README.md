# FFXIV 籌備物資與潛艇製作網頁

純靜態網頁，可直接放 GitHub Pages。計算在瀏覽器進行，價格直接向 Universalis（陸行鳥）查詢，不經過 Apps Script。

- `materials.js`：材料清單，製作清單與潛艇頁共用；各分頁都看 `Engine.plan` 的同一份結果
- `recipes.js`：配方查詢頁與製作清單（多選成品、合併材料），分類取自遊戲的製作筆記
- `engine.js`：成本與展開規則，移植自 `google_sheet_provisioning.gs`
- `data/provision.json`：配方、名稱、分類、商店與採集地點，目前為繁中版 7.3
- `data/submarine.json`：潛艇部件用料
- 遊戲改版後：下載 [ffxiv-datamining-tc](https://github.com/thewakingsands/ffxiv-datamining-tc) 的 CSV，執行 `python3 -I tools/build_game.py <CSV 資料夾>`
- `tools/build_data.py`、`tools/build_submarine.py`：最初從試算表產生資料用，之後更新不需要
- `python3 tools/build_single.py <輸出.html>`：產生單一檔案預覽

各頁的選擇、潛艇方案和已有數量存在使用者的瀏覽器，不會寫回試算表；換裝置時用「分享」連結或頁尾的「備份與還原」。

每次修改程式或資料後，把 `index.html` 裡的 `?v=` 換成新的值，使用者才會立刻拿到新版。
