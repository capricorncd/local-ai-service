# Story API 完整接口参考

由 `tools/api_docs.py` 从实际注册路由和 OpenAPI 请求模型生成；不要手改此文件。
接口行为与返回值说明维护于 `tools/api_doc_notes.json`。

[总入口](../../../API.md) · [调用指南](API.md)

共 51 个方法 / 路径组合（含注明的内部接口）。
路径参数见每项参数表；`index` 为从 0 开始的索引。表中未列出的运行期交叉校验见调用指南。
默认值中的 `<APP_ROOT>` / `<PROJECT_ROOT>` / `<PYTHON>` 为部署相关路径；默认值为 `—` 的可选字段可能由工厂生成或运行时补齐，不能据此发送 null。
JSON 错误通常为 `{"detail": ...}`；异步任务、文件响应和错误状态以行为说明为准，不能仅凭 HTTP 2xx 判定生成成功。

## 接口目录

| 方法 | 路径 | 行为与返回值 |
| --- | --- | --- |
| GET | `/health` | 200 `{ok:true,app:story}`，无需认证。 |
| GET | `/v1/agent/models` | 代理当前配置的 Ollama /api/tags 或 OpenAI 兼容 /models，200 `{models:[模型名称]}`；连接失败 502。 |
| GET | `/v1/audio/voices` | 200 代理音频服务的音色数组；需音频服务 Token，返回字段以音频 voices 接口为准。 |
| GET | `/v1/changes` | 200 `{projects,reviews,settings,jobs}`。项目与审片计数在数据库提交后变化。设置和任务标记按字符串比较，可用 project_id 指定任务所属剧集。 |
| GET | `/v1/mobile` | 200 `{enabled,port,error,addresses,pending,devices}`；enabled 表示当前网关启用状态，管理接口仅监听本机。 |
| GET | `/v1/mv/plans` | 200 `{plans,unavailable_projects?}`；source/song_key 可筛选，进度为人工维护。 |
| GET | `/v1/projects` | 200 项目摘要数组 `{id,name,directory,updated,episodes}`；不可读项目另含 error。 |
| GET | `/v1/projects/{id}` | 200 完整 Project，包含 revision；数据库为当前文档来源。 |
| GET | `/v1/projects/{id}/content` | 200 Project 内容；可按 chapter_id/episode_id 筛选，include_assets=false 省略资产；筛选无匹配 404。不能把过滤结果用于整体 PUT。 |
| GET | `/v1/projects/{id}/export/{eid}` | ZIP 附件含 Timeline project.json、storyboard.json 与有效媒体；group=true 默认合并兼容镜头，false 每镜头一个 Clip。 |
| GET | `/v1/projects/{id}/history` | 200 `{id,revision,reason,updated,name}` 数组，最新在前；后续历史路径使用返回的 id（8 位数字字符串）。 |
| GET | `/v1/projects/{id}/history/{version}` | 200 `{project,reason}` 历史快照；不存在 404。 |
| GET | `/v1/projects/{id}/jobs` | 200 StoryJob 数组，按创建时间倒序；列举本地记录，不主动查询远程结果。 |
| GET | `/v1/projects/{id}/jobs/{jid}` | 200 StoryJob；非终态时查询远程服务，完成则下载到项目 media；仍需 apply 才写入项目实体。 |
| GET | `/v1/projects/{id}/media/{name}` | 返回项目媒体文件；name 为 media 下单个文件名，不能传绝对路径。 |
| GET | `/v1/projects/{pid}/episodes/{eid}/reviews` | 返回当前话的成片审片版本列表，包含 id、名称和创建时间。 |
| GET | `/v1/projects/{pid}/episodes/{eid}/reviews/{vid}` | 读取指定成片版本的逐镜报告，包含时间、批注和逐镜修订号。 |
| GET | `/v1/projects/{pid}/episodes/{eid}/reviews/{vid}/video` | 携带播放接口签发的 expires 和 ticket 读取指定 MP4。失效凭证返回 403。 |
| GET | `/v1/projects/{pid}/episodes/{eid}/storyboard-review` | 读取当前话的分镜审镜报告，可用 revision 读取历史版本。preview=true 同时返回播放器使用的分镜与画幅。 |
| GET | `/v1/projects/{pid}/episodes/{eid}/storyboard-review/versions` | 返回包含本话分镜的历史 revision 数组，按版本倒序。 |
| GET | `/v1/settings` | 200 Settings，包含模型提供方、图片/音频服务配置和凭据。 |
| GET | `/v1/skill` | 200 `{text}`，为实际发送给文字模型的分镜技能文本。 |
| GET | `/v1/system/fonts` | 200 `{fonts:[字体名称],available}`；非 Windows 返回空列表和 false。 |
| PATCH | `/v1/projects/{id}/mv/plans/{eid}/steps/{stage}` | JSON `{revision,status,note}`；200 `{project,plan}`，手动更新指定阶段；revision 冲突 409。 |
| PATCH | `/v1/projects/{id}/{entity}/{target}` | 200 `{revision,updated,ids,project}`；entity=chapters/episodes/shots/assets；data 是对应实体的部分字段，禁止修改 id。 |
| POST | `/v1/import-script` | multipart file，200 `{chapters}`；MD/TXT，最多 2,000,000 字节，UTF-8 BOM/GB18030；只解析不保存。 |
| POST | `/v1/mobile/devices/{id}/revoke` | 无请求体；200 `{ok:true}`；撤销后设备 Token 失效。 |
| POST | `/v1/mobile/pair` | JSON `{address}`；200 `{url,svg,expires}`，5 分钟一次性配对 URL 与 SVG 二维码；新建会替换旧配对码。 |
| POST | `/v1/mobile/pending/{id}` | JSON `{approve}`；200 `{ok:true}`，true 批准，false 拒绝；批准后手机通过自己的 poll 取 Token，过期/已处理返回 404。 |
| POST | `/v1/projects/open` | 200 完整 Project；name 创建新项目，directory 可选；不传 name 时尝试打开目录中的历史 story.json。 |
| POST | `/v1/projects/{id}/agent` | 同步文字生成，rewrite 返回 `{text}`，shots 返回校验过的 `{shots}`；不自动写入项目。 |
| POST | `/v1/projects/{id}/assets` | 200 `{revision,updated,ids,project}`，新增资产；Mutation.data 见 Asset。 |
| POST | `/v1/projects/{id}/chapters` | 200 `{revision,updated,ids,project}`，新增章/季；Mutation.data 见 Chapter。 |
| POST | `/v1/projects/{id}/chapters/{chapter}/episodes` | 200 `{revision,updated,ids,project}`，在指定章/季新增话；Mutation.data 见 Episode。 |
| POST | `/v1/projects/{id}/episodes/{episode}/shots` | 200 `{revision,updated,ids,project}`，在指定话新增镜头；Mutation.data 见 Shot。 |
| POST | `/v1/projects/{id}/generate` | 提交图片任务，200 StoryJob；kind=asset/shot。不是完成结果，后续轮询并 apply。 |
| POST | `/v1/projects/{id}/generation-preview` | 同步编译 shot 提示词，200 `{prompt,prefix,references,warnings,mode,revision}`；不生成图、不保存项目，asset 不支持，过期 revision 409。 |
| POST | `/v1/projects/{id}/history/{version}/restore` | JSON `{revision}` 为当前 revision；200 新 Project，恢复旧内容并创建新版本；版本冲突 409。 |
| POST | `/v1/projects/{id}/jobs/{jid}/apply` | JSON `{revision}`；200 新 Project；任务须完成。asset/shot 图片写回目标；speech 校验对白及 speaker；board 总览图不能 apply，返回 422；版本/内容冲突 409。 |
| POST | `/v1/projects/{id}/jobs/{jid}/cancel` | 无请求体；向图片/音频服务取消并返回 StoryJob，终态原样返回。 |
| POST | `/v1/projects/{id}/media` | multipart file，200 `{path,metadata,name,metadata_status,warning}`；path 为项目内 media 相对路径。图片最多 4000 万像素，PNG 元数据缺失时记录 unavailable。 |
| POST | `/v1/projects/{id}/mv/plans` | 根据音乐库歌曲信息创建无音频 MV 计划，首次 201 `{created:true,plan}`，同一音乐库 song_key 重试 200 `{created:false,plan}`，不覆盖既有进度。 |
| POST | `/v1/projects/{id}/mv/transfers` | multipart payload（AudioTransfer JSON）+ file；200 `{created,overwritten,plan}`，幂等重试追加 replayed=true；完整音源持久化，95 MiB 上限；覆盖须 overwrite 与 expected_revision。 |
| POST | `/v1/projects/{id}/speech` | 200 StoryJob；仅合成指定镜头 dialogue，revision 冲突 409；不自动覆盖分镜音频。 |
| POST | `/v1/projects/{id}/transactions` | 200 `{revision,updated,ids,project}`；1..200 个 create/update/delete 操作原子提交，一次增版；任一失败全部不生效。 |
| POST | `/v1/projects/{pid}/episodes/{eid}/reviews/import` | 从本地审片页或成片导入版本，返回版本 ID 和名称数组。重复导入同一版本返回已有 ID。 |
| POST | `/v1/projects/{pid}/episodes/{eid}/reviews/{vid}/playback` | 返回该版本播放地址所需的限时 query。 |
| PUT | `/v1/mobile` | 保存并启停网关，200 网关状态；enabled=true 才启用独立局域网服务。 |
| PUT | `/v1/projects/{id}` | 整体保存完整 Project，返回新 Project；必须回传最新 revision，冲突 409。外部 Agent 优先局部 PATCH/事务。 |
| PUT | `/v1/projects/{pid}/episodes/{eid}/reviews/{vid}/shots/{number}/annotation` | 使用镜头的 revision 保存批注。成功返回 annotation、revision、updated。并发修改返回 409。 |
| PUT | `/v1/settings` | 整体保存 Settings，200 `{ok:true}`；服务 URL、项目目录会校验，错误 422。 |

