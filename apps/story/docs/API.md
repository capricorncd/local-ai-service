# 剧本与分镜 Agent API

[全部应用](../../../API.md) · [完整接口与字段参考](API-REFERENCE.md) · [MV 交接](MV-API.md) · [手机网关](MOBILE-API.md)

默认地址 `http://127.0.0.1:19878`，默认仅监听本机。`/docs` 是交互式文档，`/openapi.json` 提供字段 schema。业务接口必须带 `Authorization: Bearer <token>`。局域网调用可通过 `--host 0.0.0.0` 或 `LOCAL_AI_HOST=0.0.0.0` 启用，见[监听地址、跨域与防火墙配置](../../../API.md#局域网访问)。

桌面应用与开发服务使用同一数据目录，Token 在应用根目录 `data/story/api-token`。这是剧本应用自己的 Token，不是图片或音频应用的 Token。不要将 Token 放入 URL、项目文件或提示词。

## 读取范围

| 方法与路径 | 内容 |
| --- | --- |
| `GET /health` | 无需认证的存活检查 |
| `GET /v1/changes?project_id=...` | 项目内容、审片、设置和指定项目的任务变更标记。页面可比较上次结果，按需重新读取对应数据。 |
| `GET /v1/projects` | 已打开的剧、项目 ID、名称和目录 |
| `GET /v1/projects/{id}` | 整部剧的完整可保存文档，包含 revision |
| `GET /v1/projects/{id}/content` | 整部剧的章节、剧本、分镜和资产 |
| `GET /v1/projects/{id}/content?chapter_id=...` | 指定季／章，包含所有话的剧本和分镜 |
| `GET /v1/projects/{id}/content?episode_id=...` | 指定话；可与 chapter_id 一起限制范围 |
| `GET /v1/projects/{id}/content?include_assets=false` | 省略资产列表；默认包含 |
| `GET /v1/projects/{id}/media/{filename}` | 已导入的项目素材（需要认证） |
| `GET /v1/skill` | 实际发送给文字模型的文字分镜 Skill |

范围读取的文档仍带整部剧的 revision。**不能把范围读取结果 PUT 回整部剧**，否则会替换掉未返回的章节。局部编辑用 PATCH 或事务接口。

## 创建与局部修改

所有修改体必须带最近读取的 `revision`。成功返回新 revision、受影响的 `ids` 和完整 `project`。每次调用在同一把项目存储锁中执行“检查版本 → 验证 → 历史快照 → 原子写入”。`reason` 和 `actor` 会记入历史。

| 方法与路径 | 行为 |
| --- | --- |
| `POST /v1/projects/open` | `{directory, name}` 创建剧；省略 name 打开目录内 story.json |
| `POST /v1/projects/{id}/chapters` | 创建季／章 |
| `POST /v1/projects/{id}/chapters/{chapter}/episodes` | 创建话／特别篇 |
| `POST /v1/projects/{id}/episodes/{episode}/shots` | 创建镜头 |
| `POST /v1/projects/{id}/assets` | 创建资产 |
| `PATCH /v1/projects/{id}/chapters/{target}` | 局部更新季／章 |
| `PATCH /v1/projects/{id}/episodes/{target}` | 局部更新话，例如 script |
| `PATCH /v1/projects/{id}/shots/{target}` | 局部更新分镜，例如 dialogue、duration |
| `PATCH /v1/projects/{id}/assets/{target}` | 局部更新资产；角色改名同步关联分镜的说话人 |
| `PUT /v1/projects/{id}` | 替换完整文档，需要原始完整内容与最新 revision |

例：新增季。

```json
{"revision":12,"actor":"Codex","reason":"新增第二季","data":{"title":"第二季"}}
```

例：更新某话的文字分镜剧本。

```json
{"revision":13,"actor":"Codex","reason":"优化雨夜开场","data":{"script":"1-1 废弃仓库 [内] [夜]\n镜1（全景 / 平视 / 固定）3秒\n△ 陈墨推开铁门。"}}
```

## 多项修改的原子事务

`POST /v1/projects/{id}/transactions`。一次请求最多 200 个操作，仅产生一次版本变化和一条历史记录。任何操作失败，全部不写入。

```json
{
  "revision":14,
  "actor":"Codex",
  "reason":"调整对话节奏并添加反应镜头",
  "operations":[
    {"action":"update","entity":"shot","id":"真实镜头ID","data":{"dialogue":"等等！","duration":2}},
    {"action":"create","entity":"shot","parent_id":"真实话ID","data":{"title":"回头","description":"陈墨停下脚步，回头望向门口。","duration":3}}
  ]
}
```

`entity` 支持 chapter、episode、shot、asset、project；`action` 支持 create、update、delete。project 仅允许 update name、width、height、fps、style。新建 ID 由服务产生。create episode 的 parent_id 是章 ID，create shot 是话 ID。删除仍被镜头引用的资产会返回 409，需先在同一事务中移除引用。更改数组字段会替换整个数组；优先用针对实体的操作，以保留未涉及内容。

冲突：HTTP 409，重新 GET 最新内容，合并自己的修改后再发送。不要仅把 revision 改为最新值盲目重试。非法字段／未知资产／不正确时长返回 422。媒体文件先上传，不能伪造文件路径。历史不会删除媒体文件，故恢复旧版本仍可访问原素材。

## 历史与恢复

- `GET /v1/projects/{id}/history`：版本、修改时间和原因。
- `GET /v1/projects/{id}/history/{version}`：完整旧快照，version 为列表返回的八位字符串。
- `POST /v1/projects/{id}/history/{version}/restore`：请求 `{ "revision":当前版本 }`。恢复产生新版本，当前状态也被保留，不回退 revision 计数。
- UI 未编辑时每四秒同步外部 Agent 保存的最新版本；有未保存内容时保留草稿，冲突不会自动覆盖。

## 文字 Agent 与导入

`POST /v1/import-script`：multipart 的 `file`，支持 .md/.markdown/.txt，UTF-8（含 BOM）或 GB18030。只返回解析章节，不直接改项目。无标题文本保存为单话，正文不删改。

`POST /v1/projects/{id}/agent` 接受 `mode`（`rewrite` 或 `shots`）、`content`（选区或整话正文）、`instruction` 和可选的 `episode_id`。指定 MV 话时，服务向模型提供该话逐行的时间、歌词、声部、唱说方式、补充说明和待复核状态。整话改写保留逐行参照，选区改写仅返回选区的替换内容。rewrite 返回 `{text}`，shots 返回校验过的 `{shots}`，检查提案后通过 PATCH 或事务应用。

## 生成图片与角色素材

`POST /v1/projects/{id}/media` 上传图片或声音；返回项目相对 `path` 及 `metadata`。图片像素不重编码，不臆造历史图片的原始提示词。PNG 读取 ImageAssetMetadata；缺失时在项目副本中写入 `generation_prompt: null`、`generation_prompt_status: unavailable` 并备份原上传字节。已有不兼容记录会保留并返回 warning。JPEG/WebP 可以保存，但当前不解析或重写其 XMP。

`POST /v1/projects/{id}/generate`：`{kind:"asset"或"shot",target_id:"资产ID／镜头ID",prompt:"补充说明"}`。shot 每次产生一张可绑定的效果图。接口调用独立 image 应用，模型和显存由 image 管理。

新生成 PNG 在保存到项目时插入完整实际提示词、参考记录，设定图另存描述和一致性要求。写入前备份，写入后验证像素／颜色／透明通道关键数据摘要与元数据回读。保留已有 ComfyUI prompt/workflow。设定描述来源为用户设计文档，需人工核对成图，不冒称视觉识别结果。

## 对白转语音

`GET /v1/audio/voices`：代理音频应用的音色列表。

`POST /v1/projects/{id}/speech`：`{"shot_id":"真实镜头ID","revision":当前版本,"use_reference":true}`。

服务从镜头读取 **dialogue 正文**，不会朗读 speaker、emotion、delivery、O.S. 或 V.O. 字段。角色按 speaker 精确匹配；同名歧义拒绝生成。优先用角色 voice 文件和 voice_reference_text 做克隆，否则使用 voice_preset；无角色时使用默认音色。`use_reference:false` 强制预设模式。

- Qwen3-TTS 预设模式：voice_description 和 emotion 进入 instruct；克隆模式不支持 instruct，会明确返回 warning。
- Breeze TTS 2：用声音描述和情绪设计音色；克隆必须填写准确参考原文。
- 一镜一个说话人。多人对话请拆镜，避免把角色名前缀朗读为台词。
- 完成的 WAV 保存到项目；应用前校验对白和说话人仍与提交时一致，否则 409。
- 不自动改变镜头时长。UI 提供“镜头匹配音频时长”；导出拒绝把较长配音硬截断。对白变化后旧配音标为过期，导出不使用旧配音。

## 任务、应用与导出

- `GET /v1/projects/{id}/jobs`：图片／配音任务记录。
- `GET /v1/projects/{id}/jobs/{jid}`：同步上游状态，完成时下载结果并验证。关闭 UI 后上游继续执行；再次查询可恢复结果。需保持原图片／音频服务可访问。
- `POST /v1/projects/{id}/jobs/{jid}/cancel`：取消上游任务。
- `POST /v1/projects/{id}/jobs/{jid}/apply`：`{"revision":当前版本}`，将完成结果绑定回原实体，同时创建历史。
- `GET /v1/projects/{id}/export/{episode}?group=true`：包含 project.json、storyboard.json、media/images、media/audios 的 ZIP。group=true 合并相邻同场镜头，false 一镜一 Clip。禁用镜头保留分镜记录但不生成可运行 Clip。配音生成 audio 轨，字幕标记为估算时序。遵循 Timeline 0.17.23、project schema 4、storyboard schema 1。

设置：`GET/PUT /v1/settings`。文字模型支持 Ollama 与 OpenAI 兼容接口；图片、音频仅允许本机地址，远程文字接口要求 HTTPS。设置含私密密钥，不应发给语言模型或写入项目。使用远程文字接口意味着将所选正文和资产文字描述发送给用户配置的提供商。

## Python 调用示例

设置 `STORY_APP_ROOT` 为运行应用的根目录。完整创作流程见 [外部 Agent Skill](../skills/story-agent/SKILL.md)。

```python
from pathlib import Path
import os, requests
token = (Path(os.environ['STORY_APP_ROOT'])/'data/story/api-token').read_text().strip()
s = requests.Session()
s.headers['Authorization'] = 'Bearer ' + token
base = 'http://127.0.0.1:19878'
projects = s.get(base+'/v1/projects', timeout=10).json()
pid = projects[0]['id']  # 实际使用时按名称选择所需的剧
story = s.get(f'{base}/v1/projects/{pid}/content', timeout=10).json()
response = s.post(f'{base}/v1/projects/{pid}/chapters', json={
    'revision': story['revision'], 'actor': 'Codex', 'reason': '新增下一季',
    'data': {'title': '第二季'}
}, timeout=10)
response.raise_for_status()
print(response.json()['ids'])
```


创建项目 `POST /v1/projects/open` 只需 `{"name":"剧名"}`；`directory` 可选。`PUT /v1/settings` 的 `project_directory` 设置新项目素材根目录，留空使用应用数据目录。正文与历史保存在 `story.sqlite3`。提供目录但不提供 name 时，打开已登记项目或导入旧版 story.json。

`GET /v1/system/fonts`：读取本机安装的字体族，返回 `{ "fonts": ["Arial", "Microsoft YaHei"], "available": true }`。沿用 Bearer Token 认证；非 Windows 返回空列表及 `available: false`。


## 移动端网关

电脑管理 API（仍需桌面 Bearer Token，仅回环地址）：

- `GET /v1/mobile`：监听状态、可用局域网地址、待确认请求和已绑定设备。
- `PUT /v1/mobile`：`{"enabled":true,"port":19879}`，开启 / 关闭独立局域网网关。
- `POST /v1/mobile/pair`：`{"address":"192.168.1.10"}`，返回单次使用、5 分钟有效的绑定 URL 及 SVG 二维码。新建二维码使上一个二维码失效。
- `POST /v1/mobile/pending/{id}`：`{"approve":true}` 确认，`false` 拒绝。
- `POST /v1/mobile/devices/{id}/revoke`：撤销设备。

移动网关（默认 19879）单独鉴权。扫描 URL 的 fragment 后，手机以 `POST /pair/claim` 提交 `code` 和 `name`，得到请求 ID 与私密轮询 secret；`POST /pair/{id}/poll` 携带 secret，电脑确认后获得设备 Token。该 Token 仅存哈希于电脑 SQLite，90 天后过期，不能用于桌面 API。

移动 Bearer Token 可读取 `/v1/session`、`/v1/projects`、`/v1/projects/{id}`、项目媒体和历史版本；`PUT /v1/projects/{id}` 使用完整 Project 和最近读取的 revision 保存，版本过期返回 409，并通过 Store.save 生成历史。其他桌面功能不在移动网关注册。

## 设置与模型发现

`GET /v1/settings` 返回完整 Settings；`PUT /v1/settings` 整体保存，返回 `{"ok":true}`。先读取再修改并写回，避免省略字段恢复默认值。provider 支持 ollama/openai；agent_url/model/api_key 为文字服务配置，image_url/image_token 和 audio_url/audio_token 分别对应两个本机服务。配置中包含凭据，勿写入项目或日志。

`GET /v1/agent/models` 根据当前 provider 请求 Ollama `/api/tags` 或 OpenAI 兼容 `/models`，统一返回 `{"models":["模型名称"]}`；连接失败/超时为 502。发现结果不会自动保存为当前模型。完整 Settings 默认值与范围见接口参考。

## 提示词预览与图片任务

`POST /v1/projects/{id}/generation-preview` 和 `/generate` 接收同一个 GenerateRequest：

```json
{"kind":"shot","target_id":"真实分镜ID","prompt":"本次补充要求","revision":12}
```

preview 仅支持 shot，target_id 为镜头 ID。响应 `{prompt,prefix,mode,references,warnings,revision}`；references 是实际引用的资产和用途，prefix 是图片服务模式前缀。预览不生成图片、不增加项目 revision。

检查 warnings、引用和实际提示词后，向 `/generate` 提交同样参数。可选 prompt_override（1..20000 字符）替换编译后的正文，保留引用计划；仅在 shot 生成时使用。可选 revision 不是最新版本时返回 409；项目变化应重新预览。图片服务实际 prompt 上限为 12000 字符，合并后的正文（包括资产描述）仍须满足下游限制，不能仅按剧本请求模型上限判断。

asset 生成的 target_id 是资产 ID，以资产描述和约束编译提示词，不支持该预览接口。这些端点生成图片；Timeline 视频采样由导出后的工作流进行。

提交 generate/speech 为 HTTP 200 StoryJob，表示已登记远程任务；没有 wait 参数。典型字段如下，不同 kind 有额外字段：

```json
{
  "id":"本地任务ID", "remote_id":"下游任务ID",
  "base":"http://127.0.0.1:19877", "kind":"shot",
  "target_id":"镜头ID", "status":"queued", "path":""
}
```

`GET /jobs` 只列举本地记录；必须轮询 `GET /jobs/{jid}` 才会刷新远程状态并在完成后下载媒体。音频 succeeded 在这里统一为 completed，其余可能 queued/running/failed/cancelled；下游错误/进度记录在 error/progress。网络错误为 502，不应通过重交创建重复任务。

完成且 path 非空后，读取项目最新 revision，再 POST `/jobs/{jid}/apply`，JSON `{"revision":12}`。成功返回新 Project 并保存历史。asset 写回 image；shot 加入候选 images 并设为当前图；speech 写回 audio/audio_text/audio_duration。语音检查对白和 speaker 是否变化，变化则 409。board 是整张总览图，只可下载查看，apply 返回 422。原素材和历史保留。

`POST /jobs/{jid}/cancel` 无请求体，向对应服务取消并返回 StoryJob；终态原样返回。任务列表没有分页参数。

## 上传、历史与事务约定

主服务 POST/PUT/PATCH 总请求体上限 100 MiB。剧本文本上传另限 2,000,000 字节；媒体图片最多 40,000,000 像素；MV 音频最多 95 MiB；手机写入最多 20 MiB。multipart 也计入总请求体。

媒体上传返回 `{path,metadata,name,metadata_status,warning}`；path 为 `media/文件名`。读取 `/media/{name}` 时只传文件名。支持 PNG/JPG/JPEG/WebP/WAV/MP3/OGG/FLAC/M4A，不能传任意服务器路径。

历史列表每项 `{id,revision,reason,updated,name}`，例如 id=`00000003`、revision=3；历史路径 version 使用该 id。快照为 `{reason,project}`；恢复请求体 revision 则是当前项目的整数版本，不能与历史路径标识混用。

事务 create/update 的 data 字段见 Chapter/Episode/Shot/Asset。create ID 由服务生成；parent_id 用于 episode 的章或 shot 的话；返回 ids 按操作顺序对应。project 只允许 update name/width/height/fps/style。删除仍被引用的资产返回 409，应同一事务先更新引用再删除；删除通过 transactions，没有单独 DELETE 实体端点。

错误通常为 `{detail: ...}`：401 鉴权失败；404 目标/文件不存在；409 版本/状态冲突；413 过大；422 输入/引用不合法；502 下游网络失败；500 本地处理失败。detail 可能是对象，事务版本冲突含 current_revision。冲突后读取并合并，不能只替换 revision 重交过期完整项目。

## 逐镜审片

分镜图批注通过 `GET /v1/projects/{pid}/episodes/{eid}/storyboard-review` 读取。指定 `?revision=整数` 读取对应项目版本，`/storyboard-review/versions` 列出本话已有分镜的历史版本号。镜头由 `source_shot_id` 标识，返回的 `annotation` 与桌面显示一致。当前项目的 Shot 字段名为 `review_annotation`。

以 `/v1/projects/{pid}/episodes/{eid}/reviews` 为下列请求的前缀，沿用本机 API 的 Bearer 认证。

| 请求 | 用途 |
| --- | --- |
| GET 前缀 | 列出本话的审片版本，返回稳定的 `id`、版本名称和导入时间。同名修订版按 ID 区分。 |
| GET 前缀/{vid} | 读取该版全部镜头和批注。桌面 Markdown、纯文本和剪贴板导出均从这份 JSON 读取。 |
| PUT 前缀/{vid}/shots/{n}/annotation | 提交 `{"revision":当前镜头批注版本号,"annotation":"意见"}`。空字符串清除，409 表示已被其他人修改，需要重新读取和核对。 |
| POST 前缀/import | 提交 `{"path":"本机审片 HTML 或 MP4 的绝对路径","name":"可选版本名"}`。多版审片页一次导入各版。 |

读取审片意见时先选定歌曲和版本 ID，再读取该版本。每镜的 `n` 是原镜号（竖屏节选可以从 048 开始），`t`、`e` 是该成片内的起止秒数。`annotation` 是审片人写的批注；`note`、`flags` 是导入时已有的说明。可按非空 `annotation` 筛出用户点名的镜头。匹配到工程时间线时，`source_shot_id` 和 `clip_ids` 可定位要改的镜头。不应从另一版借用 Clip ID。


### 分镜提示词与整话审核版本

项目字段 `prompt_prefix`、`prompt_suffix` 和镜头字段 `prompt` 支持 `@[显示名](asset:素材ID)`。逐镜修改沿用项目保存接口。首稿或本轮全部调整完成后，调用一次 `POST /v1/projects/{pid}/episodes/{eid}/storyboard-review/rounds?revision={当前项目revision}`。返回整话版本号 `number` 和本地时间 `stamp`。内容相同的重复提交返回最近一版。

用同一路径的 GET 列出审核版本。`GET /v1/projects/{pid}/episodes/{eid}/storyboard-review?round_number=1&preview=true` 读取该版全部镜头、批注、素材和全局提示词。省略版本参数可读取当前草稿的修改意见。
