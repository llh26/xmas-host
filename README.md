# AI 聖誕派對主持人

免註冊的聖誕交換禮物＋近況分享網站。十人左右的朋友團體可以自己開一場：保密抽籤、AI 禮物建議、不會洩漏身分的神秘線索卡、AI 主持串場詞、匿名聊天室、PDF 簡報換頁。

- 前端：HTML、CSS、JavaScript（PDF.js 已內建在 `public/vendor`，不依賴外部 CDN）
- 後端：Vercel serverless function（只有一支 `api/index.js`）
- 資料庫與檔案：Supabase（Postgres＋Storage）
- AI：Groq API，全部要求 JSON 輸出並在後端驗證

---

## 目錄

1. [專案結構](#專案結構)
2. [先在自己電腦上跑起來（不用任何帳號）](#先在自己電腦上跑起來不用任何帳號)
3. [正式上線：申請帳號與部署](#正式上線申請帳號與部署)
4. [活動當天怎麼用](#活動當天怎麼用)
5. [測試](#測試)
6. [設計說明（可放進期末報告）](#設計說明可放進期末報告)
7. [常見問題](#常見問題)

---

## 專案結構

```
api/index.js          Vercel 的 serverless function，唯一的後端入口 POST /api
lib/api.js            所有 API 動作：權限、階段判斷、抽籤、聊天、主持頁
lib/ai.js             三個 AI 功能與 prompt；線索卡的生成者／規則檢查／檢查員迴圈
lib/groq.js           呼叫 Groq：JSON schema、驗證失敗重試、429 等待、模型自動切換
lib/store.js          資料層：Supabase；沒設定時改用本機檔案（開發用）
lib/util.js           token、活動代碼、洗牌與「排成一圈」抽籤
public/               所有網頁（首頁、發起、加入、參加者頁、主辦人頁、主持頁）
supabase/schema.sql   建立資料表與簡報 bucket 的 SQL
scripts/dev-server.js 本機開發伺服器
scripts/test-*.js     抽籤 1,000 次測試、完整流程測試
```

網址對照：

| 網址 | 誰用 | 說明 |
| --- | --- | --- |
| `/` | 所有人 | 發起活動／加入活動，並列出這台裝置加入過的活動 |
| `/create` | 主辦人 | 建立活動 |
| `/join/XXXXXX` | 參加者 | 邀請連結，代碼自動帶入 |
| `/me#<token>` | 參加者 | 個人專屬連結 |
| `/host#<token>` | 主辦人 | 管理連結 |
| `/live#<token>` | 主辦人 | 活動當天的主持頁（在 Meet 分享這個分頁） |

token 放在網址 `#` 後面，所以不會出現在伺服器紀錄或 Referer 裡。

---

## 先在自己電腦上跑起來（不用任何帳號）

需要 Node.js 20 以上（到 https://nodejs.org 下載 LTS 版）。

```bash
npm install
npm run dev
```

打開 http://localhost:3000 就能用。沒有設定任何金鑰時：

- 資料存在專案裡的 `.data/` 資料夾（刪掉就重置）
- AI 功能是「示範模式」，回傳固定的範例資料，頁面上會標示

想在本機用真的 Groq，複製 `.env.example` 成 `.env`，只填 `GROQ_API_KEY` 就好。

> 小技巧：要測抽籤後的畫面，主辦人頁有「現在截止填寫」按鈕，不用等到截止時間。要測活動當天，主持頁在抽籤後就能開（會顯示「彩排模式」）。

---

## 正式上線：申請帳號與部署

全部都是免費方案，不需要信用卡。大約 30 分鐘。

### 步驟 1：Groq（AI）

1. 到 https://console.groq.com 用 Google 或 GitHub 登入。
2. 左側選 **API Keys** → **Create API Key**，名稱隨意，例如 `xmas`。
3. 複製出現的金鑰（`gsk_` 開頭），**只會顯示這一次**，先貼到記事本。
4. 順便看一下左側 **Settings → Limits**，記下你帳號實際的額度（期末報告可以用）。

### 步驟 2：Supabase（資料庫與檔案）

1. 到 https://supabase.com 登入，按 **New project**。
2. 名稱隨意；Database Password 自己設一組存好；**Region 選 Northeast Asia (Tokyo) 或 Singapore**，離台灣近比較快。
3. 等專案建好（約 1～2 分鐘）。
4. 左側 **SQL Editor** → **New query**，把 `supabase/schema.sql` 整份貼上，按 **Run**。看到 `Success` 就完成了，會建立 4 張資料表和一個叫 `slides` 的私人檔案空間。
5. 拿兩個值：
   - **Project URL**：左側 **Project Settings → Data API**（或 **API**），長得像 `https://abcdefgh.supabase.co`
   - **Secret key**：**Project Settings → API Keys**，複製 `sb_secret_` 開頭的 secret key。如果你的介面只有舊版的 `service_role` key，用那個也可以。
   - ⚠️ 不要用 `anon` 或 `publishable` key，那是給前端的，在這個專案裡沒有權限（資料表都開了 RLS 而且沒有任何 policy，只有 secret key 讀得到）。

### 步驟 3：把程式碼放上 GitHub

1. 到 https://github.com 建一個新的 repository（建議設成 **Private**），例如 `xmas-ai-host`。
2. 在 repo 頁面按 **uploading an existing file**，把解壓縮後資料夾裡的**所有檔案和資料夾**拖進去（不要拖 `node_modules`），按 **Commit changes**。
   - 會用 git 的話也可以：`git init && git add . && git commit -m "init" && git remote add origin <repo網址> && git push -u origin main`
3. 確認 `.env` **沒有**被上傳（`.gitignore` 已經排除它）。

### 步驟 4：Vercel（網站與後端）

1. 到 https://vercel.com 用 GitHub 登入（選 Hobby 免費方案）。
2. **Add New… → Project**，選剛剛的 repo，按 **Import**。
3. Framework Preset 選 **Other**，其他設定都不用動（`vercel.json` 已經設好）。
4. 展開 **Environment Variables**，新增三個：

   | Name | Value |
   | --- | --- |
   | `GROQ_API_KEY` | 步驟 1 的 `gsk_...` |
   | `SUPABASE_URL` | 步驟 2 的 Project URL |
   | `SUPABASE_SERVICE_KEY` | 步驟 2 的 secret key |

5. 按 **Deploy**，大約 1 分鐘後會給你一個網址，例如 `https://xmas-ai-host.vercel.app`。
6. 打開網址，發起一場測試活動，確認主辦人頁上**沒有**「示範模式」的提示（有的話代表 `GROQ_API_KEY` 沒設好）。

之後改程式只要更新 GitHub，Vercel 會自動重新部署。改了環境變數要到 **Deployments → 最新那筆 → ⋯ → Redeploy** 才會生效。

### 上線前檢查清單

- [ ] 用手機和電腦各開一次，發起活動、加入、填資料
- [ ] 主辦人頁「現在截止填寫」→「開始抽籤」
- [ ] 參加者頁看得到 AI 禮物建議（不是示範資料）
- [ ] 線索卡生成一次，展開「AI 檢查紀錄」看看兩個角色的判斷
- [ ] 上傳一份 PDF，主持頁按「開始簡報」能用左右鍵翻頁
- [ ] 測試完把測試活動留著或刪掉都可以（Supabase → Table Editor 可直接刪資料）

---

## 活動當天怎麼用

**準備期（抽籤後到活動開始）**

1. 主辦人到管理頁的「串場詞」選風格，按「全部生成」，一個一個讀過、修改、按「儲存修改」。
2. 在「參加者」名單看誰的線索還沒確認、誰沒上傳簡報，去群組提醒。
3. 打開主持頁彩排一次。

**活動當天**

1. 主辦人在電腦上打開主持頁（管理頁的「打開主持頁」），在 Google Meet 選「分享分頁」，分享這個分頁。
2. **近況分享**：左側是隨機順序（可以按「重新抽順序」）。畫面先顯示 AI 串場詞，唸完按「開始簡報」，用鍵盤左右鍵翻頁，`Esc` 結束。沒上傳簡報的同學請他自己分享螢幕。按「下一位」換人。
3. **拆禮物**：切到「拆禮物」，輪到的人拆開禮物後，按**空白鍵**依序揭曉：
   他覺得自己會收到什麼 → 線索一 → 線索二 → 線索三 → 揭曉 Santa。
   大家可以在每條線索之間先猜。

---

## 測試

```bash
npm test
```

- `scripts/test-draw.js`：10 人名單抽 1,000 次，檢查沒有人抽到自己、沒有互抽、沒有小圈圈。
- `scripts/test-flow.js`：用記憶體資料庫跑完整流程（17 個檢查點），包括權限：主辦人看不到配對與「關於我」、送禮的人看不到「期望收禮物」、截止後不能修改、不能認領別人的簡報檔等。

---

## 設計說明（可放進期末報告）

### 抽籤

把填完資料的人洗牌（`crypto.randomInt` 的 Fisher–Yates）排成一圈，每個人送給下一位。只要 ≥ 3 人，就保證不會抽到自己、不會兩人互抽、不會出現小圈圈。抽籤在後端執行，先用「條件更新」把活動狀態從 `open` 改成 `drawn` 防止重複抽籤，再寫入 `pairs` 表。每個人只能用自己的 token 查到「我送給誰」，主辦人頁面不回傳任何配對。

### 線索卡 Agent 流程（`lib/ai.js` 的 `clueAgent`）

```
生成者（AI）→ 規則檢查（程式）→ 檢查員（AI）→ 通過 → 本人預覽、編輯、確認
      ↑______________ 沒過：附上原因退回重寫，最多 3 輪 ______________|
```

- **生成者**只拿到 Santa 的「關於我」，拿不到暱稱，從源頭降低洩漏。
- **規則檢查**不呼叫 AI：比對暱稱、使用者自訂的禁用詞（例如真名、社團名），以及「連續 10 個字和原文一樣」的照抄。
- **檢查員**是另一個 prompt、另一個角色、低 temperature，從「10 個熟朋友」的角度判斷會不會一看就猜中，並被要求不要過度嚴格以免一直誤擋。
- 每一輪的線索與判斷都存進資料庫，參加者頁「AI 檢查紀錄」可以展開看，適合截圖放報告。
- 3 輪都沒過就讓 Santa 參考原因自己改；確認送出時會再跑一次規則檢查。

### AI 呼叫的可靠性（`lib/groq.js`）

- 使用 Groq 的 `json_schema`（strict）結構化輸出，後端再用程式驗證一次（數量、預算、句數、長度），不合格就把原因附在對話裡要求修正，最多 3 次。
- 遇到 429：短暫的每分鐘上限就照 `retry-after` 等待後重試；等待時間很長（例如每日上限）就自動換下一個模型。預設順序是 `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-20b`，可以用 `GROQ_MODELS` 環境變數修改。
- 所有 AI 結果存進資料庫，之後只讀取。禮物建議首次生成之外可重新生成 3 次；線索卡可生成 3 次。
- 串場詞由主辦人頁面一個一個排隊送出，活動當天主持頁完全不呼叫 AI。

### 額度估算

一場 10 人的活動：禮物建議約 10～40 次、線索卡約 20～60 次（每次 2～6 個呼叫）、串場詞約 10～20 次，合計大約 40～120 次，分散在三週內。依 Groq 官方文件目前列出的免費方案，這幾個模型各是每分鐘 30 次、每天 1,000 次、每分鐘 8K tokens，實際數字請以你帳號的 Limits 頁為準。

### 權限

沒有帳號，所有權限都靠 token。前端不直接連資料庫；資料表開了 RLS 但沒有任何 policy，所以就算有人拿到公開金鑰也讀不到。每個 API 都先用 token 查出身分、活動與階段：

| 階段 | 判斷方式 | 可以做的事 |
| --- | --- | --- |
| `fill` 填寫期 | 還沒抽籤，且未到截止時間 | 加入、填寫修改資料 |
| `locked` 等待抽籤 | 還沒抽籤，已過截止時間 | 主辦人抽籤 |
| `prep` 準備期 | 已抽籤，未到活動開始 | 禮物建議、線索卡、聊天、簡報、串場詞 |
| `live` 活動中 | 已抽籤，已到活動開始 | 線索卡鎖定；聊天、簡報、主持頁照常 |

### 和構想書的差異

- 加了「現在截止填寫」按鈕：大家都填完時，主辦人不必等到截止時間。
- 拆禮物最後多了「揭曉 Santa」，讓猜謎有答案。
- 線索卡多了「不想出現在線索裡的字」欄位，對應構想書規則檢查裡的「其他明確字串」。
- 禮物建議附上蝦皮、momo、Google 購物的搜尋連結。
- 主持頁在抽籤後就能打開（標示「彩排模式」），方便 12/21～12/24 彩排。

---

## 常見問題

**頁面一直顯示「示範模式」**
Vercel 的 `GROQ_API_KEY` 沒設或拼錯，設好後要 Redeploy。

**出現「資料庫錯誤：relation "public.events" does not exist」**
`supabase/schema.sql` 還沒在 SQL Editor 執行。

**出現「資料庫錯誤：Invalid API key」或權限錯誤**
`SUPABASE_SERVICE_KEY` 填成了 anon／publishable key，請換成 secret key（或 service_role key）。

**簡報上傳失敗**
確認 schema.sql 最後建立 `slides` bucket 的那段有執行成功（Supabase → Storage 裡應該看得到 `slides`）。檔案要是 PDF 且小於 20 MB。

**AI 一直說額度用完**
到 Groq console 的 Limits 頁看是哪個上限。可以在 Vercel 加 `GROQ_MODELS` 換成其他還有額度的模型，或請大家隔天再按。線索卡隨時都可以手寫。

**Supabase 免費專案一週沒人用會暫停**
活動前幾天打開網站或 Supabase 後台確認一下；暫停的話在 Supabase 後台按 Restore 即可。
