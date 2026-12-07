# Hey Cody recognition

The two-word wake phrases use the local English GigaSpeech keyword model
(`sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01`). It recognizes English
wordpieces instead of requiring one fixed phoneme spelling of each address.
The accepted phrases still follow the user's existing Hey/Okay selections.
The separately guarded bare `Cody` detector retains its previous phone model,
threshold and trailing-boundary requirement. A bare name followed immediately
by another word can still require a pause; this change targets two-word wakes.

The phrase profile uses eight active paths, score 1.0, acoustic threshold 0.25,
and one trailing blank. Quiet-speech gain and the two-second in-memory command
prefix remain in place. Windows' managed keyword-buffer marshaling cannot
preserve wordpiece markers; definitions are loaded through a temporary UTF-8
keyword file and deleted immediately after detector creation. No microphone
audio is written to that file.

## Capture reliability

The wake worker initializes WinRT COM support before opening audio devices and
loads the same saved native microphone preference as normal voice capture.
The acknowledged listening status includes the active microphone's friendly
name for diagnostics. A three-second gap in delivered PCM frames reconnects
the worker through the existing retry path. Quiet/silent frames count as healthy
input; pausing, muting and initial startup do not trip that watchdog.

## Validation on December 6, 2026

The final native worker replayed 72 new synthetic clips from three installed
Windows voices, including faster speech, connected requests, alternate name
spellings, softened addresses and deliberately confusable phrases:

- Valid wakes: **30/36**, compared with **21/36** before the change.
- Confusable speech: **0/36** false activations, compared with **1/36** before.
- One normal Hazel synthetic phrase was missed in the expanded set. Synthetic
  voices and timing transformations do not establish accuracy for a real user's
  accent, microphone position or background noise.

The original 96-clip suite also ran through the native worker: all 36 two-word
wakes and all six standalone bare-name samples were detected. The six bare-name
requests without a pause remained rejected by the unchanged boundary guard.
There were no false triggers among negative clips without an explicit Cody
name mention. Selecting the bare-name alias can still react to name mentions.

Live microphone startup and pause/resume passed, delivering 77 and 76 frames
over the two 1.5-second observations. The probe saved no microphone audio.
Results are in `reports/wake-natural-validation.json`,
`reports/wake-original-final.jsonl` and `reports/wake-input-validation.json`.

Relevant tools: `make-wake-natural-fixtures.ps1` generates the synthetic clips;
`benchmark-natural-wake.py` streams them through the local model;
`wake-phrase-tests` checks enabled phrases, vocabulary and input-health rules;
`verify-wake-input.cjs` checks native microphone delivery. The JS wake-listener
tests cover handoff, cancellation, mute, disabled aliases and stale messages.

The build downloads a pinned, SHA-256-verified English model through
`prepare-wake-runtime.ps1`. It adds about 5 MB to the existing wake assets and
replaces the phrase detector rather than adding another concurrent detector.
Standby remains local and hands-free remains off when disabled in settings.

Model documentation: [sherpa-onnx keyword models](https://k2-fsa.github.io/sherpa/onnx/kws/pretrained_models/index.html).
