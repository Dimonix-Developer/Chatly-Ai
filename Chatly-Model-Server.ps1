$ErrorActionPreference = "Stop"
$base = "C:\ChatlyAI"
$llamaDir = Join-Path $base "llama-b13007-bin-win-cpu-x64"
$exe = Join-Path $llamaDir "llama-server.exe"
$modelPath = Join-Path $base "qwen2.5-0.5b-instruct-q4_k_m.gguf"
$backend = "http://127.0.0.1:8081"
$script:llamaProcess = $null

try {
    if (!(Test-Path $exe)) { throw "Не найден llama-server.exe: $exe" }
    if (!(Test-Path $modelPath)) { throw "Не найдена модель Qwen: $modelPath" }

    Write-Host "Запуск Chatly AI на Qwen..."
    Write-Host "Адрес API: $backend"
    Write-Host "Параллельных слотов: 5"
    Write-Host "Контекст общий: 4096 токенов (примерно 819 на слот)."
    Write-Host "Не закрывай это окно, пока пользуешься Chatly AI."

    $args = @(
        "-m", ('"' + $modelPath + '"'),
        "--host", "127.0.0.1",
        "--port", "8081",
        "-c", "4096",
        "--threads", "2",
        "--parallel", "5"
    )
    $script:llamaProcess = Start-Process -FilePath $exe -ArgumentList $args -WorkingDirectory $llamaDir -WindowStyle Hidden -PassThru

    $ready = $false
    for ($i = 0; $i -lt 120; $i++) {
        Start-Sleep -Milliseconds 500
        if ($script:llamaProcess.HasExited) {
            throw "llama-server завершился при запуске. Проверь доступную память и окно запуска."
        }
        try {
            $null = Invoke-RestMethod -Uri "$backend/v1/models" -Method Get -TimeoutSec 2
            $ready = $true
            break
        } catch {}
    }
    if (!$ready) { throw "Qwen не ответил за 60 секунд. Проверь память компьютера." }

    Write-Host ""
    Write-Host "ГОТОВО: Qwen запущен. Сервер принимает до 5 генераций одновременно."
    Write-Host "Если все 5 слотов заняты, следующие запросы будут ждать свободный слот."
    while (!$script:llamaProcess.HasExited) {
        Start-Sleep -Seconds 2
    }
    throw "Процесс Qwen остановился."
}
catch {
    Write-Host ""
    Write-Host ("Ошибка Chatly AI: " + $_.Exception.Message) -ForegroundColor Red
    Read-Host "Нажми Enter для закрытия"
}
finally {
    if ($null -ne $script:llamaProcess) {
        try {
            if (!$script:llamaProcess.HasExited) {
                $script:llamaProcess.Kill()
                $script:llamaProcess.WaitForExit()
            }
        } catch {}
    }
}
