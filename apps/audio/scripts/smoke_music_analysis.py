"""Run the real analysis worker on a short, clearly identified QA excerpt."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from server.audio_editor import revision

parser = argparse.ArgumentParser()
parser.add_argument('--source', type=Path, required=True)
parser.add_argument('--output', type=Path, required=True)
parser.add_argument('--seconds', type=int, default=30)
parser.add_argument('--cpu', action='store_true')
parser.add_argument('--skip-drums', action='store_true')
parser.add_argument('--skip-events', action='store_true')
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
cfg = json.loads((root/'data/config.json').read_text('utf-8'))['music']
if args.cpu: cfg['device'] = 'cpu'
excerpt = args.output/'qa-excerpt.wav'
subprocess.run([cfg['ffmpeg'], '-nostdin', '-v', 'error', '-y', '-i', str(args.source), '-t', str(args.seconds), str(excerpt)], check=True)
request = {'operation': 'analyze', 'input_path': str(excerpt.resolve()), 'source_job_id': 'qa-excerpt',
    'source_audio_index': 0, 'source_revision': revision(excerpt), 'title': 'QA excerpt (not the complete source)',
    'separate_drums': not args.skip_drums, 'detect_instruments': not args.skip_events, 'event_threshold': .25}
payload = args.output/'request.json'
payload.write_text(json.dumps({'service': 'music', 'config': cfg, 'request': request, 'output': str(args.output.resolve())}), 'utf-8')
result = subprocess.run([cfg['python'], str(root/'server/worker.py'), str(payload.resolve())],
    env={**os.environ, 'PYTHONUTF8': '1', 'PYTHONUNBUFFERED': '1'})
raise SystemExit(result.returncode)
