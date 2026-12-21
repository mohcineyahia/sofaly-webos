$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'public\media\player'
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$scratch = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))

function Invoke-Ffmpeg([string[]] $Arguments) {
    & ffmpeg -hide_banner -loglevel error -y @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'FFmpeg could not generate the synthetic player fixture.' }
}

function New-Cues([string] $Label, [string] $Format) {
    $delimiter = if ($Format -eq 'vtt') { '.' } else { ',' }
    $blocks = foreach ($index in 1..11) {
        $number = $index * 10
        $start = [TimeSpan]::FromSeconds($number).ToString('hh\:mm\:ss')
        $end = [TimeSpan]::FromSeconds($number + 2).ToString('hh\:mm\:ss')
        "$index`n$start${delimiter}000 --> $end${delimiter}000`n$Label $number"
    }
    return ($blocks -join "`n`n") + "`n"
}

Push-Location $scratch.FullName
try {
    New-Item -Force -ItemType Directory -Path $out | Out-Null
    Copy-Item -LiteralPath (Join-Path $env:WINDIR 'Fonts\arial.ttf') -Destination 'clock.ttf'
    foreach ($language in @('fr', 'en')) {
        $chosen = $voice.GetInstalledVoices() |
            Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $language } |
            Select-Object -First 1
        if (!$chosen) { throw "Install a Windows text-to-speech voice for $language." }
        $voice.SelectVoice($chosen.VoiceInfo.Name)
        $sources = @()
        $segments = @()
        $labels = ''
        foreach ($index in 1..11) {
            $number = $index * 10
            $filename = Join-Path $scratch.FullName "$language-$number.wav"
            $voice.SetOutputToWaveFile($filename)
            $voice.Speak([string] $number)
            $voice.SetOutputToNull()
            $sources += @('-i', $filename)
            $segments += "[$($index - 1):a]silenceremove=start_periods=1:start_threshold=-45dB,adelay=$($number * 1000):all=1[a$index]"
            $labels += "[a$index]"
        }
        $mix = ($segments + "${labels}amix=inputs=11:normalize=0,apad=whole_dur=120") -join ';'
        Invoke-Ffmpeg ($sources + @('-filter_complex', $mix, '-t', '120', "$language.wav"))
        $code = $language.ToUpperInvariant()
        [IO.File]::WriteAllText((Join-Path $scratch.FullName "embedded-$language.srt"), (New-Cues "Embedded $code" 'srt'))
        [IO.File]::WriteAllText((Join-Path $out "$language.srt"), (New-Cues "Sidecar SRT $code" 'srt'))
        [IO.File]::WriteAllText((Join-Path $out "$language.vtt"), ("WEBVTT`n`n" + (New-Cues "Sidecar WebVTT $code" 'vtt')))
    }

    $clock = "drawtext=fontfile=clock.ttf:text='%{pts\:hms}':fontcolor=white:fontsize=34:x=(w-tw)/2:y=35"
    $number = "drawtext=fontfile=clock.ttf:text='%{eif\:floor(t/10)*10\:d}':fontcolor=yellow:fontsize=80:x=(w-tw)/2:y=105:enable='gte(t,10)*lt(mod(t,10),2)'"
    Invoke-Ffmpeg @(
        '-f', 'lavfi', '-i', 'color=c=0x203050:s=480x270:r=30:d=120',
        '-i', 'fr.wav', '-i', 'en.wav', '-i', 'embedded-fr.srt', '-i', 'embedded-en.srt',
        '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-map', '4:s',
        '-vf', "$clock,$number", '-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
        '-g', '30', '-c:a', 'aac', '-ac', '2', '-b:a', '64k', '-c:s', 'srt',
        '-map_metadata', '-1', '-metadata:s:a:0', 'language=fra', '-metadata:s:a:0', 'title=FR',
        '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=EN',
        '-metadata:s:s:0', 'language=fra', '-metadata:s:s:1', 'language=eng',
        '-disposition:a:0', 'default', '-disposition:a:1', '0',
        '-disposition:s:0', '0', '-disposition:s:1', '0',
        (Join-Path $out 'reference.mkv')
    )
} finally {
    Pop-Location
    $voice.Dispose()
    Remove-Item -LiteralPath $scratch.FullName -Recurse
}
