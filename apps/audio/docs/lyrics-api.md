# 歌词识别与 Karaoke 时间数据 API

[音频 API 总览](API.md) · [完整接口与字段参考](API-REFERENCE.md)

音频应用新增「歌词对齐」板块。上传音频或视频，歌词留空时自动识别；填写歌词时先通过识别结果定位每行演唱区间，再在区间内对齐，减少长间奏与重复副歌错位。支持导入 UTF-8 TXT/LRC/Suno JSON，结果保存在任务记录，支持同步试听与 JSON、LRC、SRT、ASS 下载。当前不自动分离人声，密集伴奏可先使用人声分离；输入人声音轨必须保留原曲的前奏与静音长度。

## 运行环境

运行 `apps/audio/scripts/setup-lyrics.ps1` 安装独立运行环境；带 `-DownloadModel` 时下载默认 faster-whisper-large-v3 模型（约 3 GB），也可以配置已有完整本地模型目录。推理不会联网下载模型。

配置项：`lyrics.python`、`model_dir`、`ffmpeg`、`output_dir`、`device`、`max_duration`、`timeout_seconds`。默认 CPU，最大 900 秒；CUDA 需要另行准备匹配的运行库。修改配置后重启歌词服务。模型按任务加载，任务结束释放进程，与其他生成任务共享串行队列。

## 上传音频与歌词

默认服务地址 `http://127.0.0.1:19876`，业务接口需要 `Authorization: Bearer <API_KEY>`，仅监听本机。

`POST /v1/lyrics/align/file` 接受 multipart：

- `file`：音频或视频文件，最大 512 MB，沿用上传接口支持的扩展名。
- `lyrics`：可选文本，最多 20,000 字符，按实际演唱顺序逐行填写，包含重复副歌。留空自动识别。
- `lyrics_file`：可选的 UTF-8 TXT、LRC 或 Suno JSON 文件，最大 100 KB，与 `lyrics` 二选一。JSON 只读取 `lyrics` 字段，忽略提示词、链接及其他元数据。
- `language`：`auto`（默认）、`zh`、`en`、`ja`、`ko`、`de`、`fr`、`es`、`it`、`pt`、`ru`。

只处理第一条音轨。音频超过配置时长会拒绝处理，不截断。歌词的结构标签、LRC 时间戳和空行会清理。

```python
import os
import time
from pathlib import Path
import requests

base = 'http://127.0.0.1:19876'
headers = {'Authorization': 'Bearer ' + os.environ['LOCAL_AI_API_KEY']}
with open('song.mp3', 'rb') as audio:
    response = requests.post(base + '/v1/lyrics/align/file', headers=headers,
        files={'file': ('song.mp3', audio, 'audio/mpeg')},
        data={'lyrics': Path('lyrics.txt').read_text(encoding='utf-8'), 'language': 'zh'},
        timeout=60)
response.raise_for_status()
job = response.json()
while job['status'] in ('queued', 'running'):
    time.sleep(1)
    response = requests.get(base + '/v1/jobs/' + job['id'], headers=headers, timeout=30)
    response.raise_for_status()
    job = response.json()
if job['status'] != 'succeeded':
    raise RuntimeError(job.get('error') or job['status'])
for line in job['result']['karaoke']['lines']:
    for word in line['words']:
        print(word['text'], word['start_ms'], word['end_ms'], word['needs_review'])
for file in job['result']['files']:
    if file['kind'] == 'lyrics':
        response = requests.get(base + file['url'], headers=headers, timeout=60)
        response.raise_for_status()
        Path('karaoke.' + file['format']).write_bytes(response.content)
```

也可以先 `POST /v1/uploads` 获取 `upload_id`，再 `POST /v1/lyrics/align`：

```json
{"upload_id":"<上传返回的 ID>","lyrics":"第一句\n第二句","language":"zh"}
```

两个提交接口默认 `wait=false`，返回 HTTP 202、任务对象及 `Location`。查询 `GET /v1/jobs/{id}`；取消 `DELETE /v1/jobs/{id}`。`?wait=true` 成功直接返回 `{id,status,files,karaoke,model}`，失败/取消返回 HTTP 500 和任务对象。长音频建议使用异步轮询，避免客户端超时。参数错误为 422，上传不存在为 404，服务未就绪为 503，队列已满为 429。

## 时间数据约定

异步结果为 `job.result.karaoke`；同步结果为 `karaoke`：

- `version: 1`，`time_unit: "ms"`，`language`，`duration_ms`。
- `source: "recognized" | "supplied"`，`input_lyrics` 保留清理后的给定歌词。
- `timing_method: "whisper_cross_attention_dtw"`，`granularity: "model_word"`。
- `lines[]`：`text`、`start_ms`、`end_ms`、`needs_review`、`words[]`。
- `words[]`：`text`、`start_ms`、`end_ms`、`probability`、`needs_review`。
- `warnings[]`、`review_count`。

时间相对原始音轨，单位毫秒。中文通常按字，英文按词；同一模型 token 的汉字可能成组保留，不平均拆分。模型分数不是经过校准的准确率；拖长音、合唱和重复副歌需要试听校正。

不合法、零长度、重叠的字词时间设为 `null`，并标记待校正。低分但有效的时间保留并标记。JSON 保留所有返回字词；LRC/SRT/ASS 跳过含未知时间的行，避免伪造时间。JSON 可供外部编辑器修改。