## 请求与响应

### GET /health

200 `{ok:true,app:story}`，无需认证。

实现：`apps/story/server/app.py` → `health`。

无请求体。

### GET /v1/agent/models

代理当前配置的 Ollama /api/tags 或 OpenAI 兼容 /models，200 `{models:[模型名称]}`；连接失败 502。

实现：`apps/story/server/app.py` → `models`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/audio/voices

200 代理音频服务的音色数组；需音频服务 Token，返回字段以音频 voices 接口为准。

实现：`apps/story/server/app.py` → `voices`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/changes

200 `{projects,reviews,settings,jobs}`。项目与审片计数在数据库提交后变化。设置和任务标记按字符串比较，可用 project_id 指定任务所属剧集。

实现：`apps/story/server/app.py` → `changes`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `project_id` | query | string | 否 | `""` | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/mobile

200 `{enabled,port,error,addresses,pending,devices}`；enabled 表示当前网关启用状态，管理接口仅监听本机。

实现：`apps/story/server/mobile.py` → `status`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/mv/plans

200 `{plans,unavailable_projects?}`；source/song_key 可筛选，进度为人工维护。

实现：`apps/story/server/mv_plans.py` → `list_plans`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `song_key` | query | string / null | 否 | — | — |
| `source` | query | `"library"`、`"audio"` / null | 否 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects

