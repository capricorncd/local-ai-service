# 工作区（专辑）信息接口

[音频 API 总览](API.md) · [完整接口与字段参考](API-REFERENCE.md)

服务默认地址：`http://127.0.0.1:19876`。所有接口需要请求头 `Authorization: Bearer <API_KEY>`；JSON 写入还需要 `Content-Type: application/json`。工作区名称放在 URL 中，调用前须进行 URL 编码。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/v1/music/workspaces/{name}/details` | 获取当前专辑信息 |
| `PATCH` | `/v1/music/workspaces/{name}/details` | 仅修改传入的字段，推荐自动化调用 |
| `PUT` | `/v1/music/workspaces/{name}/details` | 完整保存标题、介绍和流派；封面不传则保留 |

`GET` 与写入成功的响应结构一致：

```json
{
  "name": "One More Replay",
  "title": "One More Replay",
  "description": "专辑介绍……",
  "genre": "Pop",
  "cover": "data:image/png;base64,..."
}
```

没有封面时 `cover` 为 `null`。`name` 是工作区名称，`title` 是独立的专辑名称；修改工作区名称使用 `POST /v1/music/workspaces/rename`，请求体为 `{"old_name":"旧名称","new_name":"新名称"}`。

`PATCH` 请求体中的字段均可选，但至少需要提供一个可修改字段。`PUT` 请求必须提供非空 `title`。允许的字段：

| 字段 | 格式 | 说明 |
| --- | --- | --- |
| `title` | 字符串，最多 120 字符 | 专辑名称，不允许空白 |
| `description` | 字符串，最多 100000 字符 | 专辑介绍；传 `""` 可清空，数据库使用 SQLite `TEXT` |
| `genre` | 字符串，最多 120 字符 | 音乐流派；传 `""` 可清空 |
| `cover_base64` | Base64 字符串 | 图片原始字节的 Base64，不带 `data:` 前缀；最多 5 MB |
| `cover_mime` | `image/png`、`image/jpeg`、`image/webp` | 上传封面时与 `cover_base64` 一起传 |
| `remove_cover` | 布尔值 | 设为 `true` 删除现有封面；不得同时提交新封面 |

PowerShell 示例（仅修改专辑介绍和流派）：

```powershell
$base = 'http://127.0.0.1:19876'
$album = [uri]::EscapeDataString('One More Replay')
$headers = @{ Authorization = 'Bearer YOUR_API_KEY' }
$body = @{ description = '这是一张面向短视频创作的流行专辑。'; genre = 'Pop' } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Patch -Uri "$base/v1/music/workspaces/$album/details" -Headers $headers -ContentType 'application/json' -Body $body
```

上传或替换封面：

```powershell
$cover = [Convert]::ToBase64String([IO.File]::ReadAllBytes('D:\covers\album.png'))
$body = @{ cover_base64 = $cover; cover_mime = 'image/png' } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Patch -Uri "$base/v1/music/workspaces/$album/details" -Headers $headers -ContentType 'application/json' -Body $body
```

失败时常见 HTTP 状态：`401` 未授权、`404` 工作区不存在、`413` 封面超限、`415` 封面格式不匹配、`422` 请求字段无效。完整交互式说明可在运行服务后查看 `/docs`。

## 专辑歌曲

歌曲在工作区内并不意味着已经加入专辑。生成歌曲从 `/v1/jobs` 取得 job_id 和从 0 开始的歌曲索引；外部导入歌曲从 `/v1/music/imports` 取得，主音轨索引为 0。加入和移除操作只影响专辑归属，不移动工作区中的歌曲，也不会删除音频。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/v1/music/workspaces/{name}/songs` | 列出专辑歌曲 |
| `POST` | `/v1/music/workspaces/{name}/songs/{job_id}/{index}` | 将当前工作区中的歌曲加入专辑 |
| `DELETE` | `/v1/music/workspaces/{name}/songs/{job_id}/{index}` | 将歌曲移出专辑 |
| `PUT` | `/v1/music/workspaces/{name}/songs/{job_id}/{index}/lead` | 设置该曲为唯一主打歌 |
| `DELETE` | `/v1/music/workspaces/{name}/lead` | 清除主打歌设置 |

这些接口返回专辑歌曲数组；每项包含 `job_id`、`song_index`、`title`、预留的 `position` 排序字段，以及 `is_lead` 主打歌标记。加入时自动分配顺序；排序和主打歌的页面操作尚未开放。工作区改名保留专辑归属，歌曲移到其他工作区时自动移出原专辑。

## 工作区与歌曲信息

`GET /v1/music/workspaces` 返回工作区名称数组。`POST /v1/music/workspaces` 接收 `{"name":"One More Replay"}`，首次成功 201 `{"name":"One More Replay"}`，重名 409。rename 返回 200 `{name}`，同步专辑关系及歌曲分组。

`PUT /v1/music/jobs/{job_id}/songs/{index}` 接收 `{"title":"歌名","group":"工作区名称","notes":"歌曲说明或备注\n支持多行"}`，返回更新后的完整 Job。`notes` 为可选字符串，不设字数上限；省略或传 `null` 保留原备注，传 `""` 清空。备注保存在每首歌曲的 `song_metadata["索引"].notes` 中，生成歌曲和外部导入歌曲均支持，改名、移动工作区及重启后仍保留。title 最多 120 字，group 最多 60 字；group 为空表示无分组，非空工作区自动创建。与加入专辑是两个独立操作，不能用专辑 songs 接口移动歌曲分组。

`PUT /v1/music/jobs/{job_id}/songs/{index}/annotation` 接收 `{"rating":5,"favorite":true}` 并返回同形对象；两字段均必填，rating 必须为 0..5 的严格整数，favorite 为严格布尔值。`POST /v1/music/jobs/{job_id}/songs/{index}/played` 无请求体，返回 `{played_indices:[0]}`，应在实际播放开始后调用。

专辑 songs 的增删和 lead 操作均无请求体，直接返回完整专辑歌曲数组，不是 `{songs:[...]}` 包装。歌曲须属于该工作区且完成并未回收；主打歌须先加入专辑，每张专辑最多一个。position 当前由追加顺序生成，暂未提供调整排序的公开写入接口。
