# FFXIV 籌備物資與潛艇製作網頁

純靜態網頁，可直接放 GitHub Pages。計算在瀏覽器進行，價格直接向 Universalis（陸行鳥）查詢，不經過 Apps Script。

- `engine.js`：成本與展開規則，移植自 `google_sheet_provisioning.gs`
- `data/provision.json`：由試算表的 item / map / vendor / gathering 分頁產生
- `data/submarine.json`：潛艇部件用料，由潛艇試算表產生（`tools/build_submarine.py`）
- 遊戲改版、試算表資料庫更新後：把試算表匯出為 xlsx，執行 `python3 tools/build_data.py <檔案.xlsx> data/provision.json`
- `python3 tools/build_single.py <輸出.html>`：產生單一檔案預覽

各工作區的選擇存在使用者的瀏覽器，不會寫回試算表；換裝置時用「分享」連結帶入清單。
