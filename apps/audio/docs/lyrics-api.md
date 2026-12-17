# 歌词识别与 Karaoke 时间数据 API

[音频 API 总览](API.md) · [完整接口与字段参考](API-REFERENCE.md)

音频应用新增「歌词对齐」板块。上传音频或视频，歌词留空时自动识别；填写歌词时先通过识别结果定位每行演唱区间，再在区间内对齐，减少长间奏与重复副歌错位。支持导入 UTF-8 TXT/LRC/JSON，结果保存在任务记录，支持同步试听与 JSON、LRC、SRT、ASS 下载。当前不自动分离人声，密集伴奏可先使用人声分离；输入人声音轨必须保留原曲的前奏与静音长度。

## 运行环境

运行 `apps/audio/scripts/setup-lyrics.ps1` 安装独立运行环境；带 `-DownloadModel` 时下载默认 faster-whisper-large-v3 模型（约 3 GB），也可以配置已有完整本地模型目录。推理不会联网下载模型。

配置项：`lyrics.python`、`model_dir`、`ffmpeg`、`output_dir`、`device`、`max_duration`、`timeout_seconds`。默认 CPU，最大 900 秒；CUDA 需要另行准备匹配的运行库。修改配置后重启歌词服务。模型按任务加载，任务结束释放进程，与其他生成任务共享串行队列。

## 上传音频与歌词

默认服务地址 `http://127.0.0.1:19876`，业务接口需要 `Authorization: Bearer <API_KEY>`，仅监听本机。

`POST /v1/lyrics/align/file` 接受 multipart：

- `file`：音频或视频文件，最大 512 MB，沿用上传接口支持的扩展名。
- `lyrics`：可选文本，最多 20,000 字符，按实际演唱顺序逐行填写，包含重复副歌。留空自动识别。
- `lyrics_file`：可选的 UTF-8 TXT、LRC 或 JSON 文件，最大 100 KB，与 `lyrics` 二选一。JSON 只读取 `lyrics` 字段，忽略提示词、链接及其他元数据。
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

- `POST /v1/music/jobs/{job_id}/songs/{index}/lyrics`：使用该歌曲当前默认播放文件及原歌词，返回 202 任务；歌词为空则自动识别。复用音源相同且排队中、执行中或已成功的关联任务，失败或取消后可重试。
- 弹窗中的“重新对齐”经确认后使用 `?force=true` 重新计算整首歌的行与字词时间。原对齐任务保留，同一音源已有任务运行时复用该任务。原歌词为空时使用上次对齐的歌词，同一位置且文本匹配的行沿用声部、唱说和备注。
- `GET /v1/music/jobs/{job_id}/songs/{index}/lyrics`：返回 `{ "job": ... }`，尚未对齐则 job 为 null。
- 两个接口均要求 Bearer Token，index 从 0 开始；来源必须是已完成的音乐任务。结果使用相同的 karaoke JSON 和字幕下载协议。

关联持久保存于任务请求的 source_job_id、source_audio_index，不受最近 200 条记录限制。高亮依据音频 currentTime；未知时间不进行推测高亮。

### 音频旁的歌词与对齐版本

本地生成的歌曲直接使用音频文件名查找 UTF-8 歌词。以 `晚风.01.wav` 为例，其他应用可读取以下文件。

| 文件 | 内容 |
| --- | --- |
| `晚风.01.lyrics.txt` | 生成时保存的歌词全文，保留段落标签、空行和换行。无须对齐，纯音乐和空歌词跳过。 |
| `晚风.01.karaoke.json` | 当前版。顶层沿用 `job.result.karaoke`，增加 `audio_file`（音频文件名）、`title`（显示歌名）、`generated_by`。直接读取 `lines[].words[]`，时间单位为毫秒。 |
| `晚风.01.karaoke_20261216_191530.json` | 历史快照。后缀按本地时间 `yyyyMMdd_HHmmss` 排列，同秒保存时顺延到下一个可用文件名。 |

