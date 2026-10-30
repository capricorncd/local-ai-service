"""Use official PANNs model classes without its import-time home-folder wget commands."""
import csv
import importlib
import importlib.metadata
from pathlib import Path
import sys
import types


def load_panns(model_dir, device):
    import torch
    # The public package's __init__ imports config.py, which shells out to wget and
    # writes to the user home. Import only the installed, pinned model subpackage.
    name = '_local_music_panns'
    if name not in sys.modules:
        package = types.ModuleType(name)
        package.__path__ = [str(importlib.metadata.distribution('panns-inference').locate_file('panns_inference'))]
        sys.modules[name] = package
    models = importlib.import_module(name + '.models')
    model_dir = Path(model_dir)
    weights = model_dir / 'Cnn14_DecisionLevelMax_mAP=0.385.pth'
    labels_path = model_dir / 'class_labels_indices.csv'
    sources = {
        weights: 'https://zenodo.org/records/3987831/files/Cnn14_DecisionLevelMax_mAP%3D0.385.pth?download=1',
        labels_path: 'https://raw.githubusercontent.com/qiuqiangkong/audioset_tagging_cnn/master/metadata/class_labels_indices.csv',
    }
    for path, url in sources.items():
        if not path.exists():
            print('下载官方 PANNs 文件：' + path.name, flush=True)
            part = path.with_suffix('.part')
            torch.hub.download_url_to_file(url, str(part))
            if path == weights:
                torch.load(part, map_location='cpu', weights_only=True)
            part.replace(path)
    with labels_path.open(encoding='utf-8') as stream:
        labels = {int(row['index']): row['display_name'] for row in csv.DictReader(stream)}
    if sorted(labels) != list(range(527)):
        raise ValueError('PANNs AudioSet 标签表不完整')
    model = models.Cnn14_DecisionLevelMax(sample_rate=32000, window_size=1024, hop_size=320,
        mel_bins=64, fmin=50, fmax=14000, classes_num=527, interpolate_mode='nearest')
    checkpoint = torch.load(weights, map_location='cpu', weights_only=True)
    model.load_state_dict(checkpoint['model'])
    del checkpoint
    return model.to(device).eval(), labels
