$ErrorActionPreference = "Stop"
$base = "C:\ChatlyAI"
$llamaDir = Join-Path $base "llama-b13007-bin-win-cpu-x64"
$exe = Join-Path $llamaDir "llama-server.exe"
$servers = @()

try {
    if (!(Test-Path $exe)) { throw "llama-server.exe не найден: $exe" }

    $qwen15 = Join-Path $base "qwen2.5-1.5b-instruct-q4_k_m.gguf"
    $qwen05 = Join-Path $base "qwen2.5-0.5b-instruct-q4_k_m.gguf"
    $tiny = Join-Path $base "tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf"

    if (Test-Path $qwen15) {
        $targets = @([pscustomobject]@{ Name = "Qwen 2.5 1.5B"; Model = $qwen15; Port = 8081; Context = 1024; Threads = 2 })
    } elseif (Test-Path $qwen05) {
        $targets = @([pscustomobject]@{ Name = "Qwen 2.5 0.5B"; Model = $qwen05; Port = 8081; Context = 768; Threads = 2 })
    } else {
        $targets = @()
        Write-Host "Qwen не найден: проверь файл модели в C:\ChatlyAI." -ForegroundColor Yellow
    }

    if (Test-Path $tiny) {
        $targets += [pscustomobject]@{ Name = "TinyLlama 1.1B"; Model = $tiny; Port = 8080; Context = 768; Threads = 2 }
    } else {
        Write-Host "TinyLlama не найден: порт 8080 останется выключенным." -ForegroundColor Yellow
    }

    if ($targets.Count -eq 0) { throw "Не найдены файлы моделей Qwen или TinyLlama в $base" }

    Write-Host ""
    Write-Host "Chatly AI — локальные модели" -ForegroundColor Cyan
    Write-Host "Запускаю отдельные API для Qwen и TinyLlama."
    Write-Host "Не закрывай это окно, пока пользуешься локальными моделями."
    Write-Host ""

    foreach ($target in $targets) {
        $stdoutLog = Join-Path $base ("llama-" + $target.Port + ".stdout.log")
        $stderrLog = Join-Path $base ("llama-" + $target.Port + ".stderr.log")
        Remove-Item $stdoutLog, $stderrLog -Force -ErrorAction SilentlyContinue

        $serverArgs = @(
            "-m", ('"' + $target.Model + '"'),
            "--host", "0.0.0.0",
            "--port", [string]$target.Port,
            "-c", [string]$target.Context,
            "--threads", [string]$target.Threads,
            "--parallel", "1",
            "--cors-origins", "https://dimonix-developer.github.io"
        )

        $process = Start-Process -FilePath $exe -ArgumentList $serverArgs -WorkingDirectory $llamaDir -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru
        $servers += [pscustomobject]@{
            Name = $target.Name
            Port = $target.Port
            Process = $process
            Ready = $false
            Failed = $false
            Stderr = $stderrLog
        }
        Write-Host ("Загружается: " + $target.Name + " (порт " + $target.Port + ")")
    }

    $deadline = (Get-Date).AddMinutes(3)
    while ((Get-Date) -lt $deadline -and @($servers | Where-Object { -not $_.Ready -and -not $_.Failed }).Count -gt 0) {
        foreach ($server in $servers) {
            if ($server.Ready -or $server.Failed) { continue }

            if ($server.Process.HasExited) {
                $server.Failed = $true
                Write-Host ("ОШИБКА: " + $server.Name + ". Лог: " + $server.Stderr) -ForegroundColor Red
                if (Test-Path $server.Stderr) { Get-Content $server.Stderr -Tail 12 }
                continue
            }

            try {
                $health = Invoke-WebRequest -Uri ("http://127.0.0.1:" + $server.Port + "/health") -Method Get -TimeoutSec 2 -UseBasicParsing
                if ($health.StatusCode -eq 200) {
                    $server.Ready = $true
                    Write-Host ("ГОТОВО: " + $server.Name + " — http://127.0.0.1:" + $server.Port + "/v1") -ForegroundColor Green
                }
            } catch {}
        }
        Start-Sleep -Milliseconds 700
    }

    foreach ($server in $servers) {
        if (-not $server.Ready -and -not $server.Failed) {
            $server.Failed = $true
            Write-Host ("ТАЙМ-АУТ: " + $server.Name + " не загрузилась за 3 минуты. Лог: " + $server.Stderr) -ForegroundColor Yellow
        }
    }

    $readyCount = @($servers | Where-Object { $_.Ready -and -not $_.Process.HasExited }).Count
    if ($readyCount -eq 0) { throw "Ни одна локальная модель не запустилась. Проверь логи в C:\ChatlyAI." }

    Write-Host ""
    Write-Host ("Работает моделей: " + $readyCount + " из " + $servers.Count) -ForegroundColor Green
    Write-Host "Qwen API:      http://127.0.0.1:8081/v1"
    Write-Host "TinyLlama API: http://127.0.0.1:8080/v1"
    try {
        $lan = Get-NetIPAddress -AddressFamily IPv4 |
            Where-Object { $_.IPAddress -notmatch "^(127|169\.254)\." -and $_.AddressState -eq "Preferred" } |
            Select-Object -First 1 -ExpandProperty IPAddress
        if ($lan) { Write-Host ("IP компьютера в локальной сети: " + $lan) }
    } catch {}
    Write-Host "На этом компьютере сайт Chatly AI использует 127.0.0.1."
    Write-Host "Логи: C:\ChatlyAI\llama-8080.*.log и llama-8081.*.log"
    Write-Host ""

    while (@($servers | Where-Object { -not $_.Process.HasExited }).Count -gt 0) {
        Start-Sleep -Seconds 2
    }
    throw "Все процессы локальных моделей остановились."
}
catch {
    Write-Host ""
    Write-Host ("Chatly AI: " + $_.Exception.Message) -ForegroundColor Red
    Read-Host "Нажми Enter, чтобы закрыть окно"
}
finally {
    foreach ($server in $servers) {
        try {
            if ($null -ne $server.Process -and -not $server.Process.HasExited) {
                $server.Process.Kill()
                $server.Process.WaitForExit()
            }
        } catch {}
    }
}
