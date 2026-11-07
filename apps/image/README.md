# Local AI Image

[Image API guide and complete reference](docs/API.md)

[中文文档](README.zh-CN.md) · [HTTP API](docs/API.md)

## Conversation mode

To update the pinned desktop application, run `npm run image:desktop:build` from the repository root. It builds the release, backs up the previous executable and replaces `Local-AI-Image.exe` at its existing path. Save your work and exit the image app first, then reopen it from the same shortcut.

The first launch opens in conversation mode; later launches restore the last conversation/canvas page. Create and switch workspaces on the left, rename them in the heading, or delete them through the red action in each workspace’s hover ellipsis menu. Drafts, materials, generation parameters and conversation records persist on this device. Switch to the existing canvas editor from the menu or sidebar.

Drop PNG/JPEG/WebP files into the composer, or use **+** (10 materials per workspace, 32 MB per file). Type `@` to pick a material. Named references map to the actual submitted image numbers; only mentioned materials are sent when names are used, otherwise all workspace materials are sent. Results can be downloaded or reused as materials. Choose dimensions below the prompt; model, LoRA and advanced parameters are in the fixed right settings panel, which scrolls independently. Application settings are available from the top menu. Submit with the button or Ctrl/Command+Enter. Conversation mode supports Qwen Image 2.1 and Krea2. Configure directories, default weights, VAE, encoder and LoRA directories by family in Menu → Settings → Model files; the right panel only selects from these lists. Krea2 uses Qwen3-VL 4B and the Qwen-Image VAE. The Turbo defaults are 8 steps / CFG 1; adjust these for other variants. Krea2 RGB output does not support transparent, extract or alpha operations. This interface submits image generation/editing tasks rather than language-model conversations; explicitly reference the images needed for subsequent edits.

A separate Tauri v2 image editor with a Photoshop-inspired canvas, layer panel, masks and local Qwen Image 2.1 inference. It does not require an external ComfyUI service. It embeds a pinned ComfyUI **inference library**, without loading custom nodes or starting its web server.

## Start

From the repository root on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File apps/image/scripts/setup.ps1
npm install
npm run image:tauri -- dev
```

The app starts its API at `127.0.0.1:19877`. Model loading happens only for generation; the inference process exits after each task to release GPU memory. One shared Python environment under `runtimes/image` handles all image operations. Audio dependencies are unchanged.

Select the model directory or individual main model, VAE and encoder files in Settings, then save. No personal model directory is preconfigured. Absolute file paths may point to different directories. Existing saved settings are preserved. Required files:

- `qwen_image_2.1_bf16.safetensors`
- `qwen_image_2.1_vae_bf16.safetensors`
- `qwen3vl_8b_bf16.safetensors`

Generation settings can optionally select a local Qwen Image 2.1 `.safetensors` LoRA and a strength from 0 to 2 (default 0.8; 0 disables it). The file path and strength persist with projects and jobs. The worker applies compatible adapter layers to the diffusion model and fails explicitly if none match; it records the applied file, strength, and hash in the PNG metadata. The desktop file picker or a manually entered absolute path can be used.

The two `qwen3.5_9b_*_pe_*` prompt-enhancement weights are optional and are **not used by this first adapter**. No model weights are duplicated or automatically downloaded.

## Editing and projects

Open PNG/JPEG/WebP at native dimensions, or add images as layers. Transform, rotate, reorder, rename, duplicate, hide and lock layers; adjust opacity and blend modes, add editable text, layer masks, crop, paint, erase, liquify and apply filters. Enabled visible layers are sent bottom-to-top as numbered references for general generation.

Rectangle, ellipse, polygon lasso and brush create selections or masks. White edits and black preserves. Local repair composites visible layers and uploads only the selected region with context at native pixel density, splitting large selections into tiles. Completed tiles are combined into one new layer at the original coordinates. Outside-selection content and original layers are retained.

Eleven operation presets cover text generation, continued editing, transparent PNG, subject extraction, panorama, fidelity, brush/ellipse/mask editing, transparent editing and multiple references. Presets supply model instructions; panorama seams and identity fidelity remain model-dependent. Transparency comes from the model's RGBA output, not background-color removal.

Export `.laimage` projects to keep original embedded image bytes, layers, visibility, reference selection, canvas, masks, prompts and parameters. Import to resume. This is an app-native JSON format, not PSD. Undo/redo history and generated-job thumbnails are not embedded. Edits automatically save after a 1.5-second pause and before normal window close. Startup restores the most recent state; Recent records lets you open any of the latest 30 complete snapshots. Shared image data is deduplicated. Force quit/power loss may lose changes that have not yet been saved. Exported projects may contain large embedded images (200 MB maximum import).

Results can be added as new layers and downloaded as PNG. The PNG contains `ImageAssetMetadata` with the exact submitted prompt, reference IDs, model names and generation parameters.

## Limits and validation

Documents support up to 20 megapixels, with a 20000-pixel side limit. Each inference request is limited to about 2 megapixels and 2048 pixels per side; local repair uses native-resolution context tiles within those limits. References: 10; layers: 50; uploads: 32 MB / 20 megapixels. Generation is queued serially. Cancellation terminates the dedicated inference process. Jobs and configurations persist in the image app's own data directory (`studio.local-ai.image`), separate from audio (`studio.local-ai.manager`).

API contract tests run without loading models. Actual inference and GPU performance require a configured runtime and enough free RAM/VRAM. The application currently uses Chinese UI text; the audio app retains its existing Chinese/English/Japanese localization.

## Third-party licensing

Application terms are in the root LICENSE. ComfyUI inference code is GPL-3.0; Qwen Image 2.1 uses its own research license. Their terms remain applicable; this workspace's license does not relicense them. Check redistribution compatibility before bundling third-party code or weights.

Krea2 discovery reads the configured model library’s `diffusion_models/Krea2`, `loras/Krea2`, `text_encoders/qwen3vl_4b_bf16.safetensors` and `vae/qwen_image_vae.safetensors` when explicit Krea2 paths are unset. No weights are downloaded or moved. Each queued task snapshots its selected family and paths. The canvas editor retains its Qwen defaults. Reference implementation: [Comfy-Org Krea-2](https://huggingface.co/Comfy-Org/Krea-2).

Saving a generated result opens a preview/metadata dialog. Exact embedded prompts and generation parameters are retained automatically; confirm a separate Chinese description of the actual image and optional asset type/consistency constraints. The internal PNG is backed up before a metadata-only update, and the downloaded bytes retain the same pixels, color, alpha and native ComfyUI fields. `ImageAssetMetadata.setting_description` mirrors `Description`; `generation_prompt` mirrors `GenerationPrompt`. Compatibility is tested with the installed ComfyUI-Capricorncd-Timeline reader. Canvas exports keep original source prompts in generation history and require a separate description; missing originals are never reconstructed as exact prompts. JPEG XMP is retained without guaranteeing Timeline's PNG-style field support.

On close, the app flushes conversation workspaces, concrete model and LoRA selections, drafts and generation parameters; canvas drafts retain their existing persistence. Model-directory edits are staged immediately on this device and committed on close. Uncommitted edits are retried after the service becomes ready on the next launch. Startup configuration loading now retries after service readiness/reconnect and keeps a successful catalog cache for display. Settings tabs and model-family configuration selection are remembered.
