-- AI 聖誕派對主持人：Supabase 資料表
-- 用法：Supabase 專案 → SQL Editor → New query → 貼上整份 → Run
-- 可以重複執行（已存在的東西會略過）。

-- 活動
create table if not exists public.events (
  id           uuid primary key,
  code         text not null unique,            -- 活動代碼，例如 5CYXTF
  name         text not null,
  starts_at    timestamptz not null,             -- 活動開始時間（UTC 儲存）
  deadline_at  timestamptz not null,             -- 填寫截止時間
  budget_min   integer not null,
  budget_max   integer not null,
  meet_url     text not null default '',
  host_token   text not null unique,             -- 主辦人管理連結裡的 token
  status       text not null default 'open' check (status in ('open', 'drawn')),
  drawn_at     timestamptz,
  mc_style     text not null default 'funny',
  live         jsonb not null default '{}'::jsonb, -- 主持頁狀態：發表順序、揭曉進度
  created_at   timestamptz not null default now()
);

-- 參加者
create table if not exists public.participants (
  id          uuid primary key,
  event_id    uuid not null references public.events(id) on delete cascade,
  token       text not null unique,              -- 個人專屬連結裡的 token
  nickname    text not null,
  profile     jsonb not null default '{}'::jsonb, -- 興趣、願望清單、關於我、期望收禮物……
  completed   boolean not null default false,
  gift_ideas  jsonb,                              -- AI 禮物建議（給我抽到的人）
  gift_regen  integer not null default 0,
  clue        jsonb,                              -- 線索卡：草稿、檢查紀錄、確認版本
  clue_gen    integer not null default 0,
  mc_line     text,                               -- 串場詞
  slide_path  text,
  slide_name  text,
  slide_size  integer,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists participants_event_idx on public.participants(event_id);

-- 抽籤結果：giver 送給 receiver
create table if not exists public.pairs (
  id                uuid primary key,
  event_id          uuid not null references public.events(id) on delete cascade,
  giver_id          uuid not null references public.participants(id) on delete cascade,
  receiver_id       uuid not null references public.participants(id) on delete cascade,
  giver_read_at     timestamptz,                  -- 聊天室已讀時間（紅點用）
  receiver_read_at  timestamptz,
  created_at        timestamptz not null default now(),
  unique (event_id, giver_id),
  unique (event_id, receiver_id),
  check (giver_id <> receiver_id)
);

-- 匿名聊天室訊息
create table if not exists public.messages (
  id          uuid primary key,
  pair_id     uuid not null references public.pairs(id) on delete cascade,
  sender      text not null check (sender in ('santa', 'recipient')),
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists messages_pair_idx on public.messages(pair_id, created_at);

-- 開啟 RLS 而且不建立任何 policy：
-- 用公開金鑰（anon / publishable key）完全讀寫不到，只有後端用 secret key 才能存取。
alter table public.events       enable row level security;
alter table public.participants enable row level security;
alter table public.pairs        enable row level security;
alter table public.messages     enable row level security;

-- 簡報 PDF 的儲存空間：私人 bucket，單檔 20 MB，只收 PDF
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('slides', 'slides', false, 20971520, array['application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = 20971520, allowed_mime_types = array['application/pdf'];
