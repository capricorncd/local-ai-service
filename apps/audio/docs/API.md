# 音频应用 API

手机 Web 音乐库：电脑音乐生成页点击「手机访问」扫码；支持工作区 / 专辑浏览、播放、评分和收藏。详见 [手机访问说明](music-mobile.md)。

[全部应用](../../../API.md) · [完整接口与请求模型](API-REFERENCE.md)

默认地址 `http://127.0.0.1:19876`。业务接口使用音频应用自己的 `Authorization: Bearer <token>`。桌面默认从 `%APPDATA%\studio.local-ai.manager\api-token` 读取；单独运行默认为 `apps/audio/data/api-token`，指定 `--data-dir` 后以该目录为准。`GET /health` 无需认证。在线文档 `/docs`，字段 schema `/openapi.json`。

## 功能入口

默认仅监听本机。局域网调用可通过 `--host 0.0.0.0` 或 `LOCAL_AI_HOST=0.0.0.0` 启用，桌面版须从设置环境变量的终端重启；见[局域网配置、跨域与防火墙](../../../API.md#局域网访问)。

| 能力 | 接口 | 详细说明 |
| --- | --- | --- |
| 状态与配置 | `/v1/status`、`/v1/config`、`/v1/services/{name}/restart` | 下文配置生命周期 |
| 上传、任务、下载、播放 | `/v1/uploads`、`/v1/jobs`、`/v1/playback` | 下文共享契约 |
| YuE2 音乐 | `/v1/music/generate`、`/v1/music/lora-options` | [LoRA](music-lora.md)、[预设](music-presets.md)、完整参考中的 MusicRequest |
| 外部歌曲导入 | `GET/POST /v1/music/imports` | [导入与来源](music-imports-api.md) |
| 工作区与专辑 | `/v1/music/workspaces`、歌曲元数据、评分、播放标记 | [工作区 API](music-workspace-api.md) |
| 歌词翻译 | `/v1/music/jobs/{job_id}/songs/{index}/lyric-translations` | [歌词与翻译](lyrics-api.md) |
| 歌词识别与校正 | `/v1/lyrics/align`、歌曲 `/lyrics`、`/v1/lyrics/jobs/{job_id}/timing` | [歌词 API](lyrics-api.md) |
| 对话识别 | `/v1/audio/transcribe` | [ASR API](asr-api.md) |
| 音乐分析 | `/v1/music/analyze`、`/v1/music/analysis` | [音乐分析 API](music-analysis-api.md) |
| TTS / 换声 | `/v1/tts/generate`、`/v1/voice/convert`、`/v1/voices` | [TTS](tts-api.md)、[换声](voice-api.md) |
| AuK 音频编辑 | `/v1/audio/edit` | [AuK](auk.md) |
| 降噪 / 分离 / 音效生成 | `/v1/denoise`、`/v1/separate`、`/v1/sfx/generate` | 下文 |
| 已有歌曲来源与音频编辑 | 歌曲 `/audio-edit`、任务 `/source`、`/reference-audio` | 下文；编辑会重新编码音频 |
| 音效库 | `/v1/sounds`、`/v1/categories`、`/v1/sounds/scan` | 下文 |
| 发送 MV | 歌曲 `/story` | [MV 交接](../../story/docs/MV-API.md) |

## 配置生命周期

`GET /v1/config` 返回完整 Config；`PUT /v1/config` 是整体保存，成功返回 `{"saved":true,"message":"..."}`。建议先读取完整配置、修改目标字段、再写回，避免省略字段恢复默认值。

保存不立即改变正在使用的配置。调用 `POST /v1/services/{name}/restart` 应用配置，并读取 `/v1/status` 的服务 `status`、`message`、`pending_restart`、`busy`。服务名支持 `music`、`denoise`、`separation`、`sfx`、`tts`、`vc`、`auk`、`lyrics`、`asr`、`library`。服务状态可能为 `checking`、`ready`、`needs_config`、`stopped`；`health` 正常不等于所有模型就绪。

服务仍有排队/执行任务或音效库正在扫描时重启返回 409；未知服务 404，未就绪的任务提交一般返回 503。音频模型通过共享队列串行执行，队列最多 32 项。`GET /v1/logs` 返回最近最多 200 行日志。

## 上传与任务

`POST /v1/uploads` 使用 multipart `file`，返回 `{"upload_id":"...wav","size":12345}`。允许 WAV/MP3/FLAC/OGG/M4A/AAC/OPUS、MP4/MOV/MKV/WEBM/AVI；单文件最多 512 MiB，不能上传空文件。扩展名通过只代表上传被接收，实际可解码性和时长由后续服务校验。`upload_id` 是服务生成的标识，不能用任意本地路径替代。

大多数推理端点支持查询参数 `?wait=false`，推荐自动化采用该方式；默认值按接口不同，完整参考中逐项列出：

| 接口 | wait 默认值 | 异步返回 |
| --- | --- | --- |
| music/sfx/tts/voice/AuK/denoise/separate | `true` | 202 Job，通常带 `Location: /v1/jobs/{id}` |
| lyrics/ASR（含 `/file`） | `false` | 202 Job |
| 歌曲歌词、音乐分析 | 固定异步，没有 wait | 202 Job |

单个任务 Job 的主要字段：

```json
{
  "id": "job-id", "service": "denoise", "status": "queued",
  "created": 0, "updated": 0,
  "request": {}, "result": null, "error": null
}
```

`created/updated` 为 Unix 秒；`request` 是保存的实际参数。`queued → running → succeeded/failed/cancelled`。成功后 `result` 由服务决定，常含 `files:[{path,url,...}]`；使用返回的 `url` 下载，不猜测文件名。音乐 Job 还含 `song_metadata`、`song_annotations`、`deleted_indices`、`played_indices` 等；字典中的歌曲索引使用字符串键。不存在统一必填 `progress` 字段。

`GET /v1/jobs` 仅返回最新 200 条非导入任务；导入歌曲使用 `/v1/music/imports`。`GET /v1/jobs/{job_id}` 不受列表数量限制。`DELETE /v1/jobs/{job_id}` 取消 queued/running，终态返回 409，不删除历史或文件。

`wait=true` 成功为 200 `{"id":...,"status":"succeeded",...result}`，没有外层 `result`；失败为 500 完整 Job。超时不等于任务取消，重新提交推理一般会创建重复任务，应保存已返回的 ID 并优先查询。

可运行的 PowerShell 降噪示例（需服务、模型和 FFmpeg 已配置）：

```powershell
$base = 'http://127.0.0.1:19876'
$token = (Get-Content "$env:APPDATA/studio.local-ai.manager/api-token" -Raw).Trim()
$auth = @{ Authorization = "Bearer $token" }
$upload = Invoke-RestMethod "$base/v1/uploads" -Method Post -Headers $auth -Form @{file=Get-Item 'D:/media/input.wav'}
$body = @{upload_id=$upload.upload_id} | ConvertTo-Json
$job = Invoke-RestMethod "$base/v1/denoise?wait=false" -Method Post -Headers $auth -ContentType 'application/json' -Body $body
$deadline = (Get-Date).AddMinutes(30)
while ($job.status -in @('queued','running')) {
    if ((Get-Date) -gt $deadline) { throw "等待超时；任务仍可通过 ID $($job.id) 查询" }
    Start-Sleep -Seconds 2
    $job = Invoke-RestMethod "$base/v1/jobs/$($job.id)" -Headers $auth
}
if ($job.status -ne 'succeeded') { throw ($job | ConvertTo-Json -Depth 20) }
Invoke-WebRequest ($base + $job.result.files[0].url) -Headers $auth -OutFile './denoised.wav'
```

此示例的 `-Form` 需要 PowerShell 7；单独运行服务时修改 Token 路径。

## 降噪、分离和音效

`POST /v1/denoise` 接受 `{"upload_id":"...","segment_seconds":20,"max_duration":1800}`；两个数值选项可省略。`/v1/denoise/file` 直接传 multipart，file/segment_seconds/max_duration 是表单字段，wait 仍是查询参数。降噪输出为 48 kHz 单声道 WAV。

`POST /v1/separate` 接受 `{"upload_id":"...","mode":"both","title":"示例"}`；`/file` 变体接收同名表单字段：

| mode | 所需服务 | 产物 |
| --- | --- | --- |
| `speakers`（默认） | separation | 两条说话人音轨，16 kHz 单声道 |
| `music` | music | 人声和伴奏，44.1 kHz 立体声 |
| `both` | separation 与 music | 两个串行任务，成功共四轨 |

`segment_seconds`（2..120 秒）及 `max_duration`（1..7200 秒）仅应用于说话人分离，音乐分离固定使用其分块策略及 900 秒上限。both 异步返回 202 `{"mode":"both","jobs":[Job,Job]}`，分别轮询；同步返回 `{mode,status,jobs,files}`。任一任务失败同步返回 500，已成功的输出保留；部分提交失败响应为 `{detail,status:"partial",jobs:[已接受任务]}`，不要丢失已接受任务 ID 或盲目重交整批。

`POST /v1/sfx/generate` 最小请求 `{"prompt":"Rain hitting a window"}`。可选 `seconds`（1..30）、`count`（1..4）、`num_inference_steps`、`cfg_scale`、`sigma_shift`、`seed`，输出 48 kHz 单声道；准确默认值、范围和继承配置见完整参考中的 SfxRequest。

## 播放、预览和曲谱

普通文件下载需要 Bearer。浏览器 `<audio>` 不方便附加请求头时，先调用：

```json
{"source":"/v1/jobs/job-id/files/0"}
```

发送到 `POST /v1/playback`，返回 `{"url":"/v1/playback/随机票据"}`；该相对 URL 无需额外请求头，支持 Range。票据有效 6 小时、最多 256 项、服务重启失效。source 还支持 `/v1/sounds/{id}/audio`、`/v1/voices/{id}/audio`、`/v1/music/jobs/{job_id}/reference-audio`，不接受任意文件路径或远端 URL。

`POST /v1/uploads/{upload_id}/audio-preview?service=music` 提取最多 900 秒、24 kHz 单声道 PCM16 WAV，返回 `audio_base64`；service 指定 FFmpeg 配置来源。默认 music，其他选项见参考。此操作不启动 GPU 模型；FFmpeg 缺失 409、提取失败或超时 422。

`GET /v1/jobs/{job_id}/scores/{index}` 默认返回 `{abc,format:"abc",audio_index,mode}`；`?download=true` 下载 ABC 文本。曲谱 index 与 `audio_index` 含义不同。

## 歌曲音频编辑与校正

先 `GET /v1/music/jobs/{job_id}/songs/{index}/audio-edit` 取得秒单位的 duration、sample_rate、channels 与字符串 revision，再 POST 同一路径：

```json
{
  "revision":"从 GET 获取的源文件散列",
  "clips":[{"start":0,"end":5},{"start":5,"end":8,"muted":true},{"start":8,"end":12,"gain_db":-6}],
  "fade_in":0.2, "fade_out":0.5, "gain_db":-1, "overwrite":false
}
```

每个保留段可单独设置 `gain_db`（−24～+24 dB，默认 0）和 `muted`（默认 false）。顶层同名参数控制整曲，两级增益相加。任一级设为 `muted: true` 时，对应范围音量为 0%，时长保持不变。上例保留了 5～8 秒的静音，8～12 秒合计降低 7 dB。在同一路径追加 `/loudness` 并 POST 相同参数可只读测量修改前后的响度。

按源时间顺序拼接保留段，最多 200 段，不能重叠、倒序、越出源音频。输出重新编码。返回 `{saved,duration,backup,job}`。默认保留原件备份，overwrite=true 成功后不保留备份。服务一次只接受一个编辑保存，音源变化/并发/渲染保存失败为 409。只调音量或淡入淡出时保留原歌词对齐。裁剪时按保留片段换算每行和字词的时间，完全剪掉的内容保留歌词并清空对应时间。音乐分析需重新执行。

歌词 timing 接口只接收原有字词的时间校正，不能改词或增删行。先读歌词 Job.result.karaoke，保持每行和每词数量，再 PUT `/v1/lyrics/jobs/{job_id}/timing`：

```json
{"lines":[{"words":[{"start_ms":100,"end_ms":350,"needs_review":false}]}]}
```

示例只适用于原数据恰好一行一个词；实际应提交所有行/词。时间为整数毫秒，未知时间同时传 null；按词和行顺序排列，不可重叠。行时间由字词自动计算，提交中的 text 不会覆盖可信原文。详见 [歌词 API](lyrics-api.md)。

## 音效库

配置 library.directory/database 并重启 library 后，`POST /v1/sounds/scan` 更新索引，返回 `{count}`；扫描中重复调用 409。只扫描配置目录中的媒体，跳过符号链接。

`GET /v1/sounds?category=...&q=...&limit=50&offset=0` 返回 `{total,items}`，limit=1..200，offset≥0；category 精确匹配相对文件夹，q 不区分大小写搜索文件名。items 包含 `id,root,path,name,category,size,modified,url`；`modified` 为 Unix 秒，size 为字节。`GET /v1/categories` 返回 `{category,count}` 数组；通过 items.url 下载原文件。`GET /v1/sounds/{sound_id}/audio` 在源文件缺失或离开配置目录时返回 404。

## 内部接口边界与错误

桌面回收歌曲/整组任务、谱编辑再生成、翻唱/参考音频生成、内部曲谱转录、Breeze 下载位于 `/internal/*`，使用 `X-Desktop-Key`，仅在 `LOCAL_AI_DESKTOP=1` 启动时可用，普通 Bearer 不能替代。完整参考为审计列出这些接口，不代表对外开放。公共取消接口与内部回收接口语义不同；外部导入音频回收只隐藏应用记录，保留外部文件。

共同错误、Token 位置差异见[总入口](../../../API.md)。运行依赖缺失通常 503，LoRA 内容或路径校验可能 400，队列满 429；任务运行失败写入 error，不应自动无限重试推理。
