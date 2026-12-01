"""Build/check API references from isolated, temporary application instances.

Run with the API/test Python environment. No lifespan, workers or sockets start.
"""
from __future__ import annotations

import argparse
import importlib
import inspect
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
APPS = ("audio", "image", "story", "mobile")


def export(app_name: str) -> dict:
    from fastapi.openapi.utils import get_openapi
    from fastapi.routing import APIRoute

    directory = "story" if app_name == "mobile" else app_name
    server = ROOT / "apps" / directory / "server"
    sys.path.insert(0, str(server.parent if directory == "audio" else server))
    # Audio model defaults must not depend on the invoking shell's environment.
    os.environ["LOCAL_AI_ROOT"] = str(server.parent)
    os.environ.pop("LOCAL_AI_DESKTOP", None)
    with tempfile.TemporaryDirectory(prefix=".api-docs-", dir=ROOT) as scratch:
        module = importlib.import_module("server.app" if directory == "audio" else "app")
        app = module.create_app(Path(scratch))
        if app_name == "mobile":
            app = app.state.mobile.app
        routes = [route for route in app.routes if isinstance(route, APIRoute)]
        # Include desktop-only endpoints in the reference, while leaving the
        # application's public /openapi.json behavior unchanged.
        hidden = [route for route in routes if not route.include_in_schema]
        for route in hidden:
            route.include_in_schema = True
        schema = get_openapi(title=app.title, version=app.version, routes=routes)
        # Multipart payload is JSON encoded inside a string, so FastAPI cannot
        # discover this validated model from the route signature alone.
        if app_name == "story":
            from mv_plans import AudioTransfer
            extra = AudioTransfer.model_json_schema(ref_template="#/components/schemas/{model}")
            schema["components"]["schemas"].update(extra.pop("$defs", {}))
            schema["components"]["schemas"]["AudioTransfer"] = extra
        sources = {}
        for route in routes:
            source_file = Path(inspect.getsourcefile(route.endpoint)).resolve()
            source = source_file.relative_to(ROOT).as_posix()
            for method in sorted(route.methods):
                sources[method + " " + route.path] = {
                    "source": source,
                    "handler": route.endpoint.__name__,
                    "internal": route in hidden,
                }
        return {"schema": schema, "sources": sources}


def inline(value) -> str:
    return str(value).replace("|", "&#124;").replace("\r", "").replace("\n", "<br>")


def typename(schema: dict) -> str:
    if "$ref" in schema:
        name = schema["$ref"].rsplit("/", 1)[-1]
        return f"[{name}](#model-{name.lower()})"
    if "anyOf" in schema or "oneOf" in schema:
        return " / ".join(typename(s) for s in schema.get("anyOf", schema.get("oneOf")))
    if "enum" in schema:
        return "、".join("`" + inline(json.dumps(v, ensure_ascii=False)) + "`" for v in schema["enum"])
    if "const" in schema:
        return "`" + inline(json.dumps(schema["const"], ensure_ascii=False)) + "`"
    kind = schema.get("type", "any")
    if kind == "array":
        return "array&lt;" + typename(schema.get("items", {})) + "&gt;"
    if kind == "object" and isinstance(schema.get("additionalProperties"), dict):
        return "object&lt;" + typename(schema["additionalProperties"]) + "&gt;"
    return "binary file" if schema.get("format") == "binary" else kind


def constraints(schema: dict) -> str:
    values = []
    for key in ("minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
                "minLength", "maxLength", "minItems", "maxItems", "pattern", "format"):
        if key in schema:
            values.append(f"{key}={inline(schema[key])}")
    if schema.get("additionalProperties") is False:
        values.append("禁止额外字段")
    for branch in schema.get("anyOf", schema.get("oneOf", [])):
        branch_limits = constraints(branch)
        if branch_limits != "—":
            values.append(f"{branch.get('type', '分支')}: {branch_limits}")
    return "；".join(values) or "—"


def field_table(properties: dict, required: list) -> list[str]:
    lines = ["| 字段 | 类型 | 必填 | 默认值 | 限制 / 说明 |", "| --- | --- | --- | --- | --- |"]
    for name, field in properties.items():
        default = "`" + inline(json.dumps(field["default"], ensure_ascii=False)) + "`" if "default" in field else "—"
        note = constraints(field)
        if field.get("description"):
            note += "；" + inline(field["description"])
        lines.append(f"| `{name}` | {typename(field)} | {'是' if name in required else '否'} | {default} | {note} |")
    return lines