200 项目摘要数组 `{id,name,directory,updated,episodes}`；不可读项目另含 error。

实现：`apps/story/server/app.py` → `projects`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}

200 完整 Project，包含 revision；数据库为当前文档来源。

实现：`apps/story/server/app.py` → `get_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/content

200 Project 内容；可按 chapter_id/episode_id 筛选，include_assets=false 省略资产；筛选无匹配 404。不能把过滤结果用于整体 PUT。

实现：`apps/story/server/agent_api.py` → `content`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `chapter_id` | query | string / null | 否 | — | — |
| `episode_id` | query | string / null | 否 | — | — |
| `include_assets` | query | boolean | 否 | `true` | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/export/{eid}

ZIP 附件含 Timeline project.json、storyboard.json 与有效媒体；group=true 默认合并兼容镜头，false 每镜头一个 Clip。

实现：`apps/story/server/app.py` → `export`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `group` | query | boolean | 否 | `true` | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/history

200 `{id,revision,reason,updated,name}` 数组，最新在前；后续历史路径使用返回的 id（8 位数字字符串）。

实现：`apps/story/server/app.py` → `versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/history/{version}

200 `{project,reason}` 历史快照；不存在 404。

实现：`apps/story/server/app.py` → `version`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `version` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/jobs

200 StoryJob 数组，按创建时间倒序；列举本地记录，不主动查询远程结果。

实现：`apps/story/server/app.py` → `jobs`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/jobs/{jid}

200 StoryJob；非终态时查询远程服务，完成则下载到项目 media；仍需 apply 才写入项目实体。

实现：`apps/story/server/app.py` → `poll`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `jid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/media/{name}

返回项目媒体文件；name 为 media 下单个文件名，不能传绝对路径。

实现：`apps/story/server/app.py` → `media`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `name` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{pid}/episodes/{eid}/reviews

返回当前话的成片审片版本列表，包含 id、名称和创建时间。

实现：`apps/story/server/reviews.py` → `versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{pid}/episodes/{eid}/reviews/{vid}

读取指定成片版本的逐镜报告，包含时间、批注和逐镜修订号。

