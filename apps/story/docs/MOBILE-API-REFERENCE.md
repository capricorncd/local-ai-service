# Mobile API 完整接口参考

由 `tools/api_docs.py` 从实际注册路由和 OpenAPI 请求模型生成；不要手改此文件。
接口行为与返回值说明维护于 `tools/api_doc_notes.json`。

[总入口](../../../API.md) · [手机网关指南](MOBILE-API.md)

共 12 个方法 / 路径组合（含注明的内部接口）。
路径参数见每项参数表；`index` 为从 0 开始的索引。表中未列出的运行期交叉校验见调用指南。
默认值中的 `<APP_ROOT>` / `<PROJECT_ROOT>` / `<PYTHON>` 为部署相关路径；默认值为 `—` 的可选字段可能由工厂生成或运行时补齐，不能据此发送 null。
JSON 错误通常为 `{"detail": ...}`；异步任务、文件响应和错误状态以行为说明为准，不能仅凭 HTTP 2xx 判定生成成功。

## 接口目录

| 方法 | 路径 | 行为与返回值 |
| --- | --- | --- |
| GET | `/` | 手机页面 HTML；构建未准备时 503，无需 Token。 |
| GET | `/mobile` | 同根路径，手机页面 HTML；构建未准备时 503。 |
| GET | `/v1/changes` | 设备 Bearer Token。200 `{projects}`，可据此检查项目列表和内容更新。 |
| GET | `/v1/projects` | 设备 Bearer Token；200 `{id,name,updated,episodes}` 数组，不包含磁盘目录。 |
| GET | `/v1/projects/{id}` | 设备 Bearer Token；200 完整 Project。 |
| GET | `/v1/projects/{id}/history` | 设备 Bearer Token；200 `{id,revision,reason,updated,name}` 历史列表；手机无恢复接口。 |
| GET | `/v1/projects/{id}/history/{revision}` | 设备 Bearer Token；200 `{project,reason}` 历史快照；路径 revision 使用 history 返回的 id（8 位数字字符串）。 |
| GET | `/v1/projects/{id}/media/{name}` | 设备 Bearer Token；返回项目媒体原始文件。 |
| GET | `/v1/session` | 设备 Bearer Token；200 `{id,name}` 验证会话；无效、撤销、过期 401。 |
| POST | `/pair/claim` | JSON `{code,name}`；200 `{id,secret}` 创建待批准请求；code 一次性，过期/失效 410，过多待绑定请求 429。 |
| POST | `/pair/{id}/poll` | JSON `{secret}`；200 `{status}`，批准后包含 token；错误 secret 或过期 410。此接口不使用桌面 Token。 |
| PUT | `/v1/projects/{id}` | 设备 Bearer Token；完整 Project 和最新 revision，200 新 Project；版本冲突 409。 |

## 请求与响应

### GET /

手机页面 HTML；构建未准备时 503，无需 Token。

实现：`apps/story/server/mobile.py` → `page`。

无请求体。

### GET /mobile

同根路径，手机页面 HTML；构建未准备时 503。

实现：`apps/story/server/mobile.py` → `page`。

无请求体。

### GET /v1/changes

设备 Bearer Token。200 `{projects}`，可据此检查项目列表和内容更新。

实现：`apps/story/server/mobile.py` → `changes`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects

设备 Bearer Token；200 `{id,name,updated,episodes}` 数组，不包含磁盘目录。

实现：`apps/story/server/mobile.py` → `projects`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}

设备 Bearer Token；200 完整 Project。

实现：`apps/story/server/mobile.py` → `project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/history

设备 Bearer Token；200 `{id,revision,reason,updated,name}` 历史列表；手机无恢复接口。

实现：`apps/story/server/mobile.py` → `history`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/history/{revision}

设备 Bearer Token；200 `{project,reason}` 历史快照；路径 revision 使用 history 返回的 id（8 位数字字符串）。

实现：`apps/story/server/mobile.py` → `version`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `revision` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}/media/{name}

设备 Bearer Token；返回项目媒体原始文件。

实现：`apps/story/server/mobile.py` → `media`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `name` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/session

设备 Bearer Token；200 `{id,name}` 验证会话；无效、撤销、过期 401。

实现：`apps/story/server/mobile.py` → `session`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /pair/claim

JSON `{code,name}`；200 `{id,secret}` 创建待批准请求；code 一次性，过期/失效 410，过多待绑定请求 429。

实现：`apps/story/server/mobile.py` → `claim`。

请求体：`application/json`，必填；[Claim](#model-claim)。

### POST /pair/{id}/poll

JSON `{secret}`；200 `{status}`，批准后包含 token；错误 secret 或过期 410。此接口不使用桌面 Token。

实现：`apps/story/server/mobile.py` → `poll`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |

请求体：`application/json`，必填；[Poll](#model-poll)。

### PUT /v1/projects/{id}

设备 Bearer Token；完整 Project 和最新 revision，200 新 Project；版本冲突 409。

实现：`apps/story/server/mobile.py` → `save`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Project](#model-project)。

## 数据模型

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

<a id="model-claim"></a>
### Claim

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `code` | string | 是 | — | minLength=20；maxLength=100 |
| `name` | string | 是 | — | minLength=1；maxLength=80 |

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

<a id="model-httpvalidationerror"></a>
### HTTPValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `detail` | array&lt;[ValidationError](#model-validationerror)&gt; | 否 | — | — |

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

<a id="model-poll"></a>
### Poll

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `secret` | string | 是 | — | minLength=20；maxLength=100 |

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

<a id="model-validationerror"></a>
### ValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `loc` | array&lt;string / integer&gt; | 是 | — | — |
| `msg` | string | 是 | — | — |
| `type` | string | 是 | — | — |
| `input` | any | 否 | — | — |
| `ctx` | object | 否 | — | — |
