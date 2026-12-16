from copy import deepcopy
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import pytest

from server.app import create_app
from server.core import connect
from server.lyrics_worker import corrected_timeline, exports, realign_line, timeline
from server.models import LyricsBatchRealignRequest, LyricsLineRealignRequest
from fastapi import HTTPException
from pydantic import ValidationError


def fixture_timeline():
    return timeline([{'words': [{'word': 'Hello world', 'start': 1, 'end': 3}]},
                     {'words': [{'word': 'Again', 'start': 5, 'end': 6}]}], 'en', 10, True)


def test_clear_words_preserves_line_window_and_other_lines():
    original = fixture_timeline()
    edits = deepcopy(original)
    edits['lines'][0]['words'][0].update(start_ms=None, end_ms=None)
    data = corrected_timeline(original, edits)
    assert data['lines'][0]['start_ms'] == 1000 and data['lines'][0]['end_ms'] == 3000
    assert data['lines'][0]['words'][0]['start_ms'] is None
    assert data['lines'][0]['words'][0]['needs_review']
    assert data['lines'][1] == original['lines'][1]
    assert original['lines'][0]['words'][0]['start_ms'] == 1000


def test_realign_allows_lossless_word_regrouping():
    original = fixture_timeline()
    edits = deepcopy(original)
    edits['lines'][0]['words'] = [
        {'text': 'Hello', 'start_ms': 1100, 'end_ms': 1700},
        {'text': ' world', 'start_ms': 2000, 'end_ms': 2800},
    ]
    saved = corrected_timeline(original, edits)
    assert ''.join(w['text'] for w in saved['lines'][0]['words']) == 'Hello world'
    assert saved['lines'][0]['start_ms'] == 1000 and saved['lines'][0]['end_ms'] == 3000
    assert saved['lines'][1] == original['lines'][1]
    edits['lines'][0]['words'][1]['text'] = ' replacement'
    with pytest.raises(ValueError):
        corrected_timeline(original, edits)


def test_legacy_alignment_restores_original_spacing_when_saving(tmp_path):
    original = fixture_timeline()
    source = '  A𠮷　 B！  '
    line = original['lines'][1]
    line.update(text=source.strip(), vocal_parts=['female'], vocal_note='清唱')
    line['words'][0]['text'] = source
    edits = deepcopy(original)
    edits['lines'][1]['words'] = [{'text': 'A𠮷', 'start_ms': 5000, 'end_ms': 5300},
                                 {'text': 'B！', 'start_ms': 5500, 'end_ms': 6000}]
    repaired = corrected_timeline(original, edits)
    row = repaired['lines'][1]
    assert [word['text'] for word in row['words']] == ['  A𠮷', '　 B！  ']
    assert [(w['start_ms'], w['end_ms']) for w in row['words']] == [(5000, 5300), (5500, 6000)]
    assert {k:v for k,v in row.items() if k!='words'} == {k:v for k,v in line.items() if k!='words'}
    assert repaired['lines'][0] == original['lines'][0]
    exports(repaired, tmp_path)
    assert json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][1] == row
    edits['lines'][1]['words'][1]['text'] = 'B?'
    with pytest.raises(ValueError, match='第 2 行'):
        corrected_timeline(original, edits)


