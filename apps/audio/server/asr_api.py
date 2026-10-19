from typing import Literal
from fastapi import File, Form, UploadFile
from .models import AsrRequest


def register_asr(app, manager, secured, upload_path, upload, response_for):
    @app.post('/v1/audio/transcribe', dependencies=secured)
    async def transcribe(request: AsrRequest, wait: bool = False):
        params = request.model_dump()
        params['input_path'] = upload_path(request.upload_id)
        return await response_for(await manager.submit('asr', params), wait)

    @app.post('/v1/audio/transcribe/file', dependencies=secured)
    async def transcribe_file(file: UploadFile = File(...),
            language: Literal['auto', 'zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru'] = Form('auto'),
            multilingual: bool = Form(True), wait: bool = False):
        manager.require('asr')
        uploaded = await upload(file)
        return await transcribe(AsrRequest(upload_id=uploaded['upload_id'], language=language,
                                         multilingual=multilingual), wait)