def render(name: str, data: dict, notes: dict) -> str:
    schema, sources = data["schema"], data["sources"]
    lines = [f"# {name.title()} API 完整接口参考", "",
             "由 `tools/api_docs.py` 从实际注册路由和 OpenAPI 请求模型生成；不要手改此文件。",
             "接口行为与返回值说明维护于 `tools/api_doc_notes.json`。", "",
             "[总入口](../../../API.md) · [调用指南](API.md)" if name != "mobile" else
             "[总入口](../../../API.md) · [手机网关指南](MOBILE-API.md)", "",
             f"共 {len(sources)} 个方法 / 路径组合（含注明的内部接口）。",
             "路径参数见每项参数表；`index` 为从 0 开始的索引。表中未列出的运行期交叉校验见调用指南。",
             "默认值中的 `<APP_ROOT>` / `<PROJECT_ROOT>` / `<PYTHON>` 为部署相关路径；默认值为 `—` 的可选字段可能由工厂生成或运行时补齐，不能据此发送 null。",
             "JSON 错误通常为 `{\"detail\": ...}`；异步任务、文件响应和错误状态以行为说明为准，不能仅凭 HTTP 2xx 判定生成成功。", "",
             "## 接口目录", "", "| 方法 | 路径 | 行为与返回值 |", "| --- | --- | --- |"]
    for key in sorted(sources):
        if key not in notes:
            raise ValueError(f"Missing behavior/response note: {name}: {key}")
        method, path = key.split(" ", 1)
        lines.append(f"| {method} | `{path}` | {inline(notes[key])} |")
    lines += ["", "## 请求与响应", ""]
    for key in sorted(sources):
        method, path = key.split(" ", 1)
        op = schema["paths"][path][method.lower()]
        lines += [f"### {key}", "", notes[key], ""]
        if sources[key]["internal"]:
            lines += ["**桌面内部接口**：需要 `X-Desktop-Key`；普通 Bearer Token 无法调用，未在公共 OpenAPI 发布。" if path.startswith('/internal/') else "此页面路由未在公共 OpenAPI 发布；访问要求见上述行为说明。", ""]
        lines += [f"实现：`{sources[key]['source']}` → `{sources[key]['handler']}`。", ""]
        parameters = op.get("parameters", [])
        if parameters:
            lines += ["| 参数 | 位置 | 类型 | 必填 | 默认值 | 限制 |", "| --- | --- | --- | --- | --- | --- |"]
            for p in parameters:
                s = p.get("schema", {})
                default = "`" + inline(json.dumps(s["default"], ensure_ascii=False)) + "`" if "default" in s else "—"
                lines.append(f"| `{p['name']}` | {p['in']} | {typename(s)} | {'是' if p.get('required') else '否'} | {default} | {constraints(s)} |")
            lines += [""]
        if body := op.get("requestBody"):
            for media, content in body["content"].items():
                lines += [f"请求体：`{media}`，{'必填' if body.get('required') else '可省略'}；{typename(content['schema'])}。", ""]
        else:
            lines += ["无请求体。", ""]
        # Only emit actual typed response models. Most handlers currently return
        # dictionaries/FileResponse and their OpenAPI {} is not a contract.
        for code, response in op.get("responses", {}).items():
            if code == "422":
                continue
            for media, content in response.get("content", {}).items():
                if content.get("schema"):
                    lines += [f"声明的响应模型：HTTP {code}，`{media}`，{typename(content['schema'])}。", ""]
    lines += ["## 数据模型", ""]
    for model, s in sorted(schema.get("components", {}).get("schemas", {}).items()):
        lines += [f'<a id="model-{model.lower()}"></a>', f"### {model}", ""]
        if s.get("description"):
            lines += [inline(s["description"]), ""]
        if s.get("additionalProperties") is False:
            lines += ["禁止未声明字段。", ""]
        lines += field_table(s.get("properties", {}), s.get("required", [])) + [""]
    result = "\n".join(lines)
    # Keep committed documentation portable and avoid host-specific paths.
    for app_name in ("audio", "image", "story"):
        app_root = str(ROOT / "apps" / app_name)
        result = result.replace(app_root.replace("\\", "\\\\"), "<APP_ROOT>")
        result = result.replace(app_root, "<APP_ROOT>")
        result = result.replace(Path(app_root).as_posix(), "<APP_ROOT>")
    result = result.replace(sys.executable.replace("\\", "\\\\"), "<PYTHON>")
    result = result.replace(sys.executable, "<PYTHON>")
    result = result.replace(str(ROOT).replace("\\", "\\\\"), "<PROJECT_ROOT>")
    result = result.replace(str(ROOT), "<PROJECT_ROOT>").replace(ROOT.as_posix(), "<PROJECT_ROOT>")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail if references differ from current code/notes")
    parser.add_argument("--export", choices=APPS, help=argparse.SUPPRESS)
    parser.add_argument("--inventory", action="store_true", help="Print method/path/handler inventory")
    args = parser.parse_args()
    if args.export:
        print(json.dumps(export(args.export), ensure_ascii=True))
        return
    notes = json.loads((ROOT / "tools/api_doc_notes.json").read_text("utf-8")) if not args.inventory else {}
    stale = []
    for name in APPS:
        child = subprocess.run([sys.executable, str(Path(__file__).resolve()), "--export", name],
                               capture_output=True, encoding="utf-8",
                               env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        if child.returncode:
            raise SystemExit(f"Cannot export {name}:\n{child.stderr}")
        data = json.loads(child.stdout)
        if args.inventory:
            print(name, json.dumps({k: v["handler"] for k, v in data["sources"].items()}, ensure_ascii=True))
            continue
        extra = set(notes[name]) - set(data["sources"])
        if extra:
            raise ValueError(f"Obsolete API notes in {name}: {sorted(extra)}")
        rendered = render(name, data, notes[name])
        target = ROOT / "apps" / ("story" if name == "mobile" else name) / "docs" / ("MOBILE-API-REFERENCE.md" if name == "mobile" else "API-REFERENCE.md")
        if args.check:
            if not target.exists() or target.read_text("utf-8") != rendered:
                stale.append(str(target.relative_to(ROOT)))
        else:
            target.write_text(rendered, encoding="utf-8", newline="\n")
        print(f"{name}: {len(data['sources'])} operations")
    if stale:
        raise SystemExit("Outdated API documentation: " + ", ".join(stale))


if __name__ == "__main__":
    main()
