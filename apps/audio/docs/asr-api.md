# 本地语音识别与台词字幕

[音频 API 总览](API.md) · [完整接口与字段参考](API-REFERENCE.md)

左侧“语音识别”页面上传音频或视频，选择语言后开始识别。结果保留原语言，支持自动检测混合语言、模型句级和字词时间、待校正提示，以及 TXT、SRT、JSON、Timeline 工程下载。没有说话人分离或身份识别；中文翻译需另外处理。

## 运行环境与配置

`asr` 是独立服务，与其他推理共享串行队列。默认复用 `runtimes/lyrics/Scripts/python.exe` 与 `runtimes/models/faster-whisper-large-v3`，不修改歌词服务配置；输出目录默认数据根目录下的 `asr/`。默认 CPU，最长 1800 秒、超时 3600 秒，可在服务配置调整。

尚未安装共用环境时执行 `scripts/setup-lyrics.ps1`，首次下载模型显式添加 `-DownloadModel`。也可在语音识别配置中选择已下载的本地 Faster-Whisper large-v3-turbo 目录。模型目录需要 `model.bin`、`config.json`、`tokenizer.json`、`preprocessor_config.json`。本功能不在推理时联网下载。

保存配置后手动重启语音识别服务。CUDA 模式需配置环境内兼容的 cuBLAS/cuDNN 库；工作进程从当前 Python 环境的 `torch/lib` 与 `nvidia/*/bin` 搜索 DLL。应用启动和配置检查不加载模型，任务结束／取消／失败释放进程。FFmpeg 先读取第一条音轨并标准化为 WAV，再通过 SoundFile 读取采样，避开 PyAV 19 与 Faster-Whisper 的解码兼容问题。

## API

业务接口使用 `Authorization: Bearer <API_KEY>`。异步默认返回 202、任务 ID 和 `Location: /v1/jobs/{id}`。加 `?wait=true` 等待结果，使用应用现有任务取消与结果下载接口。

`POST /v1/audio/transcribe`：先通过 `/v1/uploads` 上传，提交 JSON：

```json
{"upload_id":"上传返回的ID","language":"auto","multilingual":true}
```

`POST /v1/audio/transcribe/file`：multipart 字段 `file`、`language`、`multilingual`。

语言支持 `auto`、`zh`、`en`、`ja`、`ko`、`de`、`fr`、`es`、`it`、`pt`、`ru`。指定语言时固定识别该语言；自动且 `multilingual=true` 时按短区间及解码段落重新检测，关闭时沿用首个区间检测的语言。短窗口可能切断跨边界句子，语言检测也可能出错，需试听校正。

成功结果的 `result.transcript` 包含 `duration_ms`、`language`、`review_count`、`warnings`、`lines[]`。每行含 `text`、`start_ms`、`end_ms`、`needs_review`、`words[]`。语言标签是窗口检测结果，不是逐词语言分类。

`result.files[]` 提供认证下载 URL：`transcript.json`、`transcript.txt`、`transcript.srt`、`project.json` 与试听 WAV。不可靠时间使用 null；TXT/JSON 保留该行，SRT/Timeline 跳过未知时间。低置信度但有有效时间的行仍导出，并在 JSON 标记待校正。

## Timeline 导出

工程格式 v4、兼容参考版本 0.17.32，24fps、1344×768 横屏。只有字幕轨与空媒体轨，不绑定输入音频。时间来自模型并对齐到帧，不均匀切分或按字数伪造。导入后可调整画幅、样式和时间；极短到无法覆盖一帧的条目不会放入工程，原始数据仍在 JSON。这里只写工程文件，不调用 Timeline 或 ComfyUI 生成队列。