def test_recovery_draft_requires_matching_saved_timeline(tmp_path, monkeypatch):
    import hashlib
    from fastapi import FastAPI
    from server import lyrics_realign
    source = fixture_timeline()
    state = {'service': 'lyrics', 'result': {'karaoke': source}}
    manager = SimpleNamespace(job=lambda job_id: state)
    monkeypatch.setattr(lyrics_realign, '__file__', str(tmp_path/'server'/'lyrics_realign.py'))
    app = FastAPI()
    lyrics_realign.register_lyrics_realign(app, manager, [], None)
    handler = next(route.endpoint for route in app.routes if getattr(route, 'path', '').endswith('/draft'))
    assert handler('saved') == {'draft': None}
    root = tmp_path/'data'/'karaoke-recovery'
    root.mkdir(parents=True)
    draft = deepcopy(source)
    draft['lines'][0]['start_ms'] = 1200
    signature = hashlib.sha256(json.dumps(source, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    path = root/('recovered-'+hashlib.sha256(b'saved').hexdigest()+'.json')
    path.write_text(json.dumps({'job_id': 'saved', 'source_signature': signature, 'draft': draft}), encoding='utf-8')
    assert handler('saved')['draft'] == draft
    assert state['result']['karaoke'] == source
    state['result']['karaoke'] = draft
    assert handler('saved') == {'draft': None}, 'Recovery never overwrites a newer saved timeline'


def test_overlap_error_names_both_lines():
    source = fixture_timeline()
    edits = deepcopy(source)
    edits['lines'][1].update(start_ms=2500, end_ms=3500)
    edits['lines'][1]['words'][0].update(start_ms=2500, end_ms=3500)
    with pytest.raises(ValueError, match='第 2 行.*第 1 行'):
        corrected_timeline(source, edits)


@pytest.mark.parametrize('cleared', [('end_ms',), ('start_ms',), ('start_ms', 'end_ms')])
def test_unset_bounds_preserved_in_save_and_exports(tmp_path, cleared):
    app = create_app(tmp_path/'app', token='test')
    manager = app.state.manager
    original = fixture_timeline()
    result = {'karaoke': original, 'files': exports(original, tmp_path)}
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',
                   ('aligned', 'lyrics', 'succeeded', 1, 1, '{}', json.dumps(result), None))
    save = next(route.endpoint for route in app.routes if getattr(route, 'path', '') == '/v1/lyrics/jobs/{job_id}/timing')
    edits = deepcopy(original)
    for field in cleared:
        edits['lines'][0][field] = None
    async def run():
        saved = await save('aligned', edits)
        line = saved['result']['karaoke']['lines'][0]
        assert (line['start_ms'], line['end_ms']) == (edits['lines'][0]['start_ms'], edits['lines'][0]['end_ms'])
        assert line['words'] == original['lines'][0]['words']
        assert saved['result']['karaoke']['lines'][1] == original['lines'][1]
        assert json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][0] == line
        for ext in ['srt', 'lrc', 'ass']:
            text = (tmp_path/('karaoke.'+ext)).read_text(encoding='utf-8')
            assert 'Hello world' not in text and 'Again' in text
        # A later save retains null even when the source still has word timing.
        saved = await save('aligned', saved['result']['karaoke'])
        assert saved['result']['karaoke']['lines'][0] == line
    with pytest.raises(StopIteration):
        run().send(None)
    assert original['lines'][0]['end_ms'] == 3000


def test_unset_end_does_not_hide_invalid_start_or_previous_overlap():
    original = fixture_timeline()
    edits = deepcopy(original)
    edits['lines'][1]['end_ms'] = None
    for bad_start in [-1, True, 10000, 10001]:
        edits['lines'][1]['start_ms'] = bad_start
        with pytest.raises(ValueError):
            corrected_timeline(original, edits)
    edits['lines'][1]['start_ms'] = 2500
    edits['lines'][1]['words'][0].update(start_ms=2500)
    with pytest.raises(ValueError, match='第 2 行.*第 1 行'):
        corrected_timeline(original, edits)


