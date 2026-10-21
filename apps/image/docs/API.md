# Image API

Region repair uploads native-resolution crops with context (multiple tiles for large selections), then uses the existing `/v1/images`, `/v1/jobs` and job-image endpoints with `mode: mask`. Native project canvases support up to 20 million pixels; inference requests retain the separate 2048-pixel / 2-megapixel limits. Optional project fields include `documentId` and layer `rotation`, `scaleY`, `blend`, editable `text`, `filters`, `maskSource` and `originalSource`; old projects use default behavior.

Base URL: `http://127.0.0.1:19877`. Every `/v1/*` request requires `Authorization: Bearer <token>`. Read the token from the image app data directory's `api-token` file; do not use the audio app token. Tauri data directory on Windows: `%APPDATA%\studio.local-ai.image`. Browser development may use a separately chosen `--data-dir`.

Interactive schema: `/docs`; machine-readable schema: `/openapi.json`. Bind is loopback only. Requests are limited to 200 MB. The API never accepts a caller-selected output path.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Lightweight health check (no auth, no GPU loading) |
| GET / PUT | `/v1/config` | Read/write model directory, filenames, worker Python and inference core directory |
| POST | `/v1/images` | Multipart `file` upload; returns `{id,width,height,name}` |
| GET | `/v1/images/{id}` | Authenticated reference image download |
| POST | `/v1/jobs` | Submit generation/edit job; returns 202 and persisted job |
| GET | `/v1/jobs` | Latest 100 jobs, status, progress, error, parameters, file location |
| GET | `/v1/jobs/{id}` | Poll one job |
| POST | `/v1/jobs/{id}/cancel` | Cancel queued/running task |
| GET | `/v1/jobs/{id}/image` | Download completed PNG |
| PUT | `/v1/jobs/{id}/metadata` | Confirm Chinese image description/type/constraints; back up and update PNG metadata without pixel re-encoding |
| POST | `/v1/jobs/{id}/reference` | Copy generated result into a new reference, return its ID |
| POST | `/v1/projects` | Import/save `.laimage` JSON; returns project ID |
| PUT | `/v1/projects/{id}` | Update an existing project |
| GET | `/v1/projects` | List saved projects |
| GET | `/v1/projects/{id}` | Download project JSON as `.laimage` |
| POST | `/v1/projects/{id}/generate` | Render enabled visible project layers and submit using the project's prompt and parameters |
| GET | `/v1/recents` | List the latest 30 operation snapshots (summary only, newest first) |
| POST | `/v1/recents` | Save a complete project snapshot; consecutive identical saves are deduplicated |
| GET | `/v1/recents/{id}` | Restore the full project, including original layer images and mask |

## Generation

```json
{
  "engine": "qwen_image21",
  "model_file": "",
  "mode": "text",
  "prompt": "A watercolor mountain village at dawn",
  "negative": "",
  "references": [],
  "mask": null,
  "width": 1024,
  "height": 1024,
  "steps": 30,
  "cfg": 4,
  "seed": -1,
  "lora": "D:\\models\\portrait_qwen21.safetensors",
  "lora_strength": 0.8
}
```

`mode`: `text`, `continue`, `transparent`, `extract`, `panorama`, `fidelity`, `brush`, `circle`, `mask`, `alpha`, `multi`.

`lora` is optional and must be an absolute path to an existing, complete `.safetensors` adapter with LoRA A/B tensor pairs. It is validated when the job is submitted. `lora_strength` ranges from 0 to 2 (default 0.8); 0 disables application even if a file is selected. The selected path and strength are persisted in job requests and `.laimage` projects. The worker applies the adapter to the selected diffusion model, fails if no model layers match, and records the applied file, strength and SHA-256 in output PNG metadata. LoRA model compatibility and visual quality still depend on the selected weights.

All modes except text/transparent/panorama require at least one uploaded reference ID; multi requires two. At most ten references. Brush/circle/mask require a separate uploaded mask ID with the same dimensions as reference 1 and at least one non-black pixel. White means edit. To edit a generated result, first call its `/reference` endpoint, then include the returned ID in `references`.