实现：`apps/story/server/reviews.py` → `report`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `vid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{pid}/episodes/{eid}/reviews/{vid}/video

携带播放接口签发的 expires 和 ticket 读取指定 MP4。失效凭证返回 403。

实现：`apps/story/server/reviews.py` → `video`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `vid` | path | string | 是 | — | — |
| `expires` | query | integer | 是 | — | — |
| `ticket` | query | string | 是 | — | — |

无请求体。

### GET /v1/projects/{pid}/episodes/{eid}/storyboard-review

读取当前话的分镜审镜报告，可用 revision 读取历史版本。preview=true 同时返回播放器使用的分镜与画幅。

实现：`apps/story/server/reviews.py` → `storyboard_report`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `revision` | query | integer / null | 否 | — | — |
| `preview` | query | boolean | 否 | `false` | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{pid}/episodes/{eid}/storyboard-review/versions

返回包含本话分镜的历史 revision 数组，按版本倒序。

实现：`apps/story/server/reviews.py` → `storyboard_versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/settings

200 Settings，包含模型提供方、图片/音频服务配置和凭据。

实现：`apps/story/server/app.py` → `get_settings`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/skill

200 `{text}`，为实际发送给文字模型的分镜技能文本。

实现：`apps/story/server/app.py` → `get_skill`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/system/fonts

200 `{fonts:[字体名称],available}`；非 Windows 返回空列表和 false。

实现：`apps/story/server/app.py` → `fonts`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### PATCH /v1/projects/{id}/mv/plans/{eid}/steps/{stage}

JSON `{revision,status,note}`；200 `{project,plan}`，手动更新指定阶段；revision 冲突 409。