def test_realign_endpoint_uses_trusted_audio_and_text(tmp_path, monkeypatch):
    app = create_app(tmp_path/'app', token='test')
    manager = app.state.manager
    source = tmp_path/'source.wav'
    source.write_bytes(b'RIFF')
    original = fixture_timeline()
    result = {'karaoke': original, 'files': [*exports(original, tmp_path), {'path': str(source), 'kind': 'audio'}]}
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',
                   ('aligned', 'lyrics', 'succeeded', 1, 1, '{}', json.dumps(result), None))
    calls = []

    async def submit(name, params):
        calls.append((name, params))
        return {'id': 'line-task', 'status': 'queued', 'result': None}

    monkeypatch.setattr(manager, 'submit', submit)

    route = next(route for route in app.routes if getattr(route, 'path', '') == '/v1/lyrics/jobs/{job_id}/lines/{index}/realign')
    assert route.dependencies, 'Line alignment uses the same authenticated dependencies as lyric editing'

    async def run():
        payload = {'start_ms': 1200, 'end_ms': 3200}
        response = await route.endpoint('aligned', 0, LyricsLineRealignRequest(**payload))
        assert response.status_code == 202
        assert response.headers['location'] == '/v1/jobs/line-task'
        params = calls[-1][1]
        assert calls[-1][0] == 'lyrics' and params['operation'] == 'realign_line'
        assert params['input_path'] == str(source) and params['lyrics'] == 'Hello world'
        assert params['start_ms'] == 1200 and params['end_ms'] == 3200
        assert 'source_job_id' not in params, 'Line tasks must not replace the full-song association'
        for bad in [{'start_ms': 1, 'end_ms': 1}, {'start_ms': -1, 'end_ms': 2000},
                    {'start_ms': True, 'end_ms': 2000}, {**payload, 'lyrics': 'replacement'},
                    {**payload, 'input_path': 'arbitrary.wav'}]:
            with pytest.raises(ValidationError):
                LyricsLineRealignRequest(**bad)
        with pytest.raises(HTTPException) as error:
            await route.endpoint('aligned', 0, LyricsLineRealignRequest(start_ms=1000, end_ms=10001))
        assert error.value.status_code == 422
        for index in [-1, 2]:
            with pytest.raises(HTTPException) as error:
                await route.endpoint('aligned', index, LyricsLineRealignRequest(**payload))
            assert error.value.status_code == 404
        assert len(calls) == 1
        batch = next(r.endpoint for r in app.routes if getattr(r, 'path', '') == '/v1/lyrics/jobs/{job_id}/lines/realign')
        ranges = [{'line_index': i, 'start_ms': start, 'end_ms': end}
                  for i,start,end in [(0,1200,3200),(1,5400,6600)]]
        response = await batch('aligned', LyricsBatchRealignRequest(lines=ranges))
        assert response.status_code == 202
        params = calls[-1][1]
        assert params['operation'] == 'realign_lines' and params['input_path'] == str(source)
        assert params['lines'] == [{**r, 'lyrics': line['text'], 'line_text': line['text']}
                                   for r,line in zip(ranges,original['lines'])]
        with pytest.raises(HTTPException, match='同一行'):
            await batch('aligned', LyricsBatchRealignRequest(lines=[ranges[0],ranges[0]]))
        assert len(calls) == 2
        assert manager.job('aligned')['result'] == result, 'Submitting leaves saved timing untouched'
        save = next(route for route in app.routes if getattr(route, 'path', '') == '/v1/lyrics/jobs/{job_id}/timing')
        edits = deepcopy(original)
        edits['lines'][0]['words'] = [
            {'text': 'Hello', 'start_ms': 1100, 'end_ms': 1500},
            {'text': ' world', 'start_ms': 2200, 'end_ms': 2900}]
        edits['lines'][0]['vocal_parts'] = ['male', 'chorus']
        edits['lines'][0]['vocal_delivery'] = 'spoken'
        edits['lines'][0]['vocal_note'] = '男唱前半句，女唱后半句'
        saved = await save.endpoint('aligned', edits)
        assert saved['result']['karaoke']['lines'][0]['vocal_parts'] == ['male', 'chorus']
        assert json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][0]['vocal_parts'] == ['male', 'chorus']
        assert saved['result']['karaoke']['lines'][0]['vocal_delivery'] == 'spoken'
        assert saved['result']['karaoke']['lines'][0]['vocal_note'] == edits['lines'][0]['vocal_note']
        assert json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][0]['vocal_note'] == edits['lines'][0]['vocal_note']
        assert json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][0]['vocal_delivery'] == 'spoken'
        assert len(saved['result']['karaoke']['lines'][0]['words']) == 2
        assert saved['result']['karaoke']['lines'][1] == original['lines'][1]
        assert '[00:01.00]Hello world' in (tmp_path/'karaoke.lrc').read_text(encoding='utf-8')
        for word in edits['lines'][0]['words']:
            word.update(start_ms=None, end_ms=None)
        saved = await save.endpoint('aligned', edits)
        assert saved['result']['karaoke']['lines'][0]['start_ms'] == 1000
        assert saved['result']['karaoke']['lines'][0]['end_ms'] == 3000
        assert 'Hello world' not in (tmp_path/'karaoke.srt').read_text(encoding='utf-8')
        assert 'Again' in (tmp_path/'karaoke.srt').read_text(encoding='utf-8')
        source.unlink()
        with pytest.raises(HTTPException) as error:
            await route.endpoint('aligned', 0, LyricsLineRealignRequest(**payload))
        assert error.value.status_code == 404

    # All awaits use immediate test doubles; avoid opening Windows loopback sockets.
    with pytest.raises(StopIteration):
        run().send(None)


