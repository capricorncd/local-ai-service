import asyncio
import json
from unittest.mock import AsyncMock, Mock

import pytest
from pydantic import ValidationError
from server.core import Manager, connect
from server.models import MusicRequest, SfxRequest
from server.music_names import song_titles


def test_negative_one_randomizes_per_submission_and_saves_actual_seed(tmp_path, monkeypatch):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    random = Mock(side_effect=[0, 2**32-2])
    monkeypatch.setattr('server.core.secrets.randbelow', random)
    async def submit():
        first = await manager.submit('music', MusicRequest(seed=-1, count=2).model_dump())
        second = await manager.submit('music', MusicRequest(seed=-1, count=2).model_dump())
        return first, second
    first, second = asyncio.run(submit())
    assert first['request']['seed'] == 0
    assert second['request']['seed'] == 2**32-2
    assert manager.job(first['id'])['request']['seed'] == 0
    assert manager.queue.get_nowait()[2]['seed'] == 0
    assert manager.queue.get_nowait()[2]['seed'] == 2**32-2
    assert random.call_args_list[0].args == (2**32-1,)
    assert MusicRequest(seed=second['request']['seed']).seed == 2**32-2


@pytest.mark.parametrize('seed', [0, 42, 2**32-2])
def test_nonnegative_seed_stays_fixed(tmp_path, monkeypatch, seed):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    random = Mock(side_effect=AssertionError('Fixed seed must not randomize'))
    monkeypatch.setattr('server.core.secrets.randbelow', random)
    job = asyncio.run(manager.submit('music', MusicRequest(seed=seed).model_dump()))
    assert job['request']['seed'] == seed
    random.assert_not_called()


def test_random_sentinel_validation_is_limited_to_music():
    assert MusicRequest().seed == -1
    assert MusicRequest(seed=-1).seed == -1
    with pytest.raises(ValidationError):
        MusicRequest(seed=-2)
    with pytest.raises(ValidationError):
        SfxRequest(prompt='Rain', seed=-1)


def test_unique_titles_preserve_names_and_continue_numbered_batches():
    assert song_titles('Song', 1) == ['Song']
    assert song_titles('Song', 1, ['Song', 'Song_1']) == ['Song_2']
    assert song_titles('Song', 2, ['Song_1', 'Song_2']) == ['Song_3', 'Song_4']
    assert song_titles('song', 1, ['SONG']) == ['song_1']
    assert song_titles('a/b', 1, ['a?b']) == ['a/b_1']
    long = 'A'*120
    assert len(song_titles(long, 1, [long])[0]) == 120


def test_pending_submissions_reserve_names_and_renames_are_respected(tmp_path, monkeypatch):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    async def submit():
        return await asyncio.gather(*[manager.submit('music', MusicRequest(title='Song').model_dump()) for _ in range(3)])
    jobs = asyncio.run(submit())
    assert [job['request']['song_titles'] for job in jobs] == [['Song'], ['Song_1'], ['Song_2']]
    manager.edit_song(jobs[0]['id'], 0, 'Renamed', '')
    job = asyncio.run(manager.submit('music', MusicRequest(title='Renamed').model_dump()))
    assert job['request']['song_titles'] == ['Renamed_1']


def test_name_check_includes_history_beyond_recent_200_jobs(tmp_path, monkeypatch):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    with connect(manager.db_path) as db:
        for index in range(202):
            title = 'Oldest' if index == 0 else f'History {index}'
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (str(index), 'music', 'succeeded', index, index, '{}', json.dumps({'files': [{'title': title}]})))
    assert all(job['id'] != '0' for job in manager.jobs())
    job = asyncio.run(manager.submit('music', MusicRequest(title='Oldest').model_dump()))
    assert job['request']['song_titles'] == ['Oldest_1']


def test_stopping_running_generation_kills_worker_and_preserves_queued_job(tmp_path, monkeypatch):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    async def scenario():
        running = await manager.submit('music', MusicRequest().model_dump())
        queued = await manager.submit('music', MusicRequest().model_dump())
        manager.update(running['id'], 'running')
        process = Mock(returncode=None)
        process.wait = AsyncMock(return_value=1)
        manager.current = {'id': running['id'], 'service': 'music'}
        manager.process = process
        cancelled = await manager.cancel(running['id'])
        assert cancelled['status'] == 'cancelled'
        assert manager.job(queued['id'])['status'] == 'queued'
        process.kill.assert_called_once()
        process.wait.assert_awaited_once()
    asyncio.run(scenario())
