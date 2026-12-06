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
    Write-Host "Active generation slots: 2"
    Write-Host "Two independent FIFO queues: up to 2 users in each"
    Write-Host "Context: 4096 tokens total."
    Write-Host "Keep this window open while using Chatly AI."

    $serverArgs = @(
        "-m", ('"' + $modelPath + '"'),
        "--host", "127.0.0.1",
        "--port", "8081",
        "-c", "4096",
        "--threads", "4",
        "--parallel", "2"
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
    Write-Host "READY: Qwen is running with up to 2 parallel generation slots."
    Write-Host "Queue layout: Queue 1 = 1 active + 1 waiting; Queue 2 = 1 active + 1 waiting."
    Write-Host "Both queues run in parallel. A fifth simultaneous request is rejected until space is free."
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
