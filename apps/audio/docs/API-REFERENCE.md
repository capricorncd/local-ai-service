# Audio API 完整接口参考

由 `tools/api_docs.py` 从实际注册路由和 OpenAPI 请求模型生成；不要手改此文件。
接口行为与返回值说明维护于 `tools/api_doc_notes.json`。

[总入口](../../../API.md) · [调用指南](API.md)

共 128 个方法 / 路径组合（含注明的内部接口）。
路径参数见每项参数表；`index` 为从 0 开始的索引。表中未列出的运行期交叉校验见调用指南。
默认值中的 `<APP_ROOT>` / `<PROJECT_ROOT>` / `<PYTHON>` 为部署相关路径；默认值为 `—` 的可选字段可能由工厂生成或运行时补齐，不能据此发送 null。
JSON 错误通常为 `{"detail": ...}`；异步任务、文件响应和错误状态以行为说明为准，不能仅凭 HTTP 2xx 判定生成成功。

## 接口目录

| 方法 | 路径 | 行为与返回值 |
| --- | --- | --- |
| DELETE | `/internal/music/jobs/{job_id}` | 桌面回收整组音乐任务，返回 `{job_id,trashed:true}`；保留回收记录，外部源文件留在原处。 |
| DELETE | `/internal/music/jobs/{job_id}/songs/{index}` | 桌面回收歌曲，返回 `{job_id,audio_index,trashed,deleted_indices}`；外部导入只隐藏记录，不移动外部音频。 |
| DELETE | `/internal/music/jobs/{job_id}/songs/{index}/{mode}` | 桌面歌曲列表删除。record 仅移除歌曲记录。directory 将歌曲的独立目录整体移入系统回收站，并移除记录。共用目录、导入根目录或被任务占用的目录返回 409。回收失败时保留记录。成功返回 `{job_id,audio_index,trashed,deleted_indices}`。 |
| DELETE | `/internal/tts/breeze/download` | 请求停止 Breeze 下载，返回下载状态快照；进度亦可通过 /v1/tts/models 查询。 |
| DELETE | `/internal/tts/jobs/{job_id}` | 桌面端回收已结束的 TTS 任务，返回 `{job_id,trashed:true}`。将任务的生成目录及文件移入系统回收站，随后从任务记录中移除。上传的参考音频保留。回收失败时保留任务记录。 |
| DELETE | `/v1/jobs/{job_id}` | 取消任务，200 返回 Job；是取消而非删除历史，终态任务返回 409。 |
| DELETE | `/v1/music/jobs/{job_id}/songs/{index}/covers/{cover_id}` | 管理 Bearer；软删除封面版本并返回列表，保留原图数据；移除当前版本后回退专辑封面。 |
| DELETE | `/v1/music/jobs/{job_id}/songs/{index}/lyric-translations/{language}` | 200 DeletedTranslation；逻辑隐藏，保留历史内容。 |
| DELETE | `/v1/music/workspaces/{name}/lead` | 清除主打歌，返回专辑歌曲数组；无请求体。 |
| DELETE | `/v1/music/workspaces/{name}/songs/{job_id}/{index}` | 移除专辑关系并返回完整专辑歌曲数组，保留音频和工作区分组。 |
| GET | `/health` | HTTP 200 `{status: ok, app: local-ai-service, version}`；无需认证，不代表模型已就绪。 |
| GET | `/mobile` | 公开页面入口，307 重定向 /mobile/；不授权内容接口。 |
| GET | `/mobile/` | 公开手机页面外壳；静态文件未构建时 503；实际内容仍需独立手机 Bearer。 |
| GET | `/mobile/api/cover` | 独立手机 Bearer；查询参数 name，返回专辑封面图片，缺失时 404。 |
| GET | `/mobile/api/library` | 独立手机 Bearer；返回 {workspaces,albums,songs,music_revision}。查询参数 since 等于当前 catalog 版本时只返回 music_revision。工作区 count 为全部可见成功歌曲数，专辑 count 仅收录歌曲；两类目录各含独立 rating/favorite 和 created。songs 含完整历史及导入、评分收藏、in_album、language、created、cover_id；不含本机路径及生成提示词。 工作区另含 updated：全部未删除歌曲中最大 job.created（Unix 秒），空工作区为 null；工作区日期排序使用 updated，created 保留。 |
| GET | `/mobile/api/songs/{job_id}/{index}/cover` | 独立手机 Bearer；返回选定歌曲封面图片，未指定时继承当前工作区专辑封面；都没有时 404。 |
| GET | `/mobile/api/songs/{job_id}/{index}/lyrics` | 独立手机 Bearer。返回 {lyrics,lines,translations,vocal_colors}。每行包含 text、start_ms、end_ms；有字词数据时包含 words（text、start_ms、end_ms），无效或越出本行的字词时间返回 null。有声部标记时另含 vocal_parts。读取最新有效音源的时间轴和未删除的翻译。 |
| GET | `/mobile/stream/{ticket}` | 单曲票据授权，返回音频 FileResponse，支持 HTTP Range；过期、撤销、歌曲被删除或文件丢失时 404。 |
| GET | `/v1/categories` | 返回 `{category,count}` 数组；基于当前已激活音效库目录。 |
| GET | `/v1/config` | HTTP 200 Config 对象；保存配置和当前激活配置可能不同。 |
| GET | `/v1/jobs` | HTTP 200 Job 数组；最新 200 条，排除已移入回收站和外部导入歌曲。 |
| GET | `/v1/jobs/{job_id}` | HTTP 200 单个 Job；不存在或已移入回收站返回 404。任务失败时此查询仍为 200，检查 status/error。 |
| GET | `/v1/jobs/{job_id}/files/{index}` | 返回原始结果文件，支持 Range；index 是 result.files 的下标。不存在、越界或已删除返回 404。 |
| GET | `/v1/jobs/{job_id}/scores/{index}` | 默认 `{abc, format: abc, audio_index, mode}`；download=true 返回文本附件。index 是 scores 下标，不是音轨下标。 |
| GET | `/v1/logs` | 返回日志字符串数组，最多最近 200 行；无日志返回空数组。 |
| GET | `/v1/lyrics/jobs/{job_id}/draft` | 返回 `{draft: Karaoke&#124;null}`，读取与当前已保存时间轴指纹匹配的本地恢复草稿；不修改任务。 |
| GET | `/v1/music/albums` | 管理 Bearer；返回独立专辑目录 {name,title,description,genre,created,has_cover,count,rating,favorite} 数组；count 只计已加入且可见的成功歌曲。显式专辑资料或非零评分/收藏的空专辑也保留。 |
| GET | `/v1/music/analysis` | 返回最新 200 项分析摘要 `{id,status,created,error,title}` 数组。 |
| GET | `/v1/music/analysis/{analysis_id}` | 返回 `{job,timeline,revision,stale}`，优先最新人工修订；源音频变化后 stale=true。 |
| GET | `/v1/music/analysis/{analysis_id}/export` | 下载 JSON 或 TXT；可指定历史 revision，默认最新；未生成 409，历史版本不存在 404，过期仍可导出并标注。 |
| GET | `/v1/music/collections/annotations` | 管理 Bearer；返回 {annotations:[{kind,name,rating,favorite}]}，kind 为 workspace/album；两类标记及歌曲标记互相独立。 |
| GET | `/v1/music/generation-models` | 列出全局生成模型及历史歌曲记录的有效模型名，返回 {id,name} 数组。 |
| GET | `/v1/music/imports` | 返回可见外部导入歌曲的 Job 数组。可用 workspace 按当前工作区筛选，空字符串表示未分组。metadata_only=true 使用数据库已有时长，跳过音频文件探测。 |
| GET | `/v1/music/jobs/{job_id}/reference-audio` | 返回已记录在该任务中的上传参考音频；只允许 uploads 目录内文件，缺失返回 404。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/analysis` | 返回 `{job,timeline,revision,stale}`；未分析时 job/timeline 为 null，revision=0。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/audio-edit` | 返回 `{duration,sample_rate,channels,revision}`；revision 为源文件状态散列，编辑请求必须回传。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/covers` | 管理 Bearer；返回 {covers,selected_id,album_cover,effective_source}。covers 为版本元数据与读取 URL，album_cover 为专辑 data URL 或 null。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/covers/{cover_id}` | 管理 Bearer；返回 {cover}，cover 为原图 data URL；版本必须属于该歌曲且未隐藏，否则 404。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/generation-model` | 返回 {models,model_id,original_id}。缺少原始模型的歌曲可以补选，分轨默认继承来源歌曲的模型。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/lyric-translations` | 返回 LyricTranslationList，仅可见翻译，语言唯一且大小写无关。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/lyrics` | 返回 `{job: Job&#124;null}`，仅取未标记音源过期的最新关联歌词任务。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/lyrics-versions` | 列出当前播放音频同目录的歌词对齐 JSON。返回 default 和 versions（id、name、can_restore），没有对齐时返回空列表。目录读写失败时返回 warning。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/lyrics/text` | 读取该录音原歌词及 sha256。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/playback-versions` | 返回该录音的可用音频文件列表 versions（id、name）和当前默认的版本 ID default。 |
| GET | `/v1/music/jobs/{job_id}/songs/{index}/story` | 返回 `{projects,plans,karaoke_ready,title}`；需要运行剧本服务，项目不可读 409，服务不可达 503。 |
| GET | `/v1/music/jobs/{job_id}/source` | 返回原曲/翻唱来源快照或 null；含 available，可用时包含播放 url，原曲已回收时保留来源信息。 |
| GET | `/v1/music/library` | 管理 Bearer。返回完整生成音乐 Job 历史，不含导入、分析、识别及已回收任务。导入由 music/imports 获取。可用 workspace 筛选有可见音轨的工作区，空字符串表示未分组，批量任务保留音轨索引。 |
| GET | `/v1/music/lora-options` | 返回 `{providers,directory,directory_exists,files}`；files 含 id/name/targets/error，目录缺失时为空。 |
| GET | `/v1/music/workspaces` | 默认返回按创建时间和名称排序的工作区名称数组。details=true 返回 {name,created,updated} 数组。updated 是当前全部未删除歌曲最大 job.created（Unix 秒），空工作区为 null。启动时补齐，歌曲增删移动后同步。summary=true 优先于 details，返回按名称排序的 {name,count,updated} 数组，包含未分组和空工作区。 |
| GET | `/v1/music/workspaces/{name}/details` | 返回 {name,title,description,genre,cover,created,updated}，cover 是 data URL 或 null；name 与专辑 title 独立。updated 为工作区最新未删除歌曲的创建日期，空工作区为 null；created 是工作区创建时间。 |
| GET | `/v1/music/workspaces/{name}/songs` | 返回已加入专辑的 `{job_id,song_index,title,position,track_number,is_lead}` 数组，按 position 排序，不是工作区全部歌曲。 |
| GET | `/v1/playback/{ticket}` | 无需 Bearer；凭文件专属 ticket 返回音频并支持 Range，过期/文件失效为 404。不要公开票据。 |
| GET | `/v1/sounds` | 分页返回 `{total,items}`，items 含 id/root/path/name/category/size/modified/url；category 精确匹配，q 不区分大小写匹配文件名。 |
| GET | `/v1/sounds/{sound_id}/audio` | 返回音效原文件并支持 Range；文件移出配置根目录或不存在为 404。 |
| GET | `/v1/status` | HTTP 200 `{services, gpu_policy, current_job, queued, music_revision}`。music_revision 中的 catalog、covers、lyrics、models、recordings 是各类音乐库数据的变更版本。 |
| GET | `/v1/tts/models` | 返回 `{models, download}`；各模型包含 id/status/modes 及语言、音色或配置问题，download 是显式下载进度。 |
| GET | `/v1/voices` | 音色数组；每项包含 id、显示信息、vc_available 和 preview_url，未准备的预览为 null。 |
| GET | `/v1/voices/{voice_id}/audio` | 返回预设 WAV；未知音色 404，参考未准备 503。 |
| PATCH | `/mobile/api/songs/{job_id}/{index}/annotation` | 独立手机 Bearer；至少提供 rating（严格整数 0..5）或 favorite（严格布尔）之一；原子更新显式字段，返回 {rating,favorite}，与桌面共用数据。 |
| PATCH | `/v1/music/collections/{kind}/annotation` | 管理 Bearer；JSON {name,rating?,favorite?}，至少提供一个标记字段。严格整数评分 0..5、严格布尔收藏；原子更新显式字段，返回 {rating,favorite}。0 清除评分，false 取消收藏，不批量修改歌曲。 |
| PATCH | `/v1/music/generation-models/{model_id}` | 传入 {name} 修改模型显示名，返回 {id,name}。已使用该模型的歌曲同步显示新名称。 |
| PATCH | `/v1/music/jobs/{job_id}/songs/{index}` | 单独或同时更新歌名 title、三位歌曲序号 track_number（整数 0..999）、歌曲类型 song_type（original 或 cover），返回更新后的 Job。未传字段保留原值。 |
| PATCH | `/v1/music/workspaces/{name}/details` | 仅更新显式传入的专辑字段，返回 details；至少一个有效字段，显式 null 无效。 |
| POST | `/internal/music/reference` | 上传参考音频生成音乐，固定 202 Job；保留 source_song 来源快照。 |
| POST | `/internal/music/regenerate` | 按编辑后的 ABC 再生成，固定 202 Job；来源须为已完成且有效的音乐曲谱。 |
| POST | `/internal/music/separate` | 对已有歌曲做人声/伴奏分离，固定 202 Job；不允许对分离产物再次分离。 |
| POST | `/internal/music/separate-upload` | 对上传音频做人声/伴奏分离，固定 202 Job。公共替代接口为 /v1/separate 且 mode=music。 |
| POST | `/internal/music/transcribe` | 上传音频转曲谱参考任务，固定 202 Job；结果由共享任务/曲谱接口查询。 |
| POST | `/internal/music/variation` | 按谱/音频创建变奏或翻唱，固定 202 Job；持久化原曲来源。 |
| POST | `/internal/tts/breeze/download` | 显式下载 Breeze 模型，返回下载状态快照；完成后保存模型路径，下载不属于推理任务。 |
| POST | `/mobile/api/songs/{job_id}/{index}/playback` | 独立手机 Bearer；返回 {url} 为单曲 6 小时播放票据；音频不存在或任务不是成功音乐任务时 404。 |
| POST | `/mobile/api/songs/{job_id}/{index}/played` | 独立手机 Bearer；实际播放开始后幂等记录，返回 {played_indices}。 |
| POST | `/v1/audio/edit` | AuK 编辑/生成音频；wait=false 为 202 Job，wait=true 为同步结果；上传片段与生成时长之和不得超过 30 秒。 |
| POST | `/v1/audio/transcribe` | 对话识别；wait 默认 false，返回 202 Job；完成 result 包含 transcript 与导出文件，时间使用毫秒。 |
| POST | `/v1/audio/transcribe/file` | multipart file 和识别选项；行为同 JSON 识别接口，wait 是查询参数。 |
| POST | `/v1/denoise` | MossFormer2 SE 降噪；wait=false 为 202 Job，wait=true 为同步结果。 |
| POST | `/v1/denoise/file` | multipart file 与分段/时长选项；行为同 JSON 降噪接口，wait 是查询参数。 |
| POST | `/v1/lyrics/align` | 识别或对齐歌词；wait 默认 false，返回 202 Job；成功 result 包含 karaoke 和导出文件。 |
| POST | `/v1/lyrics/align/file` | multipart file；lyrics 和 lyrics_file 二选一，wait 是查询参数；返回规则同 JSON 歌词接口。 |
| POST | `/v1/lyrics/jobs/{job_id}/lines/realign` | 批量按草稿中的行起止逐字对齐，音源选择与单行接口相同。提交 lines 数组，每项包含 line_index、start_ms 和 end_ms。返回 202 Job 和 Location。轮询取得 result.lines 中的成功结果和 result.errors 中失败的行号与原因。结果供编辑预览，点击保存后写入时间轴。 |
| POST | `/v1/lyrics/jobs/{job_id}/lines/{index}/realign` | 歌曲关联任务使用歌曲当前默认文件，独立上传任务使用原任务音频，按指定毫秒区间重新对齐单行。JSON {start_ms,end_ms,replacement_text?}，replacement_text 可传入待保存的本行新词；202 Job 和 Location，轮询 result.line 得到全曲绝对字词时间。仅返回草稿，不自动保存整曲时间轴。 |
| POST | `/v1/music/analyze` | 202 Job；分析已有 upload_id，完成后查询 analysis 端点。 |
| POST | `/v1/music/analyze/file` | multipart 文件和分析选项；202 Job，始终异步。 |
| POST | `/v1/music/generate` | YuE2 生成音乐；wait=false 返回 202 Job 和 Location；wait=true 成功 200 `{id,status,...result}`，失败 500 Job。 |
| POST | `/v1/music/generation-models` | 传入 {name} 新增模型，返回 201 {id,name}。名称重复返回 409。 |
| POST | `/v1/music/imports` | 批量登记本地音频引用；HTTP 200 `{added,skipped,songs:[{source_key,id,status}],backup}`，status 为 added/existing/deleted。不复制源音频，按 source_key 幂等跳过。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/analysis` | 202 Job；复用未完成任务或未过期成功结果，force=true 可重做成功结果。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/audio-edit` | 裁剪拼接、淡入淡出和音量编辑，返回 `{saved,duration,backup,job}`。片段和整曲的 gain_db 相加，muted=true 将对应范围设为静音并保留时长。音量与淡入淡出保留歌词时间，裁剪会同步换算行和字词时间。默认保留原件，overwrite=true 不保留备份。409 表示源变化/并发/保存失败。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/audio-edit/loudness` | 使用相同的 AudioEdit 剪辑参数和源文件 revision，只读测量，overwrite 对测量无影响。源文件版本变化返回 409。返回 original 和 edited，分别给出原文件和当前剪辑编码前的 integrated_lufs（整曲综合响度）与 true_peak_dbtp（真峰值）。静音等无法测量时相应字段为 null。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/covers` | 管理 Bearer；JSON {name?,cover_base64,cover_mime}，PNG/JPEG/WebP 最多 5 MB，201 返回 {id,...封面列表}；上传新增版本，不自动选定，保留原图字节和元数据。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/lyric-translations` | 201 LyricTranslation；重复有效语言 409；已隐藏语言可重新创建。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/lyrics` | 使用歌曲当前默认音频，返回 202 Job。同一音源的排队中和运行中任务始终复用。默认复用已成功的任务，force=true 时创建新的整首对齐任务并保留旧记录。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/lyrics-versions/refresh` | 重新扫描当前音频对应的歌词对齐文件，补齐缺失的当前版。返回值与歌词对齐版本列表相同。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/playback-versions/refresh` | 重新读取歌曲目录，更新可播放文件列表。返回值与列表接口相同。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/played` | 幂等记录播放，返回 `{played_indices}`；应在实际开始播放后调用。 |
| POST | `/v1/music/jobs/{job_id}/songs/{index}/story` | 传完整音频和歌词快照到剧本服务，200 `{created,overwritten,plan,replayed?}`；transfer_id 为重试稳定 UUID，409 按 code 区分 karaoke_missing/already_sent/revision_conflict。 |
| POST | `/v1/music/languages/backfill` | 管理 Bearer；按原歌词补填全部可见成功音乐歌曲，包括完整历史及导入；保留手动指定。返回 {updated,languages}，标注多语言/纯音乐/未识别，不伪造缺失歌词。 |
| POST | `/v1/music/mobile-access` | 管理 Bearer 创建或读取独立手机凭据，返回 {token,urls,local_url}；不把管理 API Key 发给手机。 |
| POST | `/v1/music/mobile-access/qr` | 管理 Bearer；JSON {url} 必须为 http(s) 且以 /mobile/ 结尾，无账号、查询或片段。返回 {url,matrix}，url 包含 #access 手机凭据；matrix 含四模块白边。 |
| POST | `/v1/music/mobile-access/reset` | 管理 Bearer 重置手机凭据及全部手机播放票据，返回 {token,urls,local_url}；旧手机需重新扫码。 |
| POST | `/v1/music/workspaces` | 创建工作区，201 `{name}`；重名 409。 |
| POST | `/v1/music/workspaces/rename` | 重命名并同步歌曲分组/专辑关系，200 `{name}`；不存在 404，名称冲突 409。 |
| POST | `/v1/music/workspaces/{name}/songs/{job_id}/{index}` | 幂等加入专辑，须属于同工作区，返回完整专辑歌曲数组；position 追加到末尾。 |
| POST | `/v1/playback` | JSON `{source}` 换取 `{url}`；歌曲结果 URL 可用 song_default:true 请求本曲默认文件，传入 include_duration:true 可同时取得音频 duration_ms（无法读取时为 null），或用 /v1/music/jobs/{job_id}/songs/{index}/playback-versions/{version} 试听具体文件；接受结果文件、音效库、预设音色及任务参考音频的相对 URL；票据有效 6 小时，最多保留 256 项，重启后失效。 |
| POST | `/v1/separate` | mode=speakers/music 返回单任务；both 异步 202 `{mode,jobs}`，同步 `{mode,status,jobs,files}`；部分提交失败保留 accepted jobs，见调用指南。 |
| POST | `/v1/separate/file` | multipart file；mode/分段/时长为表单字段，wait 为查询参数；返回规则同 JSON 分离接口。 |
| POST | `/v1/services/{name}/restart` | 重新校验并激活指定服务，返回服务状态对象；name 见音频调用指南。 |
| POST | `/v1/sfx/generate` | MOSS 音效生成，48 kHz 单声道；wait=false 为 202 Job，wait=true 为同步任务结果。 |
| POST | `/v1/sounds/scan` | 重新扫描并替换当前目录索引，返回 `{count}`；扫描中重复提交返回 409。 |
| POST | `/v1/tts/generate` | Qwen/Breeze TTS；wait=false 为 202 Job，wait=true 为同步结果。模型、模式及参考音频交叉限制见 TTS 指南。 |
| POST | `/v1/uploads` | multipart file；返回 `{upload_id, size}`。单文件最多 512 MiB；空文件 400，过大 413，格式不支持 415。 |
| POST | `/v1/uploads/{upload_id}/audio-preview` | 返回 `{audio_base64}`，为最多 900 秒、24 kHz 单声道 PCM16 WAV；service 选择 FFmpeg 配置，不执行模型推理。 |
| POST | `/v1/voice/convert` | Seed-VC 转换；wait=false 为 202 Job，wait=true 为同步结果。预设音色与参考上传只能二选一。 |
| PUT | `/v1/config` | HTTP 200 `{saved: true, message}`。模型配置在重启相应服务后生效。省略 vocal_colors 时保留现有声部配色。 |
| PUT | `/v1/config/vocal-colors` | 保存共享声部配色，立即生效。请求和响应均为 {female,male}，颜色使用 #RRGGBB。 |
| PUT | `/v1/lyrics/jobs/{job_id}/timing` | JSON `{lines:[{start_ms?,end_ms?,words:[{start_ms,end_ms,needs_review?},...]}]}`，须匹配原行数，允许保留原字、标点的重新分词，分词空白按原歌词还原。显式修改原文时同时传该行 edit_from_text（修改前的行文本）、新 text 和拼合后与新词一致的 words，成功后同步更新对应歌曲原文。有效行范围优先保留；显式 end_ms:null 表示结束时间尚未设置，可保存且不从字词或试听回退推算。返回更新的 Job 并重写字幕导出；JSON 保留未完整定时行，LRC/SRT/ASS 跳过这些行。lines[].vocal_parts 可保存 male/female/chorus 多选声部；[] 清空，省略则保留已有标记。lines[].vocal_delivery 可单选 sung（唱）或 spoken（说），省略时保留已有值，旧行默认为 sung。lines[].vocal_note 为该行可选的演绎补充说明，省略则保留原值，传入空字符串可清空。 |
| PUT | `/v1/music/analysis/{analysis_id}/timeline` | 提交 TimelineEdit，返回更新后的 `{job,timeline,revision,stale}`；版本冲突/音源过期/未完成 409。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}` | 写入 SongMetadata 的 title/group 及可选 track_number（整数 0..999）、song_type（original 或 cover）和 notes，返回更新后的 Job；notes 是不限字数的多行说明／备注，省略或 null 保留原值，空字符串清空；移动工作区会移除原工作区的专辑成员关系。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/annotation` | 写入严格整数 rating=0..5 和布尔 favorite；返回 `{rating,favorite}`。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/covers/selection` | 管理 Bearer；JSON {cover_id}，版本 ID 选定唯一歌曲封面，null 恢复专辑继承；返回封面列表。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/generation-model` | 传入 {model_id} 设置此音轨的模型，传入 null 恢复原始值，返回更新后的 {models,model_id,original_id}。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/language` | 管理 Bearer；JSON {language}，语言代码手动指定，null 恢复按原歌词识别；返回 {language,source}。人工指定不被后续批量识别覆盖。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/lyric-translations/{language}` | 200 更新后的 LyricTranslation；PUT 只更新歌词，语言由 URL 标识。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/lyrics-versions/default` | 传入 {version}，使用列表返回的版本 ID 恢复对齐数据和字幕。自动备份原当前版，返回刷新后的版本列表。文件不存在返回 404，格式、时长或当前对齐冲突返回 409。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/lyrics/text` | 使用 expected_lyrics_sha256 校验当前原文。recording_only=true 支持整篇修改，仅同步当前歌曲的原词和已有对齐时间轴。返回 lyrics、sha256、changed 和 timing_unchanged。原文版本过期返回 409。 |
| PUT | `/v1/music/jobs/{job_id}/songs/{index}/playback-versions/default` | 传入 {version} 保存该录音的桌面端默认播放版本。返回 {default}。 |
| PUT | `/v1/music/workspaces/{name}/details` | 完整保存专辑文字信息，返回 details；title 必须非空，未传封面时保留原封面。 |
| PUT | `/v1/music/workspaces/{name}/songs/{job_id}/{index}/lead` | 设置专辑唯一主打歌，须先加入专辑，返回专辑歌曲数组；无请求体。 |

## 请求与响应

### DELETE /internal/music/jobs/{job_id}

桌面回收整组音乐任务，返回 `{job_id,trashed:true}`；保留回收记录，外部源文件留在原处。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `trash_music_job`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `x-desktop-key` | header | string | 否 | `""` | — |

无请求体。

### DELETE /internal/music/jobs/{job_id}/songs/{index}

桌面回收歌曲，返回 `{job_id,audio_index,trashed,deleted_indices}`；外部导入只隐藏记录，不移动外部音频。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `trash_music_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `x-desktop-key` | header | string | 否 | `""` | — |

无请求体。

### DELETE /internal/music/jobs/{job_id}/songs/{index}/{mode}

桌面歌曲列表删除。record 仅移除歌曲记录。directory 将歌曲的独立目录整体移入系统回收站，并移除记录。共用目录、导入根目录或被任务占用的目录返回 409。回收失败时保留记录。成功返回 `{job_id,audio_index,trashed,deleted_indices}`。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `remove_music_song_by_mode`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `mode` | path | `"record"`、`"directory"` | 是 | — | — |
| `x-desktop-key` | header | string | 否 | `""` | — |

无请求体。

### DELETE /internal/tts/breeze/download

请求停止 Breeze 下载，返回下载状态快照；进度亦可通过 /v1/tts/models 查询。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `cancel_breeze_download`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

无请求体。

### DELETE /internal/tts/jobs/{job_id}

桌面端回收已结束的 TTS 任务，返回 `{job_id,trashed:true}`。将任务的生成目录及文件移入系统回收站，随后从任务记录中移除。上传的参考音频保留。回收失败时保留任务记录。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `trash_tts_job`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `x-desktop-key` | header | string | 否 | `""` | — |

无请求体。

### DELETE /v1/jobs/{job_id}

取消任务，200 返回 Job；是取消而非删除历史，终态任务返回 409。

实现：`apps/audio/server/app.py` → `cancel`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

无请求体。

### DELETE /v1/music/jobs/{job_id}/songs/{index}/covers/{cover_id}

管理 Bearer；软删除封面版本并返回列表，保留原图数据；移除当前版本后回退专辑封面。

实现：`apps/audio/server/music_song_covers.py` → `remove_song_cover`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `cover_id` | path | string | 是 | — | — |

无请求体。

### DELETE /v1/music/jobs/{job_id}/songs/{index}/lyric-translations/{language}

200 DeletedTranslation；逻辑隐藏，保留历史内容。

实现：`apps/audio/server/music_lyric_translations.py` → `delete_translation`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `language` | path | string | 是 | — | — |

无请求体。

声明的响应模型：HTTP 200，`application/json`，[DeletedTranslation](#model-deletedtranslation)。

### DELETE /v1/music/workspaces/{name}/lead

清除主打歌，返回专辑歌曲数组；无请求体。

实现：`apps/audio/server/app.py` → `clear_music_album_lead`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |

无请求体。

### DELETE /v1/music/workspaces/{name}/songs/{job_id}/{index}

移除专辑关系并返回完整专辑歌曲数组，保留音频和工作区分组。

实现：`apps/audio/server/app.py` → `remove_music_album_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /health

HTTP 200 `{status: ok, app: local-ai-service, version}`；无需认证，不代表模型已就绪。

实现：`apps/audio/server/app.py` → `health`。

无请求体。

### GET /mobile

公开页面入口，307 重定向 /mobile/；不授权内容接口。

此页面路由未在公共 OpenAPI 发布；访问要求见上述行为说明。

实现：`apps/audio/server/music_mobile.py` → `mobile_redirect`。

无请求体。

### GET /mobile/

公开手机页面外壳；静态文件未构建时 503；实际内容仍需独立手机 Bearer。

此页面路由未在公共 OpenAPI 发布；访问要求见上述行为说明。

实现：`apps/audio/server/music_mobile.py` → `mobile_page`。

无请求体。

### GET /mobile/api/cover

独立手机 Bearer；查询参数 name，返回专辑封面图片，缺失时 404。

实现：`apps/audio/server/music_mobile.py` → `cover`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | query | string | 是 | — | — |

无请求体。

### GET /mobile/api/library

独立手机 Bearer；返回 {workspaces,albums,songs,music_revision}。查询参数 since 等于当前 catalog 版本时只返回 music_revision。工作区 count 为全部可见成功歌曲数，专辑 count 仅收录歌曲；两类目录各含独立 rating/favorite 和 created。songs 含完整历史及导入、评分收藏、in_album、language、created、cover_id；不含本机路径及生成提示词。 工作区另含 updated：全部未删除歌曲中最大 job.created（Unix 秒），空工作区为 null；工作区日期排序使用 updated，created 保留。

实现：`apps/audio/server/music_mobile.py` → `library`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `since` | query | integer / null | 否 | — | — |

无请求体。

### GET /mobile/api/songs/{job_id}/{index}/cover

独立手机 Bearer；返回选定歌曲封面图片，未指定时继承当前工作区专辑封面；都没有时 404。

实现：`apps/audio/server/music_mobile.py` → `song_cover`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /mobile/api/songs/{job_id}/{index}/lyrics

独立手机 Bearer。返回 {lyrics,lines,translations,vocal_colors}。每行包含 text、start_ms、end_ms；有字词数据时包含 words（text、start_ms、end_ms），无效或越出本行的字词时间返回 null。有声部标记时另含 vocal_parts。读取最新有效音源的时间轴和未删除的翻译。

实现：`apps/audio/server/music_mobile.py` → `song_lyrics`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /mobile/stream/{ticket}

单曲票据授权，返回音频 FileResponse，支持 HTTP Range；过期、撤销、歌曲被删除或文件丢失时 404。

实现：`apps/audio/server/music_mobile.py` → `stream`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `ticket` | path | string | 是 | — | — |

无请求体。

### GET /v1/categories

返回 `{category,count}` 数组；基于当前已激活音效库目录。

实现：`apps/audio/server/app.py` → `categories`。

无请求体。

### GET /v1/config

HTTP 200 Config 对象；保存配置和当前激活配置可能不同。

实现：`apps/audio/server/app.py` → `config`。

无请求体。

### GET /v1/jobs

HTTP 200 Job 数组；最新 200 条，排除已移入回收站和外部导入歌曲。

实现：`apps/audio/server/app.py` → `jobs`。

无请求体。

### GET /v1/jobs/{job_id}

HTTP 200 单个 Job；不存在或已移入回收站返回 404。任务失败时此查询仍为 200，检查 status/error。

实现：`apps/audio/server/app.py` → `job`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/jobs/{job_id}/files/{index}

返回原始结果文件，支持 Range；index 是 result.files 的下标。不存在、越界或已删除返回 404。

实现：`apps/audio/server/app.py` → `result_file`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/jobs/{job_id}/scores/{index}

默认 `{abc, format: abc, audio_index, mode}`；download=true 返回文本附件。index 是 scores 下标，不是音轨下标。

实现：`apps/audio/server/app.py` → `result_score`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `download` | query | boolean | 否 | `false` | — |

无请求体。

### GET /v1/logs

返回日志字符串数组，最多最近 200 行；无日志返回空数组。

实现：`apps/audio/server/app.py` → `logs`。

无请求体。

### GET /v1/lyrics/jobs/{job_id}/draft

返回 `{draft: Karaoke|null}`，读取与当前已保存时间轴指纹匹配的本地恢复草稿；不修改任务。

实现：`apps/audio/server/lyrics_realign.py` → `recovered_lyrics_draft`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/music/albums

管理 Bearer；返回独立专辑目录 {name,title,description,genre,created,has_cover,count,rating,favorite} 数组；count 只计已加入且可见的成功歌曲。显式专辑资料或非零评分/收藏的空专辑也保留。

实现：`apps/audio/server/music_mobile.py` → `album_catalog`。

无请求体。

### GET /v1/music/analysis

返回最新 200 项分析摘要 `{id,status,created,error,title}` 数组。

实现：`apps/audio/server/music_analysis_api.py` → `history`。

无请求体。

### GET /v1/music/analysis/{analysis_id}

返回 `{job,timeline,revision,stale}`，优先最新人工修订；源音频变化后 stale=true。

实现：`apps/audio/server/music_analysis_api.py` → `get_analysis`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `analysis_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/music/analysis/{analysis_id}/export

下载 JSON 或 TXT；可指定历史 revision，默认最新；未生成 409，历史版本不存在 404，过期仍可导出并标注。

实现：`apps/audio/server/music_analysis_api.py` → `export_analysis`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `analysis_id` | path | string | 是 | — | — |
| `format` | query | `"json"`、`"txt"` | 否 | `"json"` | — |
| `revision` | query | integer / null | 否 | — | — |

无请求体。

### GET /v1/music/collections/annotations

管理 Bearer；返回 {annotations:[{kind,name,rating,favorite}]}，kind 为 workspace/album；两类标记及歌曲标记互相独立。

实现：`apps/audio/server/music_collections.py` → `collection_annotations`。

无请求体。

### GET /v1/music/generation-models

列出全局生成模型及历史歌曲记录的有效模型名，返回 {id,name} 数组。

实现：`apps/audio/server/music_generation_models.py` → `list_models`。

无请求体。

### GET /v1/music/imports

返回可见外部导入歌曲的 Job 数组。可用 workspace 按当前工作区筛选，空字符串表示未分组。metadata_only=true 使用数据库已有时长，跳过音频文件探测。

实现：`apps/audio/server/app.py` → `imported_music`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `workspace` | query | string / null | 否 | — | — |
| `metadata_only` | query | boolean | 否 | `false` | — |

无请求体。

### GET /v1/music/jobs/{job_id}/reference-audio

返回已记录在该任务中的上传参考音频；只允许 uploads 目录内文件，缺失返回 404。

实现：`apps/audio/server/app.py` → `music_reference_audio`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/analysis

返回 `{job,timeline,revision,stale}`；未分析时 job/timeline 为 null，revision=0。

实现：`apps/audio/server/music_analysis_api.py` → `song_analysis`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/audio-edit

返回 `{duration,sample_rate,channels,revision}`；revision 为源文件状态散列，编辑请求必须回传。

实现：`apps/audio/server/audio_editor.py` → `info`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/covers

管理 Bearer；返回 {covers,selected_id,album_cover,effective_source}。covers 为版本元数据与读取 URL，album_cover 为专辑 data URL 或 null。

实现：`apps/audio/server/music_song_covers.py` → `list_song_covers`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/covers/{cover_id}

管理 Bearer；返回 {cover}，cover 为原图 data URL；版本必须属于该歌曲且未隐藏，否则 404。

实现：`apps/audio/server/music_song_covers.py` → `read_song_cover`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `cover_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/generation-model

返回 {models,model_id,original_id}。缺少原始模型的歌曲可以补选，分轨默认继承来源歌曲的模型。

实现：`apps/audio/server/music_generation_models.py` → `get_song_model`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/lyric-translations

返回 LyricTranslationList，仅可见翻译，语言唯一且大小写无关。

实现：`apps/audio/server/music_lyric_translations.py` → `list_translations`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

声明的响应模型：HTTP 200，`application/json`，[LyricTranslationList](#model-lyrictranslationlist)。

### GET /v1/music/jobs/{job_id}/songs/{index}/lyrics

返回 `{job: Job|null}`，仅取未标记音源过期的最新关联歌词任务。

实现：`apps/audio/server/app.py` → `get_song_lyrics`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/lyrics-versions

列出当前播放音频同目录的歌词对齐 JSON。返回 default 和 versions（id、name、can_restore），没有对齐时返回空列表。目录读写失败时返回 warning。

实现：`apps/audio/server/lyrics_versions.py` → `list_lyrics_versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/lyrics/text

读取该录音原歌词及 sha256。

实现：`apps/audio/server/music_lyric_text.py` → `get_text`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/playback-versions

返回该录音的可用音频文件列表 versions（id、name）和当前默认的版本 ID default。

实现：`apps/audio/server/music_playback_versions.py` → `list_versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/songs/{index}/story

返回 `{projects,plans,karaoke_ready,title}`；需要运行剧本服务，项目不可读 409，服务不可达 503。

实现：`apps/audio/server/music_story.py` → `prepare`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### GET /v1/music/jobs/{job_id}/source

返回原曲/翻唱来源快照或 null；含 available，可用时包含播放 url，原曲已回收时保留来源信息。

实现：`apps/audio/server/app.py` → `music_cover_source`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/music/library

管理 Bearer。返回完整生成音乐 Job 历史，不含导入、分析、识别及已回收任务。导入由 music/imports 获取。可用 workspace 筛选有可见音轨的工作区，空字符串表示未分组，批量任务保留音轨索引。

实现：`apps/audio/server/app.py` → `music_library`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `workspace` | query | string / null | 否 | — | — |

无请求体。

### GET /v1/music/lora-options

返回 `{providers,directory,directory_exists,files}`；files 含 id/name/targets/error，目录缺失时为空。

实现：`apps/audio/server/app.py` → `lora_options`。

无请求体。

### GET /v1/music/workspaces

默认返回按创建时间和名称排序的工作区名称数组。details=true 返回 {name,created,updated} 数组。updated 是当前全部未删除歌曲最大 job.created（Unix 秒），空工作区为 null。启动时补齐，歌曲增删移动后同步。summary=true 优先于 details，返回按名称排序的 {name,count,updated} 数组，包含未分组和空工作区。

实现：`apps/audio/server/app.py` → `music_workspaces`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `details` | query | boolean | 否 | `false` | — |
| `summary` | query | boolean | 否 | `false` | — |

无请求体。

### GET /v1/music/workspaces/{name}/details

返回 {name,title,description,genre,cover,created,updated}，cover 是 data URL 或 null；name 与专辑 title 独立。updated 为工作区最新未删除歌曲的创建日期，空工作区为 null；created 是工作区创建时间。

实现：`apps/audio/server/app.py` → `music_workspace_details`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |

无请求体。

### GET /v1/music/workspaces/{name}/songs

返回已加入专辑的 `{job_id,song_index,title,position,track_number,is_lead}` 数组，按 position 排序，不是工作区全部歌曲。

实现：`apps/audio/server/app.py` → `music_album_songs`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |

无请求体。

### GET /v1/playback/{ticket}

无需 Bearer；凭文件专属 ticket 返回音频并支持 Range，过期/文件失效为 404。不要公开票据。

实现：`apps/audio/server/app.py` → `stream_playback`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `ticket` | path | string | 是 | — | — |

无请求体。

### GET /v1/sounds

分页返回 `{total,items}`，items 含 id/root/path/name/category/size/modified/url；category 精确匹配，q 不区分大小写匹配文件名。

实现：`apps/audio/server/app.py` → `sounds`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `category` | query | string | 否 | `""` | — |
| `q` | query | string | 否 | `""` | — |
| `limit` | query | integer | 否 | `50` | minimum=1；maximum=200 |
| `offset` | query | integer | 否 | `0` | minimum=0 |

无请求体。

### GET /v1/sounds/{sound_id}/audio

返回音效原文件并支持 Range；文件移出配置根目录或不存在为 404。

实现：`apps/audio/server/app.py` → `sound_file`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `sound_id` | path | string | 是 | — | — |

无请求体。

### GET /v1/status

HTTP 200 `{services, gpu_policy, current_job, queued, music_revision}`。music_revision 中的 catalog、covers、lyrics、models、recordings 是各类音乐库数据的变更版本。

实现：`apps/audio/server/app.py` → `status`。

无请求体。

### GET /v1/tts/models

返回 `{models, download}`；各模型包含 id/status/modes 及语言、音色或配置问题，download 是显式下载进度。

实现：`apps/audio/server/app.py` → `tts_models`。

无请求体。

### GET /v1/voices

音色数组；每项包含 id、显示信息、vc_available 和 preview_url，未准备的预览为 null。

实现：`apps/audio/server/app.py` → `voices`。

无请求体。

### GET /v1/voices/{voice_id}/audio

返回预设 WAV；未知音色 404，参考未准备 503。

实现：`apps/audio/server/app.py` → `preview_voice`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `voice_id` | path | string | 是 | — | — |

无请求体。

### PATCH /mobile/api/songs/{job_id}/{index}/annotation

独立手机 Bearer；至少提供 rating（严格整数 0..5）或 favorite（严格布尔）之一；原子更新显式字段，返回 {rating,favorite}，与桌面共用数据。

实现：`apps/audio/server/music_mobile.py` → `annotate`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[MobileAnnotation](#model-mobileannotation)。

### PATCH /v1/music/collections/{kind}/annotation

管理 Bearer；JSON {name,rating?,favorite?}，至少提供一个标记字段。严格整数评分 0..5、严格布尔收藏；原子更新显式字段，返回 {rating,favorite}。0 清除评分，false 取消收藏，不批量修改歌曲。

实现：`apps/audio/server/music_collections.py` → `annotate_collection`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `kind` | path | `"workspace"`、`"album"` | 是 | — | — |

请求体：`application/json`，必填；[CollectionAnnotation](#model-collectionannotation)。

### PATCH /v1/music/generation-models/{model_id}

传入 {name} 修改模型显示名，返回 {id,name}。已使用该模型的歌曲同步显示新名称。

实现：`apps/audio/server/music_generation_models.py` → `rename_model`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `model_id` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[ModelName](#model-modelname)。

### PATCH /v1/music/jobs/{job_id}/songs/{index}

单独或同时更新歌名 title、三位歌曲序号 track_number（整数 0..999）、歌曲类型 song_type（original 或 cover），返回更新后的 Job。未传字段保留原值。

实现：`apps/audio/server/app.py` → `patch_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[SongMetadataPatch](#model-songmetadatapatch)。

### PATCH /v1/music/workspaces/{name}/details

仅更新显式传入的专辑字段，返回 details；至少一个有效字段，显式 null 无效。

实现：`apps/audio/server/app.py` → `patch_music_workspace_details`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |

请求体：`application/json`，必填；[MusicWorkspaceDetailsPatch](#model-musicworkspacedetailspatch)。

### POST /internal/music/reference

上传参考音频生成音乐，固定 202 Job；保留 source_song 来源快照。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `music_audio_reference`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[MusicAudioReferenceRequest](#model-musicaudioreferencerequest)。

### POST /internal/music/regenerate

按编辑后的 ABC 再生成，固定 202 Job；来源须为已完成且有效的音乐曲谱。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `regenerate_score`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[ScoreEditRequest](#model-scoreeditrequest)。

### POST /internal/music/separate

对已有歌曲做人声/伴奏分离，固定 202 Job；不允许对分离产物再次分离。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `separate_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[MusicSeparateRequest](#model-musicseparaterequest)。

### POST /internal/music/separate-upload

对上传音频做人声/伴奏分离，固定 202 Job。公共替代接口为 /v1/separate 且 mode=music。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `separate_uploaded_music`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[MusicUploadSeparateRequest](#model-musicuploadseparaterequest)。

### POST /internal/music/transcribe

上传音频转曲谱参考任务，固定 202 Job；结果由共享任务/曲谱接口查询。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `transcribe_reference`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[MusicTranscribeRequest](#model-musictranscriberequest)。

### POST /internal/music/variation

按谱/音频创建变奏或翻唱，固定 202 Job；持久化原曲来源。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `music_variation`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

请求体：`application/json`，必填；[MusicVariationRequest](#model-musicvariationrequest)。

### POST /internal/tts/breeze/download

显式下载 Breeze 模型，返回下载状态快照；完成后保存模型路径，下载不属于推理任务。

**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。

实现：`apps/audio/server/app.py` → `download_breeze`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `x-desktop-key` | header | string | 否 | `""` | — |

无请求体。

### POST /mobile/api/songs/{job_id}/{index}/playback

独立手机 Bearer；返回 {url} 为单曲 6 小时播放票据；音频不存在或任务不是成功音乐任务时 404。

实现：`apps/audio/server/music_mobile.py` → `playback`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### POST /mobile/api/songs/{job_id}/{index}/played

独立手机 Bearer；实际播放开始后幂等记录，返回 {played_indices}。

实现：`apps/audio/server/music_mobile.py` → `played`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### POST /v1/audio/edit

AuK 编辑/生成音频；wait=false 为 202 Job，wait=true 为同步结果；上传片段与生成时长之和不得超过 30 秒。

实现：`apps/audio/server/app.py` → `audio_edit`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[AukRequest](#model-aukrequest)。

### POST /v1/audio/transcribe

对话识别；wait 默认 false，返回 202 Job；完成 result 包含 transcript 与导出文件，时间使用毫秒。

实现：`apps/audio/server/asr_api.py` → `transcribe`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `false` | — |

请求体：`application/json`，必填；[AsrRequest](#model-asrrequest)。

### POST /v1/audio/transcribe/file

multipart file 和识别选项；行为同 JSON 识别接口，wait 是查询参数。

实现：`apps/audio/server/asr_api.py` → `transcribe_file`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `false` | — |

请求体：`multipart/form-data`，必填；[Body_transcribe_file_v1_audio_transcribe_file_post](#model-body_transcribe_file_v1_audio_transcribe_file_post)。

### POST /v1/denoise

MossFormer2 SE 降噪；wait=false 为 202 Job，wait=true 为同步结果。

实现：`apps/audio/server/app.py` → `denoise`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[DenoiseRequest](#model-denoiserequest)。

### POST /v1/denoise/file

multipart file 与分段/时长选项；行为同 JSON 降噪接口，wait 是查询参数。

实现：`apps/audio/server/app.py` → `denoise_file`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`multipart/form-data`，必填；[Body_denoise_file_v1_denoise_file_post](#model-body_denoise_file_v1_denoise_file_post)。

### POST /v1/lyrics/align

识别或对齐歌词；wait 默认 false，返回 202 Job；成功 result 包含 karaoke 和导出文件。

实现：`apps/audio/server/app.py` → `align_lyrics`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `false` | — |

请求体：`application/json`，必填；[LyricsRequest](#model-lyricsrequest)。

### POST /v1/lyrics/align/file

multipart file；lyrics 和 lyrics_file 二选一，wait 是查询参数；返回规则同 JSON 歌词接口。

实现：`apps/audio/server/app.py` → `align_lyrics_file`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `false` | — |

请求体：`multipart/form-data`，必填；[Body_align_lyrics_file_v1_lyrics_align_file_post](#model-body_align_lyrics_file_v1_lyrics_align_file_post)。

### POST /v1/lyrics/jobs/{job_id}/lines/realign

批量按草稿中的行起止逐字对齐，音源选择与单行接口相同。提交 lines 数组，每项包含 line_index、start_ms 和 end_ms。返回 202 Job 和 Location。轮询取得 result.lines 中的成功结果和 result.errors 中失败的行号与原因。结果供编辑预览，点击保存后写入时间轴。

实现：`apps/audio/server/lyrics_realign.py` → `realign_lyrics_lines`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

请求体：`application/json`，必填；[LyricsBatchRealignRequest](#model-lyricsbatchrealignrequest)。

### POST /v1/lyrics/jobs/{job_id}/lines/{index}/realign

歌曲关联任务使用歌曲当前默认文件，独立上传任务使用原任务音频，按指定毫秒区间重新对齐单行。JSON {start_ms,end_ms,replacement_text?}，replacement_text 可传入待保存的本行新词；202 Job 和 Location，轮询 result.line 得到全曲绝对字词时间。仅返回草稿，不自动保存整曲时间轴。

实现：`apps/audio/server/lyrics_realign.py` → `realign_lyrics_line`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[LyricsLineRealignRequest](#model-lyricslinerealignrequest)。

### POST /v1/music/analyze

202 Job；分析已有 upload_id，完成后查询 analysis 端点。

实现：`apps/audio/server/music_analysis_api.py` → `analyze_upload`。

请求体：`application/json`，必填；[UploadAnalysisRequest](#model-uploadanalysisrequest)。

### POST /v1/music/analyze/file

multipart 文件和分析选项；202 Job，始终异步。

实现：`apps/audio/server/music_analysis_api.py` → `analyze_file`。

请求体：`multipart/form-data`，必填；[Body_analyze_file_v1_music_analyze_file_post](#model-body_analyze_file_v1_music_analyze_file_post)。

### POST /v1/music/generate

YuE2 生成音乐；wait=false 返回 202 Job 和 Location；wait=true 成功 200 `{id,status,...result}`，失败 500 Job。

实现：`apps/audio/server/app.py` → `music`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[MusicRequest](#model-musicrequest)。

### POST /v1/music/generation-models

传入 {name} 新增模型，返回 201 {id,name}。名称重复返回 409。

实现：`apps/audio/server/music_generation_models.py` → `add_model`。

请求体：`application/json`，必填；[ModelName](#model-modelname)。

### POST /v1/music/imports

批量登记本地音频引用；HTTP 200 `{added,skipped,songs:[{source_key,id,status}],backup}`，status 为 added/existing/deleted。不复制源音频，按 source_key 幂等跳过。

实现：`apps/audio/server/music_imports.py` → `add_imports`。

请求体：`application/json`，必填；[MusicImportRequest](#model-musicimportrequest)。

### POST /v1/music/jobs/{job_id}/songs/{index}/analysis

202 Job；复用未完成任务或未过期成功结果，force=true 可重做成功结果。

实现：`apps/audio/server/music_analysis_api.py` → `analyze_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，可省略；[SongAnalysisRequest](#model-songanalysisrequest)。

### POST /v1/music/jobs/{job_id}/songs/{index}/audio-edit

裁剪拼接、淡入淡出和音量编辑，返回 `{saved,duration,backup,job}`。片段和整曲的 gain_db 相加，muted=true 将对应范围设为静音并保留时长。音量与淡入淡出保留歌词时间，裁剪会同步换算行和字词时间。默认保留原件，overwrite=true 不保留备份。409 表示源变化/并发/保存失败。

实现：`apps/audio/server/audio_editor.py` → `save`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[AudioEdit](#model-audioedit)。

### POST /v1/music/jobs/{job_id}/songs/{index}/audio-edit/loudness

使用相同的 AudioEdit 剪辑参数和源文件 revision，只读测量，overwrite 对测量无影响。源文件版本变化返回 409。返回 original 和 edited，分别给出原文件和当前剪辑编码前的 integrated_lufs（整曲综合响度）与 true_peak_dbtp（真峰值）。静音等无法测量时相应字段为 null。

实现：`apps/audio/server/audio_editor.py` → `loudness`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[AudioEdit](#model-audioedit)。

### POST /v1/music/jobs/{job_id}/songs/{index}/covers

管理 Bearer；JSON {name?,cover_base64,cover_mime}，PNG/JPEG/WebP 最多 5 MB，201 返回 {id,...封面列表}；上传新增版本，不自动选定，保留原图字节和元数据。

实现：`apps/audio/server/music_song_covers.py` → `add_song_cover`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[NewSongCover](#model-newsongcover)。

### POST /v1/music/jobs/{job_id}/songs/{index}/lyric-translations

201 LyricTranslation；重复有效语言 409；已隐藏语言可重新创建。

实现：`apps/audio/server/music_lyric_translations.py` → `add_translation`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[NewTranslation](#model-newtranslation)。

声明的响应模型：HTTP 201，`application/json`，[LyricTranslation](#model-lyrictranslation)。

### POST /v1/music/jobs/{job_id}/songs/{index}/lyrics

使用歌曲当前默认音频，返回 202 Job。同一音源的排队中和运行中任务始终复用。默认复用已成功的任务，force=true 时创建新的整首对齐任务并保留旧记录。

实现：`apps/audio/server/app.py` → `align_song_lyrics`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `force` | query | boolean | 否 | `false` | — |

无请求体。

### POST /v1/music/jobs/{job_id}/songs/{index}/lyrics-versions/refresh

重新扫描当前音频对应的歌词对齐文件，补齐缺失的当前版。返回值与歌词对齐版本列表相同。

实现：`apps/audio/server/lyrics_versions.py` → `list_lyrics_versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### POST /v1/music/jobs/{job_id}/songs/{index}/playback-versions/refresh

重新读取歌曲目录，更新可播放文件列表。返回值与列表接口相同。

实现：`apps/audio/server/music_playback_versions.py` → `refresh_versions`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### POST /v1/music/jobs/{job_id}/songs/{index}/played

幂等记录播放，返回 `{played_indices}`；应在实际开始播放后调用。

实现：`apps/audio/server/app.py` → `mark_music_played`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### POST /v1/music/jobs/{job_id}/songs/{index}/story

传完整音频和歌词快照到剧本服务，200 `{created,overwritten,plan,replayed?}`；transfer_id 为重试稳定 UUID，409 按 code 区分 karaoke_missing/already_sent/revision_conflict。

实现：`apps/audio/server/music_story.py` → `send`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[SendSong](#model-sendsong)。

### POST /v1/music/languages/backfill

管理 Bearer；按原歌词补填全部可见成功音乐歌曲，包括完整历史及导入；保留手动指定。返回 {updated,languages}，标注多语言/纯音乐/未识别，不伪造缺失歌词。

实现：`apps/audio/server/music_languages.py` → `backfill_song_languages`。

无请求体。

### POST /v1/music/mobile-access

管理 Bearer 创建或读取独立手机凭据，返回 {token,urls,local_url}；不把管理 API Key 发给手机。

实现：`apps/audio/server/music_mobile.py` → `mobile_access`。

无请求体。

### POST /v1/music/mobile-access/qr

管理 Bearer；JSON {url} 必须为 http(s) 且以 /mobile/ 结尾，无账号、查询或片段。返回 {url,matrix}，url 包含 #access 手机凭据；matrix 含四模块白边。

实现：`apps/audio/server/music_mobile.py` → `mobile_qr`。

请求体：`application/json`，必填；[MobileQR](#model-mobileqr)。

### POST /v1/music/mobile-access/reset

管理 Bearer 重置手机凭据及全部手机播放票据，返回 {token,urls,local_url}；旧手机需重新扫码。

实现：`apps/audio/server/music_mobile.py` → `reset_mobile_access`。

无请求体。

### POST /v1/music/workspaces

创建工作区，201 `{name}`；重名 409。

实现：`apps/audio/server/app.py` → `create_music_workspace`。

请求体：`application/json`，必填；[MusicWorkspaceRequest](#model-musicworkspacerequest)。

### POST /v1/music/workspaces/rename

重命名并同步歌曲分组/专辑关系，200 `{name}`；不存在 404，名称冲突 409。

实现：`apps/audio/server/app.py` → `rename_music_workspace`。

请求体：`application/json`，必填；[MusicWorkspaceRenameRequest](#model-musicworkspacerenamerequest)。

### POST /v1/music/workspaces/{name}/songs/{job_id}/{index}

幂等加入专辑，须属于同工作区，返回完整专辑歌曲数组；position 追加到末尾。

实现：`apps/audio/server/app.py` → `add_music_album_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

### POST /v1/playback

JSON `{source}` 换取 `{url}`；歌曲结果 URL 可用 song_default:true 请求本曲默认文件，传入 include_duration:true 可同时取得音频 duration_ms（无法读取时为 null），或用 /v1/music/jobs/{job_id}/songs/{index}/playback-versions/{version} 试听具体文件；接受结果文件、音效库、预设音色及任务参考音频的相对 URL；票据有效 6 小时，最多保留 256 项，重启后失效。

实现：`apps/audio/server/app.py` → `create_playback`。

请求体：`application/json`，必填；object。

### POST /v1/separate

mode=speakers/music 返回单任务；both 异步 202 `{mode,jobs}`，同步 `{mode,status,jobs,files}`；部分提交失败保留 accepted jobs，见调用指南。

实现：`apps/audio/server/app.py` → `separate`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[SeparationRequest](#model-separationrequest)。

### POST /v1/separate/file

multipart file；mode/分段/时长为表单字段，wait 为查询参数；返回规则同 JSON 分离接口。

实现：`apps/audio/server/app.py` → `separate_file`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`multipart/form-data`，必填；[Body_separate_file_v1_separate_file_post](#model-body_separate_file_v1_separate_file_post)。

### POST /v1/services/{name}/restart

重新校验并激活指定服务，返回服务状态对象；name 见音频调用指南。

实现：`apps/audio/server/app.py` → `restart`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |

无请求体。

### POST /v1/sfx/generate

MOSS 音效生成，48 kHz 单声道；wait=false 为 202 Job，wait=true 为同步任务结果。

实现：`apps/audio/server/app.py` → `sfx`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[SfxRequest](#model-sfxrequest)。

### POST /v1/sounds/scan

重新扫描并替换当前目录索引，返回 `{count}`；扫描中重复提交返回 409。

实现：`apps/audio/server/app.py` → `scan`。

无请求体。

### POST /v1/tts/generate

Qwen/Breeze TTS；wait=false 为 202 Job，wait=true 为同步结果。模型、模式及参考音频交叉限制见 TTS 指南。

实现：`apps/audio/server/app.py` → `tts`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[TtsRequest](#model-ttsrequest)。

### POST /v1/uploads

multipart file；返回 `{upload_id, size}`。单文件最多 512 MiB；空文件 400，过大 413，格式不支持 415。

实现：`apps/audio/server/app.py` → `upload`。

请求体：`multipart/form-data`，必填；[Body_upload_v1_uploads_post](#model-body_upload_v1_uploads_post)。

### POST /v1/uploads/{upload_id}/audio-preview

返回 `{audio_base64}`，为最多 900 秒、24 kHz 单声道 PCM16 WAV；service 选择 FFmpeg 配置，不执行模型推理。

实现：`apps/audio/server/app.py` → `audio_preview`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `upload_id` | path | string | 是 | — | — |
| `service` | query | `"music"`、`"tts"`、`"vc"`、`"auk"`、`"denoise"`、`"separation"`、`"lyrics"`、`"asr"` | 否 | `"music"` | — |

无请求体。

### POST /v1/voice/convert

Seed-VC 转换；wait=false 为 202 Job，wait=true 为同步结果。预设音色与参考上传只能二选一。

实现：`apps/audio/server/app.py` → `voice_convert`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `wait` | query | boolean | 否 | `true` | — |

请求体：`application/json`，必填；[VcRequest](#model-vcrequest)。

### PUT /v1/config

HTTP 200 `{saved: true, message}`。模型配置在重启相应服务后生效。省略 vocal_colors 时保留现有声部配色。

实现：`apps/audio/server/app.py` → `save_config`。

请求体：`application/json`，必填；[Config](#model-config)。

### PUT /v1/config/vocal-colors

保存共享声部配色，立即生效。请求和响应均为 {female,male}，颜色使用 #RRGGBB。

实现：`apps/audio/server/app.py` → `save_vocal_colors`。

请求体：`application/json`，必填；[VocalColors](#model-vocalcolors)。

### PUT /v1/lyrics/jobs/{job_id}/timing

JSON `{lines:[{start_ms?,end_ms?,words:[{start_ms,end_ms,needs_review?},...]}]}`，须匹配原行数，允许保留原字、标点的重新分词，分词空白按原歌词还原。显式修改原文时同时传该行 edit_from_text（修改前的行文本）、新 text 和拼合后与新词一致的 words，成功后同步更新对应歌曲原文。有效行范围优先保留；显式 end_ms:null 表示结束时间尚未设置，可保存且不从字词或试听回退推算。返回更新的 Job 并重写字幕导出；JSON 保留未完整定时行，LRC/SRT/ASS 跳过这些行。lines[].vocal_parts 可保存 male/female/chorus 多选声部；[] 清空，省略则保留已有标记。lines[].vocal_delivery 可单选 sung（唱）或 spoken（说），省略时保留已有值，旧行默认为 sung。lines[].vocal_note 为该行可选的演绎补充说明，省略则保留原值，传入空字符串可清空。

实现：`apps/audio/server/app.py` → `save_lyrics_timing`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |

请求体：`application/json`，必填；object。

### PUT /v1/music/analysis/{analysis_id}/timeline

提交 TimelineEdit，返回更新后的 `{job,timeline,revision,stale}`；版本冲突/音源过期/未完成 409。

实现：`apps/audio/server/music_analysis_api.py` → `save_analysis`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `analysis_id` | path | string | 是 | — | — |

请求体：`application/json`，必填；[TimelineEdit](#model-timelineedit)。

### PUT /v1/music/jobs/{job_id}/songs/{index}

写入 SongMetadata 的 title/group 及可选 track_number（整数 0..999）、song_type（original 或 cover）和 notes，返回更新后的 Job；notes 是不限字数的多行说明／备注，省略或 null 保留原值，空字符串清空；移动工作区会移除原工作区的专辑成员关系。

实现：`apps/audio/server/app.py` → `edit_song`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[SongMetadata](#model-songmetadata)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/annotation

写入严格整数 rating=0..5 和布尔 favorite；返回 `{rating,favorite}`。

实现：`apps/audio/server/app.py` → `annotate_music`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[MusicAnnotationRequest](#model-musicannotationrequest)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/covers/selection

管理 Bearer；JSON {cover_id}，版本 ID 选定唯一歌曲封面，null 恢复专辑继承；返回封面列表。

实现：`apps/audio/server/music_song_covers.py` → `select_song_cover`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[SongCoverSelection](#model-songcoverselection)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/generation-model

传入 {model_id} 设置此音轨的模型，传入 null 恢复原始值，返回更新后的 {models,model_id,original_id}。

实现：`apps/audio/server/music_generation_models.py` → `set_song_model`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[SongModel](#model-songmodel)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/language

管理 Bearer；JSON {language}，语言代码手动指定，null 恢复按原歌词识别；返回 {language,source}。人工指定不被后续批量识别覆盖。

实现：`apps/audio/server/music_languages.py` → `set_song_language`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[SongLanguageRequest](#model-songlanguagerequest)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/lyric-translations/{language}

200 更新后的 LyricTranslation；PUT 只更新歌词，语言由 URL 标识。

实现：`apps/audio/server/music_lyric_translations.py` → `edit_translation`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |
| `language` | path | string | 是 | — | — |

请求体：`application/json`，必填；[TranslationText](#model-translationtext)。

声明的响应模型：HTTP 200，`application/json`，[LyricTranslation](#model-lyrictranslation)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/lyrics-versions/default

传入 {version}，使用列表返回的版本 ID 恢复对齐数据和字幕。自动备份原当前版，返回刷新后的版本列表。文件不存在返回 404，格式、时长或当前对齐冲突返回 409。

实现：`apps/audio/server/lyrics_versions.py` → `set_lyrics_default`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[PlaybackDefault](#model-playbackdefault)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/lyrics/text

使用 expected_lyrics_sha256 校验当前原文。recording_only=true 支持整篇修改，仅同步当前歌曲的原词和已有对齐时间轴。返回 lyrics、sha256、changed 和 timing_unchanged。原文版本过期返回 409。

实现：`apps/audio/server/music_lyric_text.py` → `edit_text`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[LyricTextEdit](#model-lyrictextedit)。

### PUT /v1/music/jobs/{job_id}/songs/{index}/playback-versions/default

传入 {version} 保存该录音的桌面端默认播放版本。返回 {default}。

实现：`apps/audio/server/music_playback_versions.py` → `set_default`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

请求体：`application/json`，必填；[PlaybackDefault](#model-playbackdefault)。

### PUT /v1/music/workspaces/{name}/details

完整保存专辑文字信息，返回 details；title 必须非空，未传封面时保留原封面。

实现：`apps/audio/server/app.py` → `update_music_workspace_details`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |

请求体：`application/json`，必填；[MusicWorkspaceDetailsRequest](#model-musicworkspacedetailsrequest)。

### PUT /v1/music/workspaces/{name}/songs/{job_id}/{index}/lead

设置专辑唯一主打歌，须先加入专辑，返回专辑歌曲数组；无请求体。

实现：`apps/audio/server/app.py` → `set_music_album_lead`。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |
| --- | --- | --- | --- | --- | --- |
| `name` | path | string | 是 | — | — |
| `job_id` | path | string | 是 | — | — |
| `index` | path | integer | 是 | — | — |

无请求体。

## 数据模型

<a id="model-asrconfig"></a>
### AsrConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\lyrics\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\faster-whisper-large-v3"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cpu"` | — |
| `max_duration` | integer | 否 | `1800` | minimum=1.0；maximum=7200.0 |
| `timeout_seconds` | integer | 否 | `3600` | minimum=30.0；maximum=14400.0 |

<a id="model-asrrequest"></a>
### AsrRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | minLength=1；maxLength=100 |
| `language` | `"auto"`、`"zh"`、`"en"`、`"ja"`、`"ko"`、`"de"`、`"fr"`、`"es"`、`"it"`、`"pt"`、`"ru"` | 否 | `"auto"` | — |
| `multilingual` | boolean | 否 | `true` | — |

<a id="model-audioedit"></a>
### AudioEdit

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | string | 是 | — | — |
| `clips` | array&lt;[Clip](#model-clip)&gt; | 是 | — | minItems=1；maxItems=200 |
| `fade_in` | number | 否 | `0` | minimum=0.0；maximum=60.0 |
| `fade_out` | number | 否 | `0` | minimum=0.0；maximum=60.0 |
| `gain_db` | number | 否 | `0` | minimum=-24.0；maximum=24.0 |
| `muted` | boolean | 否 | `false` | — |
| `overwrite` | boolean | 否 | `false` | — |

<a id="model-aukconfig"></a>
### AukConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\auk-env\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\AuK"` | — |
| `qwen_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\Qwen2.5-Omni-3B"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `cpu_offload` | boolean | 否 | `true` | — |
| `steps` | integer | 否 | `32` | minimum=1.0；maximum=100.0 |
| `cfg` | number | 否 | `2` | minimum=0.0；maximum=10.0 |
| `timeout_seconds` | integer | 否 | `1800` | minimum=30.0；maximum=14400.0 |

<a id="model-aukrequest"></a>
### AukRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `task` | `"content"`、`"lyrics"`、`"pitch"`、`"speed"`、`"volume"`、`"emotion"`、`"timbre"`、`"accent"`、`"nonverbal"`、`"whisper"`、`"enhance"`、`"separate"`、`"vocals"`、`"speaker"`、`"tts"`、`"clone"`、`"custom"` | 否 | `"custom"` | — |
| `instruction` | string | 是 | — | minLength=1；maxLength=4000 |
| `upload_id` | string / null | 否 | — | — |
| `clip_start` | number | 否 | `0` | minimum=0.0；maximum=7200.0 |
| `clip_seconds` | number | 否 | `10` | maximum=29.0；exclusiveMinimum=0.0 |
| `gen_seconds` | number | 否 | `10` | maximum=30.0；exclusiveMinimum=0.0 |
| `seed` | integer | 否 | `42` | minimum=0.0；maximum=4294967295.0 |
| `steps` | integer / null | 否 | — | integer: minimum=1.0；maximum=100.0 |
| `cfg` | number / null | 否 | — | number: minimum=0.0；maximum=10.0 |

<a id="model-body_align_lyrics_file_v1_lyrics_align_file_post"></a>
### Body_align_lyrics_file_v1_lyrics_align_file_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `lyrics_file` | string / null | 否 | — | — |
| `language` | `"auto"`、`"zh"`、`"en"`、`"ja"`、`"ko"`、`"de"`、`"fr"`、`"es"`、`"it"`、`"pt"`、`"ru"` | 否 | `"auto"` | — |

<a id="model-body_analyze_file_v1_music_analyze_file_post"></a>
### Body_analyze_file_v1_music_analyze_file_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |
| `title` | string | 否 | `""` | maxLength=200 |
| `separate_drums` | boolean | 否 | `true` | — |
| `detect_instruments` | boolean | 否 | `true` | — |
| `event_threshold` | number | 否 | `0.25` | minimum=0.05；maximum=0.95 |

<a id="model-body_denoise_file_v1_denoise_file_post"></a>
### Body_denoise_file_v1_denoise_file_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |
| `segment_seconds` | number / null | 否 | — | number: minimum=4.0；maximum=120.0 |
| `max_duration` | integer / null | 否 | — | integer: minimum=1.0；maximum=7200.0 |

<a id="model-body_separate_file_v1_separate_file_post"></a>
### Body_separate_file_v1_separate_file_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |
| `mode` | `"speakers"`、`"music"`、`"both"` | 否 | `"speakers"` | — |
| `title` | string | 否 | `""` | maxLength=120 |
| `segment_seconds` | number / null | 否 | — | number: minimum=2.0；maximum=120.0 |
| `max_duration` | integer / null | 否 | — | integer: minimum=1.0；maximum=7200.0 |

<a id="model-body_transcribe_file_v1_audio_transcribe_file_post"></a>
### Body_transcribe_file_v1_audio_transcribe_file_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |
| `language` | `"auto"`、`"zh"`、`"en"`、`"ja"`、`"ko"`、`"de"`、`"fr"`、`"es"`、`"it"`、`"pt"`、`"ru"` | 否 | `"auto"` | — |
| `multilingual` | boolean | 否 | `true` | — |

<a id="model-body_upload_v1_uploads_post"></a>
### Body_upload_v1_uploads_post

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `file` | string | 是 | — | — |

<a id="model-clip"></a>
### Clip

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `start` | number | 是 | — | minimum=0.0 |
| `end` | number | 是 | — | exclusiveMinimum=0.0 |
| `gain_db` | number | 否 | `0` | minimum=-24.0；maximum=24.0 |
| `muted` | boolean | 否 | `false` | — |

<a id="model-collectionannotation"></a>
### CollectionAnnotation

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `name` | string | 是 | — | maxLength=60 |
| `rating` | integer / null | 否 | — | integer: minimum=0.0；maximum=5.0 |
| `favorite` | boolean / null | 否 | — | — |

<a id="model-config"></a>
### Config

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `vocal_colors` | [VocalColors](#model-vocalcolors) | 否 | — | — |
| `asr` | [AsrConfig](#model-asrconfig) | 否 | — | — |
| `lyrics` | [LyricsConfig](#model-lyricsconfig) | 否 | — | — |
| `auk` | [AukConfig](#model-aukconfig) | 否 | — | — |
| `tts` | [TtsConfig](#model-ttsconfig) | 否 | — | — |
| `vc` | [VcConfig](#model-vcconfig) | 否 | — | — |
| `sfx` | [SfxConfig](#model-sfxconfig) | 否 | — | — |
| `music` | [MusicConfig](#model-musicconfig) | 否 | — | — |
| `denoise` | [DenoiseConfig](#model-denoiseconfig) | 否 | — | — |
| `separation` | [SeparationConfig](#model-separationconfig) | 否 | — | — |
| `library` | [LibraryConfig](#model-libraryconfig) | 否 | — | — |

<a id="model-deletedtranslation"></a>
### DeletedTranslation

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `deleted` | boolean | 是 | — | — |
| `language` | string | 是 | — | — |

<a id="model-denoiseconfig"></a>
### DenoiseConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\denoise\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\MossFormer2_SE_48K"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `segment_seconds` | number | 否 | `20` | minimum=4.0；maximum=120.0 |
| `max_duration` | integer | 否 | `1800` | minimum=1.0；maximum=7200.0 |
| `timeout_seconds` | integer | 否 | `1800` | minimum=30.0；maximum=14400.0 |

<a id="model-denoiserequest"></a>
### DenoiseRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | — |
| `segment_seconds` | number / null | 否 | — | number: minimum=4.0；maximum=120.0 |
| `max_duration` | integer / null | 否 | — | integer: minimum=1.0；maximum=7200.0 |

<a id="model-httpvalidationerror"></a>
### HTTPValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `detail` | array&lt;[ValidationError](#model-validationerror)&gt; | 否 | — | — |

<a id="model-importedsong"></a>
### ImportedSong

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `source_key` | string | 是 | — | minLength=1；maxLength=1000 |
| `title` | string | 是 | — | minLength=1；maxLength=300 |
| `workspace` | string | 否 | `""` | maxLength=60 |
| `audio_path` | string | 是 | — | minLength=1；maxLength=2000 |
| `attachments` | array&lt;string&gt; | 否 | — | maxItems=100 |
| `style` | string | 否 | `""` | maxLength=20000 |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `description` | string | 否 | `""` | maxLength=20000 |
| `created_at` | string | 是 | — | format=date-time |
| `model` | string | 否 | `""` | maxLength=300 |
| `instrumental` | boolean | 否 | `false` | — |
| `categories` | array&lt;string&gt; | 否 | — | maxItems=100 |

<a id="model-libraryconfig"></a>
### LibraryConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `directory` | string | 否 | `""` | — |
| `database` | string | 否 | `""` | — |

<a id="model-lyrictextedit"></a>
### LyricTextEdit

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `lyrics` | string | 是 | — | minLength=1；maxLength=20000 |
| `expected_lyrics_sha256` | string | 是 | — | pattern=^[a-f0-9]{64}$ |
| `apply_to_all_recordings` | boolean | 否 | `false` | — |
| `recording_only` | boolean | 否 | `false` | — |

<a id="model-lyrictranslation"></a>
### LyricTranslation

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `lyrics` | string | 是 | — | minLength=1；maxLength=20000 |
| `language` | string | 是 | — | minLength=2；maxLength=35 |
| `created` | number | 是 | — | — |
| `updated` | number | 是 | — | — |

<a id="model-lyrictranslationlist"></a>
### LyricTranslationList

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `translations` | array&lt;[LyricTranslation](#model-lyrictranslation)&gt; | 是 | — | — |

<a id="model-lyricsbatchrealignrequest"></a>
### LyricsBatchRealignRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `lines` | array&lt;[LyricsIndexedRange](#model-lyricsindexedrange)&gt; | 是 | — | minItems=1 |

<a id="model-lyricsconfig"></a>
### LyricsConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\lyrics\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\faster-whisper-large-v3"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cpu"` | — |
| `max_duration` | integer | 否 | `900` | minimum=1.0；maximum=7200.0 |
| `timeout_seconds` | integer | 否 | `3600` | minimum=30.0；maximum=14400.0 |

<a id="model-lyricsindexedrange"></a>
### LyricsIndexedRange

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `start_ms` | integer | 是 | — | minimum=0.0 |
| `end_ms` | integer | 是 | — | exclusiveMinimum=0.0 |
| `replacement_text` | string / null | 否 | — | string: minLength=1；maxLength=20000 |
| `line_index` | integer | 是 | — | minimum=0.0 |

<a id="model-lyricslinerealignrequest"></a>
### LyricsLineRealignRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `start_ms` | integer | 是 | — | minimum=0.0 |
| `end_ms` | integer | 是 | — | exclusiveMinimum=0.0 |
| `replacement_text` | string / null | 否 | — | string: minLength=1；maxLength=20000 |

<a id="model-lyricsrequest"></a>
### LyricsRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | minLength=1；maxLength=100 |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `language` | `"auto"`、`"zh"`、`"en"`、`"ja"`、`"ko"`、`"de"`、`"fr"`、`"es"`、`"it"`、`"pt"`、`"ru"` | 否 | `"auto"` | — |

<a id="model-mobileannotation"></a>
### MobileAnnotation

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `rating` | integer / null | 否 | — | integer: minimum=0.0；maximum=5.0 |
| `favorite` | boolean / null | 否 | — | — |

<a id="model-mobileqr"></a>
### MobileQR

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `url` | string | 是 | — | maxLength=512 |

<a id="model-modelname"></a>
### ModelName

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `name` | string | 是 | — | minLength=1；maxLength=300 |

<a id="model-musicannotationrequest"></a>
### MusicAnnotationRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `rating` | integer | 是 | — | minimum=0.0；maximum=5.0 |
| `favorite` | boolean | 是 | — | — |

<a id="model-musicaudioreferencerequest"></a>
### MusicAudioReferenceRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | — |
| `music` | [MusicRequest](#model-musicrequest) | 是 | — | — |

<a id="model-musicconfig"></a>
### MusicConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `stems_model_path` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\HDemucs\\hdemucs_high_trained.pt"` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\music\\Scripts\\python.exe"` | — |
| `runtime_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\ComfyUI"` | — |
| `model_path` | string | 否 | `""` | — |
| `encoder_path` | string | 否 | `""` | — |
| `output_dir` | string | 否 | `""` | — |
| `lora_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\YuE2-LoRA"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `default_count` | integer | 否 | `1` | minimum=1.0；maximum=2.0 |
| `steps` | integer | 否 | `32` | minimum=1.0；maximum=100.0 |
| `cfg` | number | 否 | `1.0` | minimum=0.0；maximum=20.0 |
| `max_duration` | number | 否 | `360` | minimum=1.0；maximum=900.0 |
| `timeout_seconds` | integer | 否 | `3600` | minimum=30.0；maximum=14400.0 |

<a id="model-musicimportrequest"></a>
### MusicImportRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `root_directory` | string | 是 | — | minLength=1；maxLength=2000 |
| `songs` | array&lt;[ImportedSong](#model-importedsong)&gt; | 是 | — | minItems=1；maxItems=1000 |

<a id="model-musicrequest"></a>
### MusicRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `workspace` | string | 否 | `""` | maxLength=60 |
| `title` | string | 否 | `""` | maxLength=120 |
| `generate_score` | boolean | 否 | `false` | — |
| `lora_provider` | `"none"`、`"speedyrulz"`、`"starnodes2024"` | 否 | `"none"` | — |
| `acoustic_lora` | string / null | 否 | — | — |
| `planner_lora` | string / null | 否 | — | — |
| `acoustic_strength` | number | 否 | `1` | minimum=0.0；maximum=3.0 |
| `planner_strength` | number | 否 | `1` | minimum=0.0；maximum=3.0 |
| `lyrics` | string | 否 | `""` | maxLength=20000 |
| `style` | string | 否 | `""` | maxLength=4000 |
| `vocal_gender` | `"default"`、`"male"`、`"female"` | 否 | `"default"` | — |
| `count` | integer / null | 否 | — | integer: minimum=1.0；maximum=2.0 |
| `seed` | integer | 否 | `-1` | minimum=-1.0；maximum=4294967294.0 |
| `steps` | integer / null | 否 | — | integer: minimum=1.0；maximum=100.0 |
| `cfg` | number / null | 否 | — | number: minimum=0.0；maximum=20.0 |
| `max_duration` | number / null | 否 | — | number: minimum=1.0；maximum=900.0 |
| `mode` | `"full"`、`"melody"`、`"off"` | 否 | `"full"` | — |
| `temperature` | number | 否 | `1` | minimum=0.01；maximum=5.0 |
| `top_p` | number | 否 | `0.95` | minimum=0.01；maximum=1.0 |
| `top_k` | integer | 否 | `100` | minimum=1.0；maximum=32768.0 |
| `repetition_penalty` | number | 否 | `1.2` | minimum=0.01；maximum=10.0 |

<a id="model-musicseparaterequest"></a>
### MusicSeparateRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `job_id` | string | 是 | — | — |
| `audio_index` | integer | 否 | `0` | minimum=0.0 |

<a id="model-musictranscriberequest"></a>
### MusicTranscribeRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | minLength=1 |
| `workspace` | string | 否 | `""` | maxLength=60 |
| `title` | string | 否 | `""` | maxLength=120 |
| `mode` | `"full"`、`"melody"` | 否 | `"full"` | — |

<a id="model-musicuploadseparaterequest"></a>
### MusicUploadSeparateRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | — |
| `title` | string | 否 | `""` | maxLength=120 |

<a id="model-musicvariationrequest"></a>
### MusicVariationRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `job_id` | string | 是 | — | — |
| `audio_index` | integer | 是 | — | minimum=0.0 |
| `reference` | `"audio"`、`"score"` | 是 | — | — |
| `action` | `"cover"`、`"remix"`、`"score"`、`"lyrics"` / null | 否 | — | — |
| `music` | [MusicRequest](#model-musicrequest) | 是 | — | — |
| `abc` | string / null | 否 | — | string: minLength=1；maxLength=100000 |

<a id="model-musicworkspacedetailspatch"></a>
### MusicWorkspaceDetailsPatch

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `title` | string / null | 否 | — | string: maxLength=120 |
| `description` | string / null | 否 | — | string: maxLength=100000 |
| `genre` | string / null | 否 | — | string: maxLength=120 |
| `cover_base64` | string / null | 否 | — | string: maxLength=8000000 |
| `cover_mime` | `"image/png"`、`"image/jpeg"`、`"image/webp"` / null | 否 | — | — |
| `remove_cover` | boolean | 否 | `false` | — |

<a id="model-musicworkspacedetailsrequest"></a>
### MusicWorkspaceDetailsRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `title` | string | 否 | `""` | maxLength=120 |
| `description` | string | 否 | `""` | maxLength=100000 |
| `genre` | string | 否 | `""` | maxLength=120 |
| `cover_base64` | string / null | 否 | — | string: maxLength=8000000 |
| `cover_mime` | `"image/png"`、`"image/jpeg"`、`"image/webp"` / null | 否 | — | — |
| `remove_cover` | boolean | 否 | `false` | — |

<a id="model-musicworkspacerenamerequest"></a>
### MusicWorkspaceRenameRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `old_name` | string | 是 | — | minLength=1；maxLength=60 |
| `new_name` | string | 是 | — | minLength=1；maxLength=60 |

<a id="model-musicworkspacerequest"></a>
### MusicWorkspaceRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `name` | string | 是 | — | minLength=1；maxLength=60 |

<a id="model-newsongcover"></a>
### NewSongCover

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `name` | string | 否 | `""` | maxLength=200 |
| `cover_base64` | string | 是 | — | maxLength=8000000 |
| `cover_mime` | `"image/png"`、`"image/jpeg"`、`"image/webp"` | 是 | — | — |

<a id="model-newtranslation"></a>
### NewTranslation

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `lyrics` | string | 是 | — | minLength=1；maxLength=20000 |
| `language` | string | 是 | — | minLength=2；maxLength=35 |

<a id="model-playbackdefault"></a>
### PlaybackDefault

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `version` | string | 是 | — | minLength=1；maxLength=120 |

<a id="model-scoreeditrequest"></a>
### ScoreEditRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `workspace` | string | 否 | `""` | maxLength=60 |
| `job_id` | string | 是 | — | — |
| `score_index` | integer | 是 | — | minimum=0.0 |
| `abc` | string | 是 | — | minLength=1；maxLength=100000 |

<a id="model-sendsong"></a>
### SendSong

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `project_id` | string | 是 | — | pattern=^[a-f0-9]{32}$ |
| `title` | string | 是 | — | minLength=1；maxLength=200 |
| `transfer_id` | string | 是 | — | format=uuid |
| `allow_without_karaoke` | boolean | 否 | `false` | — |
| `overwrite` | boolean | 否 | `false` | — |
| `expected_revision` | integer / null | 否 | — | integer: minimum=0.0 |

<a id="model-separationconfig"></a>
### SeparationConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\denoise\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\MossFormer2_SS_16K"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `segment_seconds` | number | 否 | `2` | minimum=2.0；maximum=120.0 |
| `max_duration` | integer | 否 | `1800` | minimum=1.0；maximum=7200.0 |
| `timeout_seconds` | integer | 否 | `1800` | minimum=30.0；maximum=14400.0 |

<a id="model-separationrequest"></a>
### SeparationRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `upload_id` | string | 是 | — | — |
| `segment_seconds` | number / null | 否 | — | number: minimum=2.0；maximum=120.0 |
| `max_duration` | integer / null | 否 | — | integer: minimum=1.0；maximum=7200.0 |
| `mode` | `"speakers"`、`"music"`、`"both"` | 否 | `"speakers"` | — |
| `title` | string | 否 | `""` | maxLength=120 |

<a id="model-sfxconfig"></a>
### SfxConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\sfx\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\MOSS-SoundEffect-v2.0"` | — |
| `output_dir` | string | 否 | `""` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `seconds` | number | 否 | `10` | minimum=1.0；maximum=30.0 |
| `num_inference_steps` | integer | 否 | `100` | minimum=1.0；maximum=200.0 |
| `cfg_scale` | number | 否 | `4` | minimum=1.0；maximum=20.0 |
| `sigma_shift` | number | 否 | `5` | maximum=20.0；exclusiveMinimum=0.0 |
| `default_count` | integer | 否 | `1` | minimum=1.0；maximum=4.0 |
| `timeout_seconds` | integer | 否 | `1800` | minimum=30.0；maximum=14400.0 |

<a id="model-sfxrequest"></a>
### SfxRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `prompt` | string | 是 | — | minLength=1；maxLength=4000 |
| `negative_prompt` | string | 否 | `""` | maxLength=4000 |
| `seconds` | number / null | 否 | — | number: minimum=1.0；maximum=30.0 |
| `num_inference_steps` | integer / null | 否 | — | integer: minimum=1.0；maximum=200.0 |
| `cfg_scale` | number / null | 否 | — | number: minimum=1.0；maximum=20.0 |
| `sigma_shift` | number / null | 否 | — | number: maximum=20.0；exclusiveMinimum=0.0 |
| `count` | integer / null | 否 | — | integer: minimum=1.0；maximum=4.0 |
| `seed` | integer | 否 | `42` | minimum=0.0；maximum=4294967292.0 |

<a id="model-songanalysisrequest"></a>
### SongAnalysisRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `separate_drums` | boolean | 否 | `true` | — |
| `detect_instruments` | boolean | 否 | `true` | — |
| `event_threshold` | number | 否 | `0.25` | minimum=0.05；maximum=0.95 |
| `force` | boolean | 否 | `false` | — |

<a id="model-songcoverselection"></a>
### SongCoverSelection

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `cover_id` | string / null | 是 | — | string: maxLength=64 |

<a id="model-songlanguagerequest"></a>
### SongLanguageRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `language` | `"zh"`、`"ja"`、`"en"`、`"ko"`、`"fr"`、`"de"`、`"es"`、`"it"`、`"pt"`、`"ru"`、`"ar"`、`"hi"`、`"th"`、`"vi"`、`"id"`、`"mul"`、`"zxx"`、`"und"` / null | 是 | — | —；语言代码；null 表示恢复按原歌词自动识别 |

<a id="model-songmetadata"></a>
### SongMetadata

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `track_number` | integer / null | 否 | — | integer: minimum=0.0；maximum=999.0 |
| `song_type` | `"original"`、`"cover"` / null | 否 | — | — |
| `title` | string | 是 | — | minLength=1；maxLength=120 |
| `group` | string | 否 | `""` | maxLength=60 |
| `notes` | string / null | 否 | — | — |

<a id="model-songmetadatapatch"></a>
### SongMetadataPatch

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `track_number` | integer / null | 否 | — | integer: minimum=0.0；maximum=999.0 |
| `song_type` | `"original"`、`"cover"` / null | 否 | — | — |
| `title` | string / null | 否 | — | string: minLength=1；maxLength=120 |

<a id="model-songmodel"></a>
### SongModel

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `model_id` | integer / null | 是 | — | integer: exclusiveMinimum=0.0 |

<a id="model-timelineedit"></a>
### TimelineEdit

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `revision` | integer | 是 | — | minimum=0.0 |
| `bpm` | number / null | 否 | — | number: minimum=20.0；maximum=400.0 |
| `events` | array&lt;[TimelineEvent](#model-timelineevent)&gt; | 是 | — | maxItems=30000 |

<a id="model-timelineevent"></a>
### TimelineEvent

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `id` | string | 是 | — | minLength=1；maxLength=100 |
| `kind` | `"beat"`、`"downbeat"`、`"drum_hit"`、`"instrument"`、`"vocal"`、`"lyric"`、`"tempo"`、`"section"`、`"note"` | 是 | — | — |
| `label` | string | 是 | — | minLength=1；maxLength=1000 |
| `start_ms` | integer | 是 | — | minimum=0.0 |
| `end_ms` | integer | 是 | — | minimum=0.0 |
| `duration_ms` | integer / null | 否 | — | integer: minimum=0.0 |
| `source` | string | 否 | `"manual"` | maxLength=200 |
| `score` | number / null | 否 | — | number: minimum=0.0；maximum=1.0 |
| `confirmed` | boolean | 否 | `false` | — |
| `note` | string | 否 | `""` | maxLength=2000 |
| `value` | number / null | 否 | — | — |

<a id="model-translationtext"></a>
### TranslationText

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `lyrics` | string | 是 | — | minLength=1；maxLength=20000 |

<a id="model-ttsconfig"></a>
### TtsConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `breeze_runtime_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\breeze-tts"` | — |
| `breeze_model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\Breeze-TTS-2"` | — |
| `breeze_output_dir` | string | 否 | `"<APP_ROOT>\\data\\breeze-output"` | — |
| `breeze_cfg_scale` | number | 否 | `4` | maximum=20.0；exclusiveMinimum=0.0 |
| `breeze_fast` | boolean | 否 | `false` | — |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\tts\\Scripts\\python.exe"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\Qwen3-TTS-12Hz-1.7B-CustomVoice"` | — |
| `clone_model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\Qwen3-TTS-12Hz-1.7B-Base"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `speaker` | `"vivian"`、`"serena"`、`"uncle_fu"`、`"dylan"`、`"eric"`、`"ryan"`、`"aiden"`、`"ono_anna"`、`"sohee"` | 否 | `"vivian"` | — |
| `language` | `"Auto"`、`"Chinese"`、`"English"`、`"Japanese"`、`"Korean"`、`"German"`、`"French"`、`"Russian"`、`"Portuguese"`、`"Spanish"`、`"Italian"` | 否 | `"Chinese"` | — |
| `temperature` | number | 否 | `0.9` | minimum=0.1；maximum=2.0 |
| `max_new_tokens` | integer | 否 | `2048` | minimum=128.0；maximum=4096.0 |
| `timeout_seconds` | integer | 否 | `1800` | minimum=30.0；maximum=14400.0 |

<a id="model-ttsrequest"></a>
### TtsRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `model` | `"qwen3-tts"`、`"breeze-tts2"` | 否 | `"qwen3-tts"` | — |
| `cfg_scale` | number / null | 否 | — | number: maximum=20.0；exclusiveMinimum=0.0 |
| `text` | string | 是 | — | minLength=1；maxLength=2000 |
| `speaker` | `"vivian"`、`"serena"`、`"uncle_fu"`、`"dylan"`、`"eric"`、`"ryan"`、`"aiden"`、`"ono_anna"`、`"sohee"` / null | 否 | — | — |
| `language` | `"Auto"`、`"Chinese"`、`"English"`、`"Japanese"`、`"Korean"`、`"German"`、`"French"`、`"Russian"`、`"Portuguese"`、`"Spanish"`、`"Italian"` / null | 否 | — | — |
| `reference_upload_id` | string / null | 否 | — | — |
| `reference_range_ms` | array&lt;any&gt; / null | 否 | — | array: minItems=2；maxItems=2；原上传音轨的 [开始毫秒, 结束毫秒)，选区长度为 3000–30000 毫秒。 |
| `reference_text` | string | 否 | `""` | maxLength=4000 |
| `instruct` | string | 否 | `""` | maxLength=1000 |
| `temperature` | number / null | 否 | — | number: minimum=0.1；maximum=2.0 |
| `max_new_tokens` | integer / null | 否 | — | integer: minimum=128.0；maximum=4096.0 |
| `seed` | integer | 否 | `42` | minimum=0.0；maximum=4294967295.0 |

<a id="model-uploadanalysisrequest"></a>
### UploadAnalysisRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `separate_drums` | boolean | 否 | `true` | — |
| `detect_instruments` | boolean | 否 | `true` | — |
| `event_threshold` | number | 否 | `0.25` | minimum=0.05；maximum=0.95 |
| `upload_id` | string | 是 | — | minLength=1；maxLength=160 |
| `title` | string | 否 | `""` | maxLength=200 |

<a id="model-validationerror"></a>
### ValidationError

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `loc` | array&lt;string / integer&gt; | 是 | — | — |
| `msg` | string | 是 | — | — |
| `type` | string | 是 | — | — |
| `input` | any | 否 | — | — |
| `ctx` | object | 否 | — | — |

<a id="model-vcconfig"></a>
### VcConfig

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | boolean | 否 | `true` | — |
| `python` | string | 否 | `"<APP_ROOT>\\runtimes\\vc\\Scripts\\python.exe"` | — |
| `runtime_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\Seed-VC"` | — |
| `model_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\models\\Seed-VC"` | — |
| `voices_dir` | string | 否 | `"<APP_ROOT>\\runtimes\\voices"` | — |
| `output_dir` | string | 否 | `""` | — |
| `ffmpeg` | string | 否 | `"<APP_ROOT>\\runtimes\\ffmpeg\\bin\\ffmpeg.exe"` | — |
| `device` | `"cuda"`、`"cpu"` | 否 | `"cuda"` | — |
| `diffusion_steps` | integer | 否 | `30` | minimum=1.0；maximum=200.0 |
| `inference_cfg_rate` | number | 否 | `0.7` | minimum=0.0；maximum=1.0 |
| `length_adjust` | number | 否 | `1` | minimum=0.5；maximum=2.0 |
| `max_duration` | integer | 否 | `300` | minimum=1.0；maximum=1800.0 |
| `timeout_seconds` | integer | 否 | `1800` | minimum=30.0；maximum=14400.0 |

<a id="model-vcrequest"></a>
### VcRequest

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `source_upload_id` | string | 是 | — | — |
| `reference_upload_id` | string / null | 否 | — | — |
| `target_voice` | `"vivian"`、`"serena"`、`"uncle_fu"`、`"dylan"`、`"eric"`、`"ryan"`、`"aiden"`、`"ono_anna"`、`"sohee"` / null | 否 | — | — |
| `diffusion_steps` | integer / null | 否 | — | integer: minimum=1.0；maximum=200.0 |
| `inference_cfg_rate` | number / null | 否 | — | number: minimum=0.0；maximum=1.0 |
| `length_adjust` | number / null | 否 | — | number: minimum=0.5；maximum=2.0 |
| `seed` | integer | 否 | `42` | minimum=0.0；maximum=4294967295.0 |

<a id="model-vocalcolors"></a>
### VocalColors

禁止未声明字段。

| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |
| --- | --- | --- | --- | --- |
| `female` | string | 否 | `"#bf5744"` | pattern=^#[0-9a-fA-F]{6}$ |
| `male` | string | 否 | `"#3876b4"` | pattern=^#[0-9a-fA-F]{6}$ |
