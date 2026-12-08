$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$python = (Get-Command python -ErrorAction Stop).Source
$pythonWindowless = Join-Path (Split-Path -Parent $python) 'pythonw.exe'
if (Test-Path $pythonWindowless) { $python = $pythonWindowless }
$action = New-ScheduledTaskAction -Execute $python -Argument ('"' + (Join-Path $PSScriptRoot 'backup-database.py') + '"') -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '19:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30)
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'Nostradamus-Weekly-Database-Backup' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Weekly verified database backup to project folder; replaces the previous copy.' -Force | Out-Null
Get-ScheduledTaskInfo -TaskName 'Nostradamus-Weekly-Database-Backup'
