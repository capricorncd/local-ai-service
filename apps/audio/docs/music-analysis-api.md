# 音乐自动分析与可校正时间轴 API

[音频 API 总览](API.md) · [完整接口与字段参考](API-REFERENCE.md)

歌曲列表的“自动分析”和左侧“音乐分析”页面共用这些接口。所有业务接口均使用现有的 `Authorization: Bearer <API_KEY>`，不需要桌面专用 `X-Desktop-Key`。默认本机服务地址 `http://127.0.0.1:19876`，实际地址及 Key 在 App 的“API 接入”中查看。OpenAPI 为 `/openapi.json`，交互文档为 `/docs`。

## 接口

| 方法 | 地址 | 用途 |
| --- | --- | --- |
| POST | `/v1/music/analyze/file` | multipart 直接上传音频或视频并分析 |
| POST | `/v1/music/analyze` | 已上传的 `upload_id` 创建分析任务 |
| GET / POST | `/v1/music/jobs/{job_id}/songs/{index}/analysis` | 读取／分析列表中的指定歌曲 |
| GET | `/v1/music/analysis` | 最近 200 个分析任务摘要 |
| GET | `/v1/music/analysis/{analysis_id}` | 任务、当前时间轴、修订号、源音频过期状态 |
| PUT | `/v1/music/analysis/{analysis_id}/timeline` | 带修订号保存校正后的 BPM 及完整事件列表 |
| GET | `/v1/music/analysis/{analysis_id}/export?format=json` | 导出当前 JSON，`format=txt` 导出文本 |
| GET | `/v1/music/analysis/{analysis_id}/export?format=json&revision=0` | 原始分析；其他修订号读取对应历史版本 |
| DELETE | `/v1/jobs/{analysis_id}` | 取消排队中／运行中的任务 |

POST 返回 `202` 任务对象，其 `id` 即 `analysis_id`。轮询 `GET /v1/music/analysis/{id}`，直到 `job.status` 为 `succeeded`、`failed` 或 `cancelled`。完成后 `timeline` 才存在。已有 `/v1/jobs/{id}` 也可查询原始任务，但人工校正后的版本应从专用分析接口读取。

歌曲 POST 默认复用未过期的已完成分析；`force:true` 创建新分析并保留旧任务。同一来源已有排队／运行任务时返回现有任务，防止连点重复加载模型。重新分析不会覆盖已有校正。

## 上传与调用

```python
import time
import requests

base = 'http://127.0.0.1:19876'
session = requests.Session()
session.headers['Authorization'] = 'Bearer <API_KEY>'
with open('song.wav', 'rb') as audio:
    response = session.post(base + '/v1/music/analyze/file',
        files={'file': ('song.wav', audio, 'audio/wav')},
        data={'title': '示例歌曲', 'separate_drums': 'true',
              'detect_instruments': 'true', 'event_threshold': '0.25'})
response.raise_for_status()
analysis_id = response.json()['id']
while True:
    response = session.get(base + '/v1/music/analysis/' + analysis_id)
    response.raise_for_status()
    result = response.json()
    if result['job']['status'] not in ('queued', 'running'):
        break
    time.sleep(2)
if result['job']['status'] != 'succeeded':
    raise RuntimeError(result['job']['error'])
print(result['timeline'])
```

已上传文件用 JSON 调用 `/v1/music/analyze`：

```json
{"upload_id":"上传返回的ID.wav","title":"歌名","separate_drums":true,"detect_instruments":true,"event_threshold":0.25}
```

歌曲 POST 支持相同三个分析选项及 `force`，不传请求体时使用默认值。阈值范围 0.05–0.95；调低会增加候选及误检。上传仅接受现有上传服务支持的音频／视频格式，最大 512 MB；分析完整音轨最长 900 秒。超过时长会失败，不会默默分析前 15 分钟。

## 数据与校正

时间统一为相对完整音频起点的**整数毫秒**，不按视频帧网格改写。事件 `kind`：

