param(
  [Parameter(Mandatory = $true)]
  [string]$ListFile
)
# 将指定 JSON 清单中的文件安全移入 Windows 回收站（可撤回，不直接永久删除）。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName Microsoft.VisualBasic

$ok = New-Object System.Collections.Generic.List[string]
$failed = New-Object System.Collections.Generic.List[object]

try {
  $raw = [System.IO.File]::ReadAllText($ListFile, [System.Text.Encoding]::UTF8)
  $paths = $raw | ConvertFrom-Json
  if ($paths -is [string]) { $paths = @($paths) }
  foreach ($p in $paths) {
    if (-not $p) { continue }
    try {
      if (Test-Path -LiteralPath $p -PathType Leaf) {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
          $p,
          [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
          [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
        )
        $ok.Add($p)
      } else {
        $failed.Add([pscustomobject]@{ path = $p; reason = '文件已不存在' })
      }
    } catch {
      $failed.Add([pscustomobject]@{ path = $p; reason = $_.Exception.Message })
    }
  }
} catch {
  $failed.Add([pscustomobject]@{ path = $ListFile; reason = $_.Exception.Message })
}

$result = [pscustomobject]@{ ok = $ok; failed = $failed }
$result | ConvertTo-Json -Compress -Depth 4
