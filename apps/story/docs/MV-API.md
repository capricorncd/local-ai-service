# 歌曲 → MV 制作计划

先启动剧本分镜管理 APP，在 Suno 歌曲列表点击「加入 MV 制作计划」，选择已有项目并填写剧本名。服务在该项目的「MV 制作计划」章节添加一话，正文包含原歌词和已有风格提示词；原始歌曲资料另保存在 `episode.mv`，与后续剧本编辑分开。

也可以从音频 APP 的歌曲菜单「发送到分镜管理」交接真实音频、歌词、风格提示词及已经生成或手动校正的 Karaoke 数据。缺少 Karaoke 时可先对齐或明确选择继续发送；关闭对齐窗口取消本次待发送，不取消已提交的歌词任务。后续制作在剧本应用内操作，进度仍为**手动登记**。

接口沿用剧本服务 Bearer 认证，默认地址 `http://127.0.0.1:19878`，Token 来自仓库 `data/story/api-token`。

## 音频 APP 发送与覆盖版本

音频服务提供 `GET /v1/music/jobs/{job_id}/songs/{index}/story` 预检：返回可选项目、该歌曲已有计划和 `karaoke_ready`。歌曲必须成功完成且本地音频存在。导入的 Suno 歌曲沿用原 `source_key`，可识别此前从 Suno Library 直接加入的计划；原生歌曲以任务 ID 和音轨序号关联。

`POST` 同一路径提交 `{project_id,title,transfer_id,allow_without_karaoke,overwrite,expected_revision}`。`transfer_id` 为一次发送意图的 UUID；网络重试复用同一个标识，避免增加重复版本。没有 Karaoke 且未明确允许跳过时返回 409 `karaoke_missing`。已发送却未确认覆盖时返回 409 `already_sent`；分镜项目 revision 已变化时返回 409 `revision_conflict`，需重新确认。

音频后端使用分镜接口 `POST /v1/projects/{project_id}/mv/transfers`，以 multipart 的 `payload` JSON 和 `file` 音频上传；凭据不发送给浏览器。当前支持 WAV、MP3、FLAC、OGG、M4A，最大 95 MB。收到的文件复制进项目 media 目录，原音频不修改。

首次接收创建 MV 计划；确认重发在原计划写入新的 `import_version`，更新音频、歌词、提示词和初始剧本正文，项目历史保留旧正文及旧音频路径。已有分镜保留以供检查，制作进度重置；附带 Karaoke 时歌词阶段标为待确认。项目普通自动保存不会覆盖手动登记进度。

分镜端可试听原音频、查看按行歌词时间、下载完整 Karaoke JSON（含字词数据）；旧版本可从项目历史查看或恢复。`episode.mv` 新增 `audio`、`karaoke`、`source_job_id`、`source_audio_index`、`import_version`、`transfer_id`；`source` 可为 `suno` 或 `audio`。

音频服务默认连接同一仓库的 `data/story`，读取其 Token 与端口；可通过 `STORY_SERVICE_HOME`、`STORY_SERVICE_URL`、`STORY_SERVICE_TOKEN` 指定其他本机部署。仅允许本机 HTTP(S) 地址。

## 加入计划

`POST /v1/projects/{project_id}/mv/plans`

```json
{
  "song_key": "工作区::Suno歌曲ID",
  "song_title": "原始歌名",
  "title": "可修改的剧本名",
  "lyrics": "第一句\n第二句",
  "style_prompt": "cinematic, synth pop",
  "duration_ms": 90000,
  "instrumental": false
}
```

`title` 为 1–200 字，歌词和风格提示词分别最多 20,000 字。空歌词、空风格均可导入。创建成功返回 201 和 `{created:true,plan:{...}}`；同一 `song_key` 重复加入同一项目返回 200、`created:false` 及已有计划，不覆盖标题、正文或进度。相同歌曲可加入不同项目。

计划返回 `project_id`、`project_name`、`episode_id`、`title`、`song_key`、`revision`、`stage`、`stage_label`、`status`、`status_label`、`note`、`progress`、`steps`、`updated` 和 `progress_mode:"manual"`。

## 查询进度

`GET /v1/mv/plans` 查询全部歌曲的关联计划；可用 `?song_key=...` 精确筛选。返回 `{plans:[...]}`。无法读取的旧项目通过可选的 `unavailable_projects` 返回 ID，不阻断其他项目。

阶段顺序：`lyrics`（歌词对齐）、`script`（剧本设计）、`storyboard`（分镜设计）、`assets`（设定图）、`images`（分镜图）、`review`（最终确认）、`export`（工程导出）。状态为 `pending`、`in_progress`、`needs_review`、`completed`、`failed`。百分比为手动登记已完成阶段数 / 7；有进行中、待确认或失败阶段时优先显示其状态，否则显示第一个未完成阶段。

## 手动登记进度

`PATCH /v1/projects/{project_id}/mv/plans/{episode_id}/steps/{stage}`

```json
{"revision": 3, "status": "in_progress", "note": "正在检查歌词时间"}
```

返回 `{project:{...},plan:{...}}`。版本过期返回 409，必须重新读取后再提交；每次登记写入项目历史。普通项目保存、Agent 事务不会覆盖现有进度，也不能更改歌曲关联的来源和 ID。

## Suno 代理接口

- `GET /api/mv/projects`：可选项目列表。
- `POST /api/mv/plans`：`{key,project_id,title}`，歌词和风格从服务器本地歌曲记录读取，不接受客户端伪造的歌词资料。
- `GET /api/mv/plans`：进度回传，歌曲列表每 10 秒刷新，切回窗口时立即刷新。服务不可达时保留已显示进度并标记未更新。

Suno 默认读取相邻仓库 `../local-ai-service/data/story` 的 Token 和 `runtime.json` 端口。移动目录或使用另一音乐库根目录时，配置 `STORY_SERVICE_HOME`；也可指定 `STORY_SERVICE_URL`、`STORY_SERVICE_TOKEN`。地址仅允许本机 HTTP(S)，Token 仅由 Suno 后端使用，不返回浏览器。未启动剧本应用时提示启动并重试。