- `beat` 节拍、`downbeat` 重拍：Beat This! 模型结果，不等于实际鼓击。
- `drum_hit`：HDemucs 鼓分轨中的频谱瞬态，可能串音或漏检；分数为相对瞬态强度。
- 启用鼓分离时还复用同时得到的人声分轨，提取 `人声活动（声部待确认）` 区间，并将分离人声交给声部分类器，减少伴奏干扰。活动检测仍可能把串音当人声，不能替代歌词识别。
- `tempo`：局部 BPM，数值在 `value` 中；全曲 BPM 在 `tempo.bpm`。
- `instrument`、`vocal`：PANNs Cnn14 DecisionLevelMax 的帧级 AudioSet 候选，以 100ms 网格汇总。网络插值并不意味着 10ms 或 100ms 的实际边界准确率。边界可能相差 0.5–1 秒或更多。
- `lyric`：复用歌曲当前 Karaoke 数据。只有歌词内容能对应明确的“男：／女：／合：”标注时才转入相应声部；未标注不根据音高猜测。
- `section`、`note`：支持手工补充段落、器乐进入点、镜头提示等。此版本不自动声称识别了主歌／副歌。

每个事件保留 `id, label, start_ms, end_ms, duration_ms, source, score, confirmed, note`。允许人声与多种乐器同时出现。`score` 是模型分数而非校准置信度，乐器存在不代表在混音中主导。AudioSet 不含琵琶专类，“弹拨弦乐”“筝类”候选不能直接认定为琵琶；男女声候选重叠也不能直接认定为男女合唱。确认范围仍需试听校正。

读取后带当前 `revision` 提交完整事件列表：

```python
timeline = result['timeline']
timeline['events'][0]['start_ms'] = 1200
edit = {'revision': result['revision'], 'bpm': timeline['tempo']['bpm'],
        'events': timeline['events']}
response = session.put(base + '/v1/music/analysis/' + analysis_id + '/timeline', json=edit)
response.raise_for_status()
```

时间点事件允许起止相同，普通区间必须 `end_ms > start_ms`。时间不得超出音频长度，事件 ID 必须唯一。修改时间、类型、标签或数值后，服务端将来源标记 `manual` 并清除旧模型分数，避免把人工修改误作模型证据。只修改确认状态或备注则保留原始模型来源。

手动改全曲 BPM 不会移动已经识别的节拍、歌词或乐器事件；节拍网格的具体位置应单独校正，避免静默改动所有时间。

并发旧修订号返回 `409`，无效时间或字段返回 `422`，认证失败 `401`。每次保存增加版本，原始任务内的 `result.analysis` 及磁盘 `analysis.raw.json/.txt` 保持原始状态。导出默认取最新保存版本。源音频修改或丢失后返回 `stale:true`，禁止继续保存，保留历史导出并标注 `source_audio_stale`。

## 运行与资源

分析使用音乐 Python 和 FFmpeg 配置，不要求配置 YuE2 生成模型。与现有生成任务共享单进程队列，可在 CPU 或 CUDA 下运行。Beat This! → HDemucs → PANNs 依次加载并释放，减少同时驻留的显存和内存。首次运行下载官方模型，音频不会发送给模型供应商。模型缓存位于配置的 HDemucs 模型目录同级 `MusicAnalysis`。

依赖已纳入 `requirements/music.lock.txt`，新机器按原音乐运行环境安装脚本同步即可。Beat This! 失败则整个任务失败；可选鼓分离／乐器检测失败时保留已完成部分，并在 `timeline.stages`、`timeline.warnings` 和页面警示中明确显示，不能把任务成功等同于全部项目已检出。

可复用外部 JSON／TXT 作为分镜证据；本功能不自动批准镜头，不更改 MV 音源，不把时间轴自动转换为 H3 `17n+5` 帧长。视频帧数对齐应在后续镜头规划中进行。

官方模型与实现：[Beat This!](https://github.com/CPJKU/beat_this)、[PANNs](https://github.com/qiuqiangkong/panns_inference)、[HDemucs](https://docs.pytorch.org/audio/stable/generated/torchaudio.models.hdemucs_high.html)。
