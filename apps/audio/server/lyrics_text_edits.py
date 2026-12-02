from difflib import SequenceMatcher
import re

from .lyrics_worker import clean_lyrics


def recording_lyrics(request, index):
    return (request.get('lyrics_by_index') or {}).get(str(index), request.get('lyrics') or '')


def matched_lines(before, after):
    """Pair unchanged lines and the corresponding positions in replacement blocks."""
    start, old_end, new_end = 0, len(before), len(after)
    while start < min(old_end, new_end) and before[start] == after[start]:
        start += 1
    pairs = {i: i for i in range(start)}
    while min(old_end, new_end) > start and before[old_end-1] == after[new_end-1]:
        old_end -= 1
        new_end -= 1
        pairs[new_end] = old_end
    middle = SequenceMatcher(None, before[start:old_end], after[start:new_end], autojunk=False)
    for tag, a, b, c, d in middle.get_opcodes():
        if tag in ('equal', 'replace'):
            pairs.update(zip(range(start+c, start+d), range(start+a, start+b)))
    return pairs


def revised_line(old, text):
    start, end = old.get('start_ms'), old.get('end_ms')
    timed = start is not None and end is not None
    word = {'text': text, 'start_ms': start if timed else None, 'end_ms': end if timed else None,
            'probability': None, 'needs_review': True}
    return {**old, 'text': text, 'start_ms': start, 'end_ms': end, 'words': [word], 'needs_review': True}


def apply_full_lyrics(karaoke, text):
    old = karaoke['lines']
    lines = clean_lyrics(text).splitlines()
    pairs = matched_lines([row['text'] for row in old], lines)
    revised = []
    for i, words in enumerate(lines):
        row = old[pairs[i]] if i in pairs else {}
        revised.append(row if row.get('text') == words else revised_line(row, words))
    return {**karaoke, 'lines': revised, 'manually_edited': True,
            'review_count': sum(bool(w.get('needs_review')) for row in revised for w in row['words'])}


def apply_line_edits(raw, before, after):
    """Write edited lines back into the full text, retaining tags, LRC stamps and blank lines."""
    if not raw.strip():
        return '\n'.join(after)
    parts = raw.splitlines(keepends=True)
    indices = [i for i, part in enumerate(parts) if clean_lyrics(part)]
    pairs = matched_lines([clean_lyrics(parts[i]) for i in indices], before)
    newline = '\r\n' if '\r\n' in raw else '\n'
    insertions = {}
    for i in range(len(before)):
        if before[i] == after[i]:
            continue
        if i in pairs:
            j = indices[pairs[i]]
            match = re.fullmatch(r'([ \t]*(?:(?:\[\d+:\d+(?:[.:]\d+)?\]|<\d+:\d+(?:[.:]\d+)?>)[ \t]*)*)(.*?)([ \t]*(?:\r\n|\r|\n)?)', parts[j])
            parts[j] = match[1] + after[i] + match[3]
        else:
            following = next((indices[pairs[k]] for k in range(i+1, len(before)) if k in pairs), len(parts))
            insertions.setdefault(following, []).append(after[i])
    for slot in sorted(insertions, reverse=True):
        prefix = newline if slot and not parts[slot-1].endswith(('\n','\r')) else ''
        parts.insert(slot, prefix + newline.join(insertions[slot]) + newline)
    return ''.join(parts)
