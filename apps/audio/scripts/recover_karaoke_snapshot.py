"""Reconstruct a protected timing draft from a read-only UI Automation snapshot."""
import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re


def recover(snapshot, original):
    source = original['result']['karaoke']
    draft = deepcopy(source)
    groups = {}
    row = None
    def parse(value):
        if not value.strip():
            return None
        match = re.fullmatch(r'(\d+):([0-5]\d)\.(\d{3})', value.strip())
        if not match:
            raise ValueError('无效时间：' + value)
        return int(match[1])*60000+int(match[2])*1000+int(match[3])
    for field in snapshot['fields']:
        match = re.fullmatch(r'第\s*(\d+)\s*行(开始|结束)', field['name'])
        if match:
            index = int(match[1])-1
            if match[2] == '开始':
                row = groups.setdefault(index, {'words': []})
            if row is None or not 0 <= index < len(source['lines']):
                raise ValueError('快照行号无效')
            row['start_ms' if match[2] == '开始' else 'end_ms'] = parse(field['value'])
        elif row is not None:
            row['words'].append(field)
    if len(groups) != len(source['lines']):
        raise ValueError('快照缺少行时间')
    for index, group in groups.items():
        fields = group['words']
        if not fields or len(fields) % 2:
            raise ValueError(f'第 {index+1} 行字词区域尚未完整备份')
        words = []
        for start, end in zip(fields[::2], fields[1::2]):
            if not start['name'].endswith(' · 开始') or end['name'] != start['name'][:-len(' · 开始')]+' · 结束':
                raise ValueError(f'第 {index+1} 行字词字段顺序不匹配')
            words.append({'text': start['name'][:-len(' · 开始')], 'start_ms': parse(start['value']),
                          'end_ms': parse(end['value']), 'needs_review': not bool(start['value'] and end['value'])})
        if ''.join(word['text'] for word in words) != ''.join(word['text'] for word in source['lines'][index]['words']):
            raise ValueError(f'第 {index+1} 行歌词不匹配')
        draft['lines'][index].update(start_ms=group['start_ms'], end_ms=group['end_ms'], words=words)
    signature = hashlib.sha256(json.dumps(source, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    return {'job_id': original['id'], 'source_signature': signature, 'draft': draft,
            'snapshot_source': snapshot.get('captured_at'), 'recovery': 'UI Automation field values; original snapshot retained'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('original', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    result = recover(json.loads(args.snapshot.read_text('utf-8-sig')), json.loads(args.original.read_text('utf-8-sig')))
    if args.output.exists():
        raise SystemExit('拒绝覆盖现有恢复文件')
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    assert json.loads(args.output.read_text('utf-8')) == result
    print('Recovered', len(result['draft']['lines']), 'lines /', sum(len(line['words']) for line in result['draft']['lines']), 'word timings:', args.output)