整曲对齐完成、手动校正保存、修改对齐文本及裁剪重算时间后会同步当前 JSON。仅改显示歌名时更新当前版的 `title`，音频与 JSON 文件名保持不变。历史版保留当时的内容。同名的其他格式录音或无关文件已占用主文件名时，使用包含音频扩展名的备选名，如 `晚风.01.mp3.karaoke.json`。应用启动后会补齐已有的歌曲对齐和本地生成歌曲的缺失文本。用户自行改写的 TXT 不会被覆盖。上传接口无法访问客户端原目录，仍通过任务的 `files` 下载结果。

以下接口使用 Bearer 认证，路径前缀为 `/v1/music/jobs/{job_id}/songs/{index}/lyrics-versions`，针对当前默认播放音频。

- `GET` 读取列表，`POST /refresh` 重新扫描文件。返回 `{default,versions:[{id,name,can_restore}],warning?}`。当前版在前，历史版按文件名时间倒序。
- `PUT /default` 发送 `{"version":"列表返回的历史版本 ID"}`。恢复时先保留旧版，再更新当前对齐和 JSON、LRC、SRT、ASS 导出。原始歌词文本和音频保持不变。时长或格式不匹配的旧版不可恢复。

## 手动校正

`PUT /v1/lyrics/jobs/{job_id}/timing`（Bearer 认证）接收 Karaoke 数据中的 `lines[].words[]` 时间编辑，返回更新后的完整任务。只更新已完成歌词任务的时间；文本、音频路径及模型元数据保留服务端原值。字词时间为整数毫秒，必须在音频时长内、开始早于结束且顺序无重叠；未知时间的 start_ms/end_ms 同时为 null。行时间及 review_count 由字词重新计算，结果增加 `manually_edited: true`，同时更新 JSON/LRC/SRT/ASS 文件。校正不会再次运行识别模型。

歌词对齐界面提供逐行起止时间、当前播放位置打点及字词微调。时间统一显示为 `mm:ss.xxx`。修改行开始时间时，行结束时间固定，已对齐的字词随起点提前或顺延，末字结束时间取行尾。若顺延会让字词越过行尾，则按原时间比例压缩到新的行范围内。未设的结束时间和字词时间保留为空。修改行结束时间仍按比例缩放字词；缺少字词时间时按文本长度分配估计时间。方向键步长支持 0.1、0.2、0.5、1、2、5 秒，首次使用为 0.5 秒。修改后立即记住，所有歌曲共用。开始时间按 ↑ 提前、↓ 延后。步长右侧的按钮可将整首歌词提前或延后，也可按播放位置单独提前当前行及之前的歌词，或提前当前行之后的歌词。每次移动一个步长，行和字词同步平移。音乐任务返回 `lyrics_indices` 标识已有字幕的音轨，列表在歌谱后提供“歌词”入口；主界面播放器固定在底部，播放控制条占满内容区宽度，同步 Karaoke 显示在控制条下方；内容区会按播放器实际高度预留空间。歌词对齐弹窗的歌词位置保持原布局。

## 歌曲歌词翻译

歌曲详情的歌词区默认显示“原文” Tab；添加翻译后显示对应语言 Tab。支持多种语言，每首歌的每种语言只保存一份，重复添加返回 409。支持添加、编辑、删除和复制当前 Tab。翻译单独保存在 music_lyric_translations 表，不修改生成请求的原歌词或 Karaoke 时间轴；仅有导入的歌曲信息、没有本地音频时也可管理翻译。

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

### 微调字词与逐行重新对齐

在「手动校正」中点击行号左侧的「微调字词」。弹窗顶部显示整行歌词，点击字间空隙可拆分，点击下划线可合并相邻字词。下划线仅标记分界，保存时保留原文、空格和标点。拆分时按字符数分配原字词的时间，合并时沿用两个字词的外侧起止时间。

拖动本行进度条定位，点击字词开始或结束时间旁的按钮打点，也可输入时间或用 ↑、↓ 微调。点击右侧播放按钮仅试听该字词。首字开始和末字结束跟随整行时间。字词时间重叠或超出本行范围时，先修正标红的时间再应用。

「该行逐字重新对齐」使用本行时间范围内的音频重新计算字词时间。「清除字词对齐」保留本行范围，把字词时间设为 `null`。在弹窗点「应用」将结果放入校正草稿，点「取消」或按 Esc 放弃本次修改。最后在外层点「保存」写入整曲时间轴。