def test_worker_crops_and_force_aligns_without_recognizing_again(tmp_path, monkeypatch):
    captured = {}
    samples = [1.0]*32000
    monkeypatch.setitem(sys.modules, 'numpy', SimpleNamespace(
        isfinite=lambda audio: SimpleNamespace(all=lambda: True),
        max=max, abs=lambda audio: [abs(value) for value in audio]))
    def ffmpeg(command, **kwargs):
        captured['command'] = command
        Path(command[-1]).write_bytes(b'fixture')
    def align(audio, candidates, **kwargs):
        captured['candidates'] = candidates
        assert len(audio) == 32000 and kwargs['language'] == 'en'
        return SimpleNamespace(to_dict=lambda: {'segments': [{'words': [
            {'word': 'Hello', 'start': .1, 'end': .6},
            {'word': ' world', 'start': 1.1, 'end': 1.8}]}]})
    model = SimpleNamespace(align_words=align)
    monkeypatch.setattr('server.lyrics_worker.subprocess.run', ffmpeg)
    monkeypatch.setitem(sys.modules, 'soundfile', SimpleNamespace(read=lambda *a, **k: (samples, 16000)))
    monkeypatch.setitem(sys.modules, 'stable_whisper', SimpleNamespace(load_faster_whisper=lambda *a, **k: model))
    cfg = {'max_duration': 900, 'ffmpeg': 'ffmpeg', 'model_dir': 'model', 'device': 'cpu'}
    request = {'input_path': 'trusted.wav', 'start_ms': 4500, 'end_ms': 6500, 'lyrics': 'Hello world',
               'line_text': 'Hello world', 'language': 'en', 'line_index': 1, 'alignment_job_id': 'aligned'}
    result = realign_line(cfg, request, tmp_path)
    cmd = captured['command']
    assert cmd[cmd.index('-ss')+1] == '4.5' and cmd[cmd.index('-t')+1] == '2.0'
    assert captured['candidates'] == [{'text': 'Hello world', 'start': 0, 'end': 2.0}]
    assert [(w['start_ms'], w['end_ms']) for w in result['line']['words']] == [(4600, 5100), (5600, 6300)]
    assert result['line']['start_ms'] == 4500 and result['line']['end_ms'] == 6500
    assert 'vocal_delivery' not in result['line']
    assert result['files'][0]['kind'] == 'alignment' and 'karaoke' not in result
    assert json.loads(Path(result['files'][0]['path']).read_text(encoding='utf-8'))['line'] == result['line']
    assert not (tmp_path/'line-normalized.wav').exists()

    request.update(lyrics='  Hello　world!  ', line_text='Hello　world!')
    for separator in ([], [{'word': '　', 'start': .6, 'end': .7}]):
        tokens = [{'word': 'Hello', 'start': .1, 'end': .6}, *separator,
                  {'word': 'world!', 'start': 1.1, 'end': 1.8}]
        model.align_words = lambda *a, **k: SimpleNamespace(to_dict=lambda: {'segments': [{'words': tokens}]})
        row = realign_line(cfg, request, tmp_path)['line']
        assert row['text'] == request['line_text']
        assert [(w['text'], w['start_ms'], w['end_ms']) for w in row['words']] == [
            ('  Hello', 4600, 5100), ('　world!  ', 5600, 6300)]
    tokens[-1]['word'] = 'other!'
    with pytest.raises(RuntimeError, match='原歌词不匹配'):
        realign_line(cfg, request, tmp_path)

    model.align_words = lambda *a, **k: SimpleNamespace(to_dict=lambda: {'segments': []})
    with pytest.raises(RuntimeError, match='原时间已保留'):
        realign_line(cfg, request, tmp_path)
    assert not (tmp_path/'line-normalized.wav').exists()


@pytest.mark.parametrize('parts,expected', [([], []), (['male'], ['male']), (['female'], ['female']),
    (['chorus'], ['chorus']), (['female','male'], ['male','female']),
    (['chorus','male'], ['male','chorus']), (['male','female','chorus'], ['male','female','chorus'])])
