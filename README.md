# 小遊戲樂園

以原生 HTML、CSS 與 JavaScript 製作的瀏覽器小遊戲，無需安裝相依套件。

- `index.html`：遊戲選單
- `tetris.html`：俄羅斯方塊
- `shooter.html`：星際戰機
- `snake.html`：貪食蛇

直接用瀏覽器開啟 `index.html` 即可遊玩。戰機與貪食蛇使用方向鍵或畫面上標示的鍵盤操作。

各遊戲包含不同玩法、難度、皮膚與音效設定；排行榜前五名會儲存在目前瀏覽器的本機儲存空間。

## 即時 Top 5 排行榜（2026 南華大學「遊戲持久化排行榜實戰」）

分數不再只留在自己的瀏覽器。遊戲結束時，分數會同時做到兩件事：

1. **本機持久化（Memory）**：照原本方式存進 `localStorage`，按 F5 也不會不見。
2. **即時廣播（MQTT）**：經 MQTT Broker 即時發佈給，並以 retained 訊息保留個人最高分；收到的分數也會存在 `localStorage` 當快取，斷線或重新整理還是看得到。

### 互通介面規範（PDF 唯一共用規格）

| 項目 | 參數 |
| --- | --- |
| Broker | `mqtt.ridgerealm.com` |
| 網頁前端 | `wss://mqtt.ridgerealm.com:443/mqtt` |
| 本機後端 | `mqtt://mqtt.ridgerealm.com:1883` |
| 帳號 / 密碼 | `userX` / `userX`（X 是帳號，例如 `user18`，密碼跟帳號相同） |
| 權限 | 僅可寫入 `AIOT/userX/#`，可讀取 `AIOT/#` |

### 主題與訊息格式

- 發佈：`AIOT/<user>/<game>/<mode>/score`，`retain=true`，QoS 1
- 訂閱：`AIOT/#`
- 內容：`{"user":"user18","player":"侑青","game":"snake","mode":"classic","score":120,"date":"..."}`
- 每人每遊戲每模式只取最高分，較低的分數不會蓋掉最高分。

### 第一次玩：先取名字

每個人第一次打開遊戲時，先在「即時 Top 5」下方的設定區輸入：

- **帳號**：例如 `user18`
- **顯示名稱**：例如 `侑青`，會顯示在排行榜上

名字和帳號只存在你自己的瀏覽器 `localStorage`，不會寫進 GitHub。沒取名字的人，排行榜就顯示他的帳號。

同一個帳號不管換幾次名字，排行榜一律顯示最新名字：名字會另外發佈到 `AIOT/<user>/profile/name`（retain），各台瀏覽器收到後就把該帳號所有分數的名字都換成最新名字；舊快取裡不同時間的名字也會在載入時統一成最新那個。

### 檔案說明

- `mqtt-leaderboard.js`：共用模組，負責連線、發佈、訂閱、合併 Top 5、取名設定與快取。它會包住原本 `ArcadeFeatures.recordScore`，所以三個遊戲不用改遊戲邏輯，結束時就會自動發佈分數。
- 各遊戲頁面只多載入兩支程式：MQTT.js（unpkg CDN，失敗時自動改用 jsdelivr）與 `mqtt-leaderboard.js`。
- 離線時仍可正常玩遊戲，本機排行榜不受影響；連上線後才會同步分數。

## 星際戰機改版：圖片來源

- 玩家戰機（藍/紅/綠）、Boss 飛碟：Kenney「Space Shooter Redux / Remastered」，CC0
  （公眾領域，無需署名），https://kenney.nl/assets/space-shooter-remastered
  （亦見 https://opengameart.org/content/space-shooter-redux）。
  檔案：`assets/shooter/player-blue.png`、`player-red.png`、`player-green.png`
  （Kenney `playerShip1_blue/red/green.png`）、`boss.png`（Kenney `ufoRed.png`）。
- 背景星雲：NASA / ESA Hubble 船底座星雲（Carina Nebula, heic0910e），
  https://esahubble.org/images/heic0910e/ ，檔案：`assets/shooter/background.jpg`。
  圖片皆已下載進倉庫，不用外部連結；載入失敗時遊戲會改畫原本的幾何圖形。
- 敵機與道具：同樣 Kenney Space Shooter，CC0，下載自
  https://cdn.jsdelivr.net/gh/kefik/kenney@HEAD/Shooter/ ：
  敵機普通 `assets/shooter/enemy-normal.png`（enemies/enemyRed2.png）、
  敵機快速 `assets/shooter/enemy-fast.png`（enemies/enemyBlue1.png）、
  敵機坦克 `assets/shooter/enemy-tank.png`（enemies/enemyBlack3.png）、
  道具 W `assets/shooter/powerup-W.png`（powerups/powerupRed_bolt.png）、
  道具 R `assets/shooter/powerup-R.png`（powerups/powerupBlue_star.png）、
  道具 S `assets/shooter/powerup-S.png`（powerups/powerupGreen_shield.png）、
  道具 H `assets/shooter/powerup-H.png`（powerups/pill_red.png）。
  圖片皆已下載進倉庫，不用外部連結；載入失敗時遊戲會改畫原本的幾何圖形。
- 備註：原本試過的獵戶座星雲圖（Hubble opo9410a）右上角有一大塊白色缺角、
  APOD 的創世之柱舊連結已轉址成 HTML 頁面，兩張都不適合，已改用船底座星雲圖。
