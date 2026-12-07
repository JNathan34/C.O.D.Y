"""Stream deterministic WAV fixtures through the real local wake model."""
import argparse
import json
from pathlib import Path
import sys
import wave

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / 'work/wake-lab'))
import numpy as np
import sherpa_onnx

parser = argparse.ArgumentParser()
parser.add_argument('--folder', default='reports/wake-natural')
parser.add_argument('--keywords', default='reports/wake-english-keywords.txt')
parser.add_argument('--output', default='reports/wake-natural-tuning.json')
parser.add_argument('--english', action='store_true')
parser.add_argument('--strict', action='store_true')
args = parser.parse_args()
folder = root / args.folder
cases = json.loads((folder / 'cases.json').read_text(encoding='utf-8-sig'))
model = root / 'work/Cody.Engine/BundledResources/wake/english'
if args.english:
    model = root / 'work/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01'
audio = []
for case in cases:
    with wave.open(str(folder / case['file'])) as wav:
        rate = wav.getframerate()
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    audio.append((case, rate, np.concatenate((samples, np.zeros(rate, dtype=np.float32)))))

reports = []
profiles = [(1, 1.5, .25), (2, 1.5, .25), (1, 1, .25)] if args.english else [(1, 1, .25)]
if args.strict:
    profiles = [(1, 1, .25), (1, 1, .35), (1, 1.5, .35), (1, 1, .45)]
    audio.sort(key=lambda item: item[0]['positive'])
for blanks, score, threshold in profiles:
    def filename(kind):
        if args.english:
            return str(model / (kind + '-epoch-12-avg-2-chunk-16-left-64.int8.onnx'))
        return str(model / (kind + '.onnx'))
    detector = sherpa_onnx.KeywordSpotter(
        tokens=str(model / 'tokens.txt'), encoder=filename('encoder'),
        decoder=filename('decoder'), joiner=filename('joiner'),
        keywords_file=str(root / args.keywords), num_threads=1, max_active_paths=4 if args.strict else 8,
        num_trailing_blanks=blanks, keywords_score=score, keywords_threshold=threshold)
    results = []
    for case, rate, samples in audio:
        stream = detector.create_stream()
        peak = 0
        found = None
        for start in range(0, len(samples), rate // 50):
            frame = samples[start:start + rate // 50]
            peak = max(float(np.max(np.abs(frame))), peak * .95)
            if .002 <= peak < .1:
                frame = frame * min(4, .1 / peak)
            stream.accept_waveform(rate, frame)
            while detector.is_ready(stream):
                detector.decode_stream(stream)
                found = detector.get_result(stream)
                if found:
                    break
            if found:
                break
        results.append(dict(case, detected=bool(found), phrase=found))
        if args.strict and sum(not c['positive'] and c['detected'] for c in results) > 1:
            break
    report = dict(blanks=blanks, score=score, threshold=threshold, paths=4 if args.strict else 8, evaluated=len(results),
        positives=sum(c['positive'] for c in results),
        detected=sum(c['positive'] and c['detected'] for c in results),
        false=[c for c in results if not c['positive'] and c['detected']],
        misses=[c for c in results if c['positive'] and not c['detected']], results=results)
    reports.append(report)
    (root / args.output).write_text(json.dumps(reports, indent=2), encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k not in ('results','misses','false')} |
        {'false':len(report['false'])}), flush=True)