实现：`apps/story/server/mv_plans.py` → `update_progress`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `stage` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[ProgressUpdate](#model-progressupdate)。

### PATCH /v1/projects/{id}/{entity}/{target}

200 `{revision,updated,ids,project}`；entity=chapters/episodes/shots/assets；data 是对应实体的部分字段，禁止修改 id。

实现：`apps/story/server/agent_api.py` → `update`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `entity` | path | `"chapters"`、`"episodes"`、`"shots"`、`"assets"` | 是 | — | — |
| `target` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Mutation](#model-mutation)。

### POST /v1/import-script

multipart file，200 `{chapters}`；MD/TXT，最多 2,000,000 字节，UTF-8 BOM/GB18030；只解析不保存。

实现：`apps/story/server/app.py` → `import_text`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`multipart/form-data`，必填；[Body_import_text_v1_import_script_post](#model-body_import_text_v1_import_script_post)。

### POST /v1/mobile/devices/{id}/revoke

无请求体；200 `{ok:true}`；撤销后设备 Token 失效。

实现：`apps/story/server/mobile.py` → `revoke`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /v1/mobile/pair

JSON `{address}`；200 `{url,svg,expires}`，5 分钟一次性配对 URL 与 SVG 二维码；新建会替换旧配对码。

实现：`apps/story/server/mobile.py` → `pair`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[PairCode](#model-paircode)。

### POST /v1/mobile/pending/{id}

JSON `{approve}`；200 `{ok:true}`，true 批准，false 拒绝；批准后手机通过自己的 poll 取 Token，过期/已处理返回 404。

实现：`apps/story/server/mobile.py` → `approve`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Decision](#model-decision)。

### POST /v1/projects/open

200 完整 Project；name 创建新项目，directory 可选；不传 name 时尝试打开目录中的历史 story.json。

实现：`apps/story/server/app.py` → `open_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[OpenProject](#model-openproject)。

### POST /v1/projects/{id}/agent

同步文字生成，rewrite 返回 `{text}`，shots 返回校验过的 `{shots}`；不自动写入项目。

实现：`apps/story/server/app.py` → `agent`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[AgentRequest](#model-agentrequest)。

### POST /v1/projects/{id}/assets

200 `{revision,updated,ids,project}`，新增资产；Mutation.data 见 Asset。

实现：`apps/story/server/agent_api.py` → `add_asset`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Mutation](#model-mutation)。

### POST /v1/projects/{id}/chapters

200 `{revision,updated,ids,project}`，新增章/季；Mutation.data 见 Chapter。

实现：`apps/story/server/agent_api.py` → `add_chapter`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Mutation](#model-mutation)。

### POST /v1/projects/{id}/chapters/{chapter}/episodes

200 `{revision,updated,ids,project}`，在指定章/季新增话；Mutation.data 见 Episode。

实现：`apps/story/server/agent_api.py` → `add_episode`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `chapter` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Mutation](#model-mutation)。

### POST /v1/projects/{id}/episodes/{episode}/shots

200 `{revision,updated,ids,project}`，在指定话新增镜头；Mutation.data 见 Shot。

实现：`apps/story/server/agent_api.py` → `add_shot`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `episode` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Mutation](#model-mutation)。

### POST /v1/projects/{id}/generate

提交图片任务，200 StoryJob；kind=asset/shot。不是完成结果，后续轮询并 apply。

实现：`apps/story/server/app.py` → `generate`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[GenerateRequest](#model-generaterequest)。

### POST /v1/projects/{id}/generation-preview

同步编译 shot 提示词，200 `{prompt,prefix,references,warnings,mode,revision}`；不生成图、不保存项目，asset 不支持，过期 revision 409。

实现：`apps/story/server/app.py` → `generation_preview`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[GenerateRequest](#model-generaterequest)。

### POST /v1/projects/{id}/history/{version}/restore

JSON `{revision}` 为当前 revision；200 新 Project，恢复旧内容并创建新版本；版本冲突 409。

实现：`apps/story/server/app.py` → `restore`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `version` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[RestoreRequest](#model-restorerequest)。

### POST /v1/projects/{id}/jobs/{jid}/apply

JSON `{revision}`；200 新 Project；任务须完成。asset/shot 图片写回目标；speech 校验对白及 speaker；board 总览图不能 apply，返回 422；版本/内容冲突 409。

实现：`apps/story/server/app.py` → `apply_job`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `jid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[RestoreRequest](#model-restorerequest)。

### POST /v1/projects/{id}/jobs/{jid}/cancel

无请求体；向图片/音频服务取消并返回 StoryJob，终态原样返回。

实现：`apps/story/server/app.py` → `cancel`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `jid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /v1/projects/{id}/media

multipart file，200 `{path,metadata,name,metadata_status,warning}`；path 为项目内 media 相对路径。图片最多 4000 万像素，PNG 元数据缺失时记录 unavailable。

实现：`apps/story/server/app.py` → `upload`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`multipart/form-data`，必填；[Body_upload_v1_projects__id__media_post](#model-body_upload_v1_projects__id__media_post)。

### POST /v1/projects/{id}/mv/plans

根据音乐库歌曲信息创建无音频 MV 计划，首次 201 `{created:true,plan}`，同一音乐库 song_key 重试 200 `{created:false,plan}`，不覆盖既有进度。

实现：`apps/story/server/mv_plans.py` → `import_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[ImportSong](#model-importsong)。

### POST /v1/projects/{id}/mv/transfers

multipart payload（AudioTransfer JSON）+ file；200 `{created,overwritten,plan}`，幂等重试追加 replayed=true；完整音源持久化，95 MiB 上限；覆盖须 overwrite 与 expected_revision。

实现：`apps/story/server/mv_plans.py` → `transfer_audio`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `episode_id` | query | string / null | 否 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`multipart/form-data`，必填；[Body_transfer_audio_v1_projects__id__mv_transfers_post](#model-body_transfer_audio_v1_projects__id__mv_transfers_post)。

### POST /v1/projects/{id}/speech

200 StoryJob；仅合成指定镜头 dialogue，revision 冲突 409；不自动覆盖分镜音频。

实现：`apps/story/server/app.py` → `speech`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[SpeechRequest](#model-speechrequest)。

### POST /v1/projects/{id}/transactions

200 `{revision,updated,ids,project}`；1..200 个 create/update/delete 操作原子提交，一次增版；任一失败全部不生效。

实现：`apps/story/server/agent_api.py` → `transactions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Transaction](#model-transaction)。

### POST /v1/projects/{pid}/episodes/{eid}/reviews/import

从本地审片页或成片导入版本，返回版本 ID 和名称数组。重复导入同一版本返回已有 ID。

实现：`apps/story/server/reviews.py` → `ingest`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[ImportReview](#model-importreview)。

### POST /v1/projects/{pid}/episodes/{eid}/reviews/{vid}/playback

返回该版本播放地址所需的限时 query。

实现：`apps/story/server/reviews.py` → `playback`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `vid` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### PUT /v1/mobile

保存并启停网关，200 网关状态；enabled=true 才启用独立局域网服务。

实现：`apps/story/server/mobile.py` → `configure`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[MobileConfig](#model-mobileconfig)。

### PUT /v1/projects/{id}

整体保存完整 Project，返回新 Project；必须回传最新 revision，冲突 409。外部 Agent 优先局部 PATCH/事务。

实现：`apps/story/server/app.py` → `save_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Project](#model-project)。

### PUT /v1/projects/{pid}/episodes/{eid}/reviews/{vid}/shots/{number}/annotation

使用镜头的 revision 保存批注。成功返回 annotation、revision、updated。并发修改返回 409。

实现：`apps/story/server/reviews.py` → `annotate`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `pid` | path | string | 是 | — | — |
| `eid` | path | string | 是 | — | — |
| `vid` | path | string | 是 | — | — |
| `number` | path | integer | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Annotation](#model-annotation)。

### PUT /v1/settings

整体保存 Settings，200 `{ok:true}`；服务 URL、项目目录会校验，错误 422。

实现：`apps/story/server/app.py` → `put_settings`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Settings](#model-settings)。

## 数据模型

<a id="model-agentrequest"></a>
### AgentRequest

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `mode` | `"rewrite"`、`"shots"` | 是 | — | — |
| `content` | string | 是 | — | minLength=1；maxLength=200000 |
| `instruction` | string | 否 | `""` | maxLength=20000 |
| `episode_id` | string / null | 否 | — | — |

<a id="model-annotation"></a>
### Annotation

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | integer | 是 | — | minimum=0.0 |
| `annotation` | string | 是 | — | maxLength=20000 |

<a id="model-asset"></a>
### Asset

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 否 | — | — |
| `name` | string | 是 | — | minLength=1；maxLength=200 |
| `kind` | `"character"`、`"scene"`、`"prop"`、`"other"` | 否 | `"character"` | — |
| `rating` | integer | 否 | `0` | minimum=0.0；maximum=5.0 |
| `deprecated` | boolean | 否 | `false` | — |
| `tags` | array&lt;string&gt; | 否 | — | — |
| `skills` | array&lt;[CharacterSkill](#model-characterskill)&gt; | 否 | — | — |
| `description` | string | 否 | `""` | — |
| `gender` | string | 否 | `""` | — |
| `body` | string | 否 | `""` | — |
| `form` | string | 否 | `""` | — |
| `clothing` | string | 否 | `""` | — |
| `constraints` | string | 否 | `""` | — |
| `image` | string | 否 | `""` | — |
| `voice` | string | 否 | `""` | — |
| `voice_description` | string | 否 | `""` | — |
| `voice_preset` | string | 否 | `"vivian"` | — |
| `voice_reference_text` | string | 否 | `""` | — |
| `generation_prompt` | string | 否 | `""` | — |

<a id="model-audiotransfer"></a>
### AudioTransfer

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `song_key` | string | 是 | — | minLength=1；maxLength=500 |
| `song_title` | string | 是 | — | minLength=1；maxLength=500 |
| `title` | string | 是 | — | minLength=1；maxLength=200 |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `style_prompt` | string | 否 | `""` | maxLength=20000 |
| `duration_ms` | integer | 否 | `0` | minimum=0；maximum=3600000 |
| `instrumental` | boolean | 否 | `false` | — |
| `source` | `"library"`、`"audio"` | 否 | `"audio"` | — |
| `source_job_id` | string | 是 | — | minLength=1；maxLength=200 |
| `source_audio_index` | integer | 是 | — | minimum=0 |
| `karaoke` | object / null | 否 | `null` | — |
| `transfer_id` | string | 是 | — | pattern=^[a-f0-9-]{32,36}$ |
| `overwrite` | boolean | 否 | `false` | — |
| `expected_revision` | integer / null | 否 | `null` | integer: minimum=0 |

<a id="model-body_import_text_v1_import_script_post"></a>
### Body_import_text_v1_import_script_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |

<a id="model-body_transfer_audio_v1_projects__id__mv_transfers_post"></a>
### Body_transfer_audio_v1_projects__id__mv_transfers_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `payload` | string | 是 | — | — |
| `file` | string | 是 | — | — |

<a id="model-body_upload_v1_projects__id__media_post"></a>
### Body_upload_v1_projects__id__media_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |

<a id="model-chapter"></a>
### Chapter

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 否 | — | — |
| `title` | string | 否 | `"第一季"` | — |
| `episodes` | array&lt;[Episode](#model-episode)&gt; | 否 | — | — |

<a id="model-characterskill"></a>
### CharacterSkill

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 否 | — | minLength=1 |
| `name` | string | 否 | `"新技能"` | minLength=1；maxLength=200 |
| `description` | string | 否 | `""` | — |
| `video_prompt` | string | 否 | `""` | — |
| `rating` | integer | 否 | `0` | minimum=0.0；maximum=5.0 |

<a id="model-decision"></a>
### Decision

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `approve` | boolean | 是 | — | — |

<a id="model-episode"></a>
### Episode

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 否 | — | — |
| `title` | string | 否 | `"第1话"` | — |
| `kind` | `"episode"`、`"special"` | 否 | `"episode"` | — |
| `script` | string | 否 | `""` | — |
| `shots` | array&lt;[Shot](#model-shot)&gt; | 否 | — | — |
| `mv` | [MVPlan](#model-mvplan) / null | 否 | — | — |

<a id="model-generaterequest"></a>
### GenerateRequest

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `kind` | `"asset"`、`"shot"` | 是 | — | — |
| `target_id` | string | 是 | — | — |
| `prompt` | string | 否 | `""` | maxLength=10000 |
| `prompt_override` | string / null | 否 | — | string: minLength=1；maxLength=20000 |
| `revision` | integer / null | 否 | — | — |

<a id="model-httpvalidationerror"></a>
### HTTPValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `detail` | array&lt;[ValidationError](#model-validationerror)&gt; | 否 | — | — |

<a id="model-importreview"></a>
### ImportReview

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `path` | string | 是 | — | minLength=1；maxLength=4096 |
| `name` | string | 否 | `""` | maxLength=200 |

<a id="model-importsong"></a>
### ImportSong

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `song_key` | string | 是 | — | minLength=1；maxLength=500 |
| `song_title` | string | 是 | — | minLength=1；maxLength=500 |
| `title` | string | 是 | — | minLength=1；maxLength=200 |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `style_prompt` | string | 否 | `""` | maxLength=20000 |
| `duration_ms` | integer | 否 | `0` | minimum=0.0；maximum=3600000.0 |
| `instrumental` | boolean | 否 | `false` | — |

<a id="model-mvplan"></a>
### MVPlan

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `source` | `"library"`、`"audio"` | 否 | `"library"` | — |
| `song_key` | string | 是 | — | minLength=1；maxLength=500 |
| `song_title` | string | 否 | `""` | — |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `style_prompt` | string | 否 | `""` | maxLength=20000 |
| `duration_ms` | integer | 否 | `0` | minimum=0.0；maximum=3600000.0 |
| `instrumental` | boolean | 否 | `false` | — |
| `audio` | string | 否 | `""` | — |
| `karaoke` | object / null | 否 | — | — |
| `source_job_id` | string | 否 | `""` | — |
| `source_audio_index` | integer | 否 | `0` | minimum=0.0 |
| `import_version` | integer | 否 | `1` | minimum=1.0 |
| `transfer_id` | string | 否 | `""` | — |
| `transfer_fingerprint` | string | 否 | `""` | — |
| `steps` | object&lt;[MVStep](#model-mvstep)&gt; | 否 | — | — |

<a id="model-mvstep"></a>
### MVStep

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `status` | `"pending"`、`"in_progress"`、`"needs_review"`、`"completed"`、`"failed"` | 否 | `"pending"` | — |
| `actor` | string | 否 | `""` | — |
| `note` | string | 否 | `""` | — |
| `updated_at` | string | 否 | `""` | — |

<a id="model-mobileconfig"></a>
### MobileConfig

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 是 | — | — |
| `port` | integer | 否 | `19879` | minimum=1024.0；maximum=65535.0 |

<a id="model-mutation"></a>
### Mutation

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | integer | 是 | — | minimum=0.0；最近读取的项目 revision；过期返回409 |
| `data` | object | 否 | — | —；新增实体或局部更新字段，不能更新 id |
| `reason` | string | 否 | `"Agent 更新"` | minLength=1；maxLength=200 |
| `actor` | string | 否 | `"Agent"` | minLength=1；maxLength=80 |

<a id="model-openproject"></a>
### OpenProject

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `directory` | string | 否 | `""` | — |
| `name` | string / null | 否 | — | — |

<a id="model-operation"></a>
### Operation

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `action` | `"create"`、`"update"`、`"delete"` | 是 | — | — |
| `entity` | `"chapter"`、`"episode"`、`"shot"`、`"asset"`、`"project"` | 是 | — | — |
| `id` | string | 否 | `""` | — |
| `parent_id` | string | 否 | `""` | — |
| `data` | object | 否 | — | — |

<a id="model-paircode"></a>
### PairCode

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `address` | string | 是 | — | — |

<a id="model-progressupdate"></a>
### ProgressUpdate

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | integer | 是 | — | minimum=0.0 |
| `status` | `"pending"`、`"in_progress"`、`"needs_review"`、`"completed"`、`"failed"` | 是 | — | — |
| `note` | string | 否 | `""` | maxLength=2000 |

<a id="model-project"></a>
### Project

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `format` | `"local-ai-story"` | 否 | `"local-ai-story"` | — |
| `version` | `1` | 否 | `1` | — |
| `id` | string | 否 | — | — |
| `name` | string | 是 | — | minLength=1；maxLength=200 |
| `revision` | integer | 否 | `0` | — |
| `updated` | string | 否 | `""` | — |
| `width` | integer | 否 | `1376` | minimum=256.0；maximum=2048.0；multipleOf=32.0 |
| `height` | integer | 否 | `768` | minimum=256.0；maximum=2048.0；multipleOf=32.0 |
| `fps` | integer | 否 | `24` | minimum=1.0；maximum=120.0 |
| `style` | string | 否 | `""` | — |
| `chapters` | array&lt;[Chapter](#model-chapter)&gt; | 否 | — | — |
| `assets` | array&lt;[Asset](#model-asset)&gt; | 否 | — | — |

<a id="model-restorerequest"></a>
### RestoreRequest

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | integer | 是 | — | — |

<a id="model-settings"></a>
### Settings

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `project_directory` | string | 否 | `""` | — |
| `provider` | `"ollama"`、`"openai"` | 否 | `"ollama"` | — |
| `agent_url` | string | 否 | `"http://127.0.0.1:11434"` | — |
| `model` | string | 否 | `"qwen3:8b"` | — |
| `api_key` | string | 否 | `""` | — |
| `image_url` | string | 否 | `"http://127.0.0.1:19877"` | — |
| `image_token` | string | 否 | `""` | — |
| `storyboard_max_edge` | integer | 否 | `1024` | minimum=256.0；maximum=2048.0；multipleOf=32.0 |
| `steps` | integer | 否 | `30` | minimum=1.0；maximum=80.0 |
| `cfg` | number | 否 | `4` | minimum=1.0；maximum=10.0 |
| `audio_url` | string | 否 | `"http://127.0.0.1:19876"` | — |
| `audio_token` | string | 否 | `""` | — |
| `tts_model` | `"qwen3-tts"`、`"breeze-tts2"` | 否 | `"qwen3-tts"` | — |
| `tts_speaker` | string | 否 | `"vivian"` | — |
| `tts_language` | string | 否 | `"Chinese"` | — |

<a id="model-shot"></a>
### Shot

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 否 | — | minLength=1 |
| `title` | string | 否 | `""` | — |
| `scene` | string | 否 | `""` | — |
| `description` | string | 否 | `""` | — |
| `duration` | number | 否 | `5` | maximum=3600.0；exclusiveMinimum=0.0 |
| `shot_size` | string | 否 | `"中景"` | — |
| `angle` | string | 否 | `"平视"` | — |
| `camera_move` | string | 否 | `"固定"` | — |
| `lighting` | string | 否 | `""` | — |
| `speaker` | string | 否 | `""` | — |
| `dialogue` | string | 否 | `""` | — |
| `delivery` | string | 否 | `""` | — |
| `emotion` | string | 否 | `""` | — |
| `sound` | string | 否 | `""` | — |
| `subtitle` | string | 否 | `""` | — |
| `asset_ids` | array&lt;string&gt; | 否 | — | — |
| `image` | string | 否 | `""` | — |
| `images` | array&lt;string&gt; | 否 | — | — |
| `hidden_images` | array&lt;string&gt; | 否 | — | — |
| `review_annotation` | string | 否 | `""` | maxLength=20000 |
| `disabled` | boolean | 否 | `false` | — |
| `audio` | string | 否 | `""` | — |
| `audio_text` | string | 否 | `""` | — |
| `audio_duration` | number | 否 | `0` | minimum=0.0 |

<a id="model-speechrequest"></a>
### SpeechRequest

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `shot_id` | string | 是 | — | — |
| `revision` | integer | 是 | — | minimum=0.0 |
| `use_reference` | boolean | 否 | `true` | — |

<a id="model-transaction"></a>
### Transaction

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | integer | 是 | — | minimum=0.0 |
| `reason` | string | 是 | — | minLength=1；maxLength=200 |
| `actor` | string | 否 | `"Agent"` | minLength=1；maxLength=80 |
| `operations` | array&lt;[Operation](#model-operation)&gt; | 是 | — | minItems=1；maxItems=200 |

<a id="model-validationerror"></a>
### ValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `loc` | array&lt;string / integer&gt; | 是 | — | — |
| `msg` | string | 是 | — | — |
| `type` | string | 是 | — | — |
| `input` | any | 否 | — | — |
| `ctx` | object | 否 | — | — |