def test_vocal_parts_round_trip_without_touching_timing(tmp_path, parts, expected):
    original = fixture_timeline()
    edits = deepcopy(original)
    edits['lines'][0]['vocal_parts'] = parts
    saved = corrected_timeline(original, edits)
    assert saved['lines'][0]['vocal_parts'] == expected
    assert saved['lines'][0]['words'] == original['lines'][0]['words']
    assert saved['lines'][0]['text'] == original['lines'][0]['text']
    assert saved['lines'][1] == original['lines'][1]
    exports(saved, tmp_path)
    assert json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][0]['vocal_parts'] == expected
    assert 'Hello world' in (tmp_path/'karaoke.srt').read_text(encoding='utf-8')
    assert 'vocal_parts' not in original['lines'][0]
    legacy_edit = deepcopy(saved)
    legacy_edit['lines'][0].pop('vocal_parts')
    assert corrected_timeline(saved, legacy_edit)['lines'][0]['vocal_parts'] == expected


@pytest.mark.parametrize('parts', ['male', None, True, {}, ['other'], [True], ['male']*4])
def test_invalid_vocal_parts_rejected(parts):
    original = fixture_timeline()
    edits = deepcopy(original)
    edits['lines'][0]['vocal_parts'] = parts
    with pytest.raises(ValueError, match='声部'):
        corrected_timeline(original, edits)
    assert 'vocal_parts' not in original['lines'][0]


def test_delivery_defaults_and_legacy_updates():
    original = fixture_timeline()
    assert all(line['vocal_delivery'] == 'sung' for line in original['lines'])
    del original['lines'][0]['vocal_delivery']
    original['lines'][1].update(vocal_delivery='spoken', vocal_parts=['female', 'chorus'])
    edits = deepcopy(original)
    del edits['lines'][1]['vocal_delivery']
    saved = corrected_timeline(original, edits)
    assert saved['lines'][0]['vocal_delivery'] == 'sung'
    assert saved['lines'][1] == original['lines'][1]
    edits['lines'][1]['vocal_delivery'] = 'sung'
    assert corrected_timeline(saved, edits)['lines'][1] == {**original['lines'][1], 'vocal_delivery': 'sung'}


def test_vocal_note_can_be_preserved_or_cleared_independently():
    original = fixture_timeline()
    original['lines'][1]['vocal_note'] = '清唱'
    edits = deepcopy(original)
    del edits['lines'][1]['vocal_note']
    assert corrected_timeline(original, edits)['lines'] == original['lines']
    edits['lines'][1]['vocal_note'] = ''
    cleared = corrected_timeline(original, edits)
    assert cleared['lines'] == [original['lines'][0], {**original['lines'][1], 'vocal_note': ''}]
    edits['lines'][1]['vocal_note'] = ['sung']
    with pytest.raises(ValueError, match='演绎补充说明'):
        corrected_timeline(original, edits)


@pytest.mark.parametrize('invalid', [None, 'male', [], ['sung','spoken']])
def test_vocal_delivery_requires_a_single_mode(invalid):
    original = fixture_timeline()
    edits = deepcopy(original)
    edits['lines'][0]['vocal_delivery'] = invalid
    with pytest.raises(ValueError, match='演绎方式'):
        corrected_timeline(original, edits)


def test_batch_realign_reuses_model_and_continues_after_a_failed_row(tmp_path, monkeypatch):
    from server import lyrics_worker
    model = object()
    loads = []
    def load(cfg):
        loads.append(1)
        return model
    def align(cfg, item, output, loaded):
        assert loaded is model
        if item['line_index'] == 1:
            raise RuntimeError('no words')
        return {'words': [], 'start_ms': item['start_ms'], 'end_ms': item['end_ms']}
    monkeypatch.setattr(lyrics_worker, 'load_realign_model', load)
    monkeypatch.setattr(lyrics_worker, 'align_line_words', align)
    ranges = [{'line_index': i, 'start_ms': i*1200, 'end_ms': i*1200+1000} for i in range(3)]
    result = realign_line({}, {'operation':'realign_lines','alignment_job_id':'song',
                               'input_path':'fixture.wav','lines':ranges}, tmp_path)
    assert loads == [1]
    assert [item['line_index'] for item in result['lines']] == [0,2]
    assert result['errors'] == [{'line_index':1,'error':'no words'}]
