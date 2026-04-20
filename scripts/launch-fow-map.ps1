$ErrorActionPreference = "Stop"

$appName = "FOW Map"
$hostAddress = "127.0.0.1"
$preferredPort = 8787
$portSpan = 20
$startupTimeoutMs = 12000
$pollDelayMs = 250
$healthPath = "/__fow_map_health"
$stateVersion = 1
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) ".."))
$maxPort = $preferredPort + $portSpan - 1
$runtimeRoot = Join-Path $env:TEMP "FOWMap"
$stateRoot = Join-Path $runtimeRoot "state"
$logPath = Join-Path $runtimeRoot "launcher.log"

if (-not (Test-Path $runtimeRoot)) {
  New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
}
if (-not (Test-Path $stateRoot)) {
  New-Item -ItemType Directory -Path $stateRoot -Force | Out-Null
}

function Normalize-PathString {
  param([string]$PathValue)

  if ([string]::IsNullOrWhiteSpace($PathValue)) {
    return $null
  }

  try {
    return [System.IO.Path]::GetFullPath($PathValue).TrimEnd([char[]]@('\', '/'))
  } catch {
    return $null
  }
}

function Get-ProjectHash {
  param([string]$Value)

  $bytes = [System.Text.Encoding]::UTF8.GetBytes($Value)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($bytes)
    return ([System.BitConverter]::ToString($hash)).Replace("-", "").Substring(0, 16).ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

$normalizedProjectRoot = Normalize-PathString $projectRoot
$projectHash = Get-ProjectHash $normalizedProjectRoot
$statePath = Join-Path $stateRoot ("runtime-" + $projectHash + ".json")
$mutexName = "Local\FOWMap-" + $projectHash

function Write-LauncherLog {
  param([string]$Message)

  $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  Add-Content -Path $logPath -Value ("[" + $timestamp + "] " + $Message)
}

function Show-LauncherMessage {
  param(
    [string]$Message,
    [string]$Title = $appName
  )

  try {
    $shell = New-Object -ComObject WScript.Shell
    $null = $shell.Popup($Message, 0, $Title, 0)
  } catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($Message, $Title) | Out-Null
  }
}

function Get-ServerUrl {
  param([int]$Port)
  return "http://$hostAddress`:$Port"
}

function Read-LauncherState {
  if (-not (Test-Path $statePath)) {
    return $null
  }

  try {
    $state = Get-Content -Raw -Path $statePath | ConvertFrom-Json
    if (-not $state) {
      return $null
    }
    if ([int]$state.version -ne $stateVersion) {
      return $null
    }
    return $state
  } catch {
    Write-LauncherLog ("Failed to parse launcher state at " + $statePath + ": " + $_.Exception.Message)
    return $null
  }
}

function Write-LauncherState {
  param([pscustomobject]$State)

  $payload = [pscustomobject]@{
    version = $stateVersion
    app = $appName
    root = $normalizedProjectRoot
    host = $State.Host
    port = [int]$State.Port
    pid = [int]$State.Pid
    url = $State.Url
    startedAt = $State.StartedAt
    updatedAt = (Get-Date).ToString("o")
  }
  $payload | ConvertTo-Json -Compress | Set-Content -Path $statePath -Encoding UTF8
}

function Remove-LauncherState {
  if (Test-Path $statePath) {
    Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
  }
}

function Is-ProcessAlive {
  param([int]$ProcessId)

  if ($ProcessId -le 0) {
    return $false
  }

  return $null -ne (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Convert-HealthResponseToRecord {
  param(
    [object]$Response,
    [int]$Port
  )

  if (-not $Response -or [string]$Response.app -ne $appName) {
    return $null
  }

  $root = Normalize-PathString ([string]$Response.root)
  if (-not $root -or $root -ne $normalizedProjectRoot) {
    return $null
  }

  return [pscustomobject]@{
    Host = if ($Response.host) { [string]$Response.host } else { $hostAddress }
    Port = $Port
    Pid = if ($Response.pid) { [int]$Response.pid } else { 0 }
    Root = $root
    Url = Get-ServerUrl -Port $Port
    StartedAt = [string]$Response.startedAt
    ProtocolVersion = if ($Response.protocolVersion) { [int]$Response.protocolVersion } else { 0 }
    Ready = [bool]$Response.ready
  }
}

function Test-FowMapServer {
  param([int]$Port)

  try {
    $response = Invoke-RestMethod -Uri ((Get-ServerUrl -Port $Port) + $healthPath) -Method Get -TimeoutSec 1
    return Convert-HealthResponseToRecord -Response $response -Port $Port
  } catch {
    return $null
  }
}

function Get-FowMapCandidatePorts {
  $ports = New-Object System.Collections.Generic.List[int]
  $ports.Add($preferredPort)

  try {
    $listeningPorts =
      Get-NetTCPConnection -LocalAddress $hostAddress -State Listen -ErrorAction Stop |
      Where-Object {
        $_.LocalPort -ge $preferredPort -and $_.LocalPort -lt ($preferredPort + $portSpan)
      } |
      Sort-Object LocalPort |
      Select-Object -ExpandProperty LocalPort -Unique

    foreach ($port in $listeningPorts) {
      if ($port -ne $preferredPort) {
        $ports.Add([int]$port)
      }
    }
  } catch {
    for ($port = $preferredPort + 1; $port -lt ($preferredPort + $portSpan); $port += 1) {
      $ports.Add($port)
    }
  }

  return $ports
}

function Find-RunningFowMapServer {
  $state = Read-LauncherState
  if ($state -and (Normalize-PathString ([string]$state.root)) -eq $normalizedProjectRoot) {
    $statePort = [int]$state.port
    if ($statePort -gt 0) {
      $record = Test-FowMapServer -Port $statePort
      if ($record) {
        Write-LauncherState -State $record
        return $record
      }
    }

    if (-not (Is-ProcessAlive -ProcessId ([int]$state.pid))) {
      Write-LauncherLog ("Removing stale launcher state for pid " + [string]$state.pid)
      Remove-LauncherState
    }
  }

  foreach ($port in (Get-FowMapCandidatePorts)) {
    if ($state -and [int]$state.port -eq $port) {
      continue
    }
    $record = Test-FowMapServer -Port $port
    if ($record) {
      Write-LauncherState -State $record
      return $record
    }
  }

  return $null
}

function Get-ListeningPortForProcess {
  param([int]$ProcessId)

  try {
    $port =
      Get-NetTCPConnection -OwningProcess $ProcessId -State Listen -ErrorAction Stop |
      Where-Object {
        $_.LocalAddress -eq $hostAddress -and
        $_.LocalPort -ge $preferredPort -and
        $_.LocalPort -lt ($preferredPort + $portSpan)
      } |
      Sort-Object LocalPort |
      Select-Object -First 1 -ExpandProperty LocalPort

    if ($port) {
      return [int]$port
    }
  } catch {
  }

  return $null
}

function Wait-ForStartedFowMapServer {
  param(
    [int]$ProcessId,
    [int]$TimeoutMs
  )

  $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
  do {
    $listeningPort = Get-ListeningPortForProcess -ProcessId $ProcessId
    if ($listeningPort) {
      $record = Test-FowMapServer -Port $listeningPort
      if ($record -and $record.Pid -eq $ProcessId) {
        return $record
      }
    }

    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $process) {
      break
    }

    Start-Sleep -Milliseconds $pollDelayMs
  } while ([DateTime]::UtcNow -lt $deadline)

  return $null
}

$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$lockTaken = $false

try {
  Write-LauncherLog ("Launcher invoked for root " + $normalizedProjectRoot)

  $lockTaken = $mutex.WaitOne($startupTimeoutMs)
  if (-not $lockTaken) {
    throw "Another FOW Map launch is already in progress. Please wait a moment and try again."
  }

  $existing = Find-RunningFowMapServer
  if ($existing) {
    Write-LauncherLog ("Reusing existing server at " + $existing.Url + " (pid " + $existing.Pid + ")")
    Start-Process $existing.Url | Out-Null
    exit 0
  }

  $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCommand) {
    Remove-LauncherState
    Write-LauncherLog "Node.js was not found in PATH."
    Show-LauncherMessage -Message "Node.js was not found in PATH. Please install Node.js and launch FOW Map again."
    exit 1
  }

  $serverProcess = Start-Process `
    -FilePath $nodeCommand.Source `
    -ArgumentList @("server.js") `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden `
    -PassThru

  Write-LauncherLog ("Started node server process " + $serverProcess.Id)

  $started = Wait-ForStartedFowMapServer -ProcessId $serverProcess.Id -TimeoutMs $startupTimeoutMs
  if ($started) {
    Write-LauncherState -State $started
    Write-LauncherLog ("Server became healthy at " + $started.Url + " (pid " + $started.Pid + ")")
    Start-Process $started.Url | Out-Null
    exit 0
  }

  $exitCode = $null
  try {
    $serverProcess.Refresh()
    if ($serverProcess.HasExited) {
      $exitCode = $serverProcess.ExitCode
    } else {
      Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue
    }
  } catch {
  }

  Remove-LauncherState
  if ($null -ne $exitCode) {
    Write-LauncherLog ("Server process exited before health check completed. Exit code: " + $exitCode)
    Show-LauncherMessage -Message ("FOW Map failed to start because the server process exited early (exit code " + $exitCode + "). Please run node server.js manually to inspect the error.")
  } else {
    Write-LauncherLog "Server did not become healthy before timeout."
    Show-LauncherMessage -Message ("FOW Map did not become healthy before timeout. Please check whether ports " + $preferredPort + "-" + $maxPort + " are available, or run node server.js manually to inspect the error.")
  }
  exit 1
} catch {
  Write-LauncherLog ("Launcher failed: " + $_.Exception.Message)
  Show-LauncherMessage -Message $_.Exception.Message
  exit 1
} finally {
  if ($lockTaken) {
    try {
      [void]$mutex.ReleaseMutex()
    } catch {
    }
  }
  $mutex.Dispose()
}
