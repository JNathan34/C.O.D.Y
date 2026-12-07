$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$root = Split-Path $PSScriptRoot -Parent
$folder = Join-Path $root 'reports\wake-natural'
New-Item -ItemType Directory -Path $folder -Force | Out-Null
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$cases = [Collections.Generic.List[object]]::new()
try {
    $voices = $speaker.GetInstalledVoices() | Where-Object Enabled | Select-Object -First 3
    foreach ($voice in $voices) {
        $speaker.SelectVoice($voice.VoiceInfo.Name)
        foreach ($rate in @(0, 4)) {
            $speaker.Rate = $rate
            foreach ($text in @('Hey Cody', 'Hey Cody open Firefox', 'Hey, Cody, what is the time?', 'Hey Codey', 'Ay Cody', 'Okay Cody turn the volume down')) {
                $file = 'positive-' + $cases.Count + '.wav'
                $speaker.SetOutputToWaveFile((Join-Path $folder $file))
                $speaker.Speak($text)
                $speaker.SetOutputToNull()
                $cases.Add([pscustomobject]@{file=$file;voice=$voice.VoiceInfo.Name;rate=$rate;text=$text;positive=$true;group='natural'})
            }
        }
        $speaker.Rate = 0
        foreach ($text in @('Hey buddy', 'Hey Google', 'Hey Siri', 'Hey coding is fun', 'Hey the code is ready', 'Hey could he help me', 'Okay could we do that', 'Could you help me', 'My friend Cody is here', 'We were talking about Cody yesterday', 'The code is ready', 'What is the time')) {
            $file = 'negative-' + $cases.Count + '.wav'
            $speaker.SetOutputToWaveFile((Join-Path $folder $file))
            $speaker.Speak($text)
            $speaker.SetOutputToNull()
            $cases.Add([pscustomobject]@{file=$file;voice=$voice.VoiceInfo.Name;rate=0;text=$text;positive=$false;group='confusable'})
        }
    }
} finally { $speaker.Dispose() }
$cases | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $folder 'cases.json') -Encoding UTF8
Write-Output "Generated $($cases.Count) natural-phrase and confusable speech clips."
