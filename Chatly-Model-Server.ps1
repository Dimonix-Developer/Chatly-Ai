$ErrorActionPreference = "Stop"
$base = "C:\ChatlyAI"
$llamaDir = Join-Path $base "llama-b13007-bin-win-cpu-x64"
$exe = Join-Path $llamaDir "llama-server.exe"
$modelPath = Join-Path $base "qwen2.5-0.5b-instruct-q4_k_m.gguf"
$backend = "http://127.0.0.1:8081"
$script:llamaProcess = $null

try {
    if (!(Test-Path $exe)) { throw "llama-server.exe was not found: $exe" }
    if (!(Test-Path $modelPath)) { throw "Qwen model was not found: $modelPath" }

    Write-Host "Starting Chatly AI with Qwen..."
    Write-Host "API: $backend"
    Write-Host "Active generation slots: 20"
    Write-Host "Up to 20 requests can be processed concurrently."
    Write-Host "Context: 81920 tokens total (approximately 4096 per slot)."
    Write-Host "Keep this window open while using Chatly AI."

    $serverArgs = @(
        "-m", ('"' + $modelPath + '"'),
        "--host", "127.0.0.1",
        "--port", "8081",
        "-c", "81920",
        "--threads", "4",
        "--parallel", "20"
    )
    $script:llamaProcess = Start-Process -FilePath $exe -ArgumentList $serverArgs -WorkingDirectory $llamaDir -WindowStyle Hidden -PassThru

    $ready = $false
    for ($i = 0; $i -lt 120; $i++) {
        Start-Sleep -Milliseconds 500
        if ($script:llamaProcess.HasExited) {
            throw "llama-server exited during startup. Check available memory and server output."
        }
        try {
            $null = Invoke-RestMethod -Uri "$backend/v1/models" -Method Get -TimeoutSec 2
            $ready = $true
            break
        } catch {}
    }
    if (!$ready) { throw "Qwen did not respond within 60 seconds. Check available memory." }

    Write-Host ""
    Write-Host "READY: Qwen is running with up to 20 parallel generation slots."
    Write-Host "Up to 20 requests can generate at the same time; additional requests wait in the model server."
    Write-Host "No fixed user limit in the proxy queue. Requests are processed in FIFO order."
    while (!$script:llamaProcess.HasExited) {
        Start-Sleep -Seconds 2
    }
    throw "Qwen process stopped."
}
catch {
    Write-Host ""
    Write-Host ("Chatly AI error: " + $_.Exception.Message) -ForegroundColor Red
    Read-Host "Press Enter to close"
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
