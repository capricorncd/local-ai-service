# Image API 完整接口参考

由 `tools/api_docs.py` 从实际注册路由和 OpenAPI 请求模型生成；不要手改此文件。
接口行为与返回值说明维护于 `tools/api_doc_notes.json`。

[总入口](../../../API.md) · [调用指南](API.md)

共 20 个方法 / 路径组合（含注明的内部接口）。
路径参数见每项参数表；`index` 为从 0 开始的索引。表中未列出的运行期交叉校验见调用指南。
默认值中的 `<APP_ROOT>` / `<PROJECT_ROOT>` / `<PYTHON>` 为部署相关路径；默认值为 `—` 的可选字段可能由工厂生成或运行时补齐，不能据此发送 null。
JSON 错误通常为 `{"detail": ...}`；异步任务、文件响应和错误状态以行为说明为准，不能仅凭 HTTP 2xx 判定生成成功。

## 接口目录

| 方法 | 路径 | 行为与返回值 |
| --- | --- | --- |
| GET | `/health` | 200 `{status: ready,app: local-ai-image,version}`，无需认证，不检查模型可用性。 |
| GET | `/v1/config` | 200 `{config,catalog,models,runtime_checks,runtime_ready}`；config 是可写配置，其他字段是只读探测结果。 |
| GET | `/v1/images/{id}` | 返回 image/png；引用不存在或 ID 非法 404。 |
| GET | `/v1/jobs` | 200 最新 100 个 ImageJob 数组，无分页参数。 |
| GET | `/v1/jobs/{id}` | 200 ImageJob；任务失败仍为 200，检查 status/error。不存在 404。 |
| GET | `/v1/jobs/{id}/image` | 返回完成结果的 image/png 附件；图片未就绪或不存在 404。 |
| GET | `/v1/projects` | 200 `{id,name,updated}` 数组，按更新时间倒序。 |
| GET | `/v1/projects/{id}` | 返回 application/json 的 .laimage 附件，内容为完整 Project。 |
| GET | `/v1/recents` | 200 最新最多 30 个快照摘要数组 `{id,created,name,mode,prompt,layers}`，不含图像载荷。 |
| GET | `/v1/recents/{id}` | 200 完整 Project，包含还原后的图层图像与遮罩；不存在 404。 |
| POST | `/v1/images` | multipart file；200 `{id,width,height,name}`；转正 EXIF 并保存 RGBA PNG。最多 32 MiB、2000 万像素，超字节 413，解码无效/像素超限 400。 |
| POST | `/v1/jobs` | 202 ImageJob，始终异步；排队时锁定配置并把随机 seed 写回 request；模型/运行时未准备 409，参数/遮罩错误 422。 |
| POST | `/v1/jobs/{id}/cancel` | 200 ImageJob；queued/running 转 cancelled，终态保持原状态。 |
| POST | `/v1/jobs/{id}/reference` | 复制完成图为独立引用，200 `{id,width,height,name}`；尚未完成 409。 |
| POST | `/v1/projects` | 接受完整 Project，201 `{id,name}`；保存 .laimage，不执行推理。 |
| POST | `/v1/projects/{id}/generate` | 无请求体；按 visible 且 reference 的图层渲染参考，202 ImageJob。沿用项目提示词/采样参数并使用 Qwen 默认引擎。 |
| POST | `/v1/recents` | 完整 Project 快照，200 `{id}`；连续相同内容去重，超 30 个淘汰最旧记录。 |
| PUT | `/v1/config` | 请求体只传 Config，整体替换配置；200 返回与 GET 相同的配置/模型探测包。 |
| PUT | `/v1/jobs/{id}/metadata` | 200 `{metadata,pixel_data_sha256}`；备份并验证 PNG 元数据写回，像素数据保持不变。结果未就绪 409，写回失败 500。 |
| PUT | `/v1/projects/{id}` | 整体替换现有 Project，200 `{id,name}`；不存在 404，嵌入图像无效 422。 |

## 请求与响应

### GET /health

200 `{status: ready,app: local-ai-image,version}`，无需认证，不检查模型可用性。

