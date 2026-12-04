# 外部歌曲导入与来源 API

[音频 API](API.md) · [字段参考](API-REFERENCE.md#model-musicimportrequest)

使用音频服务地址和 Bearer Token。`POST /v1/music/imports` 登记本机已有音频和歌曲信息，不启动生成、不复制音频、不移动文件。源平台抓取、下载、解压由调用方完成。

```json
{
  "root_directory":"D:/Music/Imports",
  "songs":[{
    "source_key":"library:歌曲唯一ID",
    "title":"Cute Little Problem",
    "workspace":"One More Replay",
    "audio_path":"One More Replay/Cute Little Problem.wav",
    "attachments":["One More Replay/lyrics.txt"],
    "created_at":"2026-11-07T11:00:00+09:00",
    "model":"示例模型 v1",
    "style":"pop, elastic bass, crisp drums",
    "lyrics":"原文歌词",
    "description":"原平台生成说明",
    "instrumental":false,
    "categories":["Pop"]
  }]
}
```

必填字段：绝对 `root_directory`、1..1000 项 songs；每首的 `source_key`、`title`、`audio_path`、带时区的 `created_at`。其余字段可省略，准确长度见 ImportedSong。workspace 省略或空字符串表示无分组；新的非空工作区自动创建，专辑详情和专辑成员需另用工作区 API 保存。

audio_path 和 attachments 必须为根目录内现有文件的相对路径，禁止绝对路径、`..` 和通过链接逃离根目录。主音频支持 WAV/MP3/FLAC/OGG/M4A/AAC/OPUS/AIFF/WMA，须能用配置的 FFmpeg/FFprobe 读取有效时长；附件最多 100 个，只登记路径、格式和大小，不提供任意附件下载接口。

同一请求的 source_key 不允许重复。服务器先校验整批新记录，再备份数据库并原子写入；无新增时不创建备份。成功 HTTP 200：

```json
{
  "added":1, "skipped":0,
  "songs":[{"source_key":"library:歌曲唯一ID","id":"import-...","status":"added"}],
  "backup":".../import-backups/before-music-import-....sqlite3"
}
```

响应 songs 不保证与提交顺序相同，按 source_key 关联。已存在的 source_key 返回 existing，已回收返回 deleted，都计入 skipped；不覆盖、不恢复，也不重新校验已跳过项的源文件。重试保持稳定 source_key，不能用新的随机 key 避开重复校验。多条旧记录匹配同一 key 或并发修改时 409；无效路径、不可读音频、重复 key、缺少时区时 422。

`GET /v1/music/imports` 返回所有可见导入歌曲的 Job 数组；`GET /v1/jobs` 刻意排除它们。新增导入 Job 即为 succeeded，只有一个主音轨，`result.files[0]` 包含 `path,url,title,duration,external:true`，下载需 Bearer。后续原文件被移动/删除会导致下载 404，导入不会托管一份副本。

歌曲归属、歌名、评分/收藏、专辑、歌词翻译都使用普通歌曲接口和导入 Job ID。歌词翻译不会从附件自动入库，应另外调用翻译 API。回收导入歌曲不删除外部原件。

`GET /v1/music/jobs/{job_id}/source` 查询生成任务记录的原曲/上传参考来源快照，无来源时 null。快照含 available；可访问时返回相对 url。原曲已回收时仍保留来源文字，available=false。`GET /v1/music/jobs/{job_id}/reference-audio` 只下载该任务保存在服务 uploads 下的参考音频，无法借此读取任意路径。
