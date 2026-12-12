param(
    [Parameter(Mandatory)] [string] $Neo4jDirectory,
    [Parameter(Mandatory)] [string] $JavaDirectory
)

$neo = (Resolve-Path -LiteralPath $Neo4jDirectory).Path
$java = (Resolve-Path -LiteralPath $JavaDirectory).Path
$temporaryRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
if (!$neo.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Use an explicitly disposable Neo4j installation under the temporary directory.'
}
$config = Get-Content -LiteralPath "$neo/conf/neo4j.conf"
foreach ($setting in @('server.default_listen_address=127.0.0.1',
                       'server.bolt.listen_address=127.0.0.1:17687',
                       'server.http.enabled=false',
                       'server.https.enabled=false',
                       'dbms.security.auth_enabled=false')) {
    if ($config -notcontains $setting) { throw "Missing expected disposable setting $setting" }
}
if (Get-NetTCPConnection -LocalPort 17687 -State Listen -ErrorAction SilentlyContinue) {
    throw 'Disposable test port must be free.'
}
$env:JAVA_HOME = $java
Start-Process -FilePath "$neo/bin/neo4j.bat" -ArgumentList 'console' -WorkingDirectory $neo -WindowStyle Hidden
try {
    $process = $null
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
        Start-Sleep -Seconds 1
        $listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 17687 -State Listen -ErrorAction SilentlyContinue
        if ($listener) {
            $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
            break
        }
    }
    if (!$process -or $process.Name -ne 'java.exe' -or !$process.CommandLine.Contains($neo)) {
        throw 'The listener is not the disposable Neo4j instance.'
    }
    $env:NEO4J_URI = 'bolt://127.0.0.1:17687'
    $env:NEO4J_USER = 'neo4j'
    $env:NEO4J_PASSWORD = 'disposable'
    $env:GRAPHTRACE_STORE = 'local'
    foreach ($phase in 4,5,6) {
        [Environment]::SetEnvironmentVariable("GRAPHTRACE_PHASE${phase}_NEO4J_URI", $env:NEO4J_URI)
        [Environment]::SetEnvironmentVariable("GRAPHTRACE_PHASE${phase}_NEO4J_PASSWORD", $env:NEO4J_PASSWORD)
    }
    & "$PSScriptRoot/../backend/venv/Scripts/python.exe" -m pytest backend/tests -q -rs -p no:cacheprovider
    $result = $LASTEXITCODE
} finally {
    if ($process -and $process.Name -eq 'java.exe' -and $process.CommandLine.Contains($neo)) {
        Stop-Process -Id $process.ProcessId
    }
}
exit $result