实现：`apps/image/server/app.py` → `health`。

无请求体。

### GET /v1/config

200 `{config,catalog,models,runtime_checks,runtime_ready}`；config 是可写配置，其他字段是只读探测结果。

实现：`apps/image/server/app.py` → `get_config`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/images/{id}

返回 image/png；引用不存在或 ID 非法 404。

实现：`apps/image/server/app.py` → `get_image`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/jobs

200 最新 100 个 ImageJob 数组，无分页参数。

实现：`apps/image/server/app.py` → `jobs`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/jobs/{id}

200 ImageJob；任务失败仍为 200，检查 status/error。不存在 404。

实现：`apps/image/server/app.py` → `get_job`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/jobs/{id}/image

返回完成结果的 image/png 附件；图片未就绪或不存在 404。

实现：`apps/image/server/app.py` → `result`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects

200 `{id,name,updated}` 数组，按更新时间倒序。

实现：`apps/image/server/app.py` → `projects`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/projects/{id}

返回 application/json 的 .laimage 附件，内容为完整 Project。

实现：`apps/image/server/app.py` → `get_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/recents

200 最新最多 30 个快照摘要数组 `{id,created,name,mode,prompt,layers}`，不含图像载荷。

实现：`apps/image/server/app.py` → `recent_list`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### GET /v1/recents/{id}

200 完整 Project，包含还原后的图层图像与遮罩；不存在 404。

实现：`apps/image/server/app.py` → `recent_open`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /v1/images

multipart file；200 `{id,width,height,name}`；转正 EXIF 并保存 RGBA PNG。最多 32 MiB、2000 万像素，超字节 413，解码无效/像素超限 400。

实现：`apps/image/server/app.py` → `upload`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`multipart/form-data`，必填；[Body_upload_v1_images_post](#model-body_upload_v1_images_post)。

### POST /v1/jobs

202 ImageJob，始终异步；排队时锁定配置并把随机 seed 写回 request；模型/运行时未准备 409，参数/遮罩错误 422。

实现：`apps/image/server/app.py` → `generate`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Generate](#model-generate)。

### POST /v1/jobs/{id}/cancel

200 ImageJob；queued/running 转 cancelled，终态保持原状态。

实现：`apps/image/server/app.py` → `cancel`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /v1/jobs/{id}/reference

复制完成图为独立引用，200 `{id,width,height,name}`；尚未完成 409。

实现：`apps/image/server/app.py` → `reuse`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /v1/projects

接受完整 Project，201 `{id,name}`；保存 .laimage，不执行推理。

实现：`apps/image/server/app.py` → `create_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Project](#model-project)。

### POST /v1/projects/{id}/generate

无请求体；按 visible 且 reference 的图层渲染参考，202 ImageJob。沿用项目提示词/采样参数并使用 Qwen 默认引擎。

实现：`apps/image/server/app.py` → `generate_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

无请求体。

### POST /v1/recents

完整 Project 快照，200 `{id}`；连续相同内容去重，超 30 个淘汰最旧记录。

实现：`apps/image/server/app.py` → `recent_save`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Project](#model-project)。

### PUT /v1/config

请求体只传 Config，整体替换配置；200 返回与 GET 相同的配置/模型探测包。

实现：`apps/image/server/app.py` → `save_config`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Config](#model-config)。

### PUT /v1/jobs/{id}/metadata

200 `{metadata,pixel_data_sha256}`；备份并验证 PNG 元数据写回，像素数据保持不变。结果未就绪 409，写回失败 500。

实现：`apps/image/server/app.py` → `describe_image`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[ImageDescription](#model-imagedescription)。

### PUT /v1/projects/{id}

整体替换现有 Project，200 `{id,name}`；不存在 404，嵌入图像无效 422。

实现：`apps/image/server/app.py` → `update_project`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | — |
| `authorization` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[Project](#model-project)。

## 数据模型

<a id="model-body_upload_v1_images_post"></a>
### Body_upload_v1_images_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |

<a id="model-config"></a>
### Config

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `model_dir` | string | 否 | `""` | — |
| `model` | string | 否 | `"qwen_image_2.1_bf16.safetensors"` | — |
| `vae` | string | 否 | `"qwen_image_2.1_vae_bf16.safetensors"` | — |
| `encoder` | string | 否 | `"qwen3vl_8b_bf16.safetensors"` | — |
| `lora_dir` | string | 否 | `""` | — |
| `krea2_model_dir` | string | 否 | `""` | — |
| `krea2_model` | string | 否 | `""` | — |
| `krea2_vae` | string | 否 | `""` | — |
| `krea2_encoder` | string | 否 | `""` | — |
| `krea2_lora_dir` | string | 否 | `""` | — |
| `python` | string | 否 | `"<PROJECT_ROOT>\\runtimes\\image\\Scripts\\python.exe"` | — |
| `core` | string | 否 | `"<PROJECT_ROOT>\\runtimes\\image-core"` | — |

<a id="model-filters"></a>
### Filters

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `brightness` | number | 是 | — | minimum=0.0；maximum=300.0 |
| `contrast` | number | 是 | — | minimum=0.0；maximum=300.0 |
| `saturate` | number | 是 | — | minimum=0.0；maximum=300.0 |
| `blur` | number | 是 | — | minimum=0.0；maximum=50.0 |
| `grayscale` | number | 是 | — | minimum=0.0；maximum=100.0 |
| `sepia` | number | 是 | — | minimum=0.0；maximum=100.0 |
| `invert` | number | 是 | — | minimum=0.0；maximum=100.0 |

<a id="model-generate"></a>
### Generate

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `engine` | `"qwen_image21"`、`"krea2"` | 否 | `"qwen_image21"` | — |
| `model_file` | string | 否 | `""` | maxLength=4096 |
| `original_prompt` | string | 否 | `""` | maxLength=12000 |
| `mode` | `"text"`、`"continue"`、`"transparent"`、`"extract"`、`"panorama"`、`"fidelity"`、`"brush"`、`"circle"`、`"mask"`、`"alpha"`、`"multi"` | 否 | `"text"` | — |
| `prompt` | string | 是 | — | minLength=1；maxLength=12000 |
| `negative` | string | 否 | `""` | maxLength=4000 |
| `references` | array&lt;string&gt; | 否 | — | maxItems=10 |
| `mask` | string / null | 否 | — | — |
| `width` | integer | 否 | `1024` | minimum=256.0；maximum=2048.0；multipleOf=32.0 |
| `height` | integer | 否 | `1024` | minimum=256.0；maximum=2048.0；multipleOf=32.0 |
| `steps` | integer | 否 | `30` | minimum=1.0；maximum=80.0 |
| `cfg` | number | 否 | `4` | minimum=1.0；maximum=10.0 |
| `seed` | integer | 否 | `-1` | minimum=-1.0；maximum=4294967295.0 |
| `lora` | string | 否 | `""` | maxLength=4096 |
| `lora_strength` | number | 否 | `0.8` | minimum=0.0；maximum=2.0 |

<a id="model-httpvalidationerror"></a>
### HTTPValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `detail` | array&lt;[ValidationError](#model-validationerror)&gt; | 否 | — | — |

<a id="model-imagedescription"></a>
### ImageDescription

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `asset_name` | string | 否 | `""` | maxLength=500 |
| `asset_type` | `"image"`、`"character"`、`"scene"`、`"prop"`、`"reference_sheet"` | 否 | `"image"` | — |
| `setting_description` | string | 是 | — | minLength=1；maxLength=12000 |
| `consistency_constraints` | array&lt;string&gt; | 否 | — | maxItems=50 |

<a id="model-layer"></a>
### Layer

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 是 | — | minLength=1；maxLength=200 |
| `name` | string | 是 | — | maxLength=500 |
| `source` | string | 是 | — | maxLength=45000000；pattern=^data:image/(png&#124;jpeg&#124;webp);base64,[A-Za-z0-9+/=]+$ |
| `width` | integer | 是 | — | minimum=1.0；maximum=20000.0 |
| `height` | integer | 是 | — | minimum=1.0；maximum=20000.0 |
| `x` | number | 是 | — | minimum=-20000.0；maximum=20000.0 |
| `y` | number | 是 | — | minimum=-20000.0；maximum=20000.0 |
| `scale` | number | 是 | — | minimum=0.01；maximum=20.0 |
| `opacity` | number | 是 | — | minimum=0.0；maximum=1.0 |
| `visible` | boolean | 是 | — | — |
| `locked` | boolean | 是 | — | — |
| `reference` | boolean | 是 | — | — |
| `rotation` | number / null | 否 | — | number: minimum=-360.0；maximum=360.0 |
| `scaleY` | number / null | 否 | — | number: minimum=0.01；maximum=20.0 |
| `blend` | `"source-over"`、`"multiply"`、`"screen"`、`"overlay"`、`"darken"`、`"lighten"`、`"color-dodge"`、`"color-burn"`、`"hard-light"`、`"soft-light"`、`"difference"`、`"exclusion"`、`"hue"`、`"saturation"`、`"color"`、`"luminosity"` / null | 否 | — | — |
| `text` | [TextStyle](#model-textstyle) / null | 否 | — | — |
| `filters` | [Filters](#model-filters) / null | 否 | — | — |
| `originalSource` | string / null | 否 | — | string: maxLength=45000000；pattern=^data:image/(png&#124;jpeg&#124;webp);base64,[A-Za-z0-9+/=]+$ |
| `maskSource` | string / null | 否 | — | string: maxLength=45000000；pattern=^data:image/(png&#124;jpeg&#124;webp);base64,[A-Za-z0-9+/=]+$ |

<a id="model-project"></a>
### Project

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `format` | `"local-ai-image"` | 否 | `"local-ai-image"` | — |
| `version` | `1` | 否 | `1` | — |
| `name` | string | 是 | — | maxLength=500 |
| `documentId` | string / null | 否 | — | string: maxLength=200 |
| `width` | integer | 是 | — | minimum=1.0；maximum=20000.0 |
| `height` | integer | 是 | — | minimum=1.0；maximum=20000.0 |
| `layers` | array&lt;[Layer](#model-layer)&gt; | 是 | — | maxItems=50 |
| `active` | string / null | 是 | — | — |
| `mask` | string / null | 否 | — | string: maxLength=45000000；pattern=^data:image/(png&#124;jpeg&#124;webp);base64,[A-Za-z0-9+/=]+$ |
| `prompt` | string | 是 | — | maxLength=12000 |
| `negative` | string | 是 | — | maxLength=4000 |
| `mode` | `"text"`、`"continue"`、`"transparent"`、`"extract"`、`"panorama"`、`"fidelity"`、`"brush"`、`"circle"`、`"mask"`、`"alpha"`、`"multi"` | 是 | — | — |
| `steps` | integer | 是 | — | minimum=1.0；maximum=80.0 |
| `cfg` | number | 是 | — | minimum=1.0；maximum=10.0 |
| `seed` | integer | 是 | — | minimum=-1.0；maximum=4294967295.0 |
| `lora` | string | 否 | `""` | maxLength=4096 |
| `lora_strength` | number | 否 | `0.8` | minimum=0.0；maximum=2.0 |

<a id="model-textstyle"></a>
### TextStyle

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `content` | string | 是 | — | maxLength=10000 |
| `fontFamily` | string | 是 | — | minLength=1；maxLength=200 |
| `fontSize` | number | 是 | — | minimum=1.0；maximum=1000.0 |
| `color` | string | 是 | — | pattern=^#[0-9a-fA-F]{6}$ |
| `bold` | boolean | 是 | — | — |
| `italic` | boolean | 是 | — | — |
| `underline` | boolean | 是 | — | — |
| `align` | `"left"`、`"center"`、`"right"` | 是 | — | — |
| `lineHeight` | number | 是 | — | minimum=1.0；maximum=3.0 |

<a id="model-validationerror"></a>
### ValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `loc` | array&lt;string / integer&gt; | 是 | — | — |
| `msg` | string | 是 | — | — |
| `type` | string | 是 | — | — |
| `input` | any | 否 | — | — |
| `ctx` | object | 否 | — | — |
