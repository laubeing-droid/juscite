param(
  [Parameter(Mandatory = $true)][string]$Src,
  [Parameter(Mandatory = $true)][string]$Dst
)
# Robocopy wrapper: exit 0 when robocopy code < 8 (success incl. warnings), else 1.
# Prints ROBOCOPY_EXIT=<n> and file/byte totals for the construction log.
robocopy $Src $Dst /E /COPY:DAT /DCOPY:DAT /R:2 /W:2 /NFL /NDL /NP
$code = $LASTEXITCODE
Write-Output ("ROBOCOPY_EXIT=" + $code)
if ($code -ge 8) { exit 1 } else { exit 0 }