外层的「重新逐字对齐」会先显示将处理的行数，选择「确定」后对所有起止时间有效的行执行任务。模型在一个任务中加载一次，各行单独对齐。两种重新对齐操作都保留行首尾、声部和唱说标记。批量结果列出成功、跳过和失败的行数，失败行保留原字词时间。

批量接口 `POST /v1/lyrics/jobs/{job_id}/lines/realign` 接受 `{"lines":[{"line_index":0,"start_ms":1200,"end_ms":3500}]}`。行号从 0 开始，须唯一。轮询返回的任务后，`result.lines` 含成功的 `{line_index,line}`，`result.errors` 含失败的 `{line_index,error}`。

`POST /v1/lyrics/jobs/{job_id}/lines/{index}/realign`（Bearer 认证）：请求 `{ "start_ms": 1200, "end_ms": 3500 }`。index 从 0 开始，区间必须在完整音频时长内且开始小于结束。歌曲的编辑试听、单行和批量逐字重对齐都使用歌曲当前的默认播放文件。切换默认版本后可继续校正已保存的时间轴。独立上传的任务使用当次任务的音频。编辑了本行歌词时可传入可选字段 `replacement_text`，对齐草稿使用新词。返回 202 任务及 Location；轮询 `GET /v1/jobs/{id}`，成功时 `result.line` 为重对齐结果，`result.line_index`、`result.alignment_job_id` 标识来源。模型按裁剪区间进行强制字词对齐，时间已加回行开始偏移；不再次识别整首歌，不自动修改原任务，不替换歌曲的整曲对齐关联。

保存接口允许重新分词，原歌词的字和标点须一致。分词器遗漏或归一化的空白按原文还原，字词时间保持不变；重新分词的模型元数据不接受客户端覆盖。字词全部清除时仍保留有效行起止范围，字幕文本导出继续跳过未知字词。

### 编辑边界、冲突和草稿

行时间为字词编辑的固定边界：第一个字词的开始、最后一个字词的结束只读，跟随行首尾；编辑中间字词不更新行首尾。清除字词时间后仍保存 null，播放器在该行起止区间内按字符均匀推进高亮，不把播放估算写回模型对齐结果。

动态歌词的声部标签前显示行号，与手动校正中的编号一致。打开手动校正或完成逐字重新对齐后，缺少有效时长的字词会自动补入草稿。行首缺字从本行开始时间排到下一个已对齐字词的开始时间，中间或行尾缺字使用相邻字词与行尾划定的空档。连续缺失的几个字词按个数均分该段时间。如果可用间隔为零，则与紧随其后的字词一起均分，行尾则与前一个字词均分。补出的时间标记为需校正，点击“保存”后写入时间轴并用于字幕导出。

重叠或倒序的相关行显示红色，并列出行号。“自动纠正时间”仅调整冲突相邻行的交界：前行结束和后行开始（及对应末字结束、首字开始）取重叠区内可用的共享时刻，其他行、两行的另一端及中间字词不变；支持撤销。无法只调整交界解决时，保留原值并提示。

编辑期间自动缓存本机草稿。修改后点击关闭或按 Esc，可选择“继续编辑”“保留草稿并关闭”或“保存并关闭”。保存失败时保留编辑内容。重新进入同一任务的手动校正可恢复草稿。`GET /v1/lyrics/jobs/{job_id}/draft` 为本地恢复草稿入口，Bearer 认证，返回 `{draft: Karaoke|null}`；恢复文件与原任务内容指纹匹配才提供，成功保存后不会重新覆盖最新时间轴。

播放器中，两句歌词间隔小于 3 秒时保留上一句显示，到下一句开始时再切换；间隔达到 3 秒才显示“间奏”。开头不足 3 秒时预先显示第一句。仅影响显示，不改动歌词时间。

编辑底部的“保存”在有修改时启用，保存成功后恢复禁用，保留编辑状态及播放位置。开始时间框按 Tab 自动取上一行结束时间并继续切换焦点，Shift+Tab 不触发填入；首行或上一行结束时间未知时仅切换焦点。

结束时间框按 Tab 自动取下一行开始时间，Shift+Tab 不填入；末行没有下一行时只切换焦点。结束时间留空仍可试听本行：使用下一行的结束时间作为停止点，下一行结束未知或没有下一行时使用完整音频末尾。已有明确但无效（倒序或零长度）的结束时间仍禁止试听。此试听回退不改写行时间。

