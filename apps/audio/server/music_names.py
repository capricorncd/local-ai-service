from datetime import datetime
import re


def song_titles(title, count, existing=()):
    title = title.strip()
    if not title:
        prefix = datetime.now().strftime('%Y%m%d-%H%M%S')
        proposed = [f'{prefix}_{i + 1}' for i in range(count)]
    else:
        proposed = [title if count == 1 else f'{title}_{i + 1}' for i in range(count)]
    used = {song_filename(name).casefold() for name in existing}
    result = []
    for name in proposed:
        candidate = name
        match = re.fullmatch(r'(.*)_(\d+)', name)
        base = match[1] if match else name
        number = int(match[2])+1 if match else 1
        while song_filename(candidate).casefold() in used:
            suffix = f'_{number}'
            candidate = base[:120-len(suffix)] + suffix
            number += 1
        used.add(song_filename(candidate).casefold())
        result.append(candidate)
    return result


def song_filename(title):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', title).strip().rstrip('. ')
    if not name or re.fullmatch(r'(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', name):
        name = '_' + name
    return name[:140]