`files[]` 返回 JSON、按行 LRC、SRT、逐词高亮 ASS，以及 16 kHz 单声道 WAV 试听文件。文本数据 `kind: "lyrics"`，试听 `kind: "audio"`。通过返回的 `url` 带 Bearer 下载，不依赖服务器文件路径。ASS 通过 `\kf` 高亮，并保留字词间的时间间隙。上传原文件不修改，上传与结果沿用现有任务存储规则。

## 已生成歌曲的 Karaoke

音乐生成列表中的“歌词对齐”打开 Karaoke 弹窗，使用原歌曲播放，按已估计的字词时间渐进高亮。点击歌词跳转，支持暂停和拖动。

- `POST /v1/music/jobs/{job_id}/songs/{index}/lyrics`：直接使用该歌曲的音频及原生成歌词，返回 202 任务；歌词为空则自动识别。复用排队中、执行中或已成功的关联任务，失败或取消后可重试。
- `GET /v1/music/jobs/{job_id}/songs/{index}/lyrics`：返回 `{ "job": ... }`，尚未对齐则 job 为 null。
- 两个接口均要求 Bearer Token，index 从 0 开始；来源必须是已完成的音乐任务。结果使用相同的 karaoke JSON 和字幕下载协议。

关联持久保存于任务请求的 source_job_id、source_audio_index，不受最近 200 条记录限制。高亮依据音频 currentTime；未知时间不进行推测高亮。

## 手动校正

`PUT /v1/lyrics/jobs/{job_id}/timing`（Bearer 认证）接收 Karaoke 数据中的 `lines[].words[]` 时间编辑，返回更新后的完整任务。只更新已完成歌词任务的时间；文本、音频路径及模型元数据保留服务端原值。字词时间为整数毫秒，必须在音频时长内、开始早于结束且顺序无重叠；未知时间的 start_ms/end_ms 同时为 null。行时间及 review_count 由字词重新计算，结果增加 `manually_edited: true`，同时更新 JSON/LRC/SRT/ASS 文件。校正不会再次运行识别模型。

歌词对齐界面提供逐行起止时间、当前播放位置打点及字词微调。时间统一显示为 `mm:ss.xxx`。调整行时间按比例缩放已有字词；缺少字词时间时按文本长度分配估计时间并保留待校正标记。音乐任务返回 `lyrics_indices` 标识已有字幕的音轨，列表在歌谱后提供“歌词”入口；主播放器播放时在顶部显示同步 Karaoke。

## 歌曲歌词翻译

歌曲详情的歌词区默认显示“原文” Tab；添加翻译后显示对应语言 Tab。支持多种语言，每首歌的每种语言只保存一份，重复添加返回 409。支持添加、编辑、删除和复制当前 Tab。翻译单独保存在 music_lyric_translations 表，不修改生成请求的原歌词或 Karaoke 时间轴；仅有 SUNO 歌曲信息、没有本地音频时也可管理翻译。

以下接口均使用 Bearer API Key，index 为批次内歌曲索引，不同歌曲的翻译独立：

- GET /v1/music/jobs/{job_id}/songs/{index}/lyric-translations：返回 {"translations":[{"language":"zh-cn","lyrics":"中文译文","created":0,"updated":0}]}；没有翻译时数组为空。
- POST /v1/music/jobs/{job_id}/songs/{index}/lyric-translations：添加翻译，请求 {"language":"zh-CN","lyrics":"中文译文"}，成功返回 201 和新记录。
- PUT /v1/music/jobs/{job_id}/songs/{index}/lyric-translations/{language}：更新现有翻译，请求 {"lyrics":"修订后的译文"}。
- DELETE /v1/music/jobs/{job_id}/songs/{index}/lyric-translations/{language}：删除指定语言的翻译。

删除是逻辑隐藏，返回 `{"deleted":true,"language":"zh-cn"}`，保留历史译文；重复删除返回 404，重新 POST 同语言可恢复为可见并写入新的译文。

语言代码统一为小写连字符形式（例如 ZH_CN 保存为 zh-cn）。译文必填，最多 20000 字符，保留换行与段落标记。不存在、未完成或已删除的歌曲返回 404。

### 添加、修改入口与调用示例

- 歌曲详情 → 歌词：点击“添加翻译”；已有翻译时可直接点击“修改翻译”，也可切换到目标语言 Tab 后修改。
- 歌曲卡片 → 更多操作 → “添加歌词翻译”或“修改歌词翻译”，直接打开对应表单。没有译文时，修改入口会提示先添加。
- APP 的 API 页面新增“歌词翻译 API”区域，列出查询、添加、修改、删除接口及请求体。交互文档 /docs 按 Music lyric translations 分组提供相同接口及响应结构。

添加译文：POST /v1/music/jobs/{job_id}/songs/{index}/lyric-translations
请求体：{"language":"zh-CN","lyrics":"第一行译文\\n第二行译文"}

修改译文：PUT /v1/music/jobs/{job_id}/songs/{index}/lyric-translations/zh-cn
请求体：{"lyrics":"修订后的译文"}

两种请求均使用 Authorization: Bearer <API_KEY> 与 Content-Type: application/json。添加返回 201，修改返回 200，响应包含 language、lyrics、created、updated。修改语言不存在时返回 404，不会自动新增或覆盖其他语言。