每次点击“试听本行”都从该行当前设置的开始时间播放，播放中点击也会立即重播，到选定停止点自动停下。需要暂停时可使用上方播放器。“定位未设时间”替代弹窗内的放弃校正：优先滚动到首条时间错误行，无错误时定位到首条行起止未设置完整的歌词，无可定位项目时禁用；关闭弹窗仍保留草稿。

结束时间留空不标红、不提示错误，并可保存为 `end_ms: null`；保留已校正的字词时间，不将试听停止点写回。重新进入编辑后仍为空，可通过“定位未设时间”继续填写。JSON 导出保留完整草稿；LRC/SRT/ASS 暂时跳过行首尾尚未齐全的歌词。已填写但无效或互相冲突的时间仍按原规则检查。

行的开始和结束时间框有值时显示 ×。点击可单独清除该时间，保存后对应字段为 `null`。已校正的字词时间保留。开始时间为空时，需先填写开始时间才能试听本行。

### 每行声部标记

在音乐生成或歌词对齐页面打开「配置 → 设置」，可以调整女声与男声的歌词和标签颜色。女声默认珊瑚红，男声默认蓝色。男声或女声与「合」同时选中时沿用该声部颜色。男女同选、仅选「合」及未标记的行使用主题色。配色对所有歌曲生效，手机端读取下一次歌词时也会使用已保存的颜色。

编辑时每行“试听本行”按钮右侧提供紧凑的“男 / 女 / 合”标签，默认均不选。弹窗底部左下角的“多选”开关默认关闭，此时点击标签替换为该单选，再次点击已选标签可取消；开启后各标签可独立选中、取消，保留“男+女”“合”“男+合”等原始组合。切换模式本身不改写已有声部，关闭多选后再次选择某个标签才替换为单选。“男+女”或仅“合”均可表达合唱；“男+合”表示男声合唱，“女+合”表示女声合唱。“全部设为男”“全部设为女”把所有行替换为对应单选，“清空声部”恢复全部不选。批量操作不修改时间、歌词或字词；字词重新对齐、清除时间、撤销时间纠正和草稿恢复均保留声部标记。

`Karaoke.lines[].vocal_parts` 为可选数组，允许 `male`、`female`、`chorus`，按此顺序保存。空数组表示未标记；旧数据没有该字段也视为未标记。通过原 `PUT /v1/lyrics/jobs/{job_id}/timing` 一并保存，返回任务和 karaoke.json 包含该字段。API 请求省略时保留已有标记，显式传 `[]` 清空。歌词文字与 LRC/SRT/ASS 中的文本不追加标记。

声部右侧的「唱」和「说」表示该行的演绎方式，始终二选一。新行及缺少标记的旧行默认选「唱」。该设置随行保存到 `vocal_delivery`，取值为 `sung` 或 `spoken`。更新接口省略这个字段时沿用已有值。动态歌词预览随当前行显示对应标记。演绎补充说明保存在该行的 `vocal_note` 字符串中。例如「男唱前半句，女唱后半句」。省略字段会保留原说明，传入空字符串可清空。JSON 导出包含已填写的说明。

演绎补充说明框支持搜索预设和直接输入。在「应用设置 → 演绎说明预设」中可以新增、改名、删除和上下移动预设。排序保存在本机，所有歌曲共用；已填写的歌词行保存所选文本，之后修改预设也会保留原说明。

歌词对齐弹窗和歌词时间轴页面使用统一的“导出”按钮：悬停展开可用格式列表，点击 JSON/LRC/SRT/ASS 导出对应文件；也支持点击展开和方向键、Enter、Escape 操作。

### 编辑歌曲原歌词

在歌曲详情选择「原文」旁的铅笔可编辑整首歌词，包括段落标签和空行。保存仅作用于当前录音。已有时间轴按歌词行匹配，保留未改行的字词时间；改词行保留行起止时间、声部和演绎说明，新增行的时间留空。

在手动校正中，点击行歌词旁的铅笔，修改后点「应用」即可预览。可在「微调字词」中使用「该行逐字重新对齐」，按新词计算字词时间并应用，再点击「保存」同步到歌曲原文和字幕导出。已有译文独立保留。
