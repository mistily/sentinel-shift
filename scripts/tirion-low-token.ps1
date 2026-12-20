# Session-only conservative preset; no credentials or provider settings changed.
$ErrorActionPreference = 'Stop'
if (-not (Get-Command tirion -ErrorAction SilentlyContinue)) {
    throw 'Tirion is not on PATH. Open your usual Tirion PowerShell terminal.'
}
$env:TIRION_MAX_CONVERSATION_TOKENS_PER_REQUEST = '32000'
$env:TIRION_MAX_OUTPUT_TOKENS = '4096'
$env:TIRION_MAX_PARALLEL_TOOLS = '1'
$env:TIRION_MAX_TOOL_BYTES_READ_PER_TURN = '32768'
$env:TIRION_MAX_SEARCH_ENTRIES_SCANNED_PER_TURN = '2000'
Write-Host 'Tirion low-token preset active for this terminal. Verify Google and free-tier billing in your provider settings.'
Write-Host 'Use /context, /compact (if resuming old context), then one narrowly scoped task.'
tirion