Width and height are multiples of 32, between 256 and 2048, with a total area at most 2,097,152 pixels. Inference uses these validated dimensions; inputs are resized to match. Masked output is composited back at reference 1's dimensions. To preserve native pixel density, submit a crop or context tile with the same dimensions as the request; padding to model alignment is preferable to shrinking. Steps: 1–80; CFG: 1–10; seed: -1 (random) or unsigned 32-bit integer. The actual random seed is persisted in the returned job.

Statuses: `queued`, `running`, `completed`, `failed`, `cancelled`. Models and runtime must be configured; otherwise submission returns 409. Invalid requests return 422. Startup marks interrupted jobs failed. Use GET jobs to poll; inference does not block health, playback in the separate audio app, or cancellation.

## Projects

The editor automatically saves after approximately 1.5 seconds without edits and before a normal desktop-window close. On startup it restores the latest snapshot unless the user has already started editing. “最近记录” opens any of the latest 30 snapshots. Images shared between snapshots are stored once; expired snapshots and unused image payloads are pruned transactionally. A force kill or power loss can lose edits not yet saved. API snapshot requests use the same project schema below.

Project JSON contains `format: "local-ai-image"`, `version: 1`, `name`, `width`, `height`, `layers`, `active`, `mask`, `prompt`, `negative`, `mode`, `steps`, `cfg`, `seed`, `lora`, and `lora_strength`. Older projects without LoRA fields load with no adapter selected and default strength 0.8.

Each layer has `id`, `name`, `source` (PNG/JPEG/WebP base64 data URL), original `width`/`height`, `x`/`y`, `scale`, `opacity` (0–1), `visible`, `locked`, `reference`. Layers are bottom-to-top. `active` is the selected layer ID or null. `mask` is an embedded image data URL or null. The same JSON is accepted by the app's project importer. Saving a project does not run inference. Call `/v1/projects/{id}/generate` to submit its enabled visible layers, or submit independently rendered images through `/v1/images` then `/v1/jobs`.

## Model families and directory catalogs

`GET /v1/config` includes `catalog.qwen_image21`, `catalog.krea2` and `catalog.loras` by family; entries are `{name,path}`. No model weights are loaded while listing. Existing Qwen fields retain their meaning. Additional configuration fields: `lora_dir`, `krea2_model_dir`, `krea2_model`, `krea2_encoder`, `krea2_vae`, `krea2_lora_dir`. The UI manages these in application settings; the generation panel only selects catalog entries.

`POST /v1/jobs` accepts `engine` (`qwen_image21` by default, or `krea2`) and optional `model_file` (an absolute catalog path for that family). Empty `model_file` uses that family's configured default. Family and configuration are captured when queued. Krea2 loads CLIPType.KREA2 with Qwen3-VL 4B, Qwen-Image VAE and a 16-channel spatiotemporal latent. It uses the same serial queue, cancellation and LoRA validation. `transparent`, `extract`, and `alpha` are rejected for Krea2 since its output is RGB. `.laimage` canvas projects retain Qwen defaults. PNG metadata records the engine, actual model filenames, exact prompt and LoRA application/hash.

## Timeline-compatible image saving

Generated PNGs record the exact submitted model prompt (`generation_prompt`), original user prompt where provided (`original_prompt`), engine/model filenames, actual randomized seed, dimensions, steps, CFG, sampler/scheduler, LoRA file/strength/hash and references. `PUT /v1/jobs/{id}/metadata` accepts `asset_name`, `asset_type`, a nonempty Chinese `setting_description`, and optional `consistency_constraints` (one string per item). The description is confirmed against the actual image preview, not inferred from generation instructions. The operation preserves the original generation record, writes the description to both `ImageAssetMetadata.setting_description` and top-level `Description`, and mirrors the original prompt to `GenerationPrompt`. It backs up the original PNG under that job's `metadata-backups`, retains unrelated ComfyUI prompt/workflow, color and alpha chunks byte-for-byte, and verifies the pixel-data digest and metadata read-back. Download then returns these same updated bytes.

If an image has no verified embedded original prompt, the metadata update records it as unavailable rather than using pending editor text. Canvas composition exports preserve source generation records in `generation_history`; their top-level original prompt remains unavailable. PNG is the verified Timeline-compatible format; JPEG exports retain XMP records without claiming identical Timeline reader support.
