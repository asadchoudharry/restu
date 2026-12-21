// Installer cleanup lock regression checks (v1.4.5 field failure:
// old PID stopped, then Program Files folder delete failed with
// access denied on zillbill-print-agent.exe).
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const ps1 = readFileSync(new URL('../installer/Cleanup-Old-ZillBill-Agent.ps1', import.meta.url), 'utf8');
let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

// Services stop and delete before folder removal, not after it.
ok(ps1.indexOf('Stop-ZbKnownServices ([ref]$stopFailures)') <
   ps1.indexOf('Remove-ZbFolderWithRetry -Folder $folder'), 'services stop before folder removal');
ok(ps1.indexOf('Remove-ZbKnownServices ([ref]$failures)') <
   ps1.indexOf('Remove-ZbFolderWithRetry -Folder $folder'), 'services deleted before folder removal');
ok(ps1.includes("Set-Service -Name $service.Name -StartupType Disabled"), 'service disabled so it cannot restart');
ok(ps1.includes("WaitForStatus('Stopped'"), 'waits for service to fully stop');

// Process sweep re-enumerates in rounds; helpers stop first.
ok(ps1.includes('for ($round = 1; $round -le 6; $round++)'), 'stop sweep rounds');
ok(ps1.includes('$ordered = @($verified | Where-Object { $_.Helper })'), 'helpers stop before agent');
ok(ps1.includes('WaitForExit(10000)'), 'waits for forced process exit');
ok(ps1.includes("wscript"), 'hidden-launcher helper detected');
ok(ps1.includes('Run-Hidden'), 'Run-Hidden helper detected');

// Quit flag is written before task cleanup so watchdog cannot restart.
ok(ps1.indexOf("Set-Content -Path $quitFlag") <
   ps1.indexOf('foreach ($task in Get-ScheduledTask'), 'quit flag first');

// Elevation check before any deletion under Program Files.
ok(ps1.includes('function Test-ZbIsAdmin'), 'admin check exists');
ok(ps1.includes('Run as administrator'), 'clear elevation guidance');

// Folder removal retries, re-stops lockers, renames locked exe aside.
ok(ps1.includes('function Remove-ZbFolderWithRetry'), 'retry function exists');
ok(ps1.includes('$attempt -le 10'), 'ten delete attempts');
ok(ps1.includes('Stop-ZbAgentProcesses $Paths ([ref]$retryFailures)'), 'retry re-stops processes');
ok(ps1.includes('Rename-Item $lockedExe $renamed'), 'locked exe renamed aside');
ok(ps1.includes('ReadOnly'), 'read-only attributes cleared');

// No single-shot folder delete remains in the cleanup flow.
ok(!ps1.includes('Remove-Item $folder -Recurse -Force -ErrorAction Stop'),
   'no single-shot folder delete');

console.log(`installer-cleanup-test: ${checks} checks PASS`);

// v1.4.7 stop-process failure checks (field: PID survived 6 rounds,
// real Windows error was swallowed by SilentlyContinue).
ok(ps1.includes('function Stop-ZbProcessTree'), 'tree kill exists');
ok(ps1.includes('Stop-Process -Id $pidToStop -Force -ErrorAction Stop'), 'force stop captures real error');
ok(!ps1.includes('Stop-Process -Id $entry.Process.Id -Force -ErrorAction SilentlyContinue'),
   'no swallowed force-stop error');
ok(ps1.includes('Old process diagnostics:'), 'owner/session diagnostics logged');
ok(ps1.includes('GetOwner'), 'process owner resolved');
ok(ps1.includes('Windows refused the stop:'), 'failure states actual reason');
ok(ps1.includes('$blocked.Count -eq $stillAlive.Count'), 'no blind retries after refused stop');
ok(ps1.indexOf('New-Item -ItemType Directory -Force -Path $paths.DataDir') <
   ps1.indexOf('Set-Content -Path $quitFlag'), 'quit flag dir created first');

console.log(`installer-cleanup-test v147: ${checks} checks PASS`);

// v1.4.8 DataDir-empty failure checks (field: dot-sourcing cleanup
// overwrote installer $DataDir with its empty parameter default).
const installPs1 = readFileSync(new URL('../installer/Install-ZillBill-Print-Agent.ps1', import.meta.url), 'utf8');
ok(installPs1.includes('. $cleanupScript -BackupDir $backupDir -DataDir $DataDir'), 'cleanup dot-sourced with explicit values');
ok(installPs1.includes('$DataDir = $savedDataDir'), 'installer DataDir restored after dot-source');
ok(installPs1.includes('Remove-AllOldZillBillAgent -BackupDir $backupDir -DataDir $DataDir'), 'cleanup receives DataDir');
ok(installPs1.indexOf('IsNullOrWhiteSpace($DataDir)') < installPs1.indexOf('New-Item -ItemType Directory -Force -Path $DataDir'), 'empty DataDir guard before New-Item');
ok(!installPs1.includes("\n. $cleanupScript\n"), 'no bare dot-source clobbering installer variables');
console.log(`installer-cleanup-test v148: ${checks} checks PASS`);
